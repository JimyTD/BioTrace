"""Independent second read of disputed assessments and new gaps, with no overlapping owners."""
import argparse
from collections import Counter,defaultdict
import json
from branch_batch import WORK,OUT,V,key,records,load,require,verify,chain,digest,write,encode_groups
from preferred_zh import apply_labels

def partition(keys,t,limit):
    parts={}
    ordered=sorted(keys,key=lambda k:(t[k]['kingdom'],tuple(t[j]['name'] for j in reversed(list(chain(t,k)))),k))
    count=(len(keys)+limit-1)//limit
    for i in range(count):
        for k in ordered[len(keys)*i//count:len(keys)*(i+1)//count]:parts[k]=i+1
    return parts

def build(run,prefix):
    require(OUT.name=='taxonomy-v4-cn' and run.startswith('run-') and run.replace('-','').isalnum()
            and prefix.isalnum() and not list(WORK.glob(prefix+'-*')),'Use a new campaign prefix')
    base=WORK/run
    report=load(base/'report.json')
    require(report['version']==V and verify()==load(WORK/'manifest.json')['checks'],'Wrong sources')
    for name,value in report['hashes'].items():require(digest(base/name)==value,'Run changed')
    t={key(r):r for r in records(OUT/'china-targets.tsv')}
    apply_labels(t)
    old={key(r):r for r in records(base/'judgments.tsv')}
    todo={key(r):r for r in records(base/'remaining.tsv')}
    flagged={key(r):r for r in records(base/'issues.tsv')}
    # Appeals and XR never become a reviewer's arbitrary six-tier vote.
    conflicts={k for k,r in todo.items() if k in old and k in flagged and r['action']=='review'
               and not old[k]['packet'].startswith(('resolve','judge'))}
    ordinary={k for k,r in todo.items() if k not in old and r['action'] in ('needs-assessment','review')}
    require(not conflicts&ordinary and all(k[1]=='O' for k in ordinary|conflicts),'Duplicate or unexpected identity')
    meta=dict(version=V,base=digest(WORK/'manifest.json'),run=run,previous=report['answer_sha256'])
    packets={}
    if ordinary:
        parts=partition(ordinary,t,220)
        packets=encode_groups(t,ordinary,WORK,lambda t,k:prefix+'-new'+str(parts[k]))
    for tag,data in packets.items():
        with (WORK/tag/'packet.json').open('x',encoding='utf8') as fp:json.dump(dict(meta,purpose='extend',**data),fp,indent=2)
    parts=partition(conflicts,t,180)
    for part in sorted(set(parts.values())):
        name=prefix+'-issue'+str(part)
        folder=WORK/name
        folder.mkdir()
        path=folder/'input.tsv'
        rows=[]
        for k,p in parts.items():
            if p!=part:continue
            x=flagged[k]
            a=old[k]
            rows.append((len(rows)+1,*k,t[k]['rank'],t[k]['name'],t[k]['zh'],
                ' > '.join(t[j]['name'] for j in reversed(list(chain(t,k))[1:])),
                x['issue'],x['prior_ancestor'],x['ordinary_members'],x['old_evidence'],
                a['facts'],a['base'],a['appeal'],a['final'],a['note']))
        write(path,'i taxon_id identity rank name zh lineage issue ancestor members earlier first_facts first_base appeal first_choice first_note',rows,new=True)
        packets[name]=dict(sha256=digest(path),count=len(rows))
        with (folder/'packet.json').open('x',encoding='utf8') as fp:json.dump(dict(meta,purpose='resolve',**packets[name]),fp,indent=2)
    require(sum(x['count']for x in packets.values())==len(conflicts|ordinary),'Incomplete work')
    m={g:v['count'] for g,v in packets.items()}
    with (WORK/(prefix+'.json')).open('x',encoding='utf8') as fp:json.dump(m,fp,indent=2)
    print(m)

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('run')
    cli.add_argument('prefix')
    opts=cli.parse_args()
    build(opts.run,opts.prefix)
