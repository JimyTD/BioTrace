"""Build a fork for historical collection gaps. Never write to a previous snapshot or to the application."""
from contextlib import closing
from collections import defaultdict,Counter
import csv,json,sqlite3,os,runpy
from pathlib import Path
from ingest import ROOT,load,require,digest,search_name
from backbone import birth
from prepare import copy_new
from branch_batch import write,RUBRIC
from project_alignment import records
from grades import GRADES

CFG=Path(__file__).with_name('collection-supplement.json')
PLAN=load(CFG)
SRC=PLAN['source']
BEFORE=ROOT/'taxonomy-v4-cn'
OLD=ROOT/'taxonomy-grades-cn-r2'/'app-9'
NEW=ROOT/'taxonomy-v5-collection'
STAGE=ROOT/'taxonomy-grades-collection-r1'
def find(db,name,kingdom=None,rank=None):
    matches=db.execute("""SELECT DISTINCT t.taxon_id FROM name_index i JOIN taxon t USING(taxon_id)
      WHERE i.lookup=? AND t.canonical=? AND t.state='candidate' AND (? IS NULL OR t.kingdom=?)
      AND (? IS NULL OR t.rank=?)""",(search_name(name),name,kingdom,kingdom,rank,rank)).fetchall()
    require(len(matches)==1,f'Expected one accepted target for {name}: {matches}')
    return matches[0][0]
def record(db,ref,tid,role):
    db.execute('INSERT INTO alignment VALUES(?,?,?,?)',(SRC,ref,tid,role))
def index(db,name,tid,role,ref):
    db.execute('INSERT INTO name_index VALUES(?,?,?,?,?,?)',(search_name(name),name,tid,role,SRC,ref))
def ancestors(db,tid):
    return db.execute("""WITH RECURSIVE p AS (SELECT * FROM taxon WHERE taxon_id=? UNION
    SELECT t.* FROM taxon t JOIN p ON p.parent_id=t.taxon_id)
    SELECT taxon_id,rank,canonical,kingdom,state FROM p WHERE rank NOT IN ('domain','realm') ORDER BY depth""",(tid,)).fetchall()
def prepare():
    require(not NEW.exists() and not STAGE.exists(),'Use fresh outputs')
    old=load(OLD/'report.json')
    base=load(BEFORE/'report.json')
    require(old['version']==base['snapshot']==PLAN['prior'] and old['catalogue_sha256']==digest(BEFORE/'catalogue.sqlite'),'Snapshot mismatch')
    require(old['hashes']['scores.sqlite']==digest(OLD/'scores.sqlite'),'Grade snapshot changed')
    tmp=NEW.with_name(NEW.name+'-'+str(os.getpid())+'.building')
    tmp.mkdir()
    path=tmp/'catalogue.sqlite'
    copy_new(BEFORE/path.name,path)
    with closing(sqlite3.connect(path.as_uri(),uri=True)) as db:
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('ATTACH ? AS prev',((OLD/'scores.sqlite').as_uri()+'?mode=ro&immutable=1',))
        db.execute("""CREATE TABLE identity_hint(lookup TEXT NOT NULL, common TEXT NOT NULL,
            taxon_id TEXT REFERENCES taxon,identity TEXT NOT NULL CHECK(identity='D'),
            PRIMARY KEY(lookup,common),FOREIGN KEY(taxon_id,identity) REFERENCES form(taxon_id,identity))""")
        with db:
            db.execute("UPDATE snapshot SET value=? WHERE name='version'",(PLAN['version'],))
            db.executemany("INSERT OR REPLACE INTO snapshot VALUES (?,?)",[
                ('previous',PLAN['prior']),('previous_sha256',old['catalogue_sha256']),('supplement_sha256',digest(CFG))])
            for n in PLAN['newNodes']:
                tid=birth(SRC,n['id'])
                parent=find(db,n['parent'],n['kingdom'],'genus')
                lineage=ancestors(db,parent)
                require(('family',n['family']) in [(x[1],x[2]) for x in lineage],'Parent family mismatch')
                require(not db.execute("SELECT 1 FROM name_index WHERE lookup=?",(search_name(n['name']),)).fetchone(),'Existing name')
                db.execute("INSERT INTO concept VALUES (?,?,?)",(tid,SRC,n['id']))
                db.execute("""INSERT INTO taxon(taxon_id,kingdom,rank,canonical,authority,parent_id,species_id,depth,state)
                    SELECT ?,?,?,?,?,taxon_id,?,depth+1,'candidate' FROM taxon WHERE taxon_id=?""",
                    (tid,n['kingdom'],n['rank'],n['name'],n['authority'],tid,parent))
                record(db,n['id'],tid,'project-extension')
                index(db,n['name'],tid,'scientific',n['id'])
                db.execute("INSERT INTO form VALUES (?,'O')",(tid,))
                db.execute("INSERT INTO encounter VALUES (?,'O','野生个体')",(tid,))
            for alias,canonical,why in PLAN['aliases']:
                tid=find(db,canonical,'Animalia','species')
                competing=db.execute("""SELECT DISTINCT t.taxon_id FROM name_index i JOIN taxon t USING(taxon_id)
                   WHERE i.lookup=? AND t.rank='species' AND t.kingdom='Animalia'""",(search_name(alias),)).fetchall()
                require(not competing or competing==[(tid,)],'Conflicting synonym '+alias)
                ref='alias/'+alias
                record(db,ref,tid,'project-alias')
                index(db,alias,tid,'alias',ref)
            for name,zh,ref in PLAN['retireLabel']:
                k=find(db,name,'Animalia','genus')
                for source,ext in db.execute("SELECT source,external FROM display_zh_name WHERE taxon_id=? AND label=? AND basis=?",(k,zh,ref)).fetchall():
                    db.execute('DELETE FROM display_zh_name WHERE taxon_id=? AND label=? AND basis=?',(k,zh,ref))
                    db.execute("DELETE FROM name_index WHERE taxon_id=? AND label=? AND role='vernacular' AND source=? AND external=?",(k,zh,source,ext))
            for kingdom,forms in PLAN['labels'].items():
                for identity,rows in forms.items():
                    for name,zh in rows.items():
                        tid=find(db,name,kingdom,'species' if ' ' in name else 'genus')
                        ref='/'.join(('zh',identity,kingdom,name))
                        record(db,ref,tid,'project-zh')
                        index(db,zh,tid,'vernacular',ref)
                        db.execute("INSERT INTO display_zh_name VALUES(?,?,?,?,?,?,?,?,?)",
                                   (tid,identity,zh,search_name(zh),SRC,ref,'project-curation',zh,-10))
            gaps={}; requested=[]
            for identity,names in PLAN['scoreTargets'].items():
                for name in names:
                    k=find(db,name)
                    requested.append((k,identity,name))
                    lineage=ancestors(db,k)
                    for i,(tid,rank,n,kingdom,state) in enumerate(lineage):
                        if state!='candidate':continue
                        if identity=='D':
                            db.execute("INSERT OR IGNORE INTO form VALUES(?,'D')",(tid,))
                            db.execute("INSERT OR IGNORE INTO encounter VALUES(?,'D','驯化群体')",(tid,))
                        if db.execute("SELECT 1 FROM prev.score WHERE taxon_id=? AND identity=?",(tid,identity)).fetchone():continue
                        label=db.execute('SELECT label FROM display_zh_name WHERE taxon_id=? AND identity=? ORDER BY priority,label LIMIT 1',(tid,identity)).fetchone()
                        gaps.setdefault((tid,identity),dict(rank=rank,name=n,zh=label[0] if label else '',
                          lineage=' > '.join(v[2] for v in lineage[:i]),members=set()))
                        if n!=name:gaps[tid,identity]['members'].add(name)
            for la,zh,n in PLAN['domestic']:
                tid=find(db,n,'Animalia','species')
                db.execute("INSERT INTO identity_hint VALUES(?,?,?,'D')",(search_name(la),zh,tid))
            # The source register and all previous IDs remain intact.
            require(not db.execute('PRAGMA foreign_key_check').fetchone(),'Broken references')
            require(db.execute("select count(*) from taxon").fetchone()[0]==base['registry']+len(PLAN['newNodes']),'Extra identity')
            require(db.execute("select value from snapshot where name='publication'").fetchone()==('draft',),'Not a preview')
    tmpstage=STAGE.with_name(STAGE.name+'-'+str(os.getpid())+'.building')
    tmpstage.mkdir()
    out=[]
    for pos,((tid,identity),v) in enumerate(sorted(gaps.items(),key=lambda x:(x[0][1],x[1]['lineage'],x[1]['name'])),1):
        out.append((pos,tid,identity,v['rank'],v['name'],v['zh'],v['lineage'],', '.join(sorted(v['members']))))
    write(tmpstage/'input.tsv','i taxon_id identity rank name zh lineage members',out,new=True)
    write(tmpstage/'scope.tsv','taxon_id identity name',requested,new=True)
    manifest=dict(snapshot=PLAN['version'],publication='draft',registry=base['registry']+len(PLAN['newNodes']),
        previous=old['catalogue_sha256'],config=digest(CFG),sha256={path.name:digest(path)})
    (tmp/'report.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    (tmpstage/'manifest.json').write_text(json.dumps(dict(count=len(out),input=digest(tmpstage/'input.tsv'),
        scope=digest(tmpstage/'scope.tsv'),catalogue=manifest['sha256'][path.name],prior=old['hashes']['scores.sqlite']),indent=2),encoding='utf8')
    tmp.rename(NEW);tmpstage.rename(STAGE)
    print('Unrated targets plus parents',len(out))
if __name__=='__main__':prepare()
