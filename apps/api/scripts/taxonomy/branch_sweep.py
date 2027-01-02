"""Freeze outstanding independent China assessments in nonoverlapping lineage packets."""
from collections import defaultdict,Counter
import json
import os
from branch_batch import WORK,OUT,V,key,records,require,digest,load,chain,encode_groups,verify
from preferred_zh import apply_labels

def compact(folder):
    source=folder/'input.tsv'
    prior=[]
    with (folder/'compact.txt').open('x',encoding='utf8') as f:
        for row in records(source):
            path=row['lineage'].split(' > ')
            if path!=prior:
                common=0
                while common<min(len(path),len(prior)) and path[common]==prior[common]:common+=1
                f.write('@'+str(common)+' '+'>'.join(path[common:])+'\n')
                prior=path
            fields=[row['i'],row['rank'],row['name'],row['zh'],row['other_names'],row['members']]
            f.write('|'.join(fields).rstrip('|')+'\n')

def main():
    base=WORK/'run-6'
    report=load(base/'report.json')
    require(report['version']==V and verify()==load(WORK/'manifest.json')['checks'],'Version mismatch')
    for file,expected in report['hashes'].items():require(digest(base/file)==expected,'Changed '+file)
    t={key(x):x for x in records(OUT/'china-targets.tsv')}
    apply_labels(t)
    seen={key(r) for r in records(base/'judgments.tsv')}
    groups=defaultdict(list)
    skipped=Counter()
    for r in records(base/'priority.tsv'):
        k=key(r)
        if k in seen or r['reason'] in ('missing-lineage','ancestry-gap','incomplete-path'):
            skipped[r['reason']]+=1
            continue
        require(k[1]=='O','Unexpected domestic key')
        rank={t[i]['rank']:t[i]['name'] for i in chain(t,k)}
        cl=rank.get('class','')
        order=rank.get('order','')
        branch={'Plantae':'plants','Fungi':'fungi'}.get(t[k]['kingdom'],'micro')
        if t[k]['kingdom']=='Animalia':
            if cl=='Insecta':
                branch={'Hemiptera':'hemi','Coleoptera':'beetle','Diptera':'flies',
                        'Lepidoptera':'moths','Hymenoptera':'bees'}.get(order,'insects')
            else:branch='fauna'
        groups[branch].append(k)
    partitions={}
    jobs=[]
    for tag,keys in groups.items():
        size=490 if tag in ('beetle','hemi','flies','insects','bees','moths') else 420
        # Keep neighbouring relatives together. Every input retains a full path.
        keys.sort(key=lambda k:(tuple(t[j]['name'] for j in reversed(list(chain(t,k)))),k))
        count=(len(keys)+size-1)//size
        for i in range(count):
            label='cn7-'+tag+str(i+1)
            batch=keys[len(keys)*i//count:len(keys)*(i+1)//count]
            jobs.append((label, len(batch)))
            for k in batch:
                require(k not in partitions,'Task assigned twice')
                partitions[k]=label
    require(not any(WORK.glob('cn7-*')) and not (WORK/'sweep.json').exists(),'This wave already exists')
    tmp=WORK/('sweep-'+str(os.getpid())+'.building')
    tmp.mkdir()
    made=encode_groups(t,set(partitions),tmp,lambda t,k:partitions[k])
    for tag,meta in made.items():
        folder=tmp/tag
        compact(folder)
        frozen=dict(version=V,base=digest(WORK/'manifest.json'),run='run-6',previous=report['answer_sha256'],
                    purpose='extend',compact=digest(folder/'compact.txt'),**meta)
        (folder/'packet.json').write_text(json.dumps(frozen,indent=2),encoding='utf8')
    for tag,_ in jobs:(tmp/tag).rename(WORK/tag)
    tmp.rmdir()

    manifest={'version':V,'size':len(partitions),'skipped':skipped,'jobs':dict(jobs)}
    (WORK/'sweep.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    print(manifest)
if __name__=='__main__':main()
