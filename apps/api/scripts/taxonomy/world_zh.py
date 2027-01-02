"""Restartable, additive review of the named, previously unrated global species."""
import json,os,sqlite3,argparse
from collections import Counter, defaultdict
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from ingest import ROOT,A,B,C,CO,digest,require,load
from branch_batch import write,records
from branch_grades import parse,allowed,fallback,LEVEL
BASE=ROOT/'taxonomy-fixed-rc2'
WORK=ROOT/'taxonomy-world-zh-r1'
DB=BASE/'catalogue/catalogue.sqlite'
SCORES=BASE/'scores/scores.sqlite'
GROUPS=6
def dump(p,v):
    with p.open('x',encoding='utf8') as w:
        json.dump(v,w,indent=2,ensure_ascii=False)
        w.write('\n')
def open_source():
    db=sqlite3.connect(DB.as_uri()+'?mode=ro&immutable=1',uri=True)
    db.execute('ATTACH ? AS s',(SCORES.as_uri()+'?mode=ro&immutable=1',))
    db.execute('PRAGMA query_only=ON')
    db.execute('PRAGMA cache_size=-393216')
    return db
def pin():
    base=load(BASE/'catalogue/report.json')
    report=load(BASE/'scores/report.json')
    require(base['snapshot']==report['version'] and
            base['sha256'][DB.name]==report['catalogue_sha256']==digest(DB) and
            report['hashes'][SCORES.name]==digest(SCORES) and report['now']==423571,'Invalid RC2')
    return dict(version=base['snapshot'],grade_version=report['grade_version'],catalogue=report['catalogue_sha256'],
                scores=report['hashes'][SCORES.name],count=report['now'])
def read_scope(db):
    # The same query that generated the approved count. A species is dispatched only once.
    goals=set(r[0] for r in db.execute("""SELECT DISTINCT t.taxon_id FROM display_zh_name n JOIN taxon t USING(taxon_id)
        WHERE t.state='candidate' AND t.rank='species' AND t.canonical NOT LIKE 'Homo %'
        AND NOT EXISTS (SELECT 1 FROM s.score s WHERE s.taxon_id=t.taxon_id)"""))
    @lru_cache(None)
    def path(k):
        par,rank,name,kingdom,state,depth,grade,mode,anchor,zh=db.execute("""SELECT t.parent_id,t.rank,t.canonical,t.kingdom,
            t.state,t.depth,q.grade,q.mode,q.anchor,(SELECT label FROM display_zh_name WHERE taxon_id=t.taxon_id
            AND identity='O' ORDER BY priority,label LIMIT 1) FROM taxon t
            LEFT JOIN s.score q ON t.taxon_id=q.taxon_id AND q.identity='O' WHERE t.taxon_id=?""",(k,)).fetchone()
        above=path(par) if par and rank not in ('kingdom','domain') else []
        require(not above or depth>above[-1]['depth'],'Broken lineage')
        return above+[dict(taxon_id=k,rank=rank,name=name,kingdom=kingdom,state=state,depth=depth,
             grade=grade,mode=mode,anchor=anchor,zh=zh or '',parent_id=par)]
    target={}
    for tid in sorted(goals):
        p=path(tid)
        require(not any(n['name']=='Homo' and n['rank']=='genus' for n in p),'Human')
        for i,n in enumerate(p):
            k=n['taxon_id']
            if n['grade'] or n['state']!='candidate' or k in target:continue
            require(db.execute("SELECT 1 FROM form WHERE taxon_id=? AND identity='O'",(k,)).fetchone(),'Unknown identity')
            target[k]=dict(n,kind='species' if k in goals else 'support',
                scope=' > '.join(x['name'] for x in p[:i]),
                sort=tuple((x['name'],x['taxon_id']) for x in p[:i+1]))
    require(len(goals)==9398 and len(target)==14228 and goals<=target.keys(),'Wrong baseline')
    return target,path
def prepare():
    require(not WORK.exists(),'Resume via status. Do not generate another dispatch over this one.')
    prior=pin()
    with closing(open_source()) as db:
        t,path=read_scope(db)
        # Order by tree, not by grade, and distribute complete sequential ranges.
        ordered=sorted(t,key=lambda k:t[k]['sort'])
        paths={k:path(k) for k in ordered}
    stage=WORK.with_name(WORK.name+f'-{os.getpid()}.building')
    stage.mkdir()
    (stage/'packets').mkdir()
    (stage/'receipts').mkdir()
    sheet=(B/'paper.txt').read_text(encoding='utf-8-sig').splitlines()
    rules='\n'.join(sheet[:5])+"""
本次所有行均为普通型 O。中文只提示名字，未在中国清单内、台湾译名或拉丁词根均不能推出仅境外，地域未知用?。事实不足允许低置信，绝不从名录收录推断丰度。高阶节点按普通成员的合并机会。看见和认出分开，勿因名字难认加分。要逐行读全体，利用组内共性，检查例外。上级若有明确的普通代表应尽量按事实答。低把握可给范围。完全缺独立认识才选僻。真实存续疑义或分类冲突交审。禁止按编号规律、词根、类别自动分配，禁止默认剩余全僻。
#开头为父链背景，不是题目。题目为 序号 父号 阶元 学名 [中文]，父号@档是最近已评有效上级，^名称是跨包待评上级，其余为同包父号。另有数字表示目标后代数量，非总种数。不要给背景重复作答。大组分开，不必推测跨包结果。
答案仅三种，半角竖线，末尾短据1至18字。普通示例 1|区c斑10|SR/SSR|+|SSR|SSR|M|组|林缘花丛留意可见 。置信H/M/L，依据自/组/异/缺。无附带名录，两个落点相同。明确生僻示例 2,5-7|僻|无独立生态认识 。冲突示例 3|审|存续有疑点 。允许任意确实共用完整答案的号显式合列，含首尾，必须覆盖每号一次，不可省略、自造占位或取补集。生僻只写短行，程序按最近有依据的上级只奖一次。不要交代码。
"""
    (stage/'paper.txt').write_text(rules,encoding='utf8')
    mapping=[]
    packets={}
    sizes=Counter()
    desc=Counter(x['taxon_id'] for k in ordered if t[k]['kind']=='species' for x in paths[k][:-1])
    for g in range(GROUPS):
        part=ordered[len(ordered)*g//GROUPS:len(ordered)*(g+1)//GROUPS]
        for j in range(6):
            group=part[len(part)*j//6:len(part)*(j+1)//6]
            tag=f'w{g+1}-{j+1:02}'
            folder=stage/'packets'/tag
            folder.mkdir()
            ids={k:str(i) for i,k in enumerate(group,1)}
            lines=[];prev=None
            for k in group:
                v=t[k];p=paths[k]
                parent=next((q for q in p[-2::-1] if q['state']=='candidate'),None)
                anchor=parent['taxon_id'] if parent else ''
                if anchor in ids:par=ids[anchor]
                elif parent and parent['grade']:par='@'+parent['grade']
                elif parent:par='^'+parent['name']
                else:par='-'
                branch=' > '.join(q['name'] for q in p if q['rank'] in ('kingdom','phylum','class','order','family') and q!=p[-1])
                if branch!=prev:
                    lines.append('# '+branch)
                    prev=branch
                rank={'species':'种','genus':'属','family':'科','subfamily':'亚科','subgenus':'亚属','tribe':'族','order':'目'}.get(v['rank'],v['rank'])
                line=f"{ids[k]} {par} {rank} {v['name']} {v['zh']}"
                if desc[k]:line+=f" [{desc[k]}]"
                lines.append(line.rstrip())
                mapping.append((tag,ids[k],k,'O',v['kind'],v['kingdom'],v['rank'],v['name'],v['zh'],v['depth'],v['parent_id'],anchor,v['scope']))
                sizes[v['kingdom']]+=1
            (folder/'input.txt').write_text('\n'.join(lines)+'\n',encoding='utf8')
            packets[tag]=dict(n=len(ids),sha256=digest(folder/'input.txt'),first=t[group[0]]['name'],last=t[group[-1]]['name'])
    write(stage/'targets.tsv','packet i taxon_id identity kind kingdom rank name zh depth parent_id effective_parent lineage',mapping,new=True)
    dump(stage/'manifest.json',dict(rubric='BioTrace 1.0 r11',base=prior,total=len(t),species=9398,kingdoms=sizes,
        packets=packets,targets=digest(stage/'targets.tsv'),rules=digest(stage/'paper.txt')))
    stage.rename(WORK)
    print('Issued',len(t),len(packets),sizes)
def validate(text,n):
    out={}
    for line in text.strip().splitlines():
        if not line.strip():continue
        ids,sep,detail=line.strip().partition('|')
        require(sep,'Missing |')
        for item in ids.split(','):
            lo,_,hi=item.strip().partition('-')
            start,end=int(lo),int(hi or lo)
            require(1<=start<=end<=n,'Invalid index '+item)
            for i in range(start,end+1):
                require(i not in out,'Duplicate '+str(i))
                out[i]=parse(str(i)+'|'+detail)
    missing=sorted(set(range(1,n+1))-set(out))
    require(not missing,'Missing '+str(missing))
    return out
def packet(tag,seal=False):
    m=load(WORK/'manifest.json')
    meta=m['packets'][tag]
    d=WORK/'packets'/tag
    f=d/'answers.txt'
    require(digest(d/'input.txt')==meta['sha256'] and digest(WORK/'paper.txt')==m['rules'],'Packet changed')
    data=f.read_bytes()
    ans=validate(data.decode('utf-8-sig'),meta['n'])
    receipt=WORK/'receipts'/(tag+'.json')
    info=dict(input=meta['sha256'],answers=digest(f),count=len(ans),by_kind=Counter(a['kind'] for a in ans.values()))
    require(f.read_bytes()==data,'Answer changed during check')
    if receipt.exists():require(load(receipt)==info,'Sealed answer changed')
    elif seal:
        tmp=receipt.with_suffix(f'.{os.getpid()}.building')
        dump(tmp,info)
        tmp.rename(receipt)
    return ans
def status():
    m=load(WORK/'manifest.json')
    require(digest(WORK/'targets.tsv')==m['targets'],'Dispatch changed')
    done=Counter();left=[];t=Counter()
    for tag in m['packets']:
        f=WORK/'packets'/tag/'answers.txt'
        if not f.exists():
            require(not (WORK/'receipts'/(tag+'.json')).exists(),'Missing sealed answer')
            left.append(tag);continue
        try:a=packet(tag,True)
        except ValueError as e:
            if (WORK/'receipts'/(tag+'.json')).exists():raise
            print('Needs completion',tag,str(e)[:80]);left.append(tag);continue
        done[tag[:2]]+=len(a);t.update(v['kind'] for v in a.values())
    print('Sealed',sum(t.values()),'of',m['total'],dict(done),dict(t),'remaining',','.join(left))
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('command',choices=['prepare','status','check'])
    p.add_argument('tag',nargs='?')
    args=p.parse_args()
    if args.command=='prepare':prepare()
    elif args.command=='status':status()
    else:print(args.tag,Counter(v['kind'] for v in packet(args.tag,True).values()))
