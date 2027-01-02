"""Crosswalk the original queues to one resumable ID x form ledger, without reopening old batches."""
from world_zh import WORK, BASE, ROOT, A, B, C, CO, closing, sqlite3, digest, load, dump, require, records, Counter
from ingest import COL,CN,read
from pathlib import Path
import os, argparse

def uri(f):
    return f.resolve().as_uri()+'?mode=ro&immutable=1'
def metadata():
    return [CO/'ownership.tsv', CO/'READY.json',ROOT/'taxonomy-v4-cn/grade-ledger.tsv',
        ROOT/'taxonomy-v4-cn/cn-identities.tsv',WORK/'targets.tsv']+[
          p for d in (A,B,C) for p in (d/'progress.json', d/'release/batches.tsv',
              d/'release/candidates.tsv',d/'release/review.tsv',d/'release/resume.tsv')]+[
          d/'dispatch_ids.tsv' for d in (B,C)]
def sources():
    mapped={(r['part'],r['old_key']):r['taxon_id'] for r in read(ROOT/'taxonomy-v4-cn/grade-ledger.tsv')}
    a_ids={r['external']:r['taxon_id'] for r in read(ROOT/'taxonomy-v4-cn/cn-identities.tsv')}
    for code,d in [('A',A),('B',B),('C',C)]:
        received=set()
        stats=load(d/'progress.json')
        for state,tab in [('accepted','candidates'),('review','review')]:
            n=0
            for r in read(d/'release'/(tab+'.tsv')):
                n+=1
                rid=r['id']
                require((rid,r['identity']) not in received,'Old assignment repeated')
                received.add((rid,r['identity']))
                known=mapped.get((code,r['key'])) or (a_ids.get(rid) if code=='A' else None)
                yield (code,rid,r['identity'],r['batch'],r['i'],state,known or None)
            require(n==stats[state],'Previous summary drift '+code+' '+state)
        if code!='A':
            pending=0
            for q in read(d/'dispatch_ids.tsv'):
                if (q['taxonID'],'O') not in received:
                    pending+=1
                    yield (code,q['taxonID'],'O',q['batch'],None,'pending',None)
            require(pending==stats['pending'],'Dispatch/receipt mismatch')
        else:require(len(received)==stats['assigned'],'China batch set changed')

def build(package,name):
    destination=WORK/name
    require(not destination.exists(),'Choose a new ledger directory')
    stage=WORK/(name+f'-{os.getpid()}.building')
    stage.mkdir()
    cat=package/'catalogue/catalogue.sqlite'
    scores=package/'scores/scores.sqlite'
    c=load(cat.parent/'report.json')
    s=load(scores.parent/'report.json')
    require(c['snapshot']==s['version'] and c['sha256'][cat.name]==s['catalogue_sha256']==digest(cat) and
            s['hashes'][scores.name]==digest(scores),'Bad version pair')
    refs={p.relative_to(ROOT).as_posix():digest(p) for p in metadata()}
    require(refs['rarity-v1-coord/ownership.tsv']==load(CO/'READY.json')['ownership_sha256'],'Old ownership drift')
    require(digest(WORK/'targets.tsv')==load(WORK/'manifest.json')['targets'],'New scope changed')
    dbfile=stage/'progress.sqlite'
    with closing(sqlite3.connect(dbfile.as_uri(),uri=True))as db:
        for schema,f in [('c',cat),('g',scores)]:
            db.execute('ATTACH ? AS '+schema,(uri(f),))
        db.executescript("""
          PRAGMA journal_mode=DELETE;
          PRAGMA cache_size=-262144; PRAGMA c.cache_size=-393216; PRAGMA temp_store=MEMORY;
          CREATE TABLE history(part TEXT,source_id TEXT,identity TEXT,batch TEXT,position INTEGER,
            disposition TEXT,taxon_id TEXT,PRIMARY KEY(part,source_id,identity)) WITHOUT ROWID;
          CREATE TABLE wave(taxon_id TEXT,identity TEXT,packet TEXT,position INTEGER,kind TEXT,
            PRIMARY KEY(taxon_id,identity),UNIQUE(packet,position)) WITHOUT ROWID;
          CREATE TABLE ledger(taxon_id TEXT,identity TEXT,kingdom TEXT,rank TEXT,parent_id TEXT,canonical TEXT,
            stage TEXT,grade TEXT,basis TEXT,anchor TEXT,PRIMARY KEY(taxon_id,identity)) WITHOUT ROWID;
          CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)
        with db:
            db.executemany('INSERT INTO history VALUES (?,?,?,?,?,?,?)',sources())
            db.execute("""UPDATE history SET taxon_id=(SELECT a.taxon_id FROM c.alignment a WHERE a.source=?
              AND a.external=history.source_id) WHERE part IN ('B','C') AND taxon_id IS NULL""",(COL,))
            db.execute("CREATE INDEX history_bt ON history(taxon_id,identity)")
            db.executemany("INSERT INTO wave VALUES(?,?,?,?,?)",
                ((x['taxon_id'],x['identity'],x['packet'],x['i'],x['kind']) for x in records(WORK/'targets.tsv')))
            db.execute("""INSERT INTO ledger
              SELECT f.taxon_id,f.identity,t.kingdom,t.rank,t.parent_id,t.canonical,
                CASE WHEN s.grade IS NOT NULL THEN 'fixed'
                     WHEN t.state<>'candidate' THEN 'hold'
                     WHEN t.kingdom='Animalia' AND (t.canonical='Homo' OR t.canonical LIKE 'Homo %') THEN 'excluded'
                     WHEN w.packet IS NOT NULL THEN 'assigned-zh'
                     WHEN EXISTS (SELECT 1 FROM history h WHERE h.taxon_id=f.taxon_id AND h.identity=f.identity)
                     THEN 'reconcile-prior'
                     ELSE 'new' END,
                s.grade,s.method,s.anchor
              FROM c.form f JOIN c.taxon t ON f.taxon_id=t.taxon_id
                LEFT JOIN g.score s ON f.taxon_id=s.taxon_id AND f.identity=s.identity
                LEFT JOIN wave w ON f.taxon_id=w.taxon_id AND f.identity=w.identity
              ORDER BY f.taxon_id,f.identity""")
            db.execute('CREATE INDEX resume_by_group ON ledger(stage,kingdom,rank,parent_id)')
            db.execute("""CREATE VIEW next_unassigned AS SELECT * FROM ledger WHERE stage='new'""")
            db.execute("""CREATE VIEW earlier_work AS SELECT h.*, l.stage,l.grade FROM history h LEFT JOIN ledger l
                ON l.taxon_id=h.taxon_id AND l.identity=h.identity""")
            db.executemany('INSERT INTO meta VALUES(?,?)',[
                ('catalogue',s['version']),('grades',s['grade_version']),('scope',digest(WORK/'manifest.json')),
                ('catalogue_sha256',s['catalogue_sha256']),('scores_sha256',s['hashes'][scores.name])])
        counts=dict(db.execute('SELECT stage,count(*) FROM ledger GROUP BY stage'))
        prior=[dict(group=g,status=d,total=n,fixed=f)for g,d,n,f in db.execute("""SELECT part,disposition,count(*),
            sum(CASE WHEN stage='fixed' THEN 1 ELSE 0 END) FROM earlier_work GROUP BY 1,2""")]
        wave=[dict(kind=g,status=d,total=n)for g,d,n in db.execute("""SELECT kind,stage,count(*) FROM wave JOIN ledger
            USING(taxon_id,identity) GROUP BY 1,2""")]
        require(counts['fixed']==s['now'] and counts['excluded']==2 and
            sum(counts.values())==db.execute('SELECT count(*) FROM c.form').fetchone()[0],'Unbalanced ledger')
        require(sum(q['total'] for q in wave)==14228 and
              all(q['status']==('assigned-zh' if package==BASE else 'fixed') for q in wave),'Unbalanced wave')
        require(db.execute('PRAGMA main.integrity_check').fetchall()==[('ok',)],'Damaged queue')
    report=dict(package=package.name,version=s['version'],grade_version=s['grade_version'],counts=counts,previous=prior,
        wave=wave,source_files=refs,sha256=digest(dbfile))
    dump(stage/'report.json',report)
    stage.rename(destination)
    print(name,counts,prior,wave)

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('phase',choices=['before','after','release-1'])
    args=parser.parse_args()
    if args.phase=='before':build(BASE,'before')
    elif args.phase=='after':build(ROOT/'taxonomy-fixed-rc3','after')
    else:build(ROOT/'taxonomy-release-1','release-1')
