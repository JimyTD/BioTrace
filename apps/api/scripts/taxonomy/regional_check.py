"""Read GBIF/NCBI public name registers as corroboration only. No external lookups."""
from collections import Counter, defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET
import csv, json, os, re, sys, zipfile

from regional_inputs import WORK, EVIDENCE, candidates, digest, load, require
from ingest import search_name

CROSS = WORK/'crosscheck'
MARKERS=re.compile(r'\s+(?:subsp\.|ssp\.|var\.|f\.|forma)\s+',re.I)


def lookupKey(text):
    # Broad lookup for contradictory reports only, not a merge decision.
    return MARKERS.sub(' ',search_name(text))


def keyed(rows):
    out=defaultdict(list)
    for i,r in rows.items():
        out[lookupKey(r['name'])].append(i)
    return out


def table(path, records):
    temp=path.with_suffix('.building')
    with temp.open('w',encoding='utf-8',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=EVIDENCE,delimiter='\t',lineterminator='\n')
        writer.writeheader()
        writer.writerows(records)
    os.replace(temp,path)


def gbif(z, keys, release):
    wanted=set()
    found=[]
    headers=['taxonID','datasetID','parentNameUsageID','acceptedNameUsageID','originalNameUsageID',
             'scientificName','scientificNameAuthorship','canonicalName','genericName',
             'specificEpithet','infraspecificEpithet','taxonRank','nameAccordingTo','namePublishedIn',
             'taxonomicStatus','nomenclaturalStatus','taxonRemarks','kingdom','phylum','class','order','family','genus']
    with z.open('Taxon.tsv') as f:
        require(f.readline().decode('utf-8-sig').strip().split('\t')==headers,'GBIF schema changed')
        for raw in f:
            parts=raw.split(b'\t',8)
            if len(parts)!=9 or not parts[7]:continue
            name=parts[7].decode('utf-8')
            if lookupKey(name) not in keys:continue
            r=raw.rstrip(b'\r\n').decode('utf-8').split('\t')
            if len(r)!=len(headers):raise ValueError('Malformed taxon '+r[0])
            found.append(r)
            if r[3] and r[3]!=r[0]:wanted.add(r[3].encode())
    accepted={}
    if wanted:
        with z.open('Taxon.tsv') as f:
            for raw in f:
                if raw.split(b'\t',1)[0] in wanted:
                    r=raw.rstrip(b'\r\n').decode('utf-8').split('\t')
                    accepted[r[0]]=r
    titles={}
    for n in z.namelist():
        if not n.startswith('dataset/') or not n.endswith('.xml'):continue
        try:
            doc=ET.fromstring(z.read(n))
            title=next((s.text for s in doc.iter() if s.tag.split('}')[-1]=='title' and s.text),'')
            titles[Path(n).stem]=' '.join(title.split())
        except ET.ParseError:continue
    with (CROSS/'gbif-publishers.json').open('w',encoding='utf8') as f:
        json.dump(titles,f,indent=2,ensure_ascii=False,sort_keys=True)
    for r in found:
        follow=accepted.get(r[3]) if r[3] and r[3]!=r[0] else r
        source=r[1]+' '+titles.get(r[1],'')
        grade={'synonym':'synonym','accepted':'accepted'}.get(r[14],'ambiguous')
        if follow is None or follow[14]!='accepted':grade='ambiguous'
        for k in keys[lookupKey(r[7])]:
            yield dict(external=k,source='GBIF Backbone',release=release,record_id=r[0],
                       record_url='https://www.gbif.org/species/'+r[0],name=r[7],authorship=r[6],
                       rank=r[11],kingdom=r[17],status=grade,accepted_id=follow[0] if follow else '',
                       accepted_name=follow[7] if follow else '',accepted_authority=follow[6] if follow else '',
                       parent=r[22] if r[11]=='species' else r[2],dataset_origin=source,
                       independence='unknown',note='辅助核对；原状态 '+r[14]+'；'+r[21])


def ncbi(z,keys,release):
    # Name usages and taxonomy nodes only. This is not a nomenclatural authority.
    found=defaultdict(list)
    with z.open('names.dmp') as f:
        for raw in f:
            parts=raw.rstrip(b'\r\n').split(b'\t|\t')
            if len(parts)!=4:continue
            cls=parts[3].split(b'\t|')[0]
            if cls not in (b'scientific name',b'synonym',b'equivalent name',b'misspelling',b'in-part'):continue
            name=parts[1].decode('utf8')
            if lookupKey(name) in keys:
                found[parts[0]].append((name,cls.decode()))
    accepted={};authors=defaultdict(list);details={}
    with z.open('names.dmp') as f:
        for raw in f:
            if raw.split(b'\t',1)[0] not in found:continue
            tax,name,_,cl=raw.rstrip(b'\r\n').split(b'\t|\t')
            mode=cl.split(b'\t|')[0]
            if mode==b'scientific name':accepted[tax]=name.decode('utf-8')
            if mode==b'authority':authors[tax].append(name.decode('utf-8'))
    with z.open('nodes.dmp') as f:
        for raw in f:
            if raw.split(b'\t',1)[0] not in found:continue
            tax,par,rank,_=raw.split(b'\t|\t',3)
            details[tax]=(par.decode(),rank.decode())
    for tax,items in found.items():
        label=accepted.get(tax,'')
        tid=tax.decode()
        for n,cls in items:
            known='; '.join(a for a in authors[tax] if a.startswith(n+' '))
            for k in keys[lookupKey(n)]:
                yield dict(external=k,source='NCBI Taxonomy',release=release,
                           record_id=tid,record_url='https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id='+tid,
                           name=n,authorship=known,rank=details[tax][1],kingdom='',status='synonym' if cls=='synonym' else 'occurrence',
                           accepted_name=label,accepted_id=tid,parent=details[tax][0],
                           dataset_origin='NCBI Taxonomy',independence='unknown',note='只作同物线索；'+cls)


def main(source):
    info=load(CROSS/(source+'.json'))
    path=CROSS/(source+'.zip')
    require(digest(path)==info['sha256'],'Unverified archive')
    keys=keyed(candidates())
    with zipfile.ZipFile(path) as z:
        rows=list({'taxdmp':ncbi,'backbone':gbif}[source](z,keys,info['modified']))
    table(CROSS/(source+'.tsv'),rows)
    print(source, len(rows), len({e['external'] for e in rows}), Counter(e['status'] for e in rows))
    print(Counter(e['dataset_origin'] for e in rows).most_common(8))


if __name__=='__main__':
    for name in sys.argv[1:] or ['backbone','taxdmp']:main(name)
