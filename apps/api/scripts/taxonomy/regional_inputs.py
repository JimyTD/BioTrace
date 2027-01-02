"""Freeze the research population. Never alter a scoring batch or accession list."""
from collections import Counter, defaultdict
import csv, json
from ingest import A, ROOT, digest, load, read, require

STAGE=ROOT/'taxonomy-v2'
WORK=ROOT/'taxonomy-sources-r1'
TARGET=STAGE/'regional-preflight.tsv'
EVIDENCE="external source release record_id record_url name authorship rank kingdom status accepted_id accepted_name accepted_authority parent dataset_origin independence note".split()
INPUT="external kingdom rank name authority mapped_parent parent_name phylum class order family genus zh".split()

def group(row):
    if row["kingdom"]=="Animalia":
        if row["phylum"]=="Chordata":return "vertebrates"
        if row["class"]=="Insecta":return "insects"
        return "aquatic"
    return {"Fungi":"fungi","Plantae":"plants"}.get(row["kingdom"],"aquatic")

def candidates():
    stamp=load(STAGE/'preflight.json')
    require(digest(TARGET)==stamp['sha256'][TARGET.name], "Preflight drift")
    require(digest(A/'source/nodes.tsv')==load(ROOT/'rarity-v1-coord/READY.json')['sources']['nodes.tsv'], "Source drift")
    nodes={r['id']:r for r in read(A/'source/nodes.tsv')}
    rows={}
    for r in read(TARGET):
        if r['disposition']!='proposal':continue
        sub=nodes[r['external']]
        require(sub['name']==r['name'] and sub['kingdom']==r['kingdom'] and sub['rank']==r['rank'] and r['external'] not in rows, "Invalid proposal")
        data=dict(r,zh=sub['zh'])
        while sub:
            if sub['rank'] in ('phylum','class','order','family','genus'):data[sub['rank']]=sub['name']
            sub=nodes.get(sub['parent'])
        rows[r['external']]={k:data.get(k,'') for k in INPUT}
    require(len(rows)==stamp['remaining']==4913,'Unexpected size')
    return rows

def main():
    rows=candidates()
    buckets=defaultdict(list)
    for row in rows.values():buckets[group(row)].append(row)
    manifest={'input':digest(TARGET),'count':len(rows),'format':EVIDENCE,'groups':{}}
    for k,g in buckets.items():
        p=WORK/k
        p.mkdir(parents=True,exist_ok=True)
        with (p/'input.tsv').open('x',encoding='utf-8',newline='') as f:
            w=csv.DictWriter(f,fieldnames=INPUT,delimiter='\t',lineterminator='\n');w.writeheader();w.writerows(g)
        manifest['groups'][k]={'n':len(g),'sha256':digest(p/'input.tsv')}
    with (WORK/'inputs.json').open('x',encoding='utf-8') as f:json.dump(manifest,f,indent=2)
    print(manifest['groups'])

if __name__=='__main__':main()
