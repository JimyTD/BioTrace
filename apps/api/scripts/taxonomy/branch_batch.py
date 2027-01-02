"""Freeze blind branch-review inputs from the deduplicated China manifest.
Only writes new files in its own batch folder. No business database, live orders or scoring API.
"""
import argparse
from collections import Counter,defaultdict
import csv
import json
import os
from pathlib import Path

from ingest import A, ROOT, OUT, digest, require, load
from project_alignment import records

WORK=ROOT/('taxonomy-grades-cn-r2' if OUT.name=='taxonomy-v4-cn' else 'taxonomy-grades-cn-r1')
RUBRIC=A/'checks/rubric.py'
V='biotrace-cn-global-preview-4-zh1' if OUT.name=='taxonomy-v4-cn' else 'biotrace-cn-global-preview-3b-zh1'
def key(r):
    return (r['taxon_id'],r['identity'])

def write(file,head,rows,*,new=False):
    with file.open('x' if new else 'w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f,delimiter='\t',lineterminator='\n')
        w.writerow(head.split())
        w.writerows(rows)

def chain(t,k):
    while k in t:
        yield k
        if t[k]['rank']=='kingdom':break
        parent=t[k]['parent_id'],k[1]
        require(parent not in t or int(t[parent]['depth'])<int(t[k]['depth']),'Invalid ancestry')
        k=parent

def verify():
    require(OUT.name in ('taxonomy-v3-cn','taxonomy-v4-cn'),'Use the pinned local Chinese draft')
    checks={}
    for report in ('report.json','coverage.json','dependencies.json','r3.json'):
        s=load(OUT/report)
        checks[report]=digest(OUT/report)
        for name,h in s.get('sha256',s.get('hashes',{})).items():
            file=(ROOT if report=='r3.json' else OUT)/name
            require(digest(file)==h,'Changed input '+name)
    c=load(OUT/'coverage.json')
    require(c['version']==V and c['grade_replay']['replay_additions']==0,'Identity replay failed')
    require(c['linked']+c['unlinked']==c['input'],'Source accounting drift')
    require(load(OUT/'report.json')['publication']=='draft','Expected local draft')
    checks['rubric.py']=digest(RUBRIC)
    return checks

def classify(t,k):
    if t[k]['kingdom']!='Animalia':return 'flora'
    path={t[j]['name'] for j in chain(t,k)}
    if 'Diptera' in path:return 'flies'
    if path.intersection({'Lepidoptera','Coleoptera','Hymenoptera'}):return 'wings'
    if 'Insecta' in path:return 'insects'
    return 'fauna'

def brief(t,k):
    r=t[k]
    return r['name']+('/'+r['zh'] if r['zh'] else '')

def prepare(n):
    checks=verify()
    require(n>0 and not WORK.exists(),'Choose a fresh work area. Existing answers are immutable.')
    t={key(r):r for r in records(OUT/'china-targets.tsv')}
    d={key(r):r for r in records(OUT/'grade-dependencies.tsv')}
    order=[key(x) for x in records(OUT/'grade-priority.tsv')]
    roots=order[:n]
    todo={x for k in roots for x in chain(t,k) if x in d and d[x]['action']!='reuse-proposal'}
    require(len(t)==load(OUT/'coverage.json')['china']['including_ancestors'] and
            set(d)=={k for k,v in t.items() if not v['draft_grade']},'Duplicate or missing targets')
    require(len(order)==len(set(order)) and all(k in t and k in d for k in roots),'Duplicate root')
    require(all(k[1]=='O' for k in todo),'Use separate domestic packets')
    tmp=WORK.with_name(WORK.name+f'-{os.getpid()}.staging')
    tmp.mkdir()
    packets=encode_groups(t,todo,tmp)
    manifest=dict(version=V,checks=checks,roots=len(roots),assigned=len(todo),
                  root_dependents=sum(int(d[k]['waiting_descendants']) for k in roots),
                  all_dependents=sum(int(d[k]['waiting_descendants']) for k in todo),groups=packets)
    (tmp/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    tmp.rename(WORK)
    print(manifest['assigned'],manifest['all_dependents'],{g:v['count'] for g,v in packets.items()})

def encode_groups(t,todo,tmp,partition=classify):
    aliases=defaultdict(set)
    familiar=set()
    for r in records(OUT/'grade-ledger.tsv'):
        k=key(r)
        if r['kind']=='ordinary':familiar.add(k)
        if k in todo and r['source_name']!=t[k]['name']:aliases[k].add(r['source_name'])
    children=defaultdict(list)
    for k,r in t.items():
        children[r['parent_id'],k[1]].append(k)
    examples={}
    for k in sorted(t,key=lambda x:(-int(t[x]['depth']),x)):
        examples[k]=[]
        if t[k]['rank']=='species':examples[k]=[k]
        else:
            # Select different branches for a glimpse of ordinary members.
            tips=[examples[c][0] for c in children[k] if examples.get(c)]
            tips+= [y for c in children[k] for y in examples.get(c,[])[1:3]]
            examples[k]=sorted(dict.fromkeys(tips),key=lambda x:(x not in familiar,not t[x]['zh'],t[x]['name']))[:3]
    groups=defaultdict(list)
    paths={k:list(reversed(list(chain(t,k)))) for k in todo}
    for k in sorted(todo,key=lambda x:(tuple(t[j]['name'] for j in paths[x]),x)):
        groups[partition(t,k)].append(k)
    packets={}
    for tag,keys in groups.items():
        folder=tmp/tag
        folder.mkdir()
        path=folder/'input.tsv'
        def encode():
            for idx,k in enumerate(keys,1):
                r=t[k]
                lineage=[t[j]['name'] for j in paths[k][:-1]]
                parent_path=' > '.join(lineage)
                members='; '.join(brief(t,j) for j in examples[k] if j!=k)
                yield idx,k[0],k[1],r['rank'],r['name'],r['zh'],parent_path,'; '.join(sorted(aliases[k])[:4]),members
        write(path,'i taxon_id identity rank name zh lineage other_names members',encode(),new=True)
        packets[tag]={'count':len(keys),'sha256':digest(path)}
    require(sum(v['count'] for v in packets.values())==len(todo),'Duplicate assignment')
    return packets

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--roots',type=int,default=500)
    prepare(parser.parse_args().roots)
