"""Collect public catalogue archives linked by the frozen GBIF snapshot once.
Does not send candidate names or observation data. Never overwrite an archive.
"""
from concurrent.futures import ThreadPoolExecutor
import os
import json
from urllib.request import Request, urlopen
from urllib.parse import urlsplit
from zipfile import ZipFile
from regional_inputs import WORK,digest,load,require

OUT=WORK.parent/'taxonomy-synonyms-r2'
RAW=OUT/'regional'
DATA={
    'dgfm':'155b33d2-84b1-4a31-9287-9d9e900bc6c8',
    'nl':'4dd32523-a3a3-43b7-84df-4cda02f15cf7',
    'no':'a6c6cead-b5ce-4a4e-8cf5-1542ba708dec',
    'se':'de8934f4-a136-481c-a87a-b0b202b80a31',
    'uk':'dbaa27eb-29e7-4cbb-8eab-3f689cfce116'
}
def archive(name,url):
    target=RAW/name
    if target.exists():
        require(load(RAW/(name+'.receipt'))['sha256']==digest(target),'Changed file '+name)
        return target
    req=Request(url,headers={'User-Agent':'BioTrace/1.0 local checklist comparison'})
    tmp=RAW/(name+'.partial')
    if tmp.exists():raise ValueError('Incomplete download '+name)
    with urlopen(req,timeout=28) as f:
        limit=100_000_000
        size=int(f.headers.get('Content-Length',0))
        require(size<=limit,'Large package')
        content=f.read(limit+1)
        require(len(content)<=limit and (not size or len(content)==size),'Download size')
        meta={'url':url.split('?')[0],'final':f.geturl().split('?')[0],'modified':f.headers.get('Last-Modified'),'bytes':len(content)}
    with tmp.open('xb') as h:h.write(content)
    if name.endswith('zip'):
        with ZipFile(tmp) as z:require(z.testzip() is None,'Zip integrity')
    else:load(tmp)
    meta['sha256']=digest(tmp)
    tmp.rename(target)
    with (RAW/(name+'.receipt')).open('x',encoding='utf-8') as f:json.dump(meta,f,indent=2)
    return target

def fetch(tag):
    try:
        meta=load(archive(tag+'.json','https://api.gbif.org/v1/dataset/'+DATA[tag]))
        require(meta['key']==DATA[tag],'Dataset key mismatch')
        urls=[v['url'] for v in meta['endpoints'] if v['type']=='DWC_ARCHIVE']
        print(tag,meta['title'][:52],[urlsplit(u).hostname for u in urls[:1]],flush=True)
        if urls:
            path=archive(tag+'.zip',urls[0].replace('http://','https://',1))
            print(tag,path.stat().st_size,flush=True)
    except Exception as e:print(tag,type(e).__name__,getattr(e,'code',''),flush=True)
if __name__=='__main__':
    RAW.mkdir(parents=True,exist_ok=True)
    with ThreadPoolExecutor(4) as pool:list(pool.map(fetch,DATA))
