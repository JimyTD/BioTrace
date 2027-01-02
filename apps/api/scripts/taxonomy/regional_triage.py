"""Join observations from the external reviewers. Never write the membership/grade tables."""
import csv
import re
import os
import json
import sqlite3
from collections import defaultdict, Counter
from contextlib import closing

from align import authors,same_author
from regional_inputs import EVIDENCE, WORK, STAGE, candidates, group, load, require, digest
from regional_check import lookupKey
from ingest import search_name

ACCEPTED='accepted'
SYN='synonym'
STATUSES={ACCEPTED,SYN,'occurrence','ambiguous','unavailable','unmatched'}
SCOPE={'independent','same','unknown'}
# Domain established by the publication, not inferred from the input record.
DOMAIN={'Amphibian Species of the World':'Animalia','Mammal Diversity Database':'Animalia',
        'TaxoDros':'Animalia','CCNAL':'Fungi','LCVP':'Plantae'}
RANKS={'subsp.':'subspecies','ssp.':'subspecies','subsp':'subspecies','ssp':'subspecies',
       'varietas':'variety','var.':'variety','var':'variety','f.':'form','forma':'form','subspecies':'subspecies'}
def norm_rank(s):
    n=s.strip().lower()
    return RANKS.get(n,n)

def read_evidence(path,known,entire):
    seen=set()
    with path.open(encoding="utf-8-sig",newline="") as f:
        reader=csv.DictReader(f,delimiter="\t")
        require(reader.fieldnames==EVIDENCE,f"{path}: invalid columns {reader.fieldnames}")
        for r in reader:
            require(None not in r and None not in r.values(),f'{path}: malformed')
            key=r['external']
            require(key in known,f'{path}: invalid key {key}')
            require(r['status'] in STATUSES and r['independence'] in SCOPE,f'{path}: invalid flags {key}')
            seen.add(key)
            yield r
    if entire:require(seen==set(known),f"{path}: missing {len(set(known)-seen)} entries")

def fetch_sources(rows,include_aux=True):
    spec=load(WORK/'inputs.json')
    require(spec['count']==len(rows) and spec['input']==digest(STAGE/'regional-preflight.tsv'),'Inputs changed')
    links=defaultdict(list)
    files={}
    for k,meta in spec['groups'].items():
        targets={x for x,r in rows.items() if group(r)==k}
        f=WORK/k/'evidence.tsv'
        require(meta['n']==len(targets) and digest(f.with_name('input.tsv'))==meta['sha256'],'Group drift '+k)
        files[str(f.relative_to(WORK))]=digest(f)
        for record in read_evidence(f,targets,True):links[record['external']].append((k,record))
    if include_aux:
        for tag in ['backbone','taxdmp']:
            f=WORK/'crosscheck'/(tag+'.tsv')
            files[str(f.relative_to(WORK))]=digest(f)
            for record in read_evidence(f,rows,False):links[record['external']].append(('crosscheck',record))
    return links,files

def effective(item,items):
    """Keep the original observation; derive domain and verified context separately."""
    e=dict(item)
    if not e['kingdom']:e['kingdom']=DOMAIN.get(e['source'],'')
    if e['source']=='CCNAL' and '#page=' in e['record_url'] and re.match(r'^p\d+-y[\d.]+ ',e['note']):
        # Printed checklist: the location of the treatment identifies its
        # assertion. It does not create a taxon ID or an accepted-name ID.
        e['record_id']=e['record_id'] or e['note'].split()[0]
    if e['status']!=ACCEPTED:return e
    compatible=[v for k,v in items if k!='crosscheck' and v['source']!=e['source']
        and v['status']==ACCEPTED and norm_rank(v['rank'])==norm_rank(e['rank'])
        and search_name(v['name'])==search_name(e['name'])
        and same_author(authors(e['authorship']),authors(v['authorship']))
        and v['kingdom'] and v['parent'] and v['record_url'] and v['record_id']]
    if compatible:
        domains={v['kingdom'] for v in compatible}
        parents={v['parent'] for v in compatible}
        if len(domains)==1 and not e['kingdom']:e['kingdom']=next(iter(domains))
        if len(parents)==1 and domains=={e['kingdom']} and not e['parent']:
            e['parent']=next(iter(parents))
    return e

def registration_only(v):
    return (v['source']=='MycoBank' and v['status']=='ambiguous'
            and 'source_status=registration' in v['note'] and 'author=equal' in v['note']
            and 'rank=equal' in v['note'] and 'nomenclaturalStatus=Legitimate' in v['note']
            and not v['accepted_name'])

def family_disagrees(v):
    note=v['note']
    return bool(re.search(r'\bfamily=[^,|]*\(!\)',note) or
                re.search(r'chain_diff [^|]*\bfamily=',note))

def cross_source_flags(r,items):
    """A mirror or an auxiliary source cannot establish identity. Check
    conflicting attributions before issuing an otherwise supported proposal.
    Keep abbreviation differences for review without inferring a homonym.
    """
    flags=Counter()
    for _,v in items:
        if v['status'] in ('unavailable','unmatched'):continue
        au=v['authorship'].strip()
        if v['source']=='NCBI Taxonomy':
            # names.dmp carries the full binomial in each authority field.
            au=au.removeprefix(v['name']+' ').strip()
        if au and not same_author(authors(r['authority']),authors(au)):
            flags['cross-source-author']+=1
        if v['status']=='accepted' and v['rank'] and norm_rank(v['rank'])!=r['rank']:
            flags['cross-source-rank']+=1
        if v['source']=='GBIF Backbone' and v['status']=='accepted':
            # The last field of the frozen GBIF note is Taxon.tsv family.
            family=v['note'].rsplit('；',1)[-1].strip() if '；' in v['note'] else ''
            if r.get('family') and family and search_name(family)!=search_name(r['family']):
                flags['cross-source-family']+=1
    return flags

def eligible_evidence(r,item):
    """Reason for rejecting automatic linkage, empty only for a provenance-backed assertion."""
    if item['independence']!='independent':return 'provenance'
    if 'expired site certificate' in item['note'].lower():return 'unverified-download'
    if not all(item[k].strip() for k in ('release','record_url','record_id','dataset_origin','source')):return 'citation'
    if item['kingdom']!=r['kingdom'] or norm_rank(item['rank'])!=r['rank']:return 'classification'
    if search_name(r['name'])!=search_name(item['name']):return 'spelling'
    if not same_author(authors(r['authority']),authors(item['authorship'])):return 'authority'
    if family_disagrees(item):return 'lineage'
    if item['status']==ACCEPTED:
        if search_name(item['parent'])!=search_name(r['parent_name']):return 'lineage'
        if item['accepted_name'] and search_name(item['accepted_name'])!=search_name(item['name']):return 'target'
    elif item['status']==SYN:
        if not item['accepted_id'] or not item['accepted_name'] or not item['accepted_authority']:return 'target'
    else:return 'non-taxonomic'
    return ''

def matches(db,r,name,authority='',rank=None):
    # Only existing accepted names can be final merge targets. All aliases and
    # alternatives still veto a supposedly new identity.
    out=set()
    for tid,au,k,actual,state,role in db.execute("""SELECT t.taxon_id,t.authority,t.kingdom,t.rank,t.state,i.role
                      FROM name_index i JOIN taxon t USING(taxon_id) WHERE i.lookup=?""",(search_name(name),)):
        if r['kingdom']!=k:continue
        if rank and rank!=actual:continue
        if authority and (state!='candidate' or role!='scientific' or
                          not same_author(authors(au),authors(authority))):continue
        out.add(tid)
    return out

def decide(db,r,items):
    active=[(k,v) for k,v in items if v['status'] not in ('unmatched','unavailable')]
    flags=Counter();ids=set();supported=False;discord=False;conflict=False
    for k,original in active:
        v=effective(original,items)
        a=lookupKey(v['accepted_name'])
        if v['status']==SYN or (a and a!=lookupKey(r['name'])):discord=True
        if v['status']=='ambiguous' and not registration_only(v):conflict=True
        if v['kingdom'] and v['kingdom']!=r['kingdom']:conflict=True
        if family_disagrees(v):conflict=True
        if v['status']==ACCEPTED and v['parent'] and k!='crosscheck' and search_name(v['parent'])!=search_name(r['parent_name']):conflict=True
        if k=='crosscheck':continue
        reason=eligible_evidence(r,v)
        if reason:
            flags[reason]+=1
            if reason in ('classification','authority','lineage','spelling','target','unverified-download'):conflict=True
            continue
        if v['status']==ACCEPTED:supported=True
        elif v['status']==SYN:
            to=matches(db,r,v['accepted_name'],v['accepted_authority'],r['rank'])
            if len(to)==1 and to==matches(db,r,v['accepted_name']):ids.update(to)
            else:conflict=True
    if not active:
        return ('source-unavailable' if all(v['status']=='unavailable' for k,v in items) else 'no-match','',flags)
    if len(ids)>1 or conflict or (supported and discord):return 'review-conflict','',flags
    if supported or ids:
        disagreement=cross_source_flags(r,active)
        if disagreement:
            flags.update(disagreement)
            return 'review-conflict','',flags
    if ids:
        # No vote between differing target names, even from an auxiliary source.
        different={lookupKey(v['accepted_name']) for _,v in active if v['accepted_name']}
        if len(different)!=1:return 'review-conflict','',flags
        return 'merge-proposal',next(iter(ids)),flags
    if discord:return 'review-synonym','',flags
    if not supported:return 'evidence-only','',flags
    if matches(db,r,r['name']):return 'review-conflict','',flags
    p=db.execute('SELECT canonical,kingdom,state FROM taxon WHERE taxon_id=?',(r['mapped_parent'],)).fetchone()
    if p!=(r['parent_name'],r['kingdom'],'candidate'):return 'review-conflict','',flags
    # Immediate parent was checked explicitly. When a frozen family is available,
    # reject a conflicting family even if the genus label happens to match.
    if r.get('family'):
        fam=db.execute("""WITH RECURSIVE path AS (
            SELECT taxon_id,canonical,rank,parent_id,state FROM taxon WHERE taxon_id=?
            UNION SELECT t.taxon_id,t.canonical,t.rank,t.parent_id,t.state FROM taxon t
            JOIN path p ON t.taxon_id=p.parent_id)
            SELECT canonical,state FROM path WHERE rank='family'""",(r['mapped_parent'],)).fetchall()
        if fam!=[(r['family'],'candidate')]:return 'review-conflict','',flags
    return 'new-proposal','',flags

def overlaps(links):
    """No two proposals may claim separate IDs using the same source concept."""
    used=defaultdict(set)
    for key,items in links.items():
        for job,item in items:
            if job=='crosscheck' or item['status'] not in (ACCEPTED,SYN):continue
            ext=item['accepted_id'] or item['record_id']
            if ext:
                used[(item['source'],item['release'],ext)].add(key)
    return {k for ids in used.values() if len(ids)>1 for k in ids}

def export(filename,header,data):
    target=WORK/filename;tmp=target.with_suffix('.new')
    with tmp.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f,delimiter='\t',lineterminator='\n');w.writerow(header)
        w.writerows(data)
    os.replace(tmp,target)

def process(include_aux=True):
    rows=candidates()
    links,files=fetch_sources(rows,include_aux)
    repeated=overlaps(links)
    counts=Counter(); groups=defaultdict(Counter);sources=defaultdict(set);direct=defaultdict(set);evidence=[];ledger=[]
    dbfile=STAGE/'catalogue.sqlite'
    require(digest(dbfile)==load(STAGE/'report.json')['sha256'][dbfile.name],'Draft mismatch')
    with closing(sqlite3.connect(dbfile.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        for key,r in sorted(rows.items()):
            items=links[key]
            decision,target,flags=decide(db,r,items)
            if key in repeated and decision=='new-proposal':
                decision='review-conflict'
                flags['shared-source-concept']+=1
            counts[decision]+=1;groups[group(r)][decision]+=1
            active=0;primary=False
            for k,v in items:
                derived=effective(v,items)
                reason=eligible_evidence(r,derived) if k!='crosscheck' else 'auxiliary'
                evidence.append([k,reason,derived['kingdom'],derived['parent'],derived['record_id']]+[v[col] for col in EVIDENCE])
                if v['status'] not in ('unmatched','unavailable'):
                    sources[v['source']].add(key);active+=1
                    if k!='crosscheck':primary=True
                    if not reason:direct[v['source']].add(key)
            ledger.append((key,group(r),r['kingdom'],r['rank'],r['name'],r['authority'],r['parent_name'],
                           r['mapped_parent'],r['zh'],decision,target,active,int(primary),
                           ','.join(sorted(flags))))
    require(len(ledger)==len(rows)==sum(counts.values()),'Row imbalance')
    export('evidence-all.tsv',['job','limitation','domain','checked_parent','locator']+EVIDENCE,evidence)
    export('ledger.tsv','external group kingdom rank name authority parent mapped_parent zh decision existing_id signals specialist_hit limitations'.split(),ledger)
    result=dict(includes_auxiliary=include_aux,input=len(rows),totals=counts,groups=groups,
                specialist_hits=sum(r[-2] for r in ledger),any_hits=sum(r[-3]>0 for r in ledger),
                sources={k:len(v) for k,v in sources.items()},strict={k:len(v) for k,v in direct.items()},
                hashes=files)
    result['hashes'].update({f:digest(WORK/f) for f in ('ledger.tsv','evidence-all.tsv','inputs.json')})
    p=WORK/'report.new'
    p.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
    os.replace(p,WORK/'report.json')
    return result

if __name__=='__main__':
    result=process()
    print(result['totals'],result['groups'])
