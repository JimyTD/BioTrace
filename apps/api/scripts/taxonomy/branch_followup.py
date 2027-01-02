"""Non-overlapping next batch or a targeted correction. Keep all prior raw answers."""
import argparse
from collections import Counter,defaultdict
import json
from preferred_zh import apply_labels
from branch_batch import (WORK,OUT,V,records,load,require,key,verify,chain,digest,
                          encode_groups,classify,write)

def new_group(t,k):
    tag=classify(t,k)
    if tag=='fauna' and any(t[x]['name'] in ('Arachnida','Ophiuroidea','Myriapoda')
                            for x in chain(t,k)):tag='insects'
    return tag

def path_group(t,k):
    names={t[x]['name'] for x in chain(t,k)}
    if k[1]=='D' or 'Chordata' in names:return 'spine'
    if t[k]['kingdom']=='Plantae':return 'plants'
    if 'Insecta' in names:return 'insects'
    if names & {'Arthropoda','Mollusca'}:return 'shell'
    return 'other'

def ordinary_work(base,t,remaining,seen):
    # Prioritize missing links in previously low-effort paths and disagreements
    # about familiar organisms. Prior grades are never passed into blind packets.
    old=defaultdict(list)
    for row in records(OUT/'grade-ledger.tsv'):
        if key(row) in remaining:old[key(row)].append(row)
    roots={key(v) for v in records(base/'candidates.tsv') if v['grade'] in ('N','R')}
    roots.update(k for k,r in remaining.items() if r['reason']=='merge-grade-conflict'
                 and any(x['kind']=='ordinary' for x in old[k])
                 and (all(x['kind']=='ordinary' for x in old[k]) or
                      any(x['source_grade'] in ('N','R','SR') for x in old[k])))
    work={x for k in roots for x in chain(t,k) if x in remaining and x not in seen}
    # Keep orders together where possible. No grade or popularity features.
    def category(k):
        return {'Plantae':'plants','Animalia':'animals'}.get(t[k]['kingdom'],'other')
    bundles=defaultdict(list)
    for k in sorted(work):
        order=next((t[x]['name'] for x in chain(t,k) if t[x]['rank']=='order'),'')
        bundles[category(k),order].append(k)
    parts={}
    sizes=Counter()
    for (tag,order),keys in sorted(bundles.items(),key=lambda v:(-len(v[1]),v[0])):
        slots=['plants1','plants2'] if tag=='plants' else [tag]
        slot=min(slots,key=lambda x:sizes[x])
        sizes[slot]+=len(keys)
        for k in keys:parts[k]=slot
    return parts

def prepare(run,prefix,n,conflict,paths=None,ordinary=False,vertebrates=False,reserved=()):
    require(run.isascii() and run.replace('-','').isalnum() and run.startswith('run-'),'Unknown run')
    require(prefix.isascii() and prefix.isalnum(),'Invalid packet prefix')
    base=WORK/run
    report=load(base/'report.json')
    require(report['version']==V and verify()==load(WORK/'manifest.json')['checks'],'Source changed')
    for path,h in report['hashes'].items():require(h==digest(base/path),'Run data changed')
    t={key(r):r for r in records(OUT/'china-targets.tsv')}
    apply_labels(t)
    d={key(r):r for r in records(OUT/'grade-dependencies.tsv')}
    seen={key(r):r for r in records(base/'judgments.tsv')}
    batch={'version':V,'base':digest(WORK/'manifest.json'),'run':run,
           'previous':report['answer_sha256'],'purpose':'resolve' if conflict else 'extend'}
    if vertebrates:
        acknowledged=set(seen)
        for tag in reserved:
            require(tag.replace('-','').isalnum(),'Invalid preceding work')
            packet=WORK/tag/'input.tsv'
            require(digest(packet)==load(packet.with_name('packet.json'))['sha256'],'Changed preceding task')
            acknowledged.update(key(x) for x in records(packet))
        remaining={key(r) for r in records(base/'remaining.tsv')}-acknowledged
        def path_names(k):
            return {t[x]['name'] for x in chain(t,k)}
        focus={k for k in remaining if 'Vertebrata' in path_names(k)}
        require(all(k[1]=='O' for k in focus),'Expect ordinary forms only')
        groups={}
        aquatic=defaultdict(list)
        for k in sorted(focus):
            if 'Tetrapoda' in path_names(k):groups[k]='land'
            else:
                order=next((t[j]['name'] for j in chain(t,k) if t[j]['rank']=='order'),'')
                aquatic[order].append(k)
        size=Counter()
        for name,ks in sorted(aquatic.items(),key=lambda v:(-len(v[1]),v[0])):
            slot=min(['fish1','fish2'],key=lambda tag:size[tag])
            size[slot]+=len(ks)
            for k in ks:groups[k]=slot
        require(not focus.intersection(acknowledged),'Duplicate vertebrate')
        made=encode_groups(t,focus,WORK,lambda t,k:prefix+'-'+groups[k])
        batch['focus']='vertebrates'
        batch['reserved']=list(reserved)
    elif conflict:
        # A second opinion is useful only on a specific inconsistency.
        issues={key(r):r for r in records(base/'issues.tsv') if key(r) in seen
                and not seen[key(r)]['packet'].startswith('resolve')
                and r['issue'] not in ('expert-review','not-collectible','survival-review')}
        require(issues,'No new disputes')
        folder=WORK/prefix
        folder.mkdir()
        path=folder/'input.tsv'
        def lines():
            for i,k in enumerate(sorted(issues,key=lambda x:(t[x]['kingdom'],int(t[x]['depth']),x)),1):
                x=issues[k]
                old=seen[k]
                yield (i,*k,t[k]['rank'],t[k]['name'],t[k]['zh'],
                       ' > '.join(t[j]['name'] for j in reversed(list(chain(t,k))[1:])),
                       x['issue'],x['prior_ancestor'],x['ordinary_members'],x['old_evidence'],
                       old['facts'],old['base'],old['appeal'],old['final'],old['note'])
        write(path,'i taxon_id identity rank name zh lineage issue ancestor members earlier first_facts first_base appeal first_choice first_note',lines(),new=True)
        made={prefix:dict(sha256=digest(path),count=len(issues))}
    elif ordinary:
        remaining={key(r):r for r in records(base/'remaining.tsv')}
        parts=ordinary_work(base,t,remaining,seen)
        require(parts and not set(parts).intersection(seen),'Repeated or empty work')
        made=encode_groups(t,set(parts),WORK,lambda t,k:prefix+'-'+parts[k])
        batch['focus']='common-paths'
    elif paths:
        remaining={key(r) for r in records(base/'remaining.tsv')}
        counts=Counter()
        for k in t:
            if k not in remaining:counts.update(x for x in chain(t,k) if x in remaining)
        top=sorted(counts,key=lambda x:(-counts[x],x))[:paths]
        todo={x for k in top for x in chain(t,k) if x in remaining and x not in seen}
        todo.update(k for k in remaining if k[1]=='D' and k not in seen)
        require(not todo.intersection(seen),'Repeated work')
        made=encode_groups(t,todo,WORK,lambda t,k:prefix+'-'+path_group(t,k))
        batch['paths']=paths
    else:
        roots=[key(r) for r in records(OUT/'grade-priority.tsv')][:n]
        todo={x for k in roots for x in chain(t,k) if x in d and d[x]['action']!='reuse-proposal'}-seen.keys()
        require(todo and all(k[1]=='O' for k in todo),'Empty batch or domestic form')
        made=encode_groups(t,todo,WORK,lambda t,k:prefix+'-'+new_group(t,k))
        batch['through']=n
    for tag,meta in made.items():
        with (WORK/tag/'packet.json').open('x',encoding='utf8') as stream:json.dump({**batch,**meta},stream,indent=2)
    print({tag:m['count'] for tag,m in made.items()})
if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('run')
    p.add_argument('prefix')
    task=p.add_mutually_exclusive_group(required=True)
    task.add_argument('--resolve',action='store_true')
    task.add_argument('--through',type=int)
    task.add_argument('--paths',type=int)
    task.add_argument('--ordinary',action='store_true')
    task.add_argument('--vertebrates',action='store_true')
    p.add_argument('--reserved',nargs='*',default=[])
    o=p.parse_args()
    prepare(o.run,o.prefix,o.through,o.resolve,o.paths,o.ordinary,o.vertebrates,o.reserved)
