"""Complete the frozen China review without grading a human or making any online call."""
from pathlib import Path
from contextlib import closing
from collections import Counter
import sqlite3, os, json
from ingest import ROOT, require, load, digest, search_name
from branch_batch import records, key, write
from branch_grades import parse, fallback, LEVEL
from collection_supplement import BEFORE, OLD, ancestors, find
from prepare import copy_new

PREV=ROOT/'taxonomy-fixed-rc1'
OUT=ROOT/'taxonomy-fixed-rc2'
RUN=OLD.parent/'run-9'
REVIEW=Path(__file__).with_name('closeout-review.json')
ANS=REVIEW.with_name('closeout-answers.txt')
PLAN=load(REVIEW)

def read_decisions(db):
    audit=load(RUN/'report.json')
    for name in ('remaining.tsv','judgments.tsv'):
        require(audit['hashes'][name]==digest(RUN/name),'Review history changed')
    require(load(BEFORE/'coverage.json')['hashes']['china-targets.tsv']==digest(BEFORE/'china-targets.tsv'),'Scope changed')
    china={key(v) for v in records(BEFORE/'china-targets.tsv')}
    prior={(t,f):(g,m,a,b) for t,f,g,m,a,b in db.execute('SELECT * FROM scores.score')}
    missing={key(v):v for v in records(RUN/'remaining.tsv')}
    require(missing.keys()==china-prior.keys() and len(china)==audit['scope'],'China scope mismatch')
    excluded={k for k,v in missing.items() if v['reason']=='not-collectible'}
    require({missing[k]['name'] for k in excluded}=={'Homo','Homo sapiens'} and len(excluded)==2,'Check exclusions')
    todo={k:v for k,v in missing.items() if k not in excluded}
    survival=PLAN['survival']
    require(set(survival)=={v['name'] for v in todo.values() if v['reason']=='survival-review'},'Incomplete special review')
    originals={key(v):v for v in records(RUN/'judgments.tsv') if key(v) in todo}
    for name in [*PLAN['labels'],*PLAN['support']]:
        tid=find(db,name,rank='species' if name in PLAN['labels'] else 'tribe')
        for uid,rank,n,kingdom,state in ancestors(db,tid):
            if state!='candidate' or (uid,'O') in prior:continue
            todo.setdefault((uid,'O'),dict(name=n,rank=rank,reason='extra'))
    answers={}
    for k,v in todo.items():
        reason=v['reason']
        a=originals.get(k)
        if reason=='survival-review':
            decision,note,*ref=survival[v['name']]
            if decision in ('EX','only-child'):
                if decision=='only-child':
                    kids=db.execute("SELECT canonical FROM taxon WHERE parent_id=?",(k[0],)).fetchall()
                    require(kids==[(note,)] and survival[note][0]=='EX','Ineligible extinct branch')
                else:
                    require(ref and v['rank']=='species','Unverified extinction')
                answers[k]=dict(kind='extinct',note=note,confidence='H',final='XR')
            elif decision=='prior':
                require(a and a['kind']=='ordinary','No factual answer')
                answers[k]=a
            else:require(decision=='facts','Unknown review')
        elif reason=='no-anchor' or (reason=='parent-pending' and a and a['kind']=='obscure'):
            require(a and a['kind']=='obscure' and a['note'],'Missing explicit obscure decision')
            answers[k]=a
    for i,line in enumerate(ANS.read_text(encoding='utf8').splitlines(),1):
        n,detail=line.split('|',1)
        matches=[k for k,v in todo.items() if v['name']==n and k not in answers]
        require(len(matches)==1,f'Unknown or ambiguous review target {n}')
        answers[matches[0]]=parse(f'{i}|{detail}')
    require(answers.keys()==todo.keys(),'Outstanding: '+str([v['name'] for k,v in todo.items() if k not in answers]))
    paths={k:ancestors(db,k[0]) for k in todo}
    fixed=dict(prior)
    rows=[]
    for k in sorted(todo,key=lambda k:(len(paths[k]),k)):
        v,a=todo[k],answers[k]
        tid,form=k
        path=paths[k]
        require(path[-1][1:3]==(v['rank'],v['name']) and path[-1][4]=='candidate'
                and db.execute('SELECT 1 FROM form WHERE taxon_id=? AND identity=?',k).fetchone(),'Identity mismatch')
        mode=a['kind']
        anchor=None
        passed=[]
        if mode=='obscure':
            for uid,_,n,_,state in reversed(path[:-1]):
                if state=='provisional':
                    passed.append(uid)
                    continue
                require(state=='candidate' and (uid,form) in fixed,'Unrated accepted ancestor '+n)
                p=fixed[uid,form]
                if p[1]=='ordinary':
                    grade,anchor=fallback(p[0]),uid
                    break
                require(p[1]=='obscure','Bad anchor type')
            require(anchor,'No supported ancestor')
        else:
            require(mode in ('ordinary','extinct') and a['final'],'No result')
            grade=a['final']
        method='closeout-'+mode
        fixed[k]=(grade,mode,anchor,method)
        rows.append((*k,v['name'],v['rank'],v['reason'],mode,grade,anchor,','.join(passed),
            a.get('facts'),a.get('base'),a.get('appeal'),a.get('confidence') or 'L',a['note']))
    require(china-fixed.keys()==excluded and all(fixed[k]==v for k,v in prior.items()),'Lost or changed fixed identity')
    return fixed,rows,china,excluded

def verify(db,fixed,reviewed_gaps=frozenset()):
    cache={}
    levels={**LEVEL,'XR':6}
    links=0
    def node(uid):
        if uid not in cache:
            cache[uid]=db.execute('SELECT parent_id,state,depth FROM taxon WHERE taxon_id=?',(uid,)).fetchone()
        return cache[uid]
    for (uid,form),(grade,mode,anchor,method) in fixed.items():
        par,state,depth=node(uid)
        require(state=='candidate' and (mode=='extinct')==(grade=='XR'),'Invalid identity')
        nearest=None
        while par:
            nxt,state,d=node(par)
            require(d<depth,'Cycle')
            p=fixed.get((par,form))
            if p:
                links+=1
                require(levels[p[0]]<=levels[grade],f'Grade order {uid} {grade} / {par} {p}')
                if p[1]=='ordinary' and not nearest:nearest=par
            elif mode=='obscure' and nearest is None:
                provisional=state=='provisional' and method in ('closeout-obscure','zh-obscure')
                reviewed=(uid,form,par) in reviewed_gaps and state=='extinct' and method=='zh-obscure'
                require(provisional or reviewed,f'Missing rated ancestor {uid}')
            par,depth=nxt,d
        if mode=='obscure':
            require(nearest and nearest==anchor and grade==fallback(fixed[nearest,form][0]),'Incorrect obscure anchor '+uid)
    return links

def labels(db):
    src=PLAN['source']
    for name,zh in PLAN['labels'].items():
        tid=find(db,name,rank='species')
        require(not db.execute("SELECT 1 FROM display_zh_name WHERE taxon_id=? AND identity='O'",(tid,)).fetchone(),
                'Refusing to overwrite label')
        db.execute("INSERT INTO alignment VALUES(?,?,?,'project-zh')",(src,tid,tid))
        db.execute("INSERT INTO name_index VALUES(?,?,?,'vernacular',?,?)",(search_name(zh),zh,tid,src,tid))
        db.execute("INSERT INTO display_zh_name VALUES(?,'O',?,?,?,?,'project-curation',?,-10)",(tid,zh,search_name(zh),src,tid,zh))
    db.executemany("INSERT OR REPLACE INTO snapshot VALUES(?,?)",
        [('version',PLAN['version']),('previous',load(PREV/'catalogue/report.json')['snapshot']),('closeout',digest(REVIEW))])

def dump(path,value):
    path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf8')

def main():
    require(not OUT.exists(),'Choose a fresh output')
    a,b=PREV/'catalogue',PREV/'scores'
    base,old=load(a/'report.json'),load(b/'report.json')
    require(base['snapshot']==old['version'] and base['publication']=='draft' and old['status']=='draft-only' and
            base['sha256']['catalogue.sqlite']==old['catalogue_sha256']==digest(a/'catalogue.sqlite') and
            old['hashes']['scores.sqlite']==digest(b/'scores.sqlite'),'Input mismatch')
    with closing(sqlite3.connect((a/'catalogue.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.execute('ATTACH ? AS scores',((b/'scores.sqlite').as_uri()+'?mode=ro&immutable=1',))
        db.execute('PRAGMA cache_size=-524288')
        fixed,rows,china,excluded=read_decisions(db)
        print('Decisions',len(rows),Counter(x[5] for x in rows),flush=True)
        links=verify(db,fixed)
    stage=OUT.with_name(OUT.name+f'-{os.getpid()}.building')
    c,s=stage/'catalogue',stage/'scores'
    c.mkdir(parents=True)
    s.mkdir()
    path=c/'catalogue.sqlite'
    copy_new(a/path.name,path)
    with closing(sqlite3.connect(path.as_uri(),uri=True)) as db:
        db.execute('PRAGMA foreign_keys=ON')
        with db:labels(db)
        require(db.execute("PRAGMA quick_check").fetchall()==[('ok',)],'Bad catalogue')
    checksum=digest(path)
    write(stage/'review.tsv','taxon_id identity name rank reason mode grade anchor provisional facts base appeal confidence note',rows)
    write(stage/'excluded.tsv','taxon_id identity reason',((*k,'not-collectible') for k in sorted(excluded)))
    dump(stage/'inputs.json',dict(input=old['hashes']['scores.sqlite'],base=old['catalogue_sha256'],scope=digest(RUN/'remaining.tsv'),
        answers=digest(ANS),special=digest(REVIEW),review=digest(stage/'review.tsv')))
    meta=dict(version=PLAN['version'],status='draft-only',input_sha256=digest(stage/'inputs.json'),
              catalogue_sha256=checksum,grade_version='bt-1.0-closeout-'+digest(stage/'inputs.json')[:24])
    with closing(sqlite3.connect(s/'scores.sqlite')) as db:
        db.executescript("""
          CREATE TABLE metadata(name TEXT PRIMARY KEY,value TEXT NOT NULL);
          CREATE TABLE score(taxon_id TEXT,identity TEXT CHECK(identity IN ('O','D')),
            grade TEXT NOT NULL CHECK(grade IN ('N','R','SR','SSR','UR','LR','XR')),
            mode TEXT NOT NULL CHECK(mode IN ('ordinary','obscure','extinct')), anchor TEXT,method TEXT NOT NULL,
            PRIMARY KEY(taxon_id,identity), FOREIGN KEY(anchor,identity) REFERENCES score(taxon_id,identity),
            CHECK((mode='obscure')=(anchor IS NOT NULL)),CHECK((mode='extinct')=(grade='XR'))) WITHOUT ROWID;
          CREATE INDEX dependent ON score(anchor,identity) WHERE anchor IS NOT NULL;
        """)
        with db:
            db.executemany("INSERT INTO metadata VALUES(?,?)",meta.items())
            db.executemany("INSERT INTO score VALUES(?,?,?,?,?,?)",((*k,*v) for k,v in sorted(fixed.items())))
        require(db.execute("PRAGMA integrity_check").fetchall()==[('ok',)] and not db.execute("PRAGMA foreign_key_check").fetchone(),'Bad scores')
        require(len(fixed)==old['now']+len(rows)==db.execute("SELECT count(*) FROM score").fetchone()[0] and
                all((g,m,a,b)==fixed[t,f] for t,f,g,m,a,b in db.execute('SELECT * FROM score')),'Score readback')
    scorehash=digest(s/'scores.sqlite')
    dump(c/'report.json',dict(base,snapshot=PLAN['version'],parent=old['catalogue_sha256'],sha256={path.name:checksum}))
    dump(s/'report.json',dict(**meta,now=len(fixed),branches_checked=links,parent=old['hashes']['scores.sqlite'],
        hashes={'scores.sqlite':scorehash}))
    stats=dict(load(PREV/'scope.json'),china_targets=len(china),china_available=len(china)-len(excluded),
        china_exceptions=len(excluded),china_missing=0,exception_sha256=digest(stage/'excluded.tsv'),
        prior_exception_sha256=digest(RUN/'remaining.tsv'),added=Counter(x[4] for x in rows),
        china_grades=Counter(x[6] for x in rows if x[4]!='extra'),catalogue_sha256=checksum,scores_sha256=scorehash)
    dump(stage/'scope.json',stats)
    stage.rename(OUT)
    print('Verified',len(fixed),links,stats['added'],stats['china_grades'])

if __name__=='__main__':main()
