"""Stage a small, reversible taxonomy delta, including explicit prior record IDs. Do not publish."""
from contextlib import closing
from collections import Counter,defaultdict
import os
import json,sqlite3

from backbone import birth
from ingest import CN, digest, require, load, read, scratch
from regional_inputs import WORK, STAGE, candidates
from regional_triage import export, fetch_sources, overlaps, decide, effective, eligible_evidence

COLUMNS='external disposition taxon_id kingdom rank name authority parent_id parent_name species_id source_refs'.split()

def build(db,rows,evidence):
    collision=overlaps(evidence)
    assigned=set()
    for k,rec in sorted(rows.items()):
        decision,target,_=decide(db,rec,evidence[k])
        if decision not in ('new-proposal','merge-proposal') or (decision=='new-proposal' and k in collision):
            continue
        raw=db.execute("""SELECT a.reason,a.taxon_id,pa.taxon_id,u.name,u.author,u.rank,u.kingdom
                FROM src.usage u JOIN alignment a USING(source,external)
                JOIN alignment pa ON pa.source=u.source AND pa.external=u.parent
                WHERE u.source=? AND u.external=? AND u.status='accepted'""",(CN,k)).fetchone()
        require(raw==('unlinked',None,rec['mapped_parent'],rec['name'],rec['authority'],rec['rank'],rec['kingdom']),
                'Unverified source record '+k)
        if decision=='new-proposal':
            target=birth(CN,k)
            require(not db.execute('SELECT 1 FROM concept WHERE taxon_id=?',(target,)).fetchone(),
                    'Previously issued identity '+k)
            require(target not in assigned,'Repeated identity')
            assigned.add(target)
            par=rec['mapped_parent']
            pname,pk,pr,species,state=db.execute(
                "SELECT canonical,kingdom,rank,species_id,state FROM taxon WHERE taxon_id=?",(par,)).fetchone()
            require(pname==rec['parent_name'] and pk==rec['kingdom'] and state=='candidate','Unverified ancestry')
            if rec['rank']=='species':
                require(pr=='genus' and species is None,'Unexpected genus')
                species=target
            else:
                require(pr=='species' and species==par,'Invalid species for infraspecific node')
        else:
            pk,pr,par,species,state=db.execute('SELECT kingdom,rank,parent_id,species_id,state FROM taxon WHERE taxon_id=?',(target,)).fetchone()
            require((pk,pr,state)==(rec['kingdom'],rec['rank'],'candidate'),'Invalid alias destination')
            pname=db.execute('SELECT canonical FROM taxon WHERE taxon_id=?',(par,)).fetchone()[0]
        sources=set()
        for job,v in evidence[k]:
            if job=='crosscheck':continue
            e=effective(v,evidence[k])
            if not eligible_evidence(rec,e):sources.add((e['source'],e['release'],e['record_id'],e['record_url']))
        require(sources,'Unattested '+k)
        yield (k,decision,target,rec['kingdom'],rec['rank'],rec['name'],rec['authority'],
               par,pname,species,json.dumps(sorted(sources),ensure_ascii=False))

def main():
    report=load(WORK/'report.json')
    require(report['includes_auxiliary'],'Missing cross-checks')
    for f,s in report['hashes'].items():require(digest(WORK/f)==s,'Different evidence: '+f)
    data=candidates()
    ev,_=fetch_sources(data)
    ledger={r['external']:r for r in read(WORK/'ledger.tsv')}
    require(set(ledger)==set(data),'Input coverage mismatch')
    f=STAGE/'catalogue.sqlite'
    stamp=digest(f)
    require(stamp==load(STAGE/'report.json')['sha256'][f.name],'Different base catalogue')
    with closing(sqlite3.connect(f.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute("ATTACH ? AS src",((STAGE/'sources.sqlite').as_uri()+'?mode=ro&immutable=1',))
        db.execute('PRAGMA query_only=ON')
        staged=list(build(db,data,ev))
        version=db.execute("SELECT value FROM snapshot WHERE name='version'").fetchone()[0]
    require({x[0] for x in staged}=={k for k,r in ledger.items() if r['decision'] in ('new-proposal','merge-proposal')},
            'Triage is not reproducible')
    for k,op,target,*_ in staged:
        require(ledger[k]['decision']==op and
                (op=='new-proposal' or target==ledger[k]['existing_id']),'Decision drift')
    counts=Counter(x[1] for x in staged)
    export('proposals.tsv',COLUMNS,staged)
    # This file is a delta only. It contains neither scores nor an active card catalogue.
    temp=WORK/f'delta-{os.getpid()}.building'
    delta=scratch(temp)
    with closing(delta):
        delta.executescript("""
        CREATE TABLE metadata(property TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE proposal(
          external TEXT PRIMARY KEY,disposition TEXT NOT NULL CHECK(disposition IN ('new-proposal','merge-proposal')),
          taxon_id TEXT NOT NULL,kingdom TEXT NOT NULL,rank TEXT NOT NULL,name TEXT NOT NULL,
          authority TEXT NOT NULL,parent_id TEXT NOT NULL,parent_name TEXT NOT NULL,
          species_id TEXT NOT NULL,source_refs TEXT NOT NULL
        );
        CREATE UNIQUE INDEX new_id ON proposal(taxon_id) WHERE disposition='new-proposal';
        CREATE UNIQUE INDEX new_name ON proposal(kingdom,rank,name) WHERE disposition='new-proposal';
        """)
        delta.executemany("INSERT INTO metadata VALUES (?,?)",[
            ('status','draft-only'),('base_version',version),('base_sha256',stamp),
            ('source_version',CN),('ledger_sha256',digest(WORK/'ledger.tsv')),
            ('evidence_sha256',digest(WORK/'evidence-all.tsv'))])
        delta.executemany("INSERT INTO proposal VALUES (?,?,?,?,?,?,?,?,?,?,?)",staged)
        delta.commit()
        require(delta.execute("PRAGMA integrity_check").fetchone()[0]=='ok','Delta failed integrity check')
    os.replace(temp,WORK/'delta.sqlite')
    print('Draft only',dict(counts),'Base unchanged',digest(f)==stamp)

if __name__=='__main__':main()
