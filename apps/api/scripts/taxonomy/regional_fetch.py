"""Download only public taxonomy snapshots for local corroboration. Never send a name list."""
import concurrent.futures
from datetime import datetime,timezone
from urllib.request import Request,urlopen
from zipfile import ZipFile
from pathlib import Path
from regional_inputs import WORK, digest, load, require
import json,os

SOURCES={
 'backbone': 'https://hosted-datasets.gbif.org/datasets/backbone/current/backbone.zip',
 'taxdmp': 'https://ftp.ncbi.nlm.nih.gov/pub/taxonomy/taxdmp.zip',
}

def fetch(k):
    output=WORK/'crosscheck'
    output.mkdir(exist_ok=True)
    url=SOURCES[k]
    target=output/(k+'.zip')
    manifest=output/(k+'.json')
    if target.exists() or manifest.exists():
        require(target.exists() and manifest.exists() and load(manifest)['sha256']==digest(target),'Archive changed')
        return
    tmp=output/(k+'.'+str(os.getpid())+'.part')
    with urlopen(Request(url,headers={'User-Agent':'BioTrace/1.0 (local taxonomy check)'}), timeout=90) as resp, tmp.open('xb') as f:
        expected=int(resp.headers.get('Content-Length',0))
        modified=resp.headers.get('Last-Modified','')
        while chunk:=resp.read(1024*1024):f.write(chunk)
    size=tmp.stat().st_size
    require(size>0 and (not expected or expected==size), 'Archive size mismatch')
    with ZipFile(tmp) as z:
        require(z.testzip() is None,'CRC mismatch')
        print(k,size,[(x.filename,x.file_size) for x in z.infolist() if x.file_size>1500000][:10],flush=True)
    info=dict(url=url,modified=modified,at=datetime.now(timezone.utc).isoformat(),size=size,sha256=digest(tmp))
    tmp.rename(target)
    with manifest.open('x',encoding='utf-8') as f:json.dump(info,f,indent=2)

if __name__=='__main__':
    with concurrent.futures.ThreadPoolExecutor(2) as pool:list(pool.map(fetch,SOURCES))
