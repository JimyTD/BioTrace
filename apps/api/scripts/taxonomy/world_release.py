"""Seal a new fixed-only preview from explicit reviewed inputs and immutable RC2.
The old app files and all issued evidence remain untouched. No release flag.
"""
from pathlib import Path
from contextlib import closing
from collections import Counter
import sqlite3,os,hashlib,json
from world_merge import WORK,BASE,DB,SCORES,DEST,check,pin,verify,copy_new,parse,load,write,digest,dump,require
from world_zh import validate,open_source
from world_merge import reviewed_boundary
from ingest import search_name

VERSION='biotrace-cn-global-preview-5-zh5'
RESPONSES=WORK/'domestic.txt'
SUPPLEMENT=Path(__file__).with_name('world-forms.json')
def extra(db):
    forms=load(SUPPLEMENT)
    answers=validate(RESPONSES.read_text(encoding='utf-8-sig'),len(forms))
    for pos,record in enumerate(forms,1):
        k=record['id']
        require(db.execute('SELECT rank,canonical,state FROM taxon WHERE taxon_id=?',(k,)).fetchone()==
                (record['rank'],record['name'],'candidate'),'Wrong domestic target')
        require(db.execute("SELECT 1 FROM form WHERE taxon_id=? AND identity='O'",(k,)).fetchone() and not
                db.execute("SELECT 1 FROM form WHERE taxon_id=? AND identity='D'",(k,)).fetchone(),'Form already exists')
        db.execute("INSERT INTO form VALUES(?,'D')",(k,))
        db.execute("INSERT INTO encounter VALUES(?,'D','驯化群体')",(k,))
        for pos2,zh in enumerate(record['labels']):
            ref=k+'-'+str(pos2)
            src='biotrace-forms-2'
            db.execute("INSERT INTO alignment VALUES(?,?,?,'project-zh')",(src,ref,k))
            db.execute("INSERT INTO name_index VALUES(?,?,?,'vernacular',?,?)",(search_name(zh),zh,k,src,ref))
            db.execute("INSERT INTO display_zh_name VALUES(?,'D',?,?,?,?,'project-curation',?,?)",
                       (k,zh,search_name(zh),src,ref,zh,-10+pos2))
            if record['rank']=='species':
                db.execute("INSERT INTO identity_hint VALUES(?,?,?,'D')",(search_name(record['name']),search_name(zh),k))
        a=answers[pos]
        require(a['kind']=='ordinary','Need domestic facts')
        yield k,record,a

def raw(k,v,a,row,tag=''):
    grade,kind,anchor,method=row
    return (k,v['identity'],v['name'],v['zh'],v['rank'],v['kind'],v['packet'],v['i'],grade,kind,anchor,method,
            a.get('facts'),a.get('base'),a.get('appeal'),a.get('natural'),a.get('confidence') or 'L',
            a.get('mode'),a.get('note'),tag)
def reconcile_gaps(db,targets,chosen):
    # This review applies to one frozen set of valid species beneath inactive genera.
    # Keep those genera ungraded. No new identity or extinction claim is inferred.
    rows=[]
    for k,r in targets.items():
        if r['parent_id']==r['effective_parent']:continue
        p=r['parent_id']
        name,state,rank,par=db.execute("SELECT canonical,state,rank,parent_id FROM taxon WHERE taxon_id=?",(p,)).fetchone()
        if state!='extinct':continue
        grade,kind,anchor,_=chosen[k]
        require(rank=='genus' and kind=='obscure' and r['rank']=='species' and
            ' > Ostracoda > ' in r['lineage'] and par==r['effective_parent'] and
            db.execute("SELECT parent_id,state FROM taxon WHERE taxon_id=?",(k,)).fetchone()==(p,'candidate'),
            'Unreviewed taxonomy gap')
        rows.append((k,p,par,anchor,r['name'],name,grade))
    fingerprint=hashlib.sha256(json.dumps(sorted(row[:4] for row in rows)).encode()).hexdigest()
    require(fingerprint=='61ad69bf5b89db972d4c2ca4f005e44b44776f429751a4e4765c27291ee9a551',
            'Reassess the inactive genus links')
    return rows

def build():
    require(not DEST.exists(),'Use a fresh package ID')
    m,t,answers,receipts,corrected,chosen,issues,waiting=check(True)
    require(not issues and not waiting and t.keys()==answers.keys()==chosen.keys(),'Finish review first')
    require(pin()==m['base'],'Base has changed')
    with closing(open_source()) as original:
        revisions=reviewed_boundary(original,t,answers)
    stage=DEST.with_name(DEST.name+f'-{os.getpid()}.building')
    cat=stage/'catalogue';scores=stage/'scores';cat.mkdir(parents=True);scores.mkdir()
    dst=cat/'catalogue.sqlite'
    copy_new(DB,dst)
    delta={(k,'O'):v for k,v in chosen.items()}
    rawrows=[raw(k,t[k],answers[k],v,corrected.get(k,'')) for k,v in chosen.items()]
    with closing(sqlite3.connect(dst.as_uri(),uri=True)) as db:
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA cache_size=-524288')
        db.execute('ATTACH ? AS previous', (SCORES.as_uri()+'?mode=ro&immutable=1',))
        with db:
            for k,v,a in extra(db):
                delta[k,'D']=(a['final'],'ordinary',None,'zh-domestic')
                rawrows.append(raw(k,dict(identity='D',name=v['name'],zh=v['labels'][0],rank=v['rank'],
                    kind='form',packet='domestic',i=str(a['i'])),a,delta[k,'D']))
            db.executemany('INSERT OR REPLACE INTO snapshot VALUES(?,?)',[
                ('version',VERSION),('previous',m['base']['version']),('previous_sha256',m['base']['catalogue']),
                ('forms_sha256',digest(SUPPLEMENT)),('wave_sha256',digest(WORK/'manifest.json'))])
            require(db.execute("SELECT value FROM snapshot WHERE name='publication'").fetchone()==('draft',),'Unsafe target')
            require(db.execute("SELECT value FROM snapshot WHERE name='runtime'").fetchone()==('fixed-only',),'Embedded drafts')
        fixed={(k,f):(g,mode,anchor,basis)for k,f,g,mode,anchor,basis in db.execute('SELECT * FROM previous.score')}
        require(len(fixed)==m['base']['count'] and not fixed.keys()&delta.keys(),'Attempt to replace completed work')
        for (k,f),(_,_,anchor,_) in delta.items():
            require(db.execute("SELECT 1 FROM form WHERE taxon_id=? AND identity=?",(k,f)).fetchone(),'Missing form')
            if f=='O':
                require(db.execute("SELECT canonical,rank FROM taxon WHERE taxon_id=?",(k,)).fetchone()==
                    (t[k]['name'],t[k]['rank']),'Changed concept')
        revision_rows=[(*k,fixed[k][0],v[0],v[3],v[2]) for k,v in revisions.items()]
        fixed.update(revisions)
        fixed.update(delta)
        gaps=reconcile_gaps(db,t,chosen)
        links=verify(db,fixed,{(k,'O',p) for k,p,*_ in gaps})
        require(not db.execute('PRAGMA main.foreign_key_check').fetchone(),'Broken foreign key')
        require(db.execute('PRAGMA main.quick_check').fetchall()==[('ok',)],'Bad candidate')
    print('Validated full paths',len(fixed),links,flush=True)
    head='taxon_id identity name zh rank scope packet i grade kind anchor method facts base appeal natural confidence mode note correction'
    write(stage/'delta.tsv',head,sorted(rawrows),new=True)
    write(stage/'revisions.tsv','taxon_id identity before after reason anchor',revision_rows,new=True)
    write(stage/'reviewed-gaps.tsv','taxon_id inactive_genus effective_parent anchor name genus grade',gaps,new=True)
    info=dict(prior=m['base'],dispatch=digest(WORK/'manifest.json'),forms=digest(SUPPLEMENT),
        domestic=digest(RESPONSES),expanded=digest(stage/'delta.tsv'),receipts=receipts,
        recheck=digest(WORK/'reassessment.json'),revisions=digest(stage/'revisions.tsv'),gaps=digest(stage/'reviewed-gaps.tsv'))
    dump(stage/'inputs.json',info)
    cat_hash=digest(dst)
    metadata=dict(status='draft-only',version=VERSION,input_sha256=digest(stage/'inputs.json'),
          catalogue_sha256=cat_hash,grade_version='bt-1.0-zh-'+digest(stage/'inputs.json')[:24])
    bundle=scores/'scores.sqlite'
    copy_new(SCORES,bundle)
    with closing(sqlite3.connect(bundle.as_uri(),uri=True)) as db:
        db.execute('PRAGMA foreign_keys=ON')
        with db:
            db.execute('BEGIN IMMEDIATE')
            for (uid,form),row in revisions.items():
                require(db.execute("UPDATE score SET grade=?,mode=?,anchor=?,method=? WHERE taxon_id=? AND identity=?",
                                   (*row,uid,form)).rowcount==1,'Revision target missing')
            db.executemany('INSERT OR REPLACE INTO metadata VALUES (?,?)',metadata.items())
            # Insert all ordinary references before dependents, even if the child's
            # identifier sorts first. Keep foreign keys enforced on every insert.
            ordered=sorted(delta.items(),key=lambda item:(item[1][2] is not None,item[0]))
            db.executemany('INSERT INTO score VALUES (?,?,?,?,?,?)',((*k,*v) for k,v in ordered))
        db.execute('ATTACH ? AS old',(SCORES.as_uri()+'?mode=ro&immutable=1',))
        changed={(k,f) for k,f,*_ in db.execute('SELECT * FROM old.score EXCEPT SELECT * FROM main.score')}
        require(changed==revisions.keys(),'Unexpected change to a previous grade')
        require(db.execute('SELECT count(*) FROM main.score').fetchone()[0]==len(fixed) and
                all((g,m,a,b)==fixed[k,f] for k,f,g,m,a,b in db.execute('SELECT * FROM main.score')),'Readback mismatch')
        require(db.execute('PRAGMA main.integrity_check').fetchall()==[('ok',)] and
                not db.execute('PRAGMA main.foreign_key_check').fetchone(),'Invalid fixed grades')
    score_hash=digest(bundle)
    dump(cat/'report.json',dict(load(DB.parent/'report.json'),snapshot=VERSION,parent=m['base']['catalogue'],sha256={dst.name:cat_hash}))
    dump(scores/'report.json',dict(**metadata,now=len(fixed),branches_checked=links,parent=m['base']['scores'],hashes={bundle.name:score_hash}))
    scope=load(BASE/'scope.json')
    scope['prior_wave']=scope.pop('added')
    scope['prior_china_grades']=scope.pop('china_grades')
    stats=dict(previous=m['base']['count'],added=len(delta),previous_changed=len(revisions),kind=Counter(q[9] for q in rawrows),
        grade=Counter(q[8]for q in rawrows),species=Counter(q[8]for q in rawrows if q[5]=='species'),
        identity=Counter(q[1] for q in rawrows),groups=Counter(q[5] for q in rawrows),corrections=len(corrected),
        adjusted_in_range=sum(q[11]=='zh-range' for q in rawrows))
    dump(stage/'scope.json',dict(scope,current=stats,catalogue_sha256=cat_hash,scores_sha256=score_hash))
    stage.rename(DEST)
    print('New preview only',stats)

if __name__=='__main__':build()
