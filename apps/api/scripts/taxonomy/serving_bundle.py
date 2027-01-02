"""Package the verified inputs for a local dress rehearsal. This command has no release switch."""
from contextlib import closing
import json, os, sqlite3
from ingest import ROOT, load, require, digest
from branch_batch import records, key
from prepare import copy_new
from collection_lineage import FINAL
from collection_scores import DEST
from collection_supplement import BEFORE, OLD

OUTPUT=ROOT/'taxonomy-fixed-rc1'

def check_scope(db):
    cn=load(BEFORE/'coverage.json')
    run=OLD.parent/'run-9'
    info=load(run/'report.json')
    require(digest(BEFORE/'china-targets.tsv')==cn['hashes']['china-targets.tsv'] and
            digest(run/'remaining.tsv')==info['hashes']['remaining.tsv'],'Scope changed')
    targets={key(r) for r in records(BEFORE/'china-targets.tsv')}
    remaining={key(r) for r in records(run/'remaining.tsv')}
    actual=set(db.execute('SELECT taxon_id,identity FROM fixed.score'))
    require(targets-actual==remaining and len(targets)==info['scope'],'Unexpected change to the China scope')
    require(not db.execute("""SELECT 1 FROM fixed.score s LEFT JOIN form f USING(taxon_id,identity)
      LEFT JOIN taxon t USING(taxon_id) WHERE f.taxon_id IS NULL OR t.state IS NOT 'candidate' LIMIT 1""").fetchone(),
      'Ineligible fixed identity')
    require(not db.execute("""SELECT 1 FROM taxon t LEFT JOIN taxon p ON t.parent_id=p.taxon_id
      WHERE t.parent_id IS NOT NULL AND (p.taxon_id IS NULL OR t.depth<>p.depth+1) LIMIT 1""").fetchone(),
      'Orphan or cycle')
    return dict(china_targets=len(targets),china_available=len(targets)-len(remaining),china_exceptions=len(remaining),
                unlinked_sources=cn['unlinked'],exception_sha256=info['hashes']['remaining.tsv'])

def main():
    require(not OUTPUT.exists(),'Use a new output directory')
    cat,grades=load(FINAL/'report.json'),load(DEST/'report.json')
    require(cat['snapshot']==grades['version'] and cat['publication']=='draft' and grades['status']=='draft-only' and
            cat['sha256']['catalogue.sqlite']==grades['catalogue_sha256']==digest(FINAL/'catalogue.sqlite') and
            grades['hashes']['scores.sqlite']==digest(DEST/'scores.sqlite'),'Inputs not pinned')
    temp=OUTPUT.with_name(OUTPUT.name+f'-{os.getpid()}.building')
    a,b=temp/'catalogue',temp/'scores'
    a.mkdir(parents=True)
    b.mkdir()
    path,score=a/'catalogue.sqlite',b/'scores.sqlite'
    copy_new(FINAL/path.name,path)
    copy_new(DEST/score.name,score)
    with closing(sqlite3.connect(path.as_uri(),uri=True)) as db:
        db.execute('PRAGMA cache_size=-524288')
        db.execute('PRAGMA secure_delete=ON')
        db.execute('ATTACH ? AS fixed',(score.as_uri()+'?mode=ro&immutable=1',))
        scope=check_scope(db)
        require(db.execute('SELECT count(*) FROM fixed.score').fetchone()[0]==grades['now'],'Wrong grade count')
        gates=dict(db.execute('SELECT * FROM gate'))
        require(gates,'Missing input checks')
        db.executescript("""BEGIN;
            DROP VIEW eligible_missing;
            DROP TABLE grade_import;
            DROP TABLE grade_order;
            DROP TABLE grade_candidate;
            INSERT INTO snapshot VALUES ('runtime','fixed-only');
            COMMIT;""")
        require(not db.execute("SELECT 1 FROM sqlite_master WHERE name LIKE 'grade_%'").fetchone(),'Embedded grades')
        require(not db.execute('PRAGMA main.foreign_key_check').fetchone(),'Broken lineage')
        require(db.execute('PRAGMA main.integrity_check').fetchall()==[('ok',)],'Bad catalogue')
    cat_hash=digest(path)
    with closing(sqlite3.connect(score.as_uri(),uri=True)) as db:
        with db:
            require(db.execute("UPDATE metadata SET value=? WHERE name='catalogue_sha256' AND value=?",
                (cat_hash,grades['catalogue_sha256'])).rowcount==1,'Grade provenance mismatch')
        require(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)] and
                not db.execute('PRAGMA foreign_key_check').fetchone(),'Bad fixed scores')
    base=dict(snapshot=cat['snapshot'],publication='draft',runtime='fixed-only',registry=cat['registry'],
              sha256={path.name:cat_hash},parent=grades['catalogue_sha256'])
    release={k:grades[k] for k in ('version','status','grade_version','input_sha256','now','branches_checked')}
    release.update(catalogue_sha256=cat_hash,hashes={score.name:digest(score)},parent=grades['hashes'][score.name])
    for file,report in [(a/'report.json',base),(b/'report.json',release),(temp/'scope.json',
        dict(**scope,source_checks=gates,publication='draft',catalogue_sha256=cat_hash,scores_sha256=digest(score)))]:
        file.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
    temp.rename(OUTPUT)
    print('OK fixed-only local artefacts',grades['now'],scope)

if __name__=='__main__': main()
