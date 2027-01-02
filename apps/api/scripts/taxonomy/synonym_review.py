"""Batch R2. Keep the frozen catalogue, R1 and every grade read-only.
Only explicit independent relationships can enter the isolated alias preview.
"""
from collections import Counter, defaultdict
from contextlib import closing
import csv
import json
import os
import re
import sqlite3

from align import authors,same_author
from ingest import CN,search_name
from regional_audit import table
from regional_inputs import WORK,STAGE,EVIDENCE,candidates,load,require,digest,group
from regional_triage import (fetch_sources,read_evidence,matches,cross_source_flags,
                             registration_only,norm_rank,eligible_evidence)
from synonym_archives import OUT

JOBS={'inverts':100,'micro':65,'flora':14,'regional':179}
MANIFEST={'micro':'manifest.tsv','inverts':'sha256.tsv','flora':'sources.tsv'}
DOMAINS={'The genus Cladosporium':'Fungi','Checklist of Lichens and Allied Fungi of Japan':'Fungi',
         'A monograph of Rhizopus':'Fungi'}
# ICN Art. F.3, sanctioning attribution in parentheses, original citations retained.
# Only use this for corroborating an otherwise exact accepted-name author match.
SANCTION=re.compile(r'(?<=\()([^():]+?)\s*:\s*(?:Fr|Pers)\.(?=\))')
def unannotated(kingdom,author):
    return SANCTION.sub(r'\1',author) if kingdom=='Fungi' else author

def assigned(r):
    if group(r) in ('vertebrates','plants'):return 'flora'
    return 'inverts' if r['kingdom']=='Animalia' else 'micro'

def emit(path,fields,data):
    tmp=OUT/(path+'.tmp')
    with tmp.open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f,delimiter='\t',lineterminator='\n')
        w.writerow(fields.split() if isinstance(fields,str) else fields)
        w.writerows(data)
    os.replace(tmp,OUT/path)

def inputs():
    base=STAGE/'catalogue.sqlite'
    stamps={base:load(STAGE/'report.json')['sha256'][base.name]}
    for name in ('report.json','audit.json'):
        for rel,h in load(WORK/name)['hashes'].items():stamps[WORK/rel]=h
    for f,h in stamps.items():require(digest(f)==h,'Frozen file changed '+str(f))
    rows=candidates()
    original,_=fetch_sources(rows)
    queue={e['external']:e for e in table('synonym-review.tsv')}
    require(set(queue)=={e['external'] for e in table('ledger.tsv') if e['decision']=='review-synonym'}
            and len(queue)==179,'R1 queue mismatch')
    require(not set(queue).intersection(e['external'] for e in table('verified.tsv')),'Shared ID with R1')
    fresh=defaultdict(list)
    for job,n in JOBS.items():
        scope={k for k in queue if job=='regional' or assigned(rows[k])==job}
        require(len(scope)==n,'Partition drift '+job)
        folder=OUT/job
        if job in MANIFEST:
            with (folder/MANIFEST[job]).open(encoding='utf-8-sig',newline='') as f:
                for fields in csv.reader(f,delimiter='\t'):
                    if not fields or fields[0]=='file':continue
                    p=folder/'raw'/fields[0]
                    require(digest(p)==fields[1],str(p))
        for v in read_evidence(folder/'evidence.tsv',scope,False):
            fresh[v['external']].append((job,v))
    return rows,queue,original,fresh,stamps

def ancestry(db,tid):
    return db.execute("""WITH RECURSIVE parent(id,up,rank,name,state) AS (
        SELECT taxon_id,parent_id,rank,canonical,state FROM taxon WHERE taxon_id=?
        UNION SELECT t.taxon_id,t.parent_id,t.rank,t.canonical,t.state FROM taxon t JOIN parent ON t.taxon_id=parent.up
        WHERE parent.rank NOT IN ('kingdom','domain'))
        SELECT rank,name,state FROM parent WHERE rank IN ('species','genus','family','kingdom')""",(tid,)).fetchall()

def check_destination(db,r,tid):
    name,au,kingdom,rank,state,species=db.execute(
         'SELECT canonical,authority,kingdom,rank,state,species_id FROM taxon WHERE taxon_id=?',(tid,)).fetchone()
    chain=ancestry(db,tid)
    lineage={rank:x for rank,x,_ in chain}
    flags=set()
    if (kingdom,rank,state)!=(r['kingdom'],r['rank'],'candidate'):flags.add('rank-or-status')
    if not species or (rank=='species' and species!=tid):flags.add('species-id')
    if not r['family'] or r['family']!=lineage.get('family'):flags.add('family')
    if lineage.get('kingdom')!=r['kingdom'] or any(s!='candidate' for _,_,s in chain):flags.add('lineage')
    if not lineage.get('genus') or name.split()[0]!=lineage['genus']:flags.add('genus')
    return flags,lineage,name,au

def source_proof(db,r,v,tid,lineage,old):
    """The original attribution, publication, destination and rank must all be traceable."""
    e=dict(v)
    e['kingdom']=e['kingdom'] or DOMAINS.get(e['source'],'')
    if e['status']!='synonym' or eligible_evidence(r,e):return False
    if e['parent'] and r['rank']=='species' and e['parent']!=lineage.get('genus'):return False
    tr=re.search(r'\btargetRank=([^;]+)',e['note'])
    if tr and norm_rank(tr[1])!=r['rank']:return False
    au=e['accepted_authority']
    plain=unannotated(r['kingdom'],au)
    if plain!=au and not any(x['status']=='synonym' and x['accepted_name']==e['accepted_name']
            and same_author(authors(x['accepted_authority']),authors(plain))
            and same_author(authors(x['authorship']),authors(r['authority'])) for _,x in old):return False
    return matches(db,r,e['accepted_name'],plain,r['rank'])=={tid}

def examine(db,r,key,hint,old,fresh):
    items=[(job,v) for job,v in old+fresh if v['status'] not in ('unmatched','unavailable')]
    flags=set(cross_source_flags(r,items))
    names=set()
    asserted=False
    for job,v in items:
        raw=v['accepted_name']
        if raw and search_name(raw)!=search_name(r['name']):names.add(raw)
        if v['status']=='accepted':flags.add('original-accepted')
        if v['status']=='ambiguous' and not registration_only(v):flags.add('qualification')
        if v['status']=='synonym':
            asserted=True
            if not raw:flags.add('no-target')
            if v['rank'] and norm_rank(v['rank'])!=r['rank']:flags.add('rank-or-status')
        if v['kingdom'] and v['kingdom']!=r['kingdom']:flags.add('kingdom')
        if job=='crosscheck' and v['source']=='NCBI Taxonomy' and v['status']=='occurrence' and raw==r['name']:
            flags.add('ncbi-original')
        if 'incorrect subsequent spelling' in v['note']:flags.add('spelling-only')
        if '历史组合' in v['note']:flags.add('historical')
    if not asserted:flags.add('no-explicit-link')
    if not names:flags.add('no-target')
    if len({search_name(x) for x in names})>1:flags.add('different-names')
    ids=set().union(*(matches(db,r,n) for n in names))
    if not ids:flags.add('no-existing-target')
    if len(ids)>1:flags.add('multiple-ids')
    if matches(db,r,r['name']):flags.add('existing-original')
    proof=[];lineage={};name='';target_author=''
    if len(ids)==1:
        tid=next(iter(ids))
        warnings,lineage,name,target_author=check_destination(db,r,tid)
        flags.update(warnings)
        for job,v in items:
            if v['status']!='synonym':continue
            if search_name(v['accepted_name'])!=search_name(name):
                flags.add('different-names')
                continue
            au=v['accepted_authority']
            if au and not same_author(authors(target_author),authors(unannotated(r['kingdom'],au))):
                flags.add('target-author')
            if job in JOBS and source_proof(db,r,v,tid,lineage,old):proof.append(v)
        if hint['route']!='one-with-author' or hint['possible_ids']!=tid:flags.add('unverified-destination')
    if not proof:flags.add('insufficient-proof')
    if not flags:decision='merge-proposal'
    elif 'spelling-only' in flags:decision='spelling-review'
    elif flags.intersection({'original-accepted','different-names','historical','qualification','ncbi-original'}):
        decision='relationship-review'
    elif len(ids)!=1:decision='target-review'
    elif flags-{'insufficient-proof'}:decision='identity-review'
    else:decision='needs-source'
    return decision,flags,names,ids,proof,lineage,name,target_author

def revisited(v,old):
    # The same frozen TaiCOL snapshot was parsed for R1 insects. Keep both
    # readings for risk checks, including changes in interpreted target rank.
    return any(v['source']==x['source']=='TaiCOL' and v['record_id']==x['record_id'] and
               v['release']==x['release'].removeprefix('v1 / ') for _,x in old)

HEAD='external zh name authority rank priority r1_route r1_target decision reasons names possible_ids sources repeated_rows new_rows'
ALIAS='external name authority rank kingdom target_name target_author taxon_id parent_id species_id evidence'
SCORES='external identity taxon_id source_grade target_grade action'

def inspect(db,rows,queue,original,fresh):
    ledger=[]; proposals=[]; grades=[]; evidence=[]
    for k,h in queue.items():
        r=rows[k]
        raw=db.execute("""SELECT u.name,u.author,u.rank,u.kingdom,pa.taxon_id,a.reason,a.taxon_id
           FROM src.usage u JOIN alignment a USING(source,external)
           JOIN alignment pa ON pa.source=u.source AND pa.external=u.parent
           WHERE u.source=? AND u.external=? AND u.status='accepted'""",(CN,k)).fetchall()
        require(raw==[(r['name'],r['authority'],r['rank'],r['kingdom'],r['mapped_parent'],'unlinked',None)],
                'Source no longer unlinked '+k)
        require(not db.execute('SELECT 1 FROM alternative WHERE source=? AND external=?',(CN,k)).fetchone(),
                'Pending source alternative '+k)
        priority=int(h['route']=='one-with-author' and not h['warnings'])
        d,flags,names,ids,proof,lineage,name,au=examine(db,r,k,h,original[k],fresh[k])
        sources=', '.join(sorted({v['source'] for _,v in fresh[k]}))
        repeats=sum(revisited(v,original[k]) for _,v in fresh[k])
        ledger.append([k,r['zh'],r['name'],r['authority'],r['rank'],priority,h['route'],h['suggested_names'],d,
                       ','.join(sorted(flags)),' | '.join(sorted(names)),','.join(sorted(ids)),sources,
                       repeats,len(fresh[k])-repeats])
        for phase,sheet in [('r1',original),('r2',fresh)]:
            for job,v in sheet[k]:
                label='recheck' if phase=='r2' and revisited(v,original[k]) else phase
                evidence.append([label,job]+[v[col] for col in EVIDENCE])
        if d!='merge-proposal':continue
        require(not flags and len(ids)==1 and proof,'Missing justification')
        tid=next(iter(ids))
        parent,species=db.execute('SELECT parent_id,species_id FROM taxon WHERE taxon_id=?',(tid,)).fetchone()
        refs=json.dumps([[v[col] for col in ('source','release','record_id','accepted_id','record_url')] for v in proof],ensure_ascii=False)
        proposals.append([k,r['name'],r['authority'],r['rank'],r['kingdom'],name,au,tid,parent,species,refs])
        for identity,grade in db.execute('SELECT identity,grade FROM src.candidate WHERE source=? AND external=?',(CN,k)):
            target=db.execute('SELECT grade FROM grade_candidate WHERE taxon_id=? AND identity=?',(tid,identity)).fetchone()
            current=target[0] if target and target[0] else ''
            action='unresolved' if not current else ('same' if current==grade else 'grade-conflict')
            grades.append([k,identity,tid,grade,current,action])
    require(len(ledger)==len(queue) and sum(x[5] for x in ledger)==18,'Lost inputs')
    require(set(p[0] for p in proposals)=={x[0] for x in ledger if x[8]=='merge-proposal'},'Leaked proposals')
    return ledger,proposals,grades,evidence

def store_delta(proposals,meta):
    # Isolate only the new aliases. No taxon allocation or rating fields.
    path=OUT/('aliases-'+str(os.getpid())+'.tmp')
    require(not path.exists(),'Unfinished file')
    with closing(sqlite3.connect(path)) as con:
        con.execute('CREATE TABLE metadata(property TEXT PRIMARY KEY,value TEXT NOT NULL)')
        con.execute('CREATE TABLE alias_proposal(external TEXT PRIMARY KEY,'+
                    ','.join(f'{field} TEXT NOT NULL' for field in ALIAS.split()[1:])+')')
        con.executemany('INSERT INTO metadata VALUES(?,?)',meta.items())
        con.executemany('INSERT INTO alias_proposal VALUES('+','.join('?' for _ in ALIAS.split())+')',proposals)
        con.commit()
    with closing(sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1',uri=True)) as con:
        require(con.execute('PRAGMA integrity_check').fetchall()==[('ok',)],'Broken delta')
        require(dict(con.execute('SELECT * FROM metadata'))==meta,'Metadata drift')
        require(con.execute('SELECT * FROM alias_proposal ORDER BY external').fetchall()==
                sorted(tuple(x) for x in proposals),'Delta drift')
    os.replace(path,OUT/'aliases.sqlite')

def main():
    rows,queue,original,fresh,stamps=inputs()
    base=STAGE/'catalogue.sqlite'
    sources=STAGE/'sources.sqlite'
    stamps[sources]=digest(sources)
    with closing(sqlite3.connect(base.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute('ATTACH ? AS src',(sources.as_uri()+'?mode=ro&immutable=1',))
        db.execute('PRAGMA query_only=ON')
        ledger,proposals,grades,ev=inspect(db,rows,queue,original,fresh)
    outputs={'ledger.tsv':(HEAD,ledger),'priority.tsv':(HEAD,[x for x in ledger if x[5]]),
             'aliases.tsv':(ALIAS,proposals),'grade-impact.tsv':(SCORES,grades),
             'evidence.tsv':(['round','job']+EVIDENCE,ev)}
    for path,(head,data) in outputs.items():
        emit(path,head,data)
        with (OUT/path).open(encoding='utf-8-sig',newline='') as fp:
            back=list(csv.reader(fp,delimiter='\t'))
            require(back[1:]==[[str(x) for x in row] for row in data],'Table drift '+path)
    meta=dict(status='draft-only',source=CN,base_sha256=stamps[base],sources_sha256=stamps[sources],
              r1_sha256=digest(WORK/'delta.sqlite'),evidence_sha256=digest(OUT/'evidence.tsv'),
              ledger_sha256=digest(OUT/'ledger.tsv'))
    store_delta(proposals,meta)
    for f,h in stamps.items():require(digest(f)==h,'Frozen input changed '+str(f))
    require(sum(x[-1] for x in ledger)==sum(x[0]=='r2' for x in ev),'Duplicate count changed')
    stats=dict(inputs=len(ledger),priority=sum(x[5] for x in ledger),decisions=Counter(x[8] for x in ledger),
               rechecked_ids=sum(x[-1]+x[-2]>0 for x in ledger),
               priority_decisions=Counter(x[8] for x in ledger if x[5]),new_evidence_ids=sum(x[-1]>0 for x in ledger),
               priority_hits=sum(x[5] and x[-1]>0 for x in ledger),evidence=Counter(x[0] for x in ev),
               new_sources=Counter(x[3] for x in ev if x[0]=='r2'),score_checks=Counter(x[-1] for x in grades),
               base=meta,r1_passed=load(WORK/'audit.json')['decision_totals'],
               input_hashes={job:digest(OUT/job/'evidence.tsv') for job in JOBS},
               hashes={f:digest(OUT/f) for f in list(outputs)+['aliases.sqlite']})
    tmp=OUT/'audit.new'
    tmp.write_text(json.dumps(stats,ensure_ascii=False,indent=2),encoding='utf-8')
    os.replace(tmp,OUT/'audit.json')
    print('OK',stats['decisions'],stats['priority_decisions'],stats['new_evidence_ids'],stats['score_checks'])

if __name__=='__main__':main()
