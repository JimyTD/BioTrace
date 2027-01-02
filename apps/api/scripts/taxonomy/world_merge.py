"""Integrate sealed judgments with read-only RC2 and any documented parent reassessment."""
from world_zh import (WORK,BASE,ROOT,DB,SCORES,open_source,load,dump,pin,packet,records,write,
                      digest,parse,require,allowed,fallback,LEVEL)
from closeout import verify
from prepare import copy_new
from contextlib import closing
from collections import Counter,defaultdict
from functools import lru_cache

DEST=ROOT/'taxonomy-fixed-rc3'
ORDER=('N','R','SR','SSR','UR','LR')
def collect(complete=False):
    m=load(WORK/'manifest.json')
    require(digest(WORK/'targets.tsv')==m['targets'],'Target list changed')
    targets={v['taxon_id']:v for v in records(WORK/'targets.tsv')}
    require(len(targets)==m['total'] and sum(v['kind']=='species' for v in targets.values())==m['species'],'Scope mismatch')
    data={};scans={};checks={}
    for tag in m['packets']:
        rec=WORK/'receipts'/(tag+'.json')
        if not rec.exists():continue
        scans[tag]=packet(tag)
        checks[tag]=digest(rec)
    for k,v in targets.items():
        if v['packet'] in scans:data[k]=scans[v['packet']][int(v['i'])]
    if complete:require(len(data)==m['total'] and len(scans)==len(m['packets']),'Incomplete packets')
    decisions=WORK/'corrections'
    changed={}
    if decisions.exists():
        for path in sorted(decisions.glob('*.txt')):
            checks[path.name]=digest(path)
            for i,line in enumerate(path.read_text(encoding='utf-8-sig').splitlines(),1):
                if not line or line.startswith('#'):continue
                tag,pos,detail=line.split('|',2)
                ks=[k for k,r in targets.items() if r['packet']==tag and r['i']==pos]
                require(len(ks)==1 and ks[0] in data and ks[0] not in changed,'Bad correction: '+line)
                k=ks[0]
                data[k]=parse(str(i)+'|'+detail)
                changed[k]=path.name
    return m,targets,data,checks,changed

def reviewed_boundary(db,t,ans):
    # Only a documented member conflict can reopen an existing parent in the new copy.
    path=WORK/'reassessment.json'
    if not path.exists():return {}
    v=load(path)
    child,p=v['child'],v['parent']
    if child not in ans:return {}
    require(v['identity']=='O' and t[child]['effective_parent']==p and p not in t,'Unrelated parent review')
    prior=db.execute("SELECT grade,mode FROM s.score WHERE taxon_id=? AND identity='O'",(p,)).fetchone()
    require(prior==(v['prior'],'ordinary'),'Unexpected previous evidence')
    parent,second=map(parse,v['review'])
    first=ans[child]
    require(first['kind']==second['kind']==parent['kind']=='ordinary','Expected factual answers')
    require(max(LEVEL[g] for g in allowed(first['base'],first['appeal']))<LEVEL[prior[0]] and
            first['natural'] in allowed(second['base'],second['appeal']) and
            LEVEL[parent['final']]<=LEVEL[first['natural']] and v['basis'],'Unsupported revision')
    changes={(p,'O'):(parent['final'],'ordinary',None,'ancestor-revision')}
    for tid,g,mode in db.execute("SELECT taxon_id,grade,mode FROM s.score WHERE anchor=? AND identity='O'",(p,)):
        require(mode=='obscure' and g==fallback(prior[0]),'Unexpected fallback')
        if g!=fallback(parent['final']):
            changes[tid,'O']=(fallback(parent['final']),'obscure',p,'reanchored-revision')
    return changes

def bounds(db,t,ans):
    # Each ordinary row has one approved interval. An obscure row inherits
    # exactly once from the last ordinary ancestor, including across packets.
    parent={k:v['effective_parent'] for k,v in t.items()}
    revised=reviewed_boundary(db,t,ans)
    @lru_cache(None)
    def old(k):
        if not k:return None
        if (k,'O') in revised:return revised[k,'O'][:3]
        return db.execute("SELECT grade,mode,anchor FROM s.score WHERE taxon_id=? AND identity='O'",(k,)).fetchone()
    @lru_cache(None)
    def reference(k):
        p=parent[k]
        if p not in t:
            hit=old(p)
            if not hit:return None
            g,mode,anchor=hit
            require(mode in ('ordinary','obscure'),'Extinct ancestor')
            root=anchor if mode=='obscure' else p
            return root,LEVEL[old(root)[0]],mode=='obscure'
        if p not in ans or ans[p]['kind']=='review':return None
        if ans[p]['kind']=='ordinary':return p,None,False
        ref=reference(p)
        return (ref[0],ref[1],True) if ref else None
    allowed_levels={};adj=defaultdict(list);issues={};waiting=set()
    def interval(a):return [LEVEL[g]for g in allowed(a['base'],a['appeal'])]
    for k,a in ans.items():
        if a['kind']=='review':issues[k]='review';continue
        ref=reference(k)
        if ref is None:waiting.add(k);continue
        if a['kind']=='ordinary':
            allowed_levels[k]=interval(a)
            adj[ref[0]].append((k,ref[2]))
    bump=[LEVEL[fallback(x)]for x in ORDER]
    # Tighten only from supported descendants, then choose a natural grade top-down.
    bottom=sorted(allowed_levels,key=lambda k:-int(t[k]['depth']))
    for k in bottom:
        for child,via in adj[k]:
            high=max(allowed_levels[child])
            keep=[v for v in allowed_levels[k] if (bump[v] if via else v)<=high]
            if not keep:issues[child]='child-cap';continue
            allowed_levels[k]=keep
    chosen={}
    for k in reversed(bottom):
        root,score,via=reference(k)
        if score is None:
            if root not in chosen:waiting.add(k);continue
            score=LEVEL[chosen[root][0]]
        floor=bump[score] if via else score
        choices=[v for v in allowed_levels[k] if v>=floor]
        if not choices:
            issues[k]='parent-floor';continue
        natural=LEVEL[ans[k]['natural']]
        level=min(choices,key=lambda x:abs(x-natural))
        chosen[k]=(ORDER[level],'ordinary',None,'zh-reviewed' if level==natural else 'zh-range')
    for k,a in ans.items():
        if a['kind']!='obscure' or k in waiting:continue
        root,score,via=reference(k)
        if score is None:
            if root not in chosen:waiting.add(k);continue
            score=LEVEL[chosen[root][0]]
        chosen[k]=(ORDER[bump[score]],'obscure',root,'zh-obscure')
    return chosen,issues,waiting

def check(complete=False):
    m,t,a,checks,changed=collect(complete)
    with closing(open_source())as db:chosen,issues,waiting=bounds(db,t,a)
    print('Sealed',len(a),'resolved',len(chosen),'await parent',len(waiting),'review',Counter(issues.values()),'amended',len(changed))
    return m,t,a,checks,changed,chosen,issues,waiting

def inspect():
    m,t,a,checks,changed,chosen,issues,waiting=check()
    def info(k):
        if k not in t:return 'previous'
        v=t[k];vote=a.get(k,{})
        return f"{v['packet']}/{v['i']} {v['name']} {v['zh']} {vote.get('base')}{vote.get('appeal')} {vote.get('natural')}>{chosen.get(k,['?'])[0]} {vote.get('note')}"
    with closing(open_source())as db:
        for k,problem in issues.items():
            p=t[k]['effective_parent']
            if p not in t:
                parent=db.execute("SELECT t.canonical,s.grade,s.mode FROM taxon t JOIN s.score s USING(taxon_id) WHERE t.taxon_id=? AND identity='O'",(p,)).fetchone()
            else:parent=info(p)
            print(problem,info(k),'<=',parent)
    print('adjusted',sum(row[-1]=='zh-range' for row in chosen.values()))

if __name__=='__main__':inspect()
