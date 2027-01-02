"""Separate reusable old answers, dependency waits and real review work.
Never write scores to a catalogue or start grading. China plus its required ancestors.
"""
from collections import Counter, defaultdict
import json
import os
from ingest import OUT, load, require, digest, search_name
from grades import GRADES
from project_alignment import records
from review import write


def obscure_floor(grade):
    return GRADES[min(len(GRADES)-1,max(GRADES.index('SSR'),GRADES.index(grade)+1))]


def split(targets,old):
    """Only reuse an unchanged source grade. Don't guess grades from names,
    arbitrate conflicting grades or modify existing single-answer candidates.
    """
    ordered=sorted(targets,key=lambda k:(int(targets[k]['depth']),k))
    def parents(key):
        seen=set()
        while key in targets and targets[key]['rank']!='kingdom' and targets[key]['parent_id']:
            key=targets[key]['parent_id'],key[1]
            require(key not in seen,'Cycle in preview')
            seen.add(key)
            yield key
    cap={}
    for k in reversed(ordered):
        r=targets[k]
        if r['draft_grade']:cap[k]=min(cap.get(k,5),GRADES.index(r['draft_grade']))
        if k in cap and r['parent_id']:
            p=r['parent_id'],k[1]
            cap[p]=min(cap.get(p,5),cap[k])
    kept={}
    outcome={}
    anchor={}
    for k in ordered:
        r=targets[k]
        rows=old.get(k,[])
        prior={v['source_grade'] for v in rows}
        kind={v['kind'] for v in rows}
        if r['draft_grade']:
            require(len(rows)==1 and prior=={r['draft_grade']},'Bad single grade')
            kept[k]=r['draft_grade']
            if kind=={'ordinary'}:anchor[k]=k
            elif kind=={'obscure'}:
                # An obscure ancestor is never an extra step up.
                p=r['parent_id'],k[1]
                if p in anchor:anchor[k]=anchor[p]
            continue
        if not rows:
            outcome[k]=('needs-assessment','no-prior',None)
            continue
        if len(prior)!=1 or r['reason'] in ('merge-grade-conflict','rank-change','known-descendant','order-conflict'):
            outcome[k]=('review',r['reason'],None)
            continue
        if any(v['rank']!=r['rank'] or v['kingdom']!=r['kingdom'] for v in rows):
            outcome[k]=('review','scope-changed',None)
            continue
        proposed=next(iter(prior))
        path=list(parents(k))
        if kind=={'obscure'}:
            p=r['parent_id'],k[1]
            if p not in targets:
                outcome[k]=('review','missing-lineage',None)
                continue
            if p not in kept:
                outcome[k]=('wait','parent-pending',p)
                continue
            source=anchor.get(p)
            if not source:
                outcome[k]=('review','no-ordinary-anchor',None)
                continue
            if obscure_floor(kept[source])!=proposed:
                outcome[k]=('review','anchor-grade-changed',source)
                continue
            basis='obscure-anchor'
        elif kind=={'ordinary'} and r['reason']=='merge-same-grade':
            source=k
            basis='matching-answers'
        elif (kind=={'ordinary'} and r['reason']=='check-parent' and r['rank']=='species' and
              search_name(rows[0]['source_name'])==search_name(r['name'])):
            # Same accepted species and form, changed ancestry only. Preserve
            # the original answer subject to both parent and descendant bounds.
            source=k
            basis='same-species'
        else:
            outcome[k]=('review','mixed-evidence' if len(kind)>1 else r['reason'],None)
            continue
        if any(p not in kept for p in path if p in targets) and basis!='obscure-anchor':
            outcome[k]=('wait','ancestor-pending',next(p for p in path if p in targets and p not in kept))
            continue
        if any(p not in targets for p in path) and basis!='obscure-anchor':
            outcome[k]=('review','incomplete-path',None)
            continue
        score=GRADES.index(proposed)
        if score>cap.get(k,5) or any(GRADES.index(kept[p])>score for p in path if p in kept):
            outcome[k]=('review','order-risk',None)
            continue
        kept[k]=proposed
        anchor[k]=source
        outcome[k]=('reuse-proposal',basis,source)
    # Collapse waiting cascades to the first independent blocker per form.
    for k in outcome:
        mode,basis,p=outcome[k]
        if mode!='wait':continue
        while p in outcome and outcome[p][0]=='wait':p=outcome[p][2]
        require(p in outcome and outcome[p][0] in ('needs-assessment','review') and
                p in set(parents(k)) and p[1]==k[1],'Dangling dependency')
        outcome[k]=(mode,basis,p)
    return outcome,kept

def main():
    cover=load(OUT/'coverage.json')
    check=load(OUT/'report.json')
    require(digest(OUT/'china-targets.tsv')==cover['hashes']['china-targets.tsv'] and
            digest(OUT/'grade-ledger.tsv')==check['sha256']['grade-ledger.tsv'],'Stale data')
    targets={(x['taxon_id'],x['identity']):x for x in records(OUT/'china-targets.tsv')}
    old=defaultdict(list)
    for x in records(OUT/'grade-ledger.tsv'):
        k=x['taxon_id'],x['identity']
        if k in targets:old[k].append(x)
    result,kept=split(targets,old)
    require(len(targets)==cover['china']['including_ancestors'] and
            len(result)==cover['china']['backlog'],'Coverage drift')
    waits=Counter(v[2] for v in result.values() if v[0]=='wait')
    counters=Counter(mode for mode,basis,p in result.values())
    def lines(keys):
        for k in keys:
            mode,why,p=result[k]
            t=targets[k]
            yield (k[0],k[1],t['name'],t['zh'],t['rank'],mode,why,kept.get(k,''),p[0] if p else '',
                   waits[k],','.join(sorted(set(x['source_grade'] for x in old[k]))))
    keys=sorted(result,key=lambda k:(-waits[k],int(targets[k]['depth']),k))
    head='taxon_id identity name zh rank action reason unchanged_grade depends_on waiting_descendants old_grades'
    write('grade-dependencies',head,lines(keys))
    write('grade-priority',head,lines(k for k in keys if result[k][0] in ('needs-assessment','review')))
    stats={'version':cover['version'],'draft_only':True,'total':len(result),'counts':counters,
           'reasons':Counter(reason for status,reason,p in result.values()),
           'waiting_on':len(waits),'first_50':sum(n for _,n in waits.most_common(50)),
           'hashes':{n:digest(OUT/n) for n in ['grade-dependencies.tsv','grade-priority.tsv','coverage.json']}}
    tmp=OUT/'dependencies.new'
    tmp.write_text(json.dumps(stats,ensure_ascii=False,indent=2),encoding='utf8')
    os.replace(tmp,OUT/'dependencies.json')
    print(counters,stats['reasons'],stats['first_50'])
if __name__=='__main__':main()
