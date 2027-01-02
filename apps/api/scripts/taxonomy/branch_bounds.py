"""Ask for one independent branch-level ruling where a member contradicts a previous floor."""
from collections import defaultdict,Counter
import json
from branch_grades import (V,WORK,OUT,key,records,load,digest,write,require,chain,
                           order_graph,allowed,LEVEL,archive)
from preferred_zh import apply_labels

def prepare(run='run-8',name='bounds9'):
    base=WORK/run
    report=load(base/'report.json')
    require(report['version']==V,'Unknown draft')
    for f,s in report['hashes'].items():require(digest(base/f)==s,'Changed '+f)
    folder=WORK/name
    require(not folder.exists(),'Already prepared')
    t={key(r):r for r in records(OUT/'china-targets.tsv')}
    apply_labels(t)
    order=order_graph(t)
    c={key(r):r for r in records(base/'candidates.tsv')}
    old={key(r):r for r in records(base/'judgments.tsv')}
    requests=defaultdict(list)
    for k,x in old.items():
        if x['issue'] not in ('outside-known-bounds','parent-outside-range','incompatible-child'):continue
        if x['kind']!='ordinary':continue
        hi=max(LEVEL[g] for g in allowed(x['base'],x['appeal']))
        for a in list(chain(order,k))[1:]:
            if a in c and c[a]['kind']=='ordinary' and LEVEL[c[a]['grade']]>hi:
                requests[a].append((k,x['name'],x['zh'],x['base'],x['appeal'],x['note']))
    folder.mkdir()
    rows=[]
    for i,k in enumerate(sorted(requests,key=lambda x:(int(t[x]['depth']),t[x]['name'],x)),1):
        r=c[k]
        prior=next((c[a] for a in list(chain(order,k))[1:] if a in c and a not in requests),None)
        examples=' / '.join(f'{latin} {zh} {basis} {appeal} {note}' for _,latin,zh,basis,appeal,note in requests[k][:6])
        rows.append((i,*k,r['rank'],r['name'],r['zh'],
               ' > '.join(t[a]['name'] for a in reversed(list(chain(order,k))[1:])),
               prior['name']+' '+prior['grade'] if prior else '',r['grade'],r['note'],examples))
    path=folder/'input.tsv'
    write(path,'i taxon_id identity rank name zh lineage ancestor prior prior_note ordinary_members',rows,new=True)
    packet=dict(version=V,base=digest(WORK/'manifest.json'),purpose='bounds',run=run,
                previous=report['answer_sha256'],count=len(rows),sha256=digest(path),
                related={k[0]:[x[0][0] for x in members] for k,members in requests.items()})
    (folder/'packet.json').write_text(json.dumps(packet,indent=2),encoding='utf8')
    print('Branch appeals',len(rows),'including baseline',sum(k not in old for k in requests))
def member_facts():
    base=WORK/'run-8'
    t={key(r):r for r in records(OUT/'china-targets.tsv')}
    apply_labels(t)
    order=order_graph(t)
    previous=load(base/'report.json')
    requests={key(r):r for r in records(base/'issues.tsv') if r['issue'] in
              ('member-facts','prior-facts','reuse-order')}
    # Reviews about taxonomy or extinction do not go back to the scoring model.
    for x in records(base/'judgments.tsv'):
        if x['issue']=='expert-review' and '显微' in x['note'] and '成员' in x['note']:
            requests[key(x)]=next(r for r in records(base/'issues.tsv') if key(r)==key(x))
    old,_=archive(t)
    evidence=defaultdict(list)
    for k,answers in old.items():
        for rec in answers:
            if rec['kind']!='ordinary':continue
            for p in chain(order,k):
                if p in requests:
                    evidence[p].append((LEVEL[rec['final']],rec['name']+' '+rec['facts']+' '+rec['note']))
    folder=WORK/'members9'
    folder.mkdir()
    rows=[]
    for i,k in enumerate(sorted(requests,key=lambda x:(t[x]['kingdom'],int(t[x]['depth']),x)),1):
        x=requests[k]
        rows.append((i,*k,t[k]['rank'],t[k]['name'],t[k]['zh'],
               ' > '.join(t[j]['name'] for j in reversed(list(chain(order,k))[1:])),
               x['issue'],x['prior_ancestor'],x['ordinary_members'],x['old_evidence'],
               ' / '.join(v for _,v in sorted(set(evidence[k]))[:5])))
    path=folder/'input.tsv'
    write(path,'i taxon_id identity rank name zh lineage issue ancestor members earlier former_member_facts',rows,new=True)
    meta=dict(version=V,base=digest(WORK/'manifest.json'),run='run-8',previous=previous['answer_sha256'],
              purpose='resolve',count=len(rows),sha256=digest(path))
    (folder/'packet.json').write_text(json.dumps(meta,indent=2),encoding='utf8')
    print(len(rows))

if __name__=='__main__':
    import sys
    if '--members' in sys.argv:member_facts()
    else:prepare()
