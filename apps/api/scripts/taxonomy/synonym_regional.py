"""Read original checklist records. Do not infer a synonym from a GBIF link."""
import csv
import io
from collections import defaultdict,Counter
from synonym_archives import DATA,RAW,WORK,ZipFile,digest,load,require
from regional_audit import table
from regional_inputs import EVIDENCE
from regional_check import lookupKey

LISTS={'dgfm':('taxon.csv','DGfM'), 'nl':('Taxa.txt','Dutch Species Register'),
       'no':('taxon.txt','Nortaxa'),'se':('Taxon.csv','Dyntaxa')}
TAI=WORK/'insects/raw/TaiCOL-dw.zip'

def read(z,member,tab=False):
    with io.TextIOWrapper(z.open(member),encoding='utf-8-sig',newline='') as f:
        yield from csv.DictReader(f,delimiter='\t' if tab else ',',
                                  quoting=csv.QUOTE_NONE if tab else csv.QUOTE_MINIMAL)

def split(row,tag):
    name=row['scientificName'].strip()
    au=row.get('scientificNameAuthorship','').strip()
    if au and name.endswith(' '+au):name=name[:-len(au)].strip()
    if tag=='dgfm' and row['taxonRank']=='species':
        terms=name.split(maxsplit=2)
        if len(terms)==3:name,au=' '.join(terms[:2]),terms[2]
    return name,au

def byid(v):
    return v.get('taxonID') or v.get('taxonId') or ''

def relation(v):
    return v.get('acceptedNameUsageID') or v.get('acceptedNameUsageId') or ''

def dwca(tag,wanted):
    member,title=LISTS[tag]
    path=RAW/(tag+'.zip')
    stamp=digest(path)
    require(stamp==load(RAW/(path.name+'.receipt'))['sha256'],'Changed '+tag)
    meta=load(RAW/(tag+'.json'))
    require(meta['key']==DATA[tag] and digest(RAW/(tag+'.json'))==load(RAW/(tag+'.json.receipt'))['sha256'],'Metadata changed')
    hits=[]; targets=defaultdict(list)
    with ZipFile(path) as z:
        for v in read(z,member,tag in ('no','se')):
            if lookupKey(split(v,tag)[0]) in wanted:hits.append(v)
        follow={relation(v) for v in hits if relation(v)}
        for v in read(z,member,tag in ('no','se')):
            if byid(v) in follow:targets[byid(v)].append(v)
    accepted=('accepted name','accepted','valid')
    for v in hits:
        name,au=split(v,tag)
        status=v['taxonomicStatus'].lower()
        is_accepted=status in accepted and relation(v) in ('',byid(v))
        target=v if is_accepted else (targets[relation(v)][0] if len(targets[relation(v)])==1 else {})
        an,aa=split(target,tag) if target else ('','')
        explicit=(target and target['taxonomicStatus'].lower() in accepted and
                  relation(target) in ('',byid(target)) and byid(v)!=byid(target) and status=='synonym')
        kind='accepted' if is_accepted else 'synonym' if explicit else 'ambiguous'
        note=member+'; status='+status+'; family='+str(target.get('family') or '')+'; targetRank='+str(target.get('taxonRank') or '')+'; '+(v.get('taxonRemarks') or v.get('namePublishedIn') or '')[:360]
        origin=title+' / '+str(meta['doi'])
        # Dyntaxa, the Dutch register and the German list describe their own
        # editorial treatment. Do not count a GBIF projection as a second vote.
        ind='independent' if tag in ('nl','se','dgfm') and kind!='ambiguous' else 'unknown'
        for k in wanted[lookupKey(name)]:
            yield [k,title,stamp[:16],byid(v),v.get('references') or 'https://doi.org/'+meta['doi']+'#'+byid(v),
                   name,au,v['taxonRank'],v.get('kingdom') or target.get('kingdom') or '',kind,
                   byid(target),an,aa,target.get('genus') or (an.split()[0] if an else ''),origin,ind,note]

def tai(wanted):
    require(digest(TAI)==load(TAI.with_name(TAI.name+'.receipt.json'))['sha256'],'Changed TaiCOL')
    with ZipFile(TAI) as z:
        names={v['ID']:v for v in read(z,'name.csv') if lookupKey(v['scientificName']) in wanted}
        syn=[v for v in read(z,'synonym.csv') if v['nameID'] in names]
        ids={v['taxonID'] for v in syn}
        parents={};taxa={}
        for v in read(z,'taxon.csv'):
            parents[v['ID']]=(v['nameID'],v['parentID'])
            if v['ID'] in ids or v['nameID'] in names:taxa[v['ID']]=v
        tnames=set()
        for k in taxa:
            seen=set()
            while k in parents and k not in seen:
                seen.add(k)
                n,k=parents[k]
                tnames.add(n)
        anames={v['ID']:v for v in read(z,'name.csv') if v['ID'] in tnames}
    def one(v,usage,t,kind):
        an=anames.get(t.get('nameID'),{})
        if not an or t.get('provisional') or an.get('rank')!=v['rank']:kind='ambiguous'
        path={};key=t.get('parentID');seen=set()
        while key in parents and key not in seen:
            seen.add(key)
            n,key=parents[key]
            if n in anames:path[anames[n]['rank']]=anames[n]['scientificName']
        for k in wanted[lookupKey(v['scientificName'])]:
            yield [k,'TaiCOL','2026-12-22',usage['ID'],usage.get('link') or v['link'],v['scientificName'],
                   v['authorship'],v['rank'],path.get('kingdom',''),kind,t.get('ID',''),an.get('scientificName',''),
                   an.get('authorship',''),an.get('genus',''),'Academia Sinica / doi:10.15468/sxjnm6','unknown',
                   'nameID='+v['ID']+'; referenceID='+usage['referenceID']+'; status='+usage.get('status','taxon')+
                   '; targetNameID='+an.get('ID','')+'; family='+path.get('family','')+'; targetRank='+an.get('rank','')]
    for v in syn:
        yield from one(names[v['nameID']],v,taxa.get(v['taxonID'],{}),'synonym' if v['status']=='synonym' else 'ambiguous')
    for t in taxa.values():
        if t['nameID'] in names:yield from one(names[t['nameID']],t,t,'accepted')

def main():
    wanted=defaultdict(list)
    for v in table('synonym-review.tsv'):wanted[lookupKey(v['name'])].append(v['external'])
    records=list(tai(wanted))
    for tag in LISTS:
        records.extend(dwca(tag,wanted))
    with (RAW/'evidence.tsv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f,delimiter='\t',lineterminator='\n')
        w.writerow(EVIDENCE);w.writerows(sorted(records))
    print('IDs',len({r[0] for r in records}),'rows',len(records),Counter((v[1],v[9]) for v in records))

if __name__=='__main__':main()
