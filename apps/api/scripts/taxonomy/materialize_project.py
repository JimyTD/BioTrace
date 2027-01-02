"""Create an independent, unreleased classification snapshot and rebuild all lookup indexes."""
from contextlib import closing
from dataclasses import astuple
import json
import os
import sqlite3
import shutil

from align import ALIGNED, names
from backbone import BASE, birth, connect_source, metadata
from display_zh import build as display_names
from ingest import CN, OUT, ROOT, digest, load, require
from project_alignment import make_plan, PREV

def install(db,plan):
    # The base contains original COL IDs and previous explicit extensions.
    # No existing concept is replaced and unresolved rows retain the original
    # source disposition for compatibility with the old grade/review gates.
    db.execute("""CREATE TABLE project_choice(
                    external TEXT PRIMARY KEY, previous TEXT NOT NULL, rule TEXT NOT NULL,
                    taxon_id TEXT REFERENCES taxon, review TEXT NOT NULL) WITHOUT ROWID""")
    issued={tid:key for key,(tid,_,_) in plan.actions.items() if tid in plan.new and birth(CN,key)==tid}
    require(set(issued)==set(plan.new),'Orphaned new identity')
    db.executemany("INSERT INTO concept VALUES(?,?,?)",((tid,CN,issued[tid]) for tid in sorted(issued)))
    db.executemany("""INSERT INTO taxon(taxon_id,canonical,rank,kingdom,authority,parent_id,species_id,depth,state)
                   VALUES(?,?,?,?,?,?,?,?,?)""",(astuple(t) for t in sorted(plan.new.values(),key=lambda x:(x.depth,x.tid))))
    db.executemany("INSERT INTO project_choice VALUES(?,?,?,?,?)",
        ((k,plan.local[k].original,rule,tid or None,note) for k,(tid,rule,note) in sorted(plan.actions.items())))
    current=dict(db.execute("SELECT external,taxon_id FROM alignment WHERE source=?",(CN,)))
    require(all(plan.matches.get(k)==t for k,t in current.items()),'Pinned decision moved')
    def aligned():
        for k,r in sorted(plan.local.items()):
            if k in current:continue
            tid=plan.matches.get(k)
            method=plan.actions[k][1] if tid and k in plan.actions else r.original
            yield CN,k,tid,method
    db.executemany("INSERT INTO alignment VALUES(?,?,?,?)",aligned())
    db.execute("""INSERT INTO alternative SELECT alt.* FROM prev.alternative alt
        JOIN alignment a USING(source,external) LEFT JOIN project_choice p ON p.external=a.external
        WHERE alt.source=? AND p.taxon_id IS NULL""",(CN,))
    # Record the entire candidate set for adjudicated names outside the active
    # index. Actual homonyms in the original global index remain discoverable.
    db.execute("""CREATE TABLE reviewed_option AS SELECT alt.* FROM prev.alternative alt
        JOIN project_choice p USING(external) WHERE alt.source=? AND p.taxon_id IS NOT NULL""",(CN,))
    require(not db.execute("""SELECT 1 FROM prev.alignment p JOIN alignment a USING(source,external)
           WHERE p.source=? AND p.taxon_id IS NOT NULL AND a.taxon_id IS NOT p.taxon_id LIMIT 1""",(CN,)).fetchone(),
           'Previously linked ID changed')
    db.execute("INSERT INTO snapshot VALUES ('project_choices_sha256',?)",(digest(OUT/'r3.json'),))
    db.commit()
    print('Added stable regional identities:',len(issued),flush=True)
    names(db)
    print('Rebuilt scientific names and aliases',flush=True)
    stats=display_names(db)
    db.commit()
    print('Chinese display names:',stats,flush=True)
    return stats

def main():
    require(not ALIGNED.exists() and not (OUT/'catalogue.sqlite').exists(),'Use a new draft')
    old=load(OUT/'r3.json') if (OUT/'r3.json').exists() else None
    plan=make_plan()
    report=load(OUT/'r3.json')
    if old and not old['partial']:require(old==report,'Review decisions changed between builds')
    require(not report['partial'],'Incomplete choice files')
    for name,value in report['sha256'].items():require(digest(ROOT/name)==value,'Input changed '+name)
    stage=OUT/f'project-{os.getpid()}.building'
    require(not stage.exists(),'Unfinished build')
    shutil.copyfile(BASE,stage)
    with closing(sqlite3.connect(stage.as_uri(),uri=True)) as db:
        connect_source(db)
        db.execute('ATTACH ? AS prev',((PREV/'catalogue.sqlite').as_uri()+'?mode=ro&immutable=1',))
        m=metadata(db)
        require(m['previous']==load(PREV/'report.json')['snapshot'] and m['publication']=='draft'
                and m['previous_sha256']==load(PREV/'report.json')['sha256']['catalogue.sqlite']
                and m['inputs']==db.execute("SELECT value FROM src.metadata WHERE key='inputs'").fetchone()[0],
                'Mismatched snapshot')
        db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON; PRAGMA cache_size=-2097152;")
        stats=install(db,plan)
        require(not db.execute('PRAGMA foreign_key_check').fetchone(),'Invalid references')
    (OUT/'display-zh.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2),encoding='utf-8')
    stage.rename(ALIGNED)

if __name__=='__main__':main()
