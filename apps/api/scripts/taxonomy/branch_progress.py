"""Report coverage by actual classification paths, not the number of answered rows."""
import argparse
from collections import Counter,defaultdict
import json
from branch_batch import WORK,OUT,key,records,load,require,digest,chain,write
from preferred_zh import apply_labels

def main(run):
    require(run.startswith('run-') and run.replace('-','').isalnum(),'Invalid name')
    folder=WORK/run
    summary=load(folder/'report.json')
    for f,stamp in summary['hashes'].items(): require(digest(folder/f)==stamp,'Changed '+f)
    t={key(r):r for r in records(OUT/'china-targets.tsv')}
    apply_labels(t)
    c={key(r):r for r in records(folder/'candidates.tsv')}
    pending={key(r):r for r in records(folder/'remaining.tsv')}
    require(c.keys()|pending.keys()==t.keys() and not c.keys()&pending.keys(),'Incomplete partition')
    scope=defaultdict(Counter)
    path_reasons=Counter()
    covered=Counter()
    blocked=Counter()
    standalone=Counter()
    field_names='taxon_id identity rank name zh grade path first_missing'
    def visit():
        for k,x in t.items():
            ids=list(chain(t,k))
            failures=[n for n in ids if n not in c]
            gap=t[ids[-1]]['rank']!='kingdom'
            if k in pending:status='no-grade'
            elif gap:status='lineage-gap'
            elif failures:status='pending-parent'
            else:status='complete'
            path_reasons[status]+=1
            labels=['all',x['kingdom'],'identity-'+k[1]]
            if x['rank']=='species':labels.append('species')
            if x['rank'] in ('subspecies','variety','form'):labels.append('below-species')
            if any(t[v]['name']=='Vertebrata' for v in ids):labels.append('vertebrates')
            if any(t[v]['name']=='Tetrapoda' for v in ids):labels.append('tetrapods')
            if x['evidence']=='ancestor':labels.append('ancestors')
            else:labels.append('direct')
            for label in labels:
                scope[label]['total']+=1
                scope[label]['scored']+=int(k in c)
                scope[label]['complete']+=int(status=='complete')
                scope[label]['remaining']+=int(k not in c)
            if status=='pending-parent':
                blocked.update(failures)
                if len(failures)==1:standalone[failures[0]]+=1
            if k in c:
                covered[c[k]['grade']]+=1
            yield (*k,x['rank'],x['name'],x['zh'],c[k]['grade'] if k in c else '',status,
                   failures[0][0] if failures else t[ids[-1]]['parent_id'] if gap else '')
    write(folder/'paths.tsv',field_names,visit())
    def order(k):
        return (-standalone[k],-blocked[k],-int(pending[k]['waiting_descendants']),int(t[k]['depth']),k)
    write(folder/'branch-priority.tsv',
          'taxon_id identity rank name zh sole_gap all_affected wait_on_grade action reason',
          ((*k,t[k]['rank'],t[k]['name'],t[k]['zh'],standalone[k],blocked[k],
            pending[k]['waiting_descendants'],pending[k]['action'],pending[k]['reason'])
           for k in sorted(pending,key=order)))
    require(scope['all']['scored']==summary['now'] and summary['grades']==covered,'Score counts changed')
    out=dict(version=summary['version'],grade_version=summary.get('grade_version'),
             run=run,scope=scope,paths=path_reasons,sole_gap=sum(standalone.values()),
             hashes={f:digest(folder/f) for f in ('report.json','paths.tsv','branch-priority.tsv')})
    tmp=folder/'progress.new'
    tmp.write_text(json.dumps(out,indent=2,ensure_ascii=False),encoding='utf-8')
    tmp.replace(folder/'progress.json')
    print(dict(path_reasons),scope['species'],scope['vertebrates'],scope['identity-D'])

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('run')
    main(cli.parse_args().run)
