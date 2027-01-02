"""Resolve the reviewed parent conflict using the local NCBI archive, keeping the original fork."""
from contextlib import closing
from pathlib import Path
import json, os, sqlite3, zipfile
from backbone import birth
from ingest import ROOT, require, digest, load, search_name
from prepare import copy_new
from collection_supplement import CFG, PLAN, NEW, STAGE, OLD, find, ancestors

PATCH = Path(__file__).with_name('collection-lineage.json')
LINE = load(PATCH)
FINAL = ROOT/'taxonomy-v5-collection-r3'

def evidence():
    path = ROOT/'taxonomy-sources-r1/crosscheck/taxdmp.zip'
    require(digest(path) == LINE['sha256'], 'Unexpected taxonomy archive')
    ids = {k.encode() for k, *_ in LINE['chain']}
    def parts(z, table):
        for row in z.open(table+'.dmp'):
            if row.split(b'\t',1)[0] in ids:
                yield row.decode().split('\t|\t')
    with zipfile.ZipFile(path) as z:
        names = {r[0]:r[1] for r in parts(z,'names') if 'scientific name' in r[-1]}
        parents = {r[0]:r[1:3] for r in parts(z,'nodes')}
    for i,(k,rank,name,_) in enumerate(LINE['chain']):
        require(names[k]==name and parents[k][1]==rank,'Wrong NCBI concept')
        if i: require(parents[k][0]==LINE['chain'][i-1][0], 'Broken NCBI link')

def apply(db):
    first, *between, last = LINE['chain']
    src = LINE['source']
    parent = find(db,first[2],'Animalia',first[1])
    genus = find(db,last[2],'Animalia',last[1])
    old = find(db,LINE['formerFamily'],'Animalia','family')
    before = ancestors(db,genus)
    require(before[-2][0]==old and before[:-2]==ancestors(db,parent)[:-1], 'Unexpected old parent')
    db.execute("""CREATE TABLE former_parent(branch TEXT REFERENCES taxon, rank TEXT, lookup TEXT,
        source TEXT NOT NULL, PRIMARY KEY(branch, rank, lookup)) WITHOUT ROWID""")
    db.execute('INSERT INTO former_parent VALUES (?,?,?,?)',(genus,'family',search_name(LINE['formerFamily']),src))
    for k,rank,name,zh in between:
        tid = birth(src,k)
        require(not db.execute('SELECT 1 FROM name_index WHERE lookup=?',(search_name(name),)).fetchone(),'Existing rank')
        db.execute('INSERT INTO concept VALUES (?,?,?)',(tid,src,k))
        db.execute("""INSERT INTO taxon SELECT ?,kingdom,?,?,'',taxon_id,NULL,depth+1,'candidate'
                      FROM taxon WHERE taxon_id=?""",(tid,rank,name,parent))
        db.execute("INSERT INTO alignment VALUES(?,?,?,'project-extension')",(src,k,tid))
        db.execute("INSERT INTO form VALUES (?,'O')",(tid,))
        db.execute("INSERT INTO encounter VALUES (?,'O','野生个体')",(tid,))
        for role,label in [('scientific',name),('vernacular',zh)]:
            db.execute('INSERT INTO name_index VALUES(?,?,?,?,?,?)',(search_name(label),label,tid,role,src,k))
        db.execute("INSERT INTO display_zh_name VALUES(?,'O',?,?,?,?,'project-curation',?,-10)",
                   (tid,zh,search_name(zh),src,k,zh))
        parent = tid
    db.execute('UPDATE taxon SET parent_id=? WHERE taxon_id=?',(parent,genus))
    db.execute("""WITH RECURSIVE sub(id) AS (SELECT ? UNION SELECT taxon_id FROM taxon JOIN sub ON parent_id=id)
        UPDATE taxon SET depth=depth+? WHERE taxon_id IN (SELECT id FROM sub)""",(genus,len(between)))
    moved = db.execute('SELECT changes()').fetchone()[0]
    require([a[2] for a in ancestors(db,genus)[-len(LINE['chain']):]]==[a[2] for a in LINE['chain']], 'Bad final lineage')
    db.executemany('INSERT OR REPLACE INTO snapshot VALUES(?,?)',[
        ('version',LINE['version']),('previous',PLAN['version']),('previous_sha256',load(STAGE/'manifest.json')['catalogue']),
        ('lineage_sha256',digest(PATCH))])
    return moved

def restore_forms(db):
    # Draft 4 graded a few intermediate domestic ancestors but never materialized
    # their form. Require a real domestic descendant as well as a reviewed score.
    confirmed=set()
    for (tid,) in db.execute("SELECT taxon_id FROM form WHERE identity='D'"):
        confirmed.update(v[0] for v in ancestors(db,tid)[:-1] if v[4]=='candidate' and v[3]=='Animalia')
    gaps=db.execute("""SELECT p.taxon_id,p.identity,t.canonical,t.rank FROM prev.score p
        JOIN taxon t USING(taxon_id) LEFT JOIN form f USING(taxon_id,identity)
        WHERE f.taxon_id IS NULL ORDER BY p.taxon_id""").fetchall()
    for tid,identity,_,rank in gaps:
        require(identity=='D' and tid in confirmed and rank not in ('species','subspecies'),'Missing direct identity')
        db.execute("INSERT INTO form VALUES(?,'D')",(tid,))
        db.execute("INSERT INTO encounter VALUES(?,'D','驯化群体')",(tid,))
    return gaps

def main():
    require(not FINAL.exists(),'Use a separate output')
    before = load(NEW/'report.json')
    require(before['publication']=='draft' and before['config']==digest(CFG) and before['snapshot']==PLAN['version']
            and before['sha256']['catalogue.sqlite']==digest(NEW/'catalogue.sqlite')==load(STAGE/'manifest.json')['catalogue'],
            'Not the frozen supplement')
    evidence()
    require(digest(OLD/'scores.sqlite')==load(STAGE/'manifest.json')['prior'],'Changed grade snapshot')
    temp=FINAL.with_name(FINAL.name+f'-{os.getpid()}.building')
    temp.mkdir()
    path=temp/'catalogue.sqlite'
    copy_new(NEW/path.name,path)
    with closing(sqlite3.connect(path.as_uri(),uri=True)) as db:
        db.execute('ATTACH ? AS prev',((OLD/'scores.sqlite').as_uri()+'?mode=ro&immutable=1',))
        db.execute('PRAGMA cache_size=-524288')
        db.execute('PRAGMA foreign_keys=ON')
        with db:
            moved=apply(db)
            restored=restore_forms(db)
            require(not db.execute('PRAGMA main.foreign_key_check').fetchone(),'Broken references')
            size=db.execute('SELECT count(*) FROM taxon').fetchone()[0]
            require(size==before['registry']+len(LINE['chain'])-2,'Node mismatch')
            require(not db.execute("""SELECT 1 FROM taxon t JOIN taxon p ON t.parent_id=p.taxon_id
                WHERE t.depth<>p.depth+1 LIMIT 1""").fetchone(),'Invalid depths')
    report=dict(snapshot=LINE['version'],publication='draft',previous=before['sha256'][path.name],
                registry=size,moved=moved,restored=restored,config=digest(PATCH),sha256={path.name:digest(path)})
    (temp/'report.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    temp.rename(FINAL)
    print('Verified lineage and retained IDs',moved,'nodes in branch, registry',size)

if __name__=='__main__': main()
