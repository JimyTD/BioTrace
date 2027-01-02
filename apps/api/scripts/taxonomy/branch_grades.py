"""Join blind branch reviews to the immutable Chinese identity snapshot.
No model is called here. Retain the old factual answers, no silent grade creation.
"""
from collections import Counter, defaultdict
from dataclasses import dataclass
import argparse
import json
import os
import runpy
import sqlite3
from contextlib import closing

from branch_batch import WORK,RUBRIC,OUT,V,chain,key,verify,write
from grades import GRADES
from preferred_zh import apply_labels
from ingest import A,B,C,load,digest,require,search_name
from project_alignment import records

rubric=runpy.run_path(str(RUBRIC))
parse,allowed,fallback=(rubric[n] for n in ('parse','allowed','fallback'))
LEVEL={g:i for i,g in enumerate(GRADES)}

def read_packet(folder,targets,expected):
    path=folder/'input.tsv'
    require(digest(path)==expected['sha256'],'Input changed '+str(folder))
    if 'answer_sha256' in expected:
        require(digest(folder/'answers.txt')==expected['answer_sha256'],'Rebased answers changed '+str(folder))
    if 'compact' in expected:
        require(digest(folder/'compact.txt')==expected['compact'],'Condensed input changed '+str(folder))
    task=list(records(path))
    raw=(folder/'answers.txt').read_text(encoding='utf-8-sig').splitlines()
    require(len(raw)==len(task)==expected['count'],'Missing answer '+folder.name)
    result={}
    for pos,(entry,text) in enumerate(zip(task,raw,strict=True),1):
        k=key(entry)
        a=parse(text)
        require(k not in result and a['i']==pos==int(entry['i']),f'Invalid position {folder.name} {pos}')
        require(k in targets and all(entry[c]==targets[k][c] for c in ('name','rank','identity')),
                'Unexpected card key '+str(k))
        result[k]=dict(a,packet=folder.name)
    return result

def packets(targets,manifest,extra=()):
    data={};hashes={}
    for job,meta in manifest['groups'].items():
        packet=read_packet(WORK/job,targets,meta)
        require(not data.keys()&packet.keys(),'Overlapping packets')
        data.update(packet)
        hashes[job]=digest(WORK/job/'answers.txt')
    require(len(data)==manifest['assigned'],'Wrong number of judgments')
    for name in extra:
        require(name.isascii() and name.replace('-','').isalnum(),'Invalid addendum name')
        folder=WORK/name
        meta=load(folder/'packet.json')
        require(meta['version']==V and meta['base']==digest(WORK/'manifest.json'),'Unrelated revision')
        require(all(hashes.get(tag)==checksum for tag,checksum in meta['previous'].items()),'Previous answer files changed')
        require(meta['purpose'] in ('extend','resolve','bounds') and name not in hashes,'Invalid or repeated packet')
        incoming=read_packet(folder,targets,meta)
        if meta['purpose']=='bounds':
            before=WORK/meta['run']
            require(load(before/'report.json')['answer_sha256']==meta['previous'],'Unbound appeal')
            previous={key(r):r for r in records(before/'candidates.tsv') if key(r) in incoming}
            order=order_graph(targets)
            for k,v in incoming.items():
                # A new, documented encounter path to a member can lower a
                # stale parent floor. No change is made to the imported answers.
                r=previous[k]
                require(r['kind']=='ordinary' and v['kind']=='ordinary' and
                        LEVEL[v['final']]<=LEVEL[r['grade']],'Only a reviewed lower bound may be adopted')
                require(any((uid,k[1]) in data and data[uid,k[1]]['kind']=='ordinary'
                            and k in list(chain(order,(uid,k[1])))[1:] and
                            LEVEL[r['grade']]>max(LEVEL[g] for g in allowed(data[uid,k[1]]['base'],data[uid,k[1]]['appeal']))
                            for uid in meta['related'][k[0]]),'No concrete conflicting member')
                v['revises']=r['grade']
                data[k]=v
            hashes[name]=digest(folder/'answers.txt')
            continue
        for k,v in incoming.items():
            require(not targets[k]['draft_grade'],'Old grade cannot be overwritten')
            if k in data:
                require(meta['purpose']=='resolve' and data[k]['packet'] in meta['previous'],
                        'Cannot override an unrelated answer')
            data[k]=v
        hashes[name]=digest(folder/'answers.txt')
    return data,hashes

def observation_unit(r,rows):
    units=sorted(set(x['unit'] for x in rows if x.get('unit')))
    if units:return ' / '.join(units)
    if r['identity']=='D':return '驯化群体'
    return {'Animalia':'野生个体','Plantae':'生长植株或藻体','Fungi':'生长实体或出菇体'}.get(
           r['kingdom'],'按题面区分显微个体和可见实体')

def source_exceptions(t):
    """Carry forward explicit XR referrals and noncollectible identities.
    An old, narrower synonym is not evidence that the entire live genus is extinct.
    """
    refs=defaultdict(list)
    for x in records(A/'china-final/exceptions.tsv'):
        if x['category'] in ('xr','noncollectible'):refs[x['key'][2:]].append(x)
    result={}
    for r in records(OUT/'cn-identities.tsv'):
        for x in refs.get(r['external'],()):
            k=r['taxon_id'],x['key'][0]
            if k not in t:continue
            if x['category']=='xr' and t[k]['name']!=x['name'] and t[k]['draft_grade']:
                continue
            require(not t[k]['draft_grade'],'Old accepted grade collides with exclusion '+t[k]['name'])
            result[k]='survival-review' if x['category']=='xr' else 'not-collectible'
    return result

def direct_answer(r,rows):
    """An identified current name supplies evidence even if an old alias was
    obscure. Require agreement of all old grades and a single observation unit.
    """
    if len(rows)<2 or len({x['final'] for x in rows})!=1:return None
    if {x['kind'] for x in rows}!={'ordinary','obscure'}:return None
    if len({x['unit'] for x in rows})!=1 or any(
            (x['kingdom'],x['rank'])!=(r['kingdom'],r['rank']) for x in rows):return None
    return next((x for x in rows if x['kind']=='ordinary' and x['name']==r['name']
                 and x['facts'] and x['facts']!='?????' and x['note']),None)

def check_moves(t,deps,old):
    """Recover only independent ordinary answers where a move did not
    change the referent. An unresolved or split higher group cannot qualify.
    """
    from align import authors,same_author
    from ingest import COL
    src={v['external']:v for v in records(OUT/'cn-identities.tsv')}
    children=defaultdict(set)
    for key0,row in src.items():
        if row['parent']:children[row['parent']].add(key0)
    valid={}
    groups={}
    with closing(sqlite3.connect((OUT/'catalogue.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute('ATTACH ? AS raw',((OUT/'sources.sqlite').as_uri()+'?mode=ro&immutable=1',))
        db.execute('PRAGMA query_only=ON')
        for k,dep in deps.items():
            if dep['action']!='review' or k[1]!='O':continue
            rows=old.get(k,[])
            if dep['reason']=='mixed-evidence' and direct_answer(t[k],rows):
                valid[k]='accepted-name-evidence'
                continue
            if dep['reason']!='check-parent':continue
            if len(rows)!=1:continue
            x=rows[0]
            if x['part']!='A' or x['kind']!='ordinary' or x['rank']!=t[k]['rank'] or x['kingdom']!=t[k]['kingdom']:continue
            ext=x['key'][2:]
            record=src.get(ext)
            if not record or record['taxon_id']!=k[0] or record['name']!=x['name']:continue
            if not x['note'] or not x['facts'] or x['facts']=='?????':continue
            if record['rank']=='species' and record['reason']=='author-match':
                # Confirm the source name itself is a synonym of this species
                # in the backbone, with a unique author-supported target.
                links=db.execute("""SELECT a.taxon_id,u.author FROM raw.usage u
                    JOIN alignment a ON a.source=u.source AND a.external=u.target
                    JOIN taxon t ON t.taxon_id=a.taxon_id
                    WHERE u.lookup=? AND u.source=? AND u.status='synonym' AND u.rank='species'
                     AND t.rank='species' AND t.state='candidate' AND t.kingdom=?""",
                    (search_name(record['name']),COL,record['kingdom']))
                ids={tid for tid,au in links if same_author(authors(au),authors(record['author']))}
                if ids=={k[0]}:valid[k]='verified-name-change'
            elif (record['rank'] in ('genus','family','order') and record['name']==record['canonical']
                    and record['reason'] in ('member-match','name-branch','name-parent') and children[ext]):
                groups[k]=ext
    # Compare complete sets of Chinese species below the old and present branch.
    # Any unlinked original member or new Chinese species in this branch vetoes reuse.
    original=defaultdict(set)
    current=defaultdict(set)
    group_ids=set(groups.values())
    for x,v in src.items():
        if v['rank']!='species':continue
        i=v['parent']
        while i in src:
            if i in group_ids:original[i].add(x)
            i=src[i]['parent']
        for candidate in chain(t,(v['taxon_id'],'O')):
            if candidate in groups:current[candidate].add(x)
    for k,ext in groups.items():
        if original[ext] and current[k]==original[ext]:valid[k]='same-members'
    return valid

def archive(t):
    """Validate the original decision kind and actual response, not merely the letter."""
    needed={}
    for r in records(OUT/'grade-ledger.tsv'):
        k=key(r)
        if k not in t:continue
        key0=r['part'],r['old_key']
        require(key0 not in needed,'Duplicate old entry')
        needed[key0]=k,r['kind'],r['source_grade']
    result=defaultdict(list)
    hashes={}
    for part,folder in zip('ABC',(A,B,C),strict=True):
        f=folder/'release/candidates.tsv'
        hashes[part]=digest(f)
        for r in records(f):
            key0=part,r['key']
            if key0 not in needed:continue
            k,kind,grade=needed.pop(key0)
            require(r['kind']==kind and r['final']==grade and r['identity']==k[1] and
                    r['status']=='accepted' and not r['technical'],'Unusable prior '+str(key0))
            if kind=='ordinary':
                require(grade in allowed(r['base'],r['appeal']),'Out-of-bounds old grade '+str(key0))
            else:require(kind=='obscure','Unresolved source kind')
            result[k].append(dict(part=part,**{x:r[x] for x in (
                 'key','kind','rank','kingdom','name','facts','base','appeal','natural','final',
                 'confidence','mode','note','anchor','anchor_grade','batch','i','unit')}))
    require(not needed,'Archive missing old answers')
    return result,hashes

@dataclass(frozen=True)
class Pick:
    grade:str
    mode:str
    anchor:tuple|None
    reason:str

def parent(t,k):
    return t[k]['parent_id'],k[1]

def order_graph(t):
    """Enforce grade order through inactive ranks without treating those ranks
    as rated. Never use a contracted path to identify an obscure anchor."""
    graph=t.copy()
    with closing(sqlite3.connect((OUT/'catalogue.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        for k,r in t.items():
            up=r['parent_id']
            if r['rank']=='kingdom' or not up or (up,k[1]) in t:continue
            seen=set()
            while up and (up,k[1]) not in t:
                require(up not in seen,'Cyclic inactive path')
                seen.add(up)
                row=db.execute('SELECT parent_id FROM taxon WHERE taxon_id=?',(up,)).fetchone()
                require(row is not None,'Missing actual parent')
                up=row[0]
            if up:
                require(int(t[up,k[1]]['depth'])<int(r['depth']),'Invalid ancestor depth')
                graph[k]=dict(r,parent_id=up)
    return graph

def known_bounds(t,known,ordered):
    """Strict ancestor minimum and strict descendant maximum for independent evidence."""
    floors={};caps={};low={};high={}
    for k in ordered:
        floor=low.get(parent(t,k),0)
        floors[k]=floor
        low[k]=max(floor,LEVEL[known[k]]) if k in known else floor
    for k in reversed(ordered):
        limit=high.get(k,5)
        caps[k]=limit
        p=parent(t,k)
        high[p]=min(high.get(p,5),limit,LEVEL[known[k]] if k in known else 5)
    return floors,caps

def compute(t,deps,old,fresh,moves=None,special=None,order=None):
    """Fixed old decisions constrain both directions. Only a fresh answer's own
    interval can move. Unsolved order conflicts remain open, never forced.
    """
    moves=moves or {}
    special=special or {}
    order=order or t
    ordered=sorted(t,key=lambda k:(int(t[k]['depth']),k))
    active=set(t)-set(deps)
    require(active=={k for k,v in t.items() if v['draft_grade']},'Baseline differs')
    reopened=active.intersection(fresh)
    require(set(fresh)<=set(deps)|reopened,'Unknown key in review')
    for k in reopened:
        a=fresh[k]
        require(a.get('revises')==t[k]['draft_grade'] and a['kind']=='ordinary'
                and LEVEL[a['final']]<=LEVEL[a['revises']] and len(old[k])==1 and old[k][0]['kind']=='ordinary',
                'Fresh batch includes already graded cards without approved evidence')
    require(set(special)<=deps.keys(),'Exception on fixed card')
    prior={};opaque=set();waiting={};broken=dict(special);pending={}
    for k in ordered:
        r=t[k]
        if k in fresh or k in special:continue
        rows=old.get(k,[])
        # The old, *explicit* obscure answers may differ solely because they
        # were derived from different ancestors. Re-evaluate the new chain,
        # never one of the conflicting letters. Don't infer obscurity from a gap.
        reanchor=(k in deps and deps[k]['reason'] in ('anchor-grade-changed','merge-grade-conflict')
                  and rows and all(x['kind']=='obscure' for x in rows))
        if k not in active and k not in moves and not reanchor and deps[k]['action'] not in ('wait','reuse-proposal'):continue
        if moves.get(k)=='accepted-name-evidence':
            a=direct_answer(r,rows)
            require(a is not None,'Mixed evidence changed')
            waiting[k]=a['final']
            continue
        require(rows and len({x['kind'] for x in rows})==1 and
                (reanchor or len({x['final'] for x in rows})==1),'Invalid inheritance')
        prior_grade=rows[0]['final']
        require(prior_grade in LEVEL and (k not in active or prior_grade==r['draft_grade']),'Old grade mismatch')
        if any((x['rank'],x['kingdom'])!=(r['rank'],r['kingdom']) for x in rows) and k not in active:
            broken[k]='scope-change'
            continue
        if rows[0]['kind']=='obscure':opaque.add(k)
        elif k in active:prior[k]=prior_grade
        elif deps[k]['action']=='reuse-proposal':
            require(deps[k]['unchanged_grade']==prior_grade,'Unverified reuse')
            prior[k]=prior_grade
        else:waiting[k]=prior_grade
    for k in reopened:prior[k]=fresh[k]['final']
    floor,cap=known_bounds(order,prior,ordered)
    limits={}
    # Never suppress a known member merely to justify a new obscure group.
    has_member=set()
    for k in reversed(ordered):
        if k in special:continue
        a=fresh.get(k)
        if a and k not in reopened:
            if a['kind']=='review':broken[k]='expert-review'
            elif a['kind']=='obscure':
                if k in has_member:broken[k]='member-facts'
                elif any(v['kind']=='ordinary' for v in old.get(k,())):broken[k]='prior-facts'
                else:opaque.add(k)
            else:
                interval=allowed(a['base'],a['appeal'])
                lo,hi=max(floor[k],LEVEL[interval[0]]),min(cap[k],LEVEL[interval[-1]])
                if lo>hi:broken[k]='outside-known-bounds'
                else:limits[k]=[lo,hi]
        if (k in prior or k in waiting or k in has_member or
            (a and a['kind']=='ordinary') or any(v['kind']=='ordinary' for v in old.get(k,()))):
            has_member.add(parent(order,k))
        if k in opaque and k not in active and k in has_member:
            broken[k]='member-facts'
    below={}
    for k in reversed(ordered):
        ceiling=below.get(k,5)
        if k in limits:
            lo,hi=limits[k]
            if lo>ceiling:
                del limits[k]
                broken[k]='incompatible-child'
            else:
                limits[k][1]=min(hi,ceiling)
                ceiling=limits[k][1]
        p=parent(order,k)
        below[p]=min(below.get(p,5),ceiling)
    picked={}
    for k in ordered:
        if k in broken:continue
        r=t[k]
        a=fresh.get(k)
        if k in prior:
            picked[k]=Pick(prior[k],'ordinary',None,'ancestor-revision' if k in reopened else
                           'prior' if k in active else 'same-answer')
            continue
        if k not in opaque and k not in limits and k not in waiting:continue
        ancestors=list(chain(t,k))[1:]
        minimum=max([LEVEL[picked[j].grade] for j in chain(order,k) if j in picked]+[0])
        if k in limits:
            lo,hi=limits[k]
            if minimum>hi:
                broken[k]='parent-outside-range'
                continue
            g=GRADES[min(hi,max(lo,minimum,LEVEL[a['final']]))]
            picked[k]=Pick(g,'ordinary',None,'reviewed' if g==a['final'] else 'within-range')
        elif k in waiting:
            missing=next((x for x in ancestors if x not in picked),None)
            if missing:pending[k]=missing
            elif t[ancestors[-1] if ancestors else k]['rank']!='kingdom':broken[k]='ancestry-gap'
            elif not minimum<=LEVEL[waiting[k]]<=min(cap[k],below.get(k,5)):broken[k]='reuse-order'
            else:picked[k]=Pick(waiting[k],'ordinary',None,moves.get(k,'same-after-parent'))
        else:
            p=parent(t,k)
            if p not in picked:
                if p in t:pending[k]=p
                else:broken[k]='no-anchor'
                continue
            root=p if picked[p].mode=='ordinary' else picked[p].anchor
            require(root in picked and picked[root].mode=='ordinary','Unsupported anchor')
            g=fallback(picked[root].grade)
            if not minimum<=LEVEL[g]<=min(cap[k],below.get(k,5)):
                broken[k]='fallback-order'
                continue
            if k in active and g!=r['draft_grade']:
                require(root in fresh and fresh[root].get('revises') and
                        r['draft_grade']==fallback(fresh[root]['revises']),'Existing fallback changed: '+r['name'])
                picked[k]=Pick(g,'obscure',root,'reanchored-revision')
                continue
            flag='prior' if k in active else ('reviewed-obscure' if a else
                 ('anchor-reused' if all(g==x['final'] for x in old[k]) else 'anchor-recomputed'))
            picked[k]=Pick(g,'obscure',root,flag)
    require(active<=picked.keys(),'Lost a baseline grade')
    return picked,broken,pending

def verify_picks(t,picked,fresh,old,order=None):
    total=Counter()
    for k,v in picked.items():
        require(k in t and v.grade in GRADES,'Invalid candidate')
        nearest=None
        for a in chain(order or t,k):
            if a==k:continue
            if a not in picked:
                if v.mode=='obscure' and not nearest:raise ValueError('Obscure grade skips unknown ancestor')
                continue
            total['links']+=1
            if LEVEL[v.grade]<LEVEL[picked[a].grade]:raise ValueError('Order conflict '+str((k,a)))
            if nearest is None and picked[a].mode=='ordinary':nearest=a
        if v.mode=='obscure':
            require(v.anchor in set(chain(t,k)),'Obscure grade cannot skip an inactive ancestor')
            require(v.anchor==nearest and nearest and k[1]==nearest[1] and
                v.grade==fallback(picked[nearest].grade),'Repeated obscure reward')
            require((k in fresh and fresh[k]['kind']=='obscure') or (k not in fresh and
                    old[k] and all(x['kind']=='obscure' for x in old[k])),'Undocumented fallback')
        elif k in fresh:
            a=fresh[k]
            require(v.grade in allowed(a['base'],a['appeal']),'Changed outside permitted interval')
        elif v.reason=='accepted-name-evidence':
            support=direct_answer(t[k],old[k])
            require(support and support['final']==v.grade,'Insufficient current-name evidence')
        else:
            require(all(x['kind']=='ordinary' and v.grade==x['final'] for x in old[k]),'Unreviewed grade change')
        if t[k]['draft_grade'] and t[k]['draft_grade']!=v.grade:
            require(v.reason in ('ancestor-revision','reanchored-revision') and
                    fresh[k if v.mode=='ordinary' else v.anchor].get('revises'),'Regraded baseline')
        total[v.mode]+=1
    return total

def pending_list(t,deps,picked,broken,waiting):
    waits=Counter()
    remaining=set(t)-picked.keys()
    require(remaining<=deps.keys() and (set(broken)|set(waiting))<=remaining,'Pending key drift')
    unresolved={}
    for k in remaining:
        p=k
        seen=set()
        while p in waiting:
            require(p not in seen and waiting[p] in remaining,'Invalid dependency')
            seen.add(p)
            p=waiting[p]
        if k!=p:waits[p]+=1
        unresolved[k]=p
    def line(k):
        p=unresolved[k]
        reason=broken.get(k,'parent-pending' if k!=p else deps[k]['reason'])
        phase='wait' if k!=p else ('needs-assessment' if reason=='no-prior' else 'review')
        if reason in ('survival-review','not-collectible','expert-review'):phase='separate'
        return (*k,t[k]['name'],t[k]['zh'],t[k]['rank'],phase,reason,p[0] if p!=k else '',waits[k])
    return [line(k) for k in sorted(remaining,key=lambda k:(-waits[k],int(t[k]['depth']),k))]

def constraints(t,old,picked,unresolved,fresh):
    """Witnesses used only for after-the-fact conflict review, never an initial grade hint."""
    children=defaultdict(list)
    for k in picked:
        if picked[k].mode!='ordinary':continue
        for a in chain(t,k):
            if a!=k and a in unresolved:children[a].append(k)
    def label(k):
        note=fresh[k]['note'] if k in fresh else old[k][0]['note']
        return t[k]['name']+' '+t[k]['zh']+' '+picked[k].grade+' '+note
    for k in unresolved:
        prev=[a for a in chain(t,k) if a!=k and a in picked]
        below=sorted(children[k],key=lambda q:(LEVEL[picked[q].grade],int(t[q]['depth']),q))
        sample=below[:3]
        old_notes=' / '.join(dict.fromkeys(x['name']+' '+x['final']+' '+x['note'] for x in old.get(k,[])))
        yield (*k,t[k]['name'],t[k]['zh'],t[k]['rank'],unresolved[k],
               t[prev[0]]['name']+' '+picked[prev[0]].grade if prev else '',
               ' / '.join(label(c) for c in sample),old_notes)

HEAD='taxon_id identity name zh rank action reason depends_on waiting_descendants'

def publish(t,deps,old,fresh,picked,broken,waiting,meta,hashes,reviewed,dest):
    order=order_graph(t)
    checked=verify_picks(t,picked,fresh,old,order)
    outstanding=pending_list(t,deps,picked,broken,waiting)
    require(len(picked)+len(outstanding)==len(t),'Unaccounted target')
    require(not dest.exists(),'Keep previous result, choose a new run name')
    tmp=dest.with_name(dest.name+f'-{os.getpid()}.building')
    tmp.mkdir()
    def emit(name,header,rows):
        write(tmp/(name+'.tsv'),header,rows,new=True)
    zh_delta=apply_labels(t)
    emit('preferred-names','taxon_id identity name previous preferred',((*k,*v) for k,v in sorted(zh_delta.items())))
    fields='taxon_id identity name zh rank depth parent_id grade kind anchor method source facts base appeal natural submitted confidence mode note observation_unit anchor_grade'
    def result(k):
        v=picked[k]
        r=t[k]
        a=fresh.get(k)
        source=(a['packet']+'#'+str(a['i']) if a else ','.join(
                x['part']+'/'+x['batch']+'#'+x['i'] for x in old[k]))
        ans=a or (direct_answer(r,old[k]) if v.reason=='accepted-name-evidence' else old[k][0])
        return (*k,r['name'],r['zh'],r['rank'],r['depth'],r['parent_id'],v.grade,v.mode,
                v.anchor[0] if v.anchor else '',v.reason,source,*(ans.get(f) or '' for f in (
                'facts','base','appeal','natural','final')),ans.get('confidence') or 'L',
                ans.get('mode') or '',ans['note'],observation_unit(r,old.get(k,[])),
                picked[v.anchor].grade if v.anchor else '')
    emit('candidates',fields,(result(k) for k in sorted(picked)))
    emit('changes',fields,(result(k) for k in sorted(picked) if k in deps))
    emit('revisions','taxon_id identity rank name old_grade new_grade reason source',
         ((*k,t[k]['rank'],t[k]['name'],t[k]['draft_grade'],p.grade,p.reason,
           fresh[k if p.mode=='ordinary' else p.anchor]['packet']) for k,p in sorted(picked.items())
          if t[k]['draft_grade'] and t[k]['draft_grade']!=p.grade))
    emit('remaining',HEAD,outstanding)
    emit('priority',HEAD,(x for x in outstanding if x[5] in ('review','needs-assessment')))
    emit('separate',HEAD,(x for x in outstanding if x[5]=='separate'))
    emit('judgments','taxon_id identity name zh rank packet i kind facts base appeal natural final confidence mode note applied issue',
         ((*k,t[k]['name'],t[k]['zh'],t[k]['rank'],*(a.get(col) or '' for col in (
              'packet','i','kind','facts','base','appeal','natural','final','confidence','mode','note')),
            picked[k].grade if k in picked else '',broken.get(k,'waiting' if k in waiting else ''))
            for k,a in sorted(fresh.items())))
    emit('issues','taxon_id identity name zh rank issue prior_ancestor ordinary_members old_evidence',
         constraints(order,old,picked,dict(sorted(broken.items())),fresh))
    owners=Counter(v.reason for v in picked.values())
    assigned=set(fresh)
    first={k for k,v in list((key(x),x) for x in records(OUT/'grade-priority.tsv'))[:50]}
    focal={k for k,r in deps.items() if r['action']=='wait' and (r['depends_on'],k[1]) in first}
    witness={k for k,r in deps.items() if r['action']=='wait' and (r['depends_on'],k[1]) in assigned}
    def count(scope):
        return dict(total=len(scope),resolved=len(scope&picked.keys()),pending=len(scope-picked.keys()))
    stats=dict(version=V,scope=len(t),status='draft-only',prior=len(t)-len(deps),now=len(picked),
               change=len(picked)-(len(t)-len(deps)),by_method=owners,
               remaining=Counter(r[5] for r in outstanding),deferred=Counter(broken.values()),
               assigned=count(assigned),directly_affected=count(witness),first_50=count(first),first_50_affected=count(focal),
               counts_by_previous_action={act:count({k for k,v in deps.items() if v['action']==act}) for act in
                                        ['wait','reuse-proposal','needs-assessment','review']},
               branches=checked,grades=Counter(v.grade for v in picked.values()),
               group_inputs=meta['groups'],previous_archives=hashes,answer_sha256=reviewed,
               input_sha256=digest(WORK/'manifest.json'),catalogue_sha256=load(OUT/'report.json')['sha256']['catalogue.sqlite'])
    stats['grade_version']='bt-1.0-cn-'+digest(tmp/'candidates.tsv')[:24]
    stats['transparent_order_edges']=sum(order[k]['parent_id']!=v['parent_id'] for k,v in t.items())
    stats['exceptions_sha256']=digest(A/'china-final/exceptions.tsv')
    # Do not touch the frozen catalogue or its live gates. A NULL / absent row
    # is never equivalent to an obscure node and must not auto-award a card.
    dbfile=tmp/'scores.sqlite'
    with closing(sqlite3.connect(dbfile)) as db:
        db.executescript("""
            CREATE TABLE metadata(name TEXT PRIMARY KEY,value TEXT NOT NULL);
            CREATE TABLE score(
              taxon_id TEXT NOT NULL, identity TEXT NOT NULL CHECK(identity IN ('O','D')),
              grade TEXT NOT NULL CHECK(grade IN ('N','R','SR','SSR','UR','LR')),
              mode TEXT NOT NULL CHECK(mode IN ('ordinary','obscure')), anchor TEXT, method TEXT NOT NULL,
              CHECK((mode='obscure')=(anchor IS NOT NULL)),
              PRIMARY KEY(taxon_id,identity), FOREIGN KEY(anchor,identity) REFERENCES score(taxon_id,identity)
            ) WITHOUT ROWID;
            CREATE INDEX child_anchor ON score(anchor,identity) WHERE anchor IS NOT NULL;
            PRAGMA foreign_keys=ON;
            PRAGMA defer_foreign_keys=ON;
        """)
        with db:
            db.executemany('INSERT INTO metadata VALUES(?,?)',[(name,stats[name]) for name in
                ('version','grade_version','status','input_sha256','catalogue_sha256')])
            db.executemany('INSERT INTO score VALUES(?,?,?,?,?,?)',
                           ((*k,v.grade,v.mode,v.anchor[0] if v.anchor else None,v.reason) for k,v in sorted(picked.items())))
        require(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)] and
                not db.execute('PRAGMA foreign_key_check').fetchone(),'Invalid candidate overlay')
        require(all((grade,mode,anchor,why)==(v.grade,v.mode,v.anchor[0] if v.anchor else None,v.reason)
                   for uid,identity,grade,mode,anchor,why in db.execute('SELECT * FROM score')
                   for v in (picked[uid,identity],)),'Database drift')
        require(db.execute('SELECT count(*) FROM score').fetchone()[0]==len(picked),'Lost rows')
    stats['hashes']={f.name:digest(f) for f in sorted(tmp.iterdir())}
    (tmp/'report.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2),encoding='utf-8')
    tmp.rename(dest)
    print({n:stats[n] for n in ('now','by_method','remaining','assigned','directly_affected','deferred')})

def run(name,extra):
    require(name.isascii() and name.replace('-','').isalnum() and name.startswith('run-'),'Invalid output name')
    dest=WORK/name
    require(not dest.exists(),'Already reviewed, choose a fresh run name')
    manifest=load(WORK/'manifest.json')
    require(manifest['checks']==verify() and manifest['version']==V,'Input drift')
    t={key(x):x for x in records(OUT/'china-targets.tsv')}
    deps={key(x):x for x in records(OUT/'grade-dependencies.tsv')}
    fresh,reviewed=packets(t,manifest,extra)
    old,hashes=archive(t)
    picked,broken,waiting=compute(t,deps,old,fresh,check_moves(t,deps,old),source_exceptions(t),order_graph(t))
    publish(t,deps,old,fresh,picked,broken,waiting,manifest,hashes,reviewed,dest)

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('name')
    cli.add_argument('--extra',nargs='*',default=[])
    opt=cli.parse_args()
    run(opt.name,opt.extra)
