"""Publish a separate, draft-only local score snapshot. No history or historical grades as inputs."""
from collections import Counter
from contextlib import closing
import json, os, sqlite3
from branch_batch import key, write, records
from branch_grades import parse, allowed, fallback, read_packet
from grade_bundle import merge
from ingest import load, require, digest
from collection_supplement import STAGE, NEW, OLD, PLAN, ancestors, find
from collection_lineage import FINAL, PATCH, LINE
from prepare import copy_new

DEST = STAGE/'app-10'

def inputs():
    original=load(OLD/'report.json')
    manifest=load(STAGE/'manifest.json')
    base=load(NEW/'report.json')
    ref=load(FINAL/'report.json')
    require(ref['publication']=='draft' and ref['snapshot']==LINE['version'] and
            ref['config']==digest(PATCH) and digest(FINAL/'catalogue.sqlite')==ref['sha256']['catalogue.sqlite'],
            'Revised catalogue changed')
    require(manifest['catalogue']==base['sha256']['catalogue.sqlite']==ref['previous'] and
            original['status']=='draft-only' and original['catalogue_sha256']==base['previous'] and
            original['version']==PLAN['prior'] and
            manifest['prior']==original['hashes']['scores.sqlite']==digest(OLD/'scores.sqlite'),
            'Source mismatch')
    require(manifest['scope']==digest(STAGE/'scope.tsv'),'Scope changed')
    source={key(r):r for r in records(STAGE/'input.tsv')}
    packet=read_packet(STAGE,source,dict(sha256=manifest['input'],count=manifest['count']))
    require(len(source)==len(packet)==manifest['count'],'Unexpected review count')
    return ref, original, source, packet

def additions(db, source, packet):
    targets=set()
    for r in records(STAGE/'scope.tsv'):
        path=ancestors(db,r['taxon_id'])
        require(path[-1][2]==r['name'],'Target mismatch')
        for tid,_,_,_,state in path:
            if state=='candidate':
                targets.add((tid,r['identity']))
    previous={k for k in targets if db.execute('SELECT 1 FROM prev.score WHERE taxon_id=? AND identity=?',k).fetchone()}
    gaps=targets-previous
    removed=set(packet)-gaps
    require(len(removed)==1 and all(source[k]['name']==LINE['formerFamily'] and
            packet[k]['kind']=='review' for k in removed),'Cannot drop a target')
    for _,rank,name,zh in LINE['chain'][1:-1]:
        k=find(db,name,'Animalia',rank),'O'
        require(k in gaps and k not in packet,'Wrong revised scope')
        packet[k]=parse(LINE['reviews'][name])
        source[k]=dict(name=name,rank=rank,zh=zh)
    require(gaps==packet.keys()-removed,'Uncovered identity')
    result={}
    for k in sorted(gaps,key=lambda k:packet[k]['i']):
        tid,form=k
        a=packet[k]
        r=source[k]
        path=ancestors(db,tid)
        require(path[-1][1:3]==(r['rank'],r['name']) and
                db.execute('SELECT 1 FROM form WHERE taxon_id=? AND identity=?',k).fetchone(),'Form mismatch')
        anchor=None
        if a['kind']=='ordinary':
            grade=a['final']
            require(grade in allowed(a['base'],a['appeal']),'Outside the reviewed range')
        else:
            require(a['kind']=='obscure','Unresolved packet')
            for uid,*_ in reversed(path[:-1]):
                p=(uid,form)
                v=result.get(p) or db.execute('SELECT grade,mode FROM prev.score WHERE taxon_id=? AND identity=?',p).fetchone()
                require(v,'Incomplete obscure path')
                if v[1]=='ordinary':
                    anchor=uid
                    grade=fallback(v[0])
                    break
            require(anchor,'Missing ordinary anchor')
        result[k]=(grade,a['kind'],anchor,'collection-'+a['kind'])
    return result

def verify(db, original, added):
    incompatible=db.execute("""SELECT p.taxon_id FROM prev.score p LEFT JOIN form f USING(taxon_id,identity)
        LEFT JOIN grade_candidate g USING(taxon_id,identity)
        WHERE f.taxon_id IS NULL OR (g.grade<>p.grade AND p.method NOT IN
        ('ancestor-revision','reanchored-revision')) LIMIT 1""").fetchone()
    require(not incompatible,f'Invalid form or score {incompatible}')
    all_rows={(tid,form):dict(grade=g,kind=m,anchor=a,method=b)
              for tid,form,g,m,a,b in db.execute('SELECT * FROM prev.score')}
    require(len(all_rows)==original['now'] and not all_rows.keys()&added.keys(),'Duplicate or lost ID')
    for k,(grade,kind,anchor,method) in added.items():
        g=db.execute('SELECT grade FROM grade_candidate WHERE taxon_id=? AND identity=?',k).fetchone()
        require(not g or not g[0] or g[0]==grade,'Conflicting old candidate')
        all_rows[k]=dict(grade=grade,kind=kind,anchor=anchor,method=method)
    # Recheck every comparable identity pair and every obscure anchor, including earlier work.
    chosen, rejected, links=merge(db,all_rows,all_rows.keys(),{}, {})
    require(not rejected and chosen.keys()==all_rows.keys(),'Invalid merged scores')
    return chosen, links

def main():
    require(not DEST.exists(),'Use a fresh score package')
    ref,original,source,packet=inputs()
    with closing(sqlite3.connect((FINAL/'catalogue.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute('ATTACH ? AS prev',((OLD/'scores.sqlite').as_uri()+'?mode=ro&immutable=1',))
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA cache_size=-524288')
        added=additions(db,source,packet)
        chosen,links=verify(db,original,added)
    tmp=DEST.with_name(DEST.name+f'-{os.getpid()}.building')
    tmp.mkdir()
    write(tmp/'fixed.tsv','taxon_id identity grade kind anchor method',((*k,*v) for k,v in sorted(chosen.items())))
    write(tmp/'supplement.tsv','taxon_id identity rank name grade kind anchor method confidence facts base appeal note',
          ((*k,source[k]['rank'],source[k]['name'],*v,*(packet[k][c] for c in ('confidence','facts','base','appeal','note')))
           for k,v in added.items()))
    provenance=dict(scope=digest(STAGE/'manifest.json'),answers=digest(STAGE/'answers.txt'),lineage=digest(PATCH),
                    prior=original['hashes']['scores.sqlite'],catalogue=ref['sha256']['catalogue.sqlite'])
    (tmp/'inputs.json').write_text(json.dumps(provenance,indent=2),encoding='utf8')
    meta=dict(status='draft-only',version=ref['snapshot'],grade_version='bt-1.0-collection-'+digest(tmp/'fixed.tsv')[:24],
              input_sha256=digest(tmp/'inputs.json'),catalogue_sha256=provenance['catalogue'])
    path=tmp/'scores.sqlite'
    copy_new(OLD/path.name,path)
    with closing(sqlite3.connect(path.as_uri(),uri=True)) as db:
        db.execute('PRAGMA foreign_keys=ON')
        with db:
            db.executemany("INSERT OR REPLACE INTO metadata VALUES (?,?)",meta.items())
            db.executemany("INSERT INTO score VALUES (?,?,?,?,?,?)",((*k,*v) for k,v in added.items()))
        require(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)] and
                not db.execute('PRAGMA foreign_key_check').fetchone(),'Broken score database')
        require(db.execute('SELECT count(*) FROM score').fetchone()[0]==len(chosen) and
                all((g,m,a,b)==chosen[t,f] for t,f,g,m,a,b in db.execute('SELECT * FROM score')),'Grade changed')
    report=dict(**meta,now=len(chosen),previous=original['now'],added=Counter(v[1] for v in added.values()),
                branches_checked=links,hashes={f.name:digest(f) for f in sorted(tmp.iterdir())})
    (tmp/'report.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    tmp.rename(DEST)
    print('OK',len(chosen),report['added'],links,'comparisons')

if __name__=='__main__':main()
