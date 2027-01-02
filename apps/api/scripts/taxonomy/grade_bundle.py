"""Pin the China overlay and compatible, previously assessed world records into one local app preview.
This never infers a grade for an unassessed identity. It never changes the input snapshots.
"""
from collections import Counter
from contextlib import closing
import argparse
import json
import os
import sqlite3
from branch_batch import V,WORK,OUT,digest,load,records,key,require,write
from branch_grades import LEVEL,fallback

def merge(db,cn,targets,prior,kind):
    # Global ancestors may lack a grade. Gaps stay explicit; for an obscure
    # prior every intermediate step through the first ordinary node is required.
    cache={}
    def node(uid):
        if uid not in cache:
            cache[uid]=db.execute("SELECT parent_id,depth,state,rank FROM taxon WHERE taxon_id=?",(uid,)).fetchone()
        return cache[uid]
    chosen={k:(r['grade'],r['kind'],r['anchor'] or None,r['method']) for k,r in cn.items()}
    # A China-specific path can stop at a provisional ancestor. Adding a
    # previously assessed global ancestor above that gap must respect the
    # already frozen descendants as well as the ancestors considered below.
    upper={}
    for (uid,form),record in cn.items():
        above=node(uid)[0]
        while above:
            k=above,form
            if k not in targets:
                upper[k]=min(upper.get(k,5),LEVEL[record['grade']])
            above=node(above)[0]
    rejected={}
    all_keys=[k for k in prior if k not in targets]
    for k in sorted(all_keys,key=lambda k:(node(k[0])[1],k)):
        tid,form=k
        grade=prior[k]
        name_kind=kind[k]
        par,_,state,rank=node(tid)
        if state!='candidate' or name_kind not in ('ordinary','obscure'):
            rejected[k]='ineligible'
            continue
        if LEVEL[grade]>upper.get(k,5):
            rejected[k]='changed-descendant-bound'
            continue
        need=name_kind=='obscure'
        failure=''
        anchor=None
        while par:
            p=(par,form)
            if p in chosen:
                if LEVEL[chosen[p][0]]>LEVEL[grade]:
                    failure='changed-parent-floor'
                    break
                if need and chosen[p][1]=='ordinary':
                    if fallback(chosen[p][0])!=grade:
                        failure='changed-anchor'
                        break
                    anchor=par
                    need=False
            elif need:
                failure='incomplete-anchor'
                break
            par=node(par)[0]
        if failure or need:rejected[k]=failure or 'no-anchor'
        else:chosen[k]=(grade,name_kind,anchor,'world-prior')
    require(len(chosen)+len(rejected)==len(cn)+len(all_keys),'Global balance mismatch')
    # Independently check all comparable parent relations, including the scope boundary.
    links=0
    for (uid,form),(grade,mode,anchor,method) in chosen.items():
        par=node(uid)[0]
        nearest=None
        while par:
            p=chosen.get((par,form))
            if p:
                links+=1
                if LEVEL[p[0]]>LEVEL[grade]:
                    raise ValueError(f'Order conflict in combined package {uid} {form} {grade} below {par} {p}')
                if p[1]=='ordinary' and not nearest:nearest=par
            elif mode=='obscure' and not nearest:
                raise ValueError('Unsupported global level')
            par=node(par)[0]
        if mode=='obscure':
            require(anchor and nearest==anchor and fallback(chosen[anchor,form][0])==grade,
                    'Obscure reward applied twice')
    return chosen,rejected,links

def main(run,output):
    require(run.startswith('run-') and run.replace('-','').isalnum(),'Invalid run')
    require(output.startswith('app-') and output.replace('-','').isalnum(),'Invalid output')
    results=WORK/run
    dest=WORK/output
    require(not dest.exists(),'Use a new package ID')
    report=load(results/'report.json')
    require(report['version']==V and report['status']=='draft-only','Invalid preview')
    require(digest(OUT/'catalogue.sqlite')==report['catalogue_sha256'],'Catalog changed')
    require(digest(results/'candidates.tsv')==report['hashes']['candidates.tsv'],'Results changed')
    for f in ['grade-ledger.tsv','china-targets.tsv']:
        expected=load(OUT/'report.json' if f.startswith('grade') else OUT/'coverage.json')
        require(digest(OUT/f)==expected.get('sha256',expected.get('hashes'))[f],'Scope changed')
    targets={key(x) for x in records(OUT/'china-targets.tsv')}
    cn={key(x):x for x in records(results/'candidates.tsv')}
    require(len(cn)==report['now'] and cn.keys()<=targets,'Invalid China subset')
    prior={};kind={}
    for x in records(OUT/'grade-ledger.tsv'):
        if x['disposition']!='single':continue
        k=key(x)
        require(k not in prior and x['taxon_id'],'Duplicate imported grade')
        prior[k]=x['source_grade']
        kind[k]=x['kind']
    with closing(sqlite3.connect((OUT/'catalogue.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute('PRAGMA cache_size=-524288')
        chosen,rejected,links=merge(db,cn,targets,prior,kind)
    require(not (set(chosen)-cn.keys())&targets,'Overrode unresolved Chinese record')
    stage=dest.with_name(dest.name+f'-{os.getpid()}.building')
    stage.mkdir()
    fields='taxon_id identity grade kind anchor method'
    write(stage/'fixed.tsv',fields,((*k,*r)for k,r in sorted(chosen.items())))
    write(stage/'deferred-world.tsv','taxon_id identity reason',((*k,r)for k,r in sorted(rejected.items())))
    meta=dict(status='draft-only',version=V,grade_version='bt-1.0-app-'+digest(stage/'fixed.tsv')[:24],
              input_sha256=digest(results/'report.json'),catalogue_sha256=report['catalogue_sha256'])
    dbfile=stage/'scores.sqlite'
    with closing(sqlite3.connect(dbfile)) as db:
        db.executescript("""
          CREATE TABLE metadata(name TEXT PRIMARY KEY,value TEXT NOT NULL);
          CREATE TABLE score(taxon_id TEXT,identity TEXT CHECK(identity IN ('O','D')),
            grade TEXT NOT NULL CHECK(grade IN ('N','R','SR','SSR','UR','LR')),
            mode TEXT NOT NULL CHECK(mode IN ('ordinary','obscure')), anchor TEXT,method TEXT NOT NULL,
            PRIMARY KEY(taxon_id,identity),FOREIGN KEY(anchor,identity) REFERENCES score(taxon_id,identity),
            CHECK((mode='obscure')=(anchor IS NOT NULL))) WITHOUT ROWID;
          CREATE INDEX dependent ON score(anchor,identity) WHERE anchor IS NOT NULL;
        """)
        with db:
            db.executemany("INSERT INTO metadata VALUES (?,?)",meta.items())
            db.executemany("INSERT INTO score VALUES(?,?,?,?,?,?)",((*k,*r) for k,r in sorted(chosen.items())))
        require(db.execute("PRAGMA integrity_check").fetchall()==[('ok',)] and
                not db.execute("PRAGMA foreign_key_check").fetchone(),'Broken bundle')
        require(db.execute("SELECT count(*) FROM score").fetchone()[0]==len(chosen),'Lost grade')
        for tid,form,grade,mode,anchor,basis in db.execute("SELECT * FROM score"):
            require((grade,mode,anchor,basis)==chosen[tid,form],'Wrong grade or identity')
    stats=dict(**meta,now=len(chosen),china=len(cn),world_reused=len(chosen)-len(cn),
               deferred=Counter(rejected.values()),branches_checked=links,source_run=run,
               hashes={f.name:digest(f) for f in sorted(stage.iterdir())})
    (stage/'report.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2),encoding='utf-8')
    stage.rename(dest)
    print('OK',len(chosen),'cards from China',len(cn),'and earlier worldwide work',len(chosen)-len(cn),
          'links',links,'deferred',stats['deferred'])

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('run')
    p.add_argument('output')
    args=p.parse_args()
    main(args.run,args.output)
