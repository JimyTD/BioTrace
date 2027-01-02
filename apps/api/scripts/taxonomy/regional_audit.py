"""Read back the proposal delta. Count distinct candidate IDs, never source rows."""
from collections import Counter, defaultdict
from contextlib import closing
import csv
import json
import os
import sqlite3
from regional_inputs import WORK, STAGE, candidates, digest, load, require, group
from regional_triage import export, cross_source_flags, matches, effective, eligible_evidence, fetch_sources
from regional_check import lookupKey
from regional_stage import COLUMNS
from backbone import birth
from ingest import CN

def table(name):
    with (WORK/name).open(encoding='utf-8-sig',newline='') as f:
        yield from csv.DictReader(f,delimiter='\t')

def synonym_hint(db,r,items):
    """Route unresolved names for review only. No alias or new identity is issued."""
    active=[v for _,v in items if v['status'] not in ('unmatched','unavailable')]
    different=[v for v in active if v['accepted_name'] and lookupKey(v['accepted_name'])!=lookupKey(r['name'])]
    names=sorted({v['accepted_name'] for v in different})
    ids=set().union(*(matches(db,r,n) for n in names))
    proof=[v for v in different if v['status']=='synonym' and v['accepted_authority'] and
           len(ids)==1 and matches(db,r,v['accepted_name'],v['accepted_authority'],r['rank'])==ids]
    if not names:route='missing-target'
    elif len(names)>1:route='multiple-names'
    elif not ids:route='absent'
    elif len(ids)>1:route='multiple-ids'
    elif not proof:route='name-only'
    else:route='one-with-author'
    flags=cross_source_flags(r,items)
    if any(v['status']=='accepted' and lookupKey(v['name'])==lookupKey(r['name']) for v in active):
        flags['also-accepted']=1
    return (route,','.join(sorted(flags)),r['external'],r['zh'],r['name'],r['authority'],r['rank'],
            ' | '.join(names),','.join(sorted(ids)),', '.join(sorted({v['source'] for v in proof})))

def main():
    report=load(WORK/'report.json')
    for f,v in report['hashes'].items():require(digest(WORK/f)==v,'Changed source '+f)
    rows=candidates()
    raw,_=fetch_sources(rows)
    ledger=list(table('ledger.tsv'))
    require(len(ledger)==len(rows) and {r['external'] for r in ledger}==set(rows),'Missing/repeated key')
    require(Counter(r['decision'] for r in ledger)==report['totals'],'Totals changed')
    by_id={x['external']:x for x in ledger}
    detail=defaultdict(list)
    for v in table('evidence-all.tsv'):
        detail[v['external']].append(v)
    require(set(detail)==set(rows),'Evidence coverage mismatch')
    base=STAGE/'catalogue.sqlite'
    targets={r['external'] for r in ledger if r['decision'] in ('new-proposal','merge-proposal')}
    staged=list(table('proposals.tsv'))
    require(len(staged)==len(targets) and {v['external'] for v in staged}==targets,'Mismatch in proposals.tsv')
    proposed={v['external']:v for v in staged}
    index=[]; sources=Counter()
    with closing(sqlite3.connect((WORK/'delta.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute("ATTACH ? AS base",(base.as_uri()+'?mode=ro&immutable=1',))
        db.execute('PRAGMA query_only=ON')
        require(db.execute('PRAGMA main.integrity_check').fetchall()==[('ok',)],'Damaged proposal delta')
        meta=dict(db.execute('SELECT property,value FROM metadata'))
        require(meta['source_version']==CN and meta['base_version']==db.execute(
            "SELECT value FROM base.snapshot WHERE name='version'").fetchone()[0],'Version mismatch')
        require(meta['status']=='draft-only' and digest(base)==meta['base_sha256']==load(STAGE/'report.json')['sha256'][base.name],'Base mismatch')
        require(meta['ledger_sha256']==report['hashes']['ledger.tsv'] and
                meta['evidence_sha256']==report['hashes']['evidence-all.tsv'],'Evidence changed')
        require(set(x[0]for x in db.execute('SELECT external FROM proposal'))==targets,'Proposal mismatch')
        queue=[synonym_hint(db,rows[k],raw[k]) for k in by_id if by_id[k]['decision']=='review-synonym']
        require(not targets.intersection(v[2] for v in queue),'Review candidates leaked into delta')
        for key in sorted(targets):
            r=rows[key]
            item=by_id[key]
            row=db.execute('SELECT * FROM proposal WHERE external=?',(key,)).fetchone()
            require(row==tuple(proposed[key][field] for field in COLUMNS),'Export differs from delta '+key)
            _,op,tid,kingdom,rank,name,authority,par,pname,species,refs=row
            require((kingdom,rank,name,authority)==(r['kingdom'],r['rank'],r['name'],r['authority']),'Source mismatch '+key)
            require(item['decision']==op and len(json.loads(refs))>0,'Decision mismatch')
            require(not cross_source_flags(r,raw[key]),'Unresolved source disagreement '+key)
            support=[]
            for job,record in raw[key]:
                e=effective(record,raw[key])
                if job!='crosscheck' and not eligible_evidence(r,e):support.append(e)
            require(bool(support),'Missing specialist evidence')
            expected=sorted({(e['source'],e['release'],e['record_id'],e['record_url']) for e in support})
            require([tuple(ref) for ref in json.loads(refs)]==expected,'Citation mismatch '+key)
            target=db.execute("SELECT canonical,rank,kingdom,state,parent_id,species_id FROM base.taxon WHERE taxon_id=?",(tid,)).fetchone()
            require(db.execute('SELECT canonical,kingdom,state FROM base.taxon WHERE taxon_id=?',(par,)).fetchone()==
                    (pname,r['kingdom'],'candidate'),'Invalid parent')
            if op=='new-proposal':
                require(tid==birth(CN,key) and not target and r['mapped_parent']==par,'Bad new ID')
                require(not matches(db,r,name) and not db.execute('SELECT 1 FROM base.concept WHERE taxon_id=?',(tid,)).fetchone(),
                        'Existing name or previously issued ID')
                require(pname==r['parent_name'] and species==(tid if rank=='species' else par),'Unexpected lineage')
                require(any(e['status']=='accepted' for e in support),'No positive support')
                target_name=r['name']
            else:
                require(target and target[1:]==(rank,kingdom,'candidate',par,species) and item['existing_id']==tid,'Invalid redirect')
                require(matches(db,r,target[0])=={tid} and all(e['status']=='synonym' and
                        matches(db,r,e['accepted_name'],e['accepted_authority'],rank)=={tid} for e in support),'Missing synonym proof')
                target_name=target[0]
            used=sorted(set(e['source'] for e in support))
            sources.update(used)
            index.append((key,group(r),r['zh'],r['name'],op,target_name,tid,par,species,', '.join(used),support[0]['record_url']))
    export('verified.tsv','external group zh name decision target_name taxon_id parent_id species_id supporting_sources citation'.split(),index)
    export('synonym-review.tsv','route warnings external zh name authority rank suggested_names possible_ids target_sources'.split(),
           sorted(queue,key=lambda x:(x[0]!='one-with-author',x)))
    group_counts={}
    for name in load(WORK/'inputs.json')['groups']:
        keys=[i for i in rows if group(rows[i])==name]
        def has(k,independent):
            return any(e['job']==name and e['status'] in ('accepted','synonym') and
                (not independent or e['independence']=='independent') for e in detail[k])
        group_counts[name]=dict(input=len(keys),specialist_relations=sum(has(k,False) for k in keys),
            reported_independent=sum(has(k,True) for k in keys),
            decisions=Counter(by_id[k]['decision'] for k in keys))
    require({k:v['decisions'] for k,v in group_counts.items()}==report['groups'],'Group totals changed')
    audit=dict(ledger=len(ledger),evidence_rows=sum(map(len,detail.values())),verified=len(index),
               base_sha256=meta['base_sha256'],base_version=meta['base_version'],
               synonym_review=Counter(x[0] for x in queue),
               synonym_target_warnings=Counter(x[1] or 'none' for x in queue if x[0]=='one-with-author'),
               counts=group_counts,proposal_sources=sources,decision_totals=report['totals'],
               hashes={p:digest(WORK/p) for p in ['report.json','proposals.tsv','delta.sqlite','verified.tsv','synonym-review.tsv']})
    tmp=WORK/'audit.new'
    tmp.write_text(json.dumps(audit,ensure_ascii=False,indent=2),encoding='utf-8')
    os.replace(tmp,WORK/'audit.json')
    print('OK',len(ledger),'IDs',audit['evidence_rows'],'observations',len(index),'staged',sources)
if __name__=='__main__':main()
