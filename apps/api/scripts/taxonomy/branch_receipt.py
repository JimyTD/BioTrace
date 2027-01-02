"""Human-readable disposition for every excluded position and reproducible local entry point."""
from collections import Counter,defaultdict
from contextlib import closing
import argparse,json,sqlite3
from branch_batch import V,OUT,WORK,A,key,records,digest,load,write,require
from branch_grades import LEVEL,fallback

def main(app):
    require(app.startswith('app-') and app.replace('-','').isalnum(),'Bad app version')
    package=WORK/app
    manifest=load(package/'report.json')
    result=WORK/manifest['source_run']
    report=load(result/'report.json')
    require(manifest['version']==V==report['version'] and manifest['input_sha256']==digest(result/'report.json'),
            'Version mismatch')
    require(manifest['catalogue_sha256']==digest(OUT/'catalogue.sqlite'),'Catalogue changed')
    for folder,meta in [(result,report),(package,manifest),(result,load(result/'progress.json'))]:
        for name,h in meta['hashes'].items():
            require(digest(folder/name)==h,'Changed file '+name)
    e={key(v):v for v in records(result/'judgments.tsv')}
    t={key(v):v for v in records(OUT/'china-targets.tsv')}
    missing={key(v):v for v in records(result/'remaining.tsv')}
    cn={r['external']:r for r in records(OUT/'cn-identities.tsv')}
    conflicts={}
    for x in records(A/'china-final/exceptions.tsv'):
        r=cn.get(x['key'][2:])
        if r and r['taxon_id']:conflicts[r['taxon_id'],x['key'][0]]=x['reason']
    details=[]
    for k,v in missing.items():
        note=e.get(k,{}).get('note') or ''
        reason=v['reason']
        technical=''
        if reason=='parent-pending':
            p=v['depends_on'],k[1]
            require(p in missing,'Invalid wait reference')
            note='等待'+(missing[p]['zh'] or missing[p]['name'])+'的同身份上级结论'
        elif reason=='no-anchor':
            require(e.get(k,{}).get('kind')=='obscure' or not e.get(k),'Non-obscure technical placeholder')
            technical='SSR'
            note='缺少连续可用的上级依据，技术占位不入评分表。'+note
        elif reason in ('survival-review','not-collectible'):note=conflicts.get(k,reason)
        details.append((*k,v['rank'],v['name'],v['zh'],reason,v['depends_on'],technical,note))
    dbfile=package/'scores.sqlite'
    with closing(sqlite3.connect(dbfile.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute('PRAGMA query_only=ON')
        require(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)],'Invalid db')
        require(not db.execute('PRAGMA foreign_key_check').fetchone(),'Invalid links')
        meta=dict(db.execute('SELECT * FROM metadata'))
        require(all(meta[k]==manifest[k] for k in ('status','version','grade_version','catalogue_sha256','input_sha256')),
                'Application file versions disagree')
        required={(r['taxon_id'],r['identity']):r['grade'] for r in records(result/'candidates.tsv')}
        total=0
        for uid,form,grade in db.execute('SELECT taxon_id,identity,grade FROM score'):
            k=uid,form
            require(k not in missing and grade in LEVEL,'Unapproved score')
            if k in t:require(required.pop(k)==grade,'Grade drift in package')
            total+=1
        require(not required and total==manifest['now'] and len(t)-len(missing)==manifest['china'],'Incomplete export')
    write(package/'held.tsv','taxon_id identity rank name zh reason depends_on technical_only note',details)
    current=dict(catalogue=str((OUT/'catalogue.sqlite').relative_to(WORK.parent).as_posix()),
                 scores=str(dbfile.relative_to(WORK.parent).as_posix()),version=V,grade_version=manifest['grade_version'],
                 sha256=manifest['hashes'][dbfile.name],catalogue_sha256=manifest['catalogue_sha256'],
                 held_sha256=digest(package/'held.tsv'),status='draft-only',total=total,cn=manifest['china'],
                 remaining=Counter(v['reason']for v in missing.values()))
    receipt=package/'receipt.json'
    receipt.write_text(json.dumps(current,indent=2,ensure_ascii=False),encoding='utf8')
    print('Verified',total,'scores and',len(missing),'holds',current['remaining'])

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('app')
    main(p.parse_args().app)
