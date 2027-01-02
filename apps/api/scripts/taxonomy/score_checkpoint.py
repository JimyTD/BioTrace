"""Local, append-only verified archives of the offline rubric, votes and restart state.
No user database, user reports, photos, environment files or access keys are inputs.
"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json, os, hashlib, argparse
from ingest import ROOT,digest,require,load

repo=ROOT.parents[3]
target=Path(os.environ.get('LOCALAPPDATA',str(Path.home()/'.local/share')))/'BioTrace'/'ScoringCheckpoints'
base=['rarity-v1','rarity-v1-world-animals','rarity-v1-world-other','rarity-v1-coord',
      'taxonomy-grades-cn-r1','taxonomy-grades-cn-r2','taxonomy-grades-collection-r1',
      'taxonomy-fixed-rc2','taxonomy-v4-cn','taxonomy-choices-r3','taxonomy-fixed-rc1']
def files(dirs):
    for name in dirs:
        path=ROOT/name
        require(path.is_dir() and not path.is_symlink() and path.resolve().parent==ROOT.resolve(),'Unexpected input')
        for p in sorted(path.rglob('*')):
            if p.is_dir() or '__pycache__' in p.parts or any(q.endswith('.building') for q in p.parts):continue
            require(p.resolve().is_relative_to(path.resolve()) and not p.is_symlink(),'External reference')
            if p.suffix.lower() in ('.sqlite-wal','.sqlite-journal','.sqlite-shm'):raise ValueError('Unclosed input')
            if p.suffix.lower() not in ('.json','.txt','.tsv','.csv','.sql','.sqlite','.xml','.py','.md','.zip'): continue
            if p.name.endswith(('.building','.partial')):continue
            yield p
    for p in sorted(Path(__file__).parent.iterdir()):
        if p.suffix in ('.py','.mjs','.sql','.md','.json','.ts','.txt'):yield p
    for p in sorted((repo/'docs'/'wip').glob('稀有度*.md')):yield p
def verify(path):
    with ZipFile(path) as z:
        manifest=json.loads(z.read('CHECKPOINT.json'))
        index=manifest['sha256']
        require(len(z.namelist())==len(index)+1 and set(z.namelist())==set(index)|{'CHECKPOINT.json'},'Archive inventory')
        for name,expected in index.items():
            with z.open(name) as f:
                require(hashlib.file_digest(f,'sha256').hexdigest()==expected,'Damaged file: '+name)
        return len(index)

def save(name,dirs,prior=None,inputs=None):
    require(name.replace('-','').isalnum(),'Invalid checkpoint name')
    target.mkdir(parents=True,exist_ok=True)
    dst=target/(name+'.zip')
    receipt=target/(name+'.json')
    if dst.exists() or receipt.exists():
        require(receipt.exists() and dst.exists() and load(receipt)['sha256']==digest(dst),'Check point mismatch')
        print('Existing checkpoint retained',dst,verify(dst));return
    pin=None
    if prior:
        previous=target/(prior+'.zip')
        pin=load(target/(prior+'.json'))
        require(pin['sha256']==digest(previous),'Base archive changed')
    temp=dst.with_suffix(f'.{os.getpid()}.building')
    index={}
    with ZipFile(temp,'x',ZIP_DEFLATED,allowZip64=True,compresslevel=1) as z:
        for p in (files(dirs) if inputs is None else inputs):
            key=p.relative_to(repo).as_posix()
            h=hashlib.sha256()
            with p.open('rb') as src,z.open(key,'w',force_zip64=True) as out:
                while chunk:=src.read(1024*1024):
                    h.update(chunk);out.write(chunk)
            index[key]=h.hexdigest()
        z.writestr('CHECKPOINT.json',json.dumps(dict(areas=dirs,previous=pin,sha256=index),ensure_ascii=False,indent=2))
    count=verify(temp)
    meta=dict(archive=dst.name,entries=count,bytes=temp.stat().st_size,sha256=digest(temp),previous=prior)
    temp.rename(dst)
    with receipt.open('x',encoding='utf8') as f: json.dump(meta,f,indent=2)
    print('Verified',meta)

def partial():
    from world_zh import WORK, packet
    manifest=load(WORK/'manifest.json')
    picked=[WORK/name for name in ('manifest.json','targets.tsv','paper.txt')]
    tags=[]
    for tag in manifest['packets']:
        directory=WORK/'packets'/tag
        picked.append(directory/'input.txt')
        check=WORK/'receipts'/(tag+'.json')
        if check.exists():
            packet(tag)
            picked.extend([check,directory/'answers.txt'])
            tags.append(tag)
    for p in sorted(Path(__file__).parent.glob('world*.*')):
        if p.suffix in ('.json','.py'):picked.append(p)
    for p in sorted((WORK/'corrections').glob('*.txt')):picked.append(p)
    for name in ['domestic.txt','reassessment.json']:
        if (WORK/name).exists():picked.append(WORK/name)
    label='zh-'+str(len(tags))+'-'+hashlib.sha256(''.join(digest(p) for p in picked).encode()).hexdigest()[:12]
    save(label,['taxonomy-world-zh-r1'],inputs=picked)

def release():
    from package_release import OUT,NOTICE,WORK
    # The preceding checkpoint already contains every raw judgment from the wave.
    # Carry the three new decisions, release checks, serving files and next queue.
    current=WORK/'release-1'
    inputs=list(files([OUT.name]))+[NOTICE,current/'report.json',current/'progress.sqlite',
                                    OUT.with_suffix('.zip.json')]
    save('release-1',[OUT.name,'taxonomy-world-zh-r1/release-1'],'rc3-zh',inputs)
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('phase',choices=['base','zh','partial','release-1'])
    args=parser.parse_args()
    if args.phase=='base':save('rc2-base',base)
    elif args.phase=='partial':partial()
    elif args.phase=='release-1':release()
    else:save('rc3-zh',['taxonomy-world-zh-r1','taxonomy-fixed-rc3'],'rc2-base')
