"""Construct a private draft hierarchy. Source assertions are never edited."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys

from ingest import COL, CN, OUT, SOURCES, digest, load, require, scratch, search_name

HERE = Path(__file__).resolve().parent
DECISIONS = HERE / "decisions.json"
SCHEMA = HERE / "schema.sql"
BASE = OUT / "backbone.sqlite"


def birth(source, record):
    """Opaque, reproducible first issue. A rename never consults the text of a name."""
    return 'bt_' + hashlib.blake2b((source+'\0'+record).encode(), digest_size=12).hexdigest()


def connect_source(db):
    db.execute("ATTACH ? AS src", (SOURCES.as_uri()+"?mode=ro&immutable=1",))
    db.execute("PRAGMA src.cache_size=-262144")


def metadata(db):
    return dict(db.execute("SELECT name,value FROM snapshot"))


def ancestry(nodes):
    # Values are (parent, rank, id). Parents may occur after children.
    found = {}
    for start in nodes:
        todo, seen = [], set()
        i = start
        while i and i not in found:
            require(i not in seen, f"Cycle at {i}")
            require(i in nodes, f"Missing parent {i}")
            seen.add(i)
            todo.append(i)
            i = nodes[i][0]
        depth, species = found[i] if i else (-1, None)
        while todo:
            i = todo.pop()
            depth += 1
            if nodes[i][1] == "species":
                species = nodes[i][2]
            found[i] = depth, species
    return found


def create(db, config, previous=None):
    db.executescript(SCHEMA.read_text(encoding="utf8"))
    db.execute("PRAGMA cache_size=-2097152")
    if previous:
        db.execute("ATTACH ? AS prev", (previous.resolve().as_uri()+"?mode=ro&immutable=1",))
        db.execute("INSERT INTO concept SELECT * FROM prev.concept")
        db.execute("INSERT INTO lineage_change SELECT * FROM prev.lineage_change")
    db.executemany("INSERT INTO snapshot VALUES (?,?)", [
        ("version", config["version"]), ("publication", "draft"), ("schema", digest(SCHEMA)),
        ("decisions", digest(DECISIONS)), ("inputs", db.execute("SELECT value FROM src.metadata WHERE key='inputs'").fetchone()[0])])
    # Changes of external ID must cite a recorded decision, never inferred from spelling.
    carry = {}
    for b in config["bindings"]:
        require(previous is not None and b['evidence'].strip(), "Binding needs previous registry and evidence")
        require(db.execute('SELECT 1 FROM concept WHERE taxon_id=?',(b['taxon_id'],)).fetchone(),
                "Unknown prior concept")
        key = (b['source'],b['external'])
        require(key not in carry, "Repeated mapping decision")
        carry[key] = b['taxon_id']
    if previous:
        for s, k, uid in db.execute("""SELECT source,external,taxon_id FROM prev.alignment
              WHERE reason IN ('backbone','extension')"""):
            if (s,k) not in carry:
                carry[s,k] = uid
    def uid(source, external):
        value=carry.get((source,external))
        return value if value else birth(source,external)

    nodes = {}
    for i,p,r in db.execute("SELECT id,parent,rank FROM src.world"):
        nodes[i] = (p,sys.intern(r),uid(COL,i))
    family = ancestry(nodes)
    print("Parents verified:",len(nodes),flush=True)
    insert = "INSERT INTO taxon VALUES (?,?,?,?,?,?,?,?,?)"
    def issue(s,external,id_):
        return (id_,s,external)
    if previous:
        create_sql="INSERT INTO concept SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM concept WHERE taxon_id=?)"
        db.executemany(create_sql, ((*issue(COL,i,v[2]),v[2]) for i,v in nodes.items()))
    else:
        db.executemany("INSERT INTO concept VALUES (?,?,?)",
                       (issue(COL,i,v[2]) for i,v in nodes.items()))

    def world():
        sql = """SELECT w.id,w.kingdom,w.rank,w.reason,u.name,u.author,u.status,u.parent
                   FROM src.world w JOIN src.usage u ON u.external=w.id AND u.source=?"""
        for i,k,r,reason,n,a,status,p in db.execute(sql,(COL,)):
            pp,rank,id_ = nodes[i]
            require(pp==p and rank==r, f"Source drift {i}")
            state = ("extinct" if reason=="extinct" else
                     "provisional" if status!="accepted" else
                     "unplaced" if not k else "candidate")
            depth,species = family[i]
            yield (id_,k,r,n,a,nodes[p][2] if p else None,species,depth,state)
    db.execute("PRAGMA defer_foreign_keys=ON")
    db.executemany(insert,world())
    require(db.execute('SELECT count(*) FROM taxon').fetchone()[0]==len(nodes), "Lost global nodes")
    db.executemany("INSERT INTO alignment VALUES (?,?,?,'backbone')",
                   ((COL,i,v[2]) for i,v in nodes.items()))
    print("Global backbone registered",flush=True)
    for x in config["extensions"]:
        src,ext,p = x["source"],x["external"],x["parent"]
        n,r,k,a,par = db.execute("""SELECT name,rank,kingdom,author,parent FROM src.usage
              WHERE source=? AND external=? AND status='accepted'""",(src,ext)).fetchone()
        require((n,r,k)==(x['name'],x['rank'],x['kingdom']) and x['note'].strip(),"Extension evidence")
        parent_id = nodes[p][2]
        require(db.execute('SELECT canonical,kingdom FROM taxon WHERE taxon_id=?',(parent_id,)).fetchone()
                == (x['parent_name'],k),"Invalid extension parent")
        require(db.execute("SELECT name FROM src.usage WHERE source=? AND external=?",(src,par)).fetchone()
                == (x['parent_name'],),"Mismatched external parent")
        require(not db.execute("SELECT 1 FROM src.usage WHERE source=? AND lookup=? AND status='accepted'",
                               (COL,search_name(n))).fetchone(),"Existing accepted name cannot be reissued")
        v=uid(src,ext)
        if not db.execute("SELECT 1 FROM concept WHERE taxon_id=?",(v,)).fetchone():
            db.execute("INSERT INTO concept VALUES (?,?,?)",issue(src,ext,v))
        db.execute(insert,(v,k,r,n,a,parent_id,v if r=='species' else family[p][1],family[p][0]+1,'candidate'))
        db.execute("INSERT INTO alignment VALUES (?,?,?,'extension')",(src,ext,v))
        for alias in x['also']:
            require(db.execute("SELECT name,target,status FROM src.usage WHERE source=? AND external=?",
                               (COL,alias)).fetchone()==(n,p,"synonym"),"Inconsistent project exception")
            db.execute("INSERT INTO alignment VALUES (?,?,?,'exception')",(COL,alias,v))
    for ch in config['changes']:
        db.execute("INSERT INTO lineage_change VALUES (?,?,?,?)",
                   (ch['previous_id'],ch['next_id'],ch['event'],ch['evidence']))
    del nodes, family
    db.execute("CREATE INDEX children ON taxon(parent_id,rank)")
    db.execute("CREATE INDEX by_species ON taxon(species_id)")
    db.commit()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--previous', type=Path, help='Read an older snapshot to retain existing concept IDs')
    args=parser.parse_args()
    cfg=load(DECISIONS)
    require(not BASE.exists(),'Backbone exists. Keep the sealed snapshot; use a new output for a new version.')
    tmp=OUT/f"backbone.{os.getpid()}.building"
    db=scratch(tmp)
    try:
        connect_source(db)
        # Bulk load in an isolated file, including children appearing before their parents.
        db.execute('PRAGMA foreign_keys=OFF')
        create(db,cfg,args.previous)
        db.execute('PRAGMA foreign_keys=ON')
        require(not db.execute('PRAGMA foreign_key_check').fetchone(),'Broken hierarchy')
    finally:
        db.close()
    tmp.rename(BASE)
    print("Backbone ready")


if __name__=="__main__":main()
