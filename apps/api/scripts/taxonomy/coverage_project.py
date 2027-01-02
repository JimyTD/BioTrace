"""Local, deduplicated China target manifest. No scores or live jobs are generated."""
from collections import Counter, defaultdict
from contextlib import closing
import json
import os
import sqlite3

from backbone import connect_source, metadata, birth
from grades import TARGET
from ingest import CN, OUT, ROOT, load, digest, require
from project_alignment import PREV, records
from review import write
from preferred_zh import LABEL_ORDER

def projection(db):
    # Each old input is used at most once. Multiple old labels may resolve
    # to the same (concept, form); a different source order cannot pick a grade.
    rows=list(db.execute("""SELECT c.part,c.old_key,c.identity,c.grade,a.taxon_id,
       i.taxon_id,i.identity,i.source_grade FROM src.candidate c
       JOIN alignment a ON a.source=c.source AND a.external=c.external
       JOIN grade_import i USING(part,old_key) ORDER BY c.part,c.old_key"""))
    expected=db.execute('SELECT count(*) FROM src.candidate').fetchone()[0]
    require(len(rows)==expected,'Incomplete source mapping')
    entries={}
    cards=Counter()
    for part,key,identity,grade,tid,mapped,form,old_grade in rows:
        require((identity,grade,tid)==(form,old_grade,mapped),'Card or score drift')
        require((part,key) not in entries,'Duplicate old key')
        entries[part,key]=(identity,tid,grade)
        if tid:cards[tid,identity]+=1
    # A second, reversed import over the same source keys must add no cards.
    replay=Counter()
    for part,key,identity,grade,tid,*_ in reversed(rows):
        require(entries.setdefault((part,key),(identity,tid,grade))==(identity,tid,grade),'Unstable replay')
        if tid:replay[tid,identity]+=1
    require(cards==replay and len(entries)==expected,'Order-dependent rekey')
    for tid,identity,n in db.execute('SELECT taxon_id,identity,source_count FROM grade_candidate'):
        require(cards.pop((tid,identity),0)==n,'Incorrect grade group size')
    require(not cards,'Missing grade group')
    return dict(inputs=expected,linked=sum(replay.values()),distinct_cards=len(replay),
                duplicate_rows=sum(replay.values())-len(replay),replay_additions=len(entries)-expected)

def audit(db):
    meta=metadata(db)
    report=load(OUT/'report.json')
    reviews=load(OUT/'r3.json')
    require(meta['publication']=='draft' and not reviews['partial'],'Incomplete preview')
    require(meta['project_choices_sha256']==digest(OUT/'r3.json'),'Review mismatch')
    require(report['sha256'][TARGET.name]==digest(TARGET),'Changed catalogue')
    require(digest(PREV/'catalogue.sqlite')==meta['previous_sha256'],'Original changed')
    for name,h in reviews['sha256'].items():require(digest(ROOT/name)==h,'Changed '+name)
    previous=load(PREV/'report.json')
    decisions=load(OUT/'review.json')
    require(not decisions['delta']['retargeted'] and not decisions['delta']['deferred'],'Earlier identity changed')
    require(previous['unresolved']==sum(reviews['totals'].values()),'Prior population changed')
    require(report['unresolved']==reviews['totals']['hold'],'Unexpected hold count')
    require(report['registry']-previous['registry']==reviews['totals']['new'],'Incorrect new node count')
    require(not db.execute("""SELECT 1 FROM project_choice c JOIN alignment a ON a.source=? AND a.external=c.external
        WHERE c.taxon_id IS NOT a.taxon_id LIMIT 1""",(CN,)).fetchone(),'Bad resolution')
    require(not db.execute("""SELECT 1 FROM project_choice c JOIN taxon t USING(taxon_id)
        WHERE t.state<>'candidate' LIMIT 1""").fetchone(),'Non-active additions')
    issued=list(db.execute("""SELECT t.taxon_id,c.birth_id,t.rank,t.name FROM
      (SELECT taxon_id,rank,canonical AS name FROM taxon) t JOIN concept c USING(taxon_id)
      JOIN project_choice p ON c.birth_id=p.external AND c.taxon_id=p.taxon_id WHERE c.birth_source=?""",(CN,)))
    require(len(issued)==reviews['totals']['new'] and all(birth(CN,k)==tid for tid,k,_,_ in issued),'Bad issuance')
    # Only the active Chinese source ID can establish a projection. Rows that
    # entered as alternatives must remain non-authoritative until adjudicated.
    bound=db.execute("""SELECT count(*),count(a.taxon_id),count(DISTINCT a.taxon_id)
        FROM src.usage u JOIN alignment a USING(source,external)
        WHERE u.source=? AND u.status='accepted'""",(CN,)).fetchone()
    require(bound[0]-bound[1]==report['unresolved'],'Lost Chinese records')
    choices=dict(db.execute("SELECT rule,count(*) FROM project_choice GROUP BY rule"))
    require(choices==reviews['rules'],'Broken decisions ledger')
    print('Version, source records, births and regional decisions agree',flush=True)
    check=projection(db)
    print('All old grade rows accounted for',flush=True)
    return dict(version=meta['version'],old_version=meta['previous'],input=bound[0],linked=bound[1],
                distinct_targets=bound[2],unlinked=bound[0]-bound[1],change=reviews['totals'],
                new_by_rank=Counter(r for _,_,r,_ in issued),grade_replay=check)

def scope(db):
    # Retain raw evidence labels but collapse identical ID × form pairs.
    # Walking upwards never imports world siblings merely because a parent is local.
    direct=defaultdict(set)
    excluded=Counter()
    for tid,identity,state,basis in db.execute("""SELECT r.taxon_id,f.identity,t.state,r.evidence
              FROM region_target r LEFT JOIN taxon t ON t.taxon_id=r.taxon_id
              LEFT JOIN form f ON f.taxon_id=t.taxon_id"""):
        if not tid or state!='candidate' or not identity:
            excluded[state or 'unresolved']+=1
        else:direct[tid,identity].add(basis)
    active=set(direct)
    data={}
    todo=list(active)
    while todo:
        tid,form=todo.pop()
        info=db.execute(f"""SELECT node.canonical,node.kingdom,node.rank,node.depth,node.parent_id,node.state,
                g.grade,g.reason,(SELECT n.label FROM display_zh_name n JOIN taxon t USING(taxon_id)
                WHERE n.taxon_id=node.taxon_id AND
                n.identity=? ORDER BY {LABEL_ORDER} LIMIT 1)
                FROM taxon node LEFT JOIN grade_candidate g ON node.taxon_id=g.taxon_id AND g.identity=?
                WHERE node.taxon_id=?""",(form,form,tid)).fetchone()
        require(info is not None,'Missing ancestor')
        name,kingdom,rank,depth,parent,state,grade,reason,label=info
        if state!='candidate':
            excluded['ancestor-'+state]+=1
            continue
        data[tid,form]=info
        if rank!='kingdom' and parent and (parent,form) not in active:
            active.add((parent,form))
            todo.append((parent,form))
    counts=Counter()
    direct_counts=Counter()
    by_rank=defaultdict(Counter)
    seen=set()
    pending=[]
    def lines():
        for (tid,form),info in sorted(data.items(),key=lambda it:(it[1][3],it[0])):
            name,kingdom,rank,depth,parent,state,grade,reason,label=info
            require((tid,form) not in seen,'Repeated membership')
            seen.add((tid,form))
            evidence=direct.get((tid,form))
            status='candidate' if grade else 'review' if reason else 'missing'
            counts[status]+=1
            by_rank[rank][status]+=1
            if evidence:direct_counts[status]+=1
            if label:
                counts['zh']+=1
                if evidence:direct_counts['zh']+=1
            if status!='candidate':
                pending.append((tid,form,rank,depth,name,label or '',parent or '',status,reason or 'no-input'))
            yield (tid,form,rank,kingdom,depth,name,label or '',parent or '',
                   ','.join(sorted(evidence)) if evidence else 'ancestor',status,grade or '',reason or '')
    write('china-targets','taxon_id identity rank kingdom depth name zh parent_id evidence state draft_grade reason',lines())
    require(set(direct)<=seen and len(seen)==len(data),'Dropped direct coverage')
    write('china-work','taxon_id identity rank depth name zh parent_id state reason',pending)
    return dict(direct_count=len(direct),direct=direct_counts,including_ancestors=len(data),
                all_targets=counts,by_rank=by_rank,excluded_signals=excluded,backlog=len(pending))

def main():
    with closing(sqlite3.connect(TARGET.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        connect_source(db)
        db.executescript('PRAGMA query_only=ON; PRAGMA cache_size=-1048576; PRAGMA temp_store=MEMORY;')
        summary=audit(db)
        summary['china']=scope(db)
        summary['labels']=load(OUT/'display-zh.json')
        summary['hashes']={f:digest(OUT/f) for f in ('china-targets.tsv','china-work.tsv','report.json','review.json','r3.json')}
    tmp=OUT/'coverage.new'
    tmp.write_text(json.dumps(summary,indent=2,ensure_ascii=False),encoding='utf-8')
    os.replace(tmp,OUT/'coverage.json')
    print(summary['linked'],summary['change'],summary['china']['all_targets'],flush=True)

if __name__=='__main__':main()
