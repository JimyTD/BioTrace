"""Read back the fixed-mode release and the continuation ledger. Optionally archive the runtime files."""
import argparse, json, os, sqlite3, hashlib
from contextlib import closing
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from package_release import OUT,RC,WORK,GATES,EDITION,NOTICE,load,checked,digest,require,records,uri

def validate_release():
    catalogue=load(OUT/'catalogue/report.json')
    scores=load(OUT/'scores/report.json')
    acceptance=load(OUT/'acceptance.json')
    current=WORK/'release-1'
    progress=load(current/'report.json')
    prior=WORK/'after'
    require(catalogue['publication']==scores['status']=='released' and catalogue['snapshot']==scores['version']
            ==progress['version']==acceptance['edition']==EDITION and
            progress['grade_version']==scores['grade_version'],'Inconsistent release metadata')
    require(checked(OUT/'acceptance.json',catalogue['release_audit'])==scores['input_sha256'],'Review stamp mismatch')
    require(checked(OUT/'catalogue/catalogue.sqlite',catalogue['sha256']['catalogue.sqlite'])==
            scores['catalogue_sha256'],'Wrong catalogue')
    checked(OUT/'scores/scores.sqlite',scores['hashes']['scores.sqlite'])
    checked(OUT/'additional-parents.tsv',acceptance['supplement'])
    checked(OUT/'inactive-paths.tsv',acceptance['holds'])
    checked(NOTICE,acceptance['inputs']['attribution'])
    checked(current/'progress.sqlite',progress['sha256'])
    checked(prior/'progress.sqlite',acceptance['inputs']['ledger'])
    checked(RC/'scores/scores.sqlite',acceptance['inputs']['scores'])
    with closing(sqlite3.connect(uri(OUT/'catalogue/catalogue.sqlite'),uri=True)) as db:
        for schema,path in [('fixed',OUT/'scores/scores.sqlite'),('rc',RC/'scores/scores.sqlite'),
                            ('q',current/'progress.sqlite'),('prev',prior/'progress.sqlite')]:
            db.execute('ATTACH ? AS '+schema,(uri(path),))
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA cache_size=-262144')
        db.execute('PRAGMA temp_store=MEMORY')
        require(dict(db.execute('SELECT * FROM gate'))==dict.fromkeys(GATES,0),'No valid release gates')
        require(dict(db.execute('SELECT * FROM source_gate'))==acceptance['source']['intake'],'Lost raw intake checks')
        require(not db.execute('SELECT * FROM rc.score EXCEPT SELECT * FROM fixed.score LIMIT 1').fetchone(),
                'Existing grades changed')
        rows=set(db.execute('SELECT * FROM fixed.score EXCEPT SELECT * FROM rc.score'))
        expected={(r['taxon_id'],r['identity'],r['grade'],'ordinary',None,'verified-parent')
                  for r in records(OUT/'additional-parents.tsv')}
        require(rows==expected and len(rows)==acceptance['coverage']['additional_parents'],'Unexpected new score')
        for left,right in [('q','prev'),('prev','q')]:
            for table in ('history','wave'):
                require(not db.execute(f'SELECT * FROM {left}.{table} EXCEPT SELECT * FROM {right}.{table} LIMIT 1').fetchone(),
                        'Work history drift')
        counts=dict(db.execute('SELECT stage,count(*) FROM q.ledger GROUP BY stage'))
        require(counts==progress['counts'] and counts['fixed']==scores['now']==acceptance['coverage']['now']
            and sum(counts.values())==db.execute('SELECT count(*) FROM form').fetchone()[0],'Ledger size mismatch')
        require(not db.execute("""SELECT 1 FROM q.ledger q LEFT JOIN fixed.score f USING(taxon_id,identity)
           WHERE (q.stage='fixed')<>(f.grade IS NOT NULL) OR q.grade IS NOT f.grade OR q.basis IS NOT f.method
           OR q.anchor IS NOT f.anchor LIMIT 1""").fetchone(),'Pending work overlaps fixed scores')
        require(not db.execute("""SELECT 1 FROM fixed.score f LEFT JOIN q.ledger l USING(taxon_id,identity)
                                  WHERE l.stage IS NOT 'fixed' LIMIT 1""").fetchone(),'Lost active key')
        require(db.execute("SELECT COUNT(*) FROM q.ledger WHERE stage='fixed'").fetchone()[0]==
                db.execute('SELECT count(*) FROM fixed.score').fetchone()[0],'Extra score')
        print('Verified fixed grades and restart ledger',counts,flush=True)

def bundle():
    # Ship no source tables, review packets, test credentials, observation data or user DB.
    paths={str(p):OUT/p for p in ('catalogue/catalogue.sqlite','catalogue/report.json',
        'scores/scores.sqlite','scores/report.json','acceptance.json')}
    paths['NOTICES.md']=NOTICE
    target=OUT.with_suffix('.zip')
    receipt=target.with_suffix('.zip.json')
    require(not target.exists() and not receipt.exists(),'Use fresh output')
    tmp=target.with_name(target.name+f'-{os.getpid()}.building')
    with ZipFile(tmp,'x',compression=ZIP_DEFLATED,compresslevel=1,allowZip64=True) as archive:
        for name,p in paths.items():archive.write(p,name)
    with ZipFile(tmp) as archive:
        require(len(archive.namelist())==len(paths) and set(archive.namelist())==paths.keys(),'Unexpected package member')
        for name,p in paths.items():
            with archive.open(name) as f:require(hashlib.file_digest(f,'sha256').hexdigest()==digest(p),'Archive damage')
    info=dict(version=EDITION,bytes=tmp.stat().st_size,sha256=digest(tmp),files=list(paths))
    tmp.rename(target)
    with receipt.open('x',encoding='utf8') as f:json.dump(info,f,indent=2)
    print('Verified archive',info)

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--archive',action='store_true')
    args=p.parse_args()
    validate_release()
    if args.archive:bundle()
