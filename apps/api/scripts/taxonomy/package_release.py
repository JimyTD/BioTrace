"""Build an offline serving pair from the audited RC3. No application database or deployment access."""
from collections import Counter
from contextlib import closing
from pathlib import Path
import json, os, sqlite3, subprocess
from branch_batch import records, write, key
from branch_grades import parse, allowed, LEVEL
from closeout import verify
from collection_supplement import BEFORE
from ingest import digest, load, require, CN
from prepare import copy_new
from world_ledger import uri
from world_merge import BASE, DEST as RC, WORK, ROOT

EDITION='biotrace-cn-global-1'
OUT=ROOT/'taxonomy-release-1'
PARENTS=Path(__file__).with_name('release-parents.tsv')
NOTICE=ROOT.parents[3]/'docs/wip/分类资料与许可.md'
LEDGER=WORK/'after/progress.sqlite'
GATES=('china-scope','region-coverage','prior-disposition','unconfirmed-links',
       'taxonomy-paths','form-coverage','fixed-integrity','grade-paths','obscure-anchors','archive-consistency')

def record(path, data):
    with path.open('x',encoding='utf8') as f:
        json.dump(data,f,ensure_ascii=False,indent=2)
        f.write('\n')

def checked(path, expected):
    require(digest(path)==expected,'Frozen input changed: '+path.name)
    return expected

def sources():
    scope=load(RC/'scope.json')
    catalog=load(RC/'catalogue/report.json')
    grades=load(RC/'scores/report.json')
    progress=load(LEDGER.parent/'report.json')
    require(scope['publication']==catalog['publication']=='draft' and grades['status']=='draft-only' and
            catalog['snapshot']==grades['version']==progress['version'] and
            grades['grade_version']==progress['grade_version'] and grades['now']==progress['counts']['fixed'],
            'Expected matching draft and ledger')
    require(grades['catalogue_sha256']==scope['catalogue_sha256']==catalog['sha256']['catalogue.sqlite']
            and scope['scores_sha256']==grades['hashes']['scores.sqlite'],'Bad pair')
    old=load(BEFORE/'report.json')
    inputs=dict(ledger=checked(LEDGER,progress['sha256']),attribution=digest(NOTICE),
          catalogue=checked(RC/'catalogue/catalogue.sqlite',scope['catalogue_sha256']),
          scores=checked(RC/'scores/scores.sqlite',scope['scores_sha256']),
          application_inputs=checked(RC/'inputs.json',grades['input_sha256']),
          reviewed_links=checked(RC/'reviewed-gaps.tsv',load(RC/'inputs.json')['gaps']),
          excluded=checked(BASE/'excluded.tsv',scope['exception_sha256']),
          targets=checked(BEFORE/'china-targets.tsv',load(BEFORE/'coverage.json')['hashes']['china-targets.tsv']),
          old_grades=checked(BEFORE/'grade-ledger.tsv',old['sha256']['grade-ledger.tsv']),
          sources=checked(BEFORE/'cn-identities.tsv',old['sha256']['cn-identities.tsv']),
          reviews=digest(PARENTS))
    return scope,old,inputs

def choose_parent(answer,low,high):
    require(answer['kind']=='ordinary','Missing independent parent review')
    valid=[x for x in allowed(answer['base'],answer['appeal']) if low<=LEVEL[x]<=high]
    require(valid,'New branch review required; do not rewrite a descendant')
    return min(valid,key=lambda g:abs(LEVEL[g]-LEVEL[answer['natural']]))

def paths(db,table):
    require(table in ('china','scores.score'),'Unknown scope')
    # Include every effective parent, crossing unpublished intermediary ranks.
    return list(db.execute(f"""WITH RECURSIVE tree(id,form) AS (
      SELECT taxon_id,identity FROM {table} UNION
      SELECT t.parent_id,p.form FROM tree p JOIN taxon t ON t.taxon_id=p.id WHERE t.parent_id IS NOT NULL)
      SELECT p.id,p.form,t.canonical,t.rank,t.state FROM tree p JOIN taxon t ON p.id=t.taxon_id
      LEFT JOIN scores.score s ON p.id=s.taxon_id AND p.form=s.identity
      WHERE s.grade IS NULL AND t.rank NOT IN ('domain','realm') ORDER BY 1,2"""))

def extend(db,missing):
    entries={key(r):r for r in records(PARENTS)}
    require(entries.keys()==missing and len(entries)==3,'Reassess changed coverage')
    additions=[]
    for (tid,form),r in entries.items():
        require(db.execute('SELECT canonical,state FROM taxon WHERE taxon_id=?',(tid,)).fetchone()==
                (r['name'],'candidate'),'Wrong subject')
        a=parse(r['answer'])
        parents=db.execute("""WITH RECURSIVE path(k) AS (SELECT parent_id FROM taxon WHERE taxon_id=?
          UNION SELECT parent_id FROM taxon JOIN path ON taxon_id=k)
          SELECT grade FROM path JOIN scores.score ON taxon_id=k WHERE identity=?""",(tid,form))
        low=max(LEVEL[row[0]] for row in parents)
        children=db.execute("""WITH RECURSIVE tree(k) AS (SELECT taxon_id FROM taxon WHERE parent_id=?
          UNION SELECT taxon_id FROM taxon JOIN tree ON parent_id=k)
          SELECT grade FROM tree JOIN scores.score ON taxon_id=k WHERE identity=?""",(tid,form))
        high=min(LEVEL[row[0]] for row in children)
        final=choose_parent(a,low,high)
        additions.append((tid,form,r['name'],r['answer'],final))
    with db:
        db.executemany("INSERT INTO scores.score VALUES(?,?,?,'ordinary',NULL,'verified-parent')",
                       ((k,i,v)for k,i,_,_,v in additions))
    return additions

def audit_inputs(db,scope,old):
    """Reconcile every intake counter to evidence, without treating a raw name as a collectible."""
    intake=dict(db.execute('SELECT * FROM gate'))
    require(intake==old['checks']==scope['source_checks'],'Input register changed')
    cn={r['external']:r['taxon_id'] or None for r in records(BEFORE/'cn-identities.tsv')}
    current=dict(db.execute("""SELECT a.external,a.taxon_id FROM alignment a JOIN coverage v USING(source,external)
        WHERE a.source=?""",(CN,)))
    require(len(cn)==old['exports']['cn-identities'] and cn==current,'Unaccounted source record')
    pending=sum(not uid for uid in cn.values())
    require(pending==intake['unresolved-cn-nodes']==scope['unlinked_sources'],'Unmapped names')
    require(not db.execute("""SELECT 1 FROM name_index i LEFT JOIN alignment a USING(source,external)
         WHERE i.role<>'alternative' AND a.taxon_id IS NOT i.taxon_id LIMIT 1""").fetchone(),
            'Unverified name became an accepted identification')
    states=Counter(r for (r,) in db.execute("""SELECT t.state FROM region_target r JOIN taxon t ON r.taxon_id=t.taxon_id
                                              WHERE t.state<>'candidate'"""))
    quarantine=Counter(x for (x,) in db.execute('SELECT result FROM intake WHERE target_id IS NULL'))
    require(sum(states.values())==intake['regional-exceptions'] and
            sum(quarantine.values())==intake['source-quarantine'],'Holds changed')
    prior={(part,source_id,form): (tid,status) for part,source_id,form,tid,status in db.execute("""
      SELECT h.part,h.source_id,h.identity,h.taxon_id,l.stage FROM q.history h LEFT JOIN q.ledger l
      ON l.taxon_id=h.taxon_id AND l.identity=h.identity WHERE h.disposition='accepted'""")}
    by_reason=Counter()
    by_stage=Counter()
    for r in records(BEFORE/'grade-ledger.tsv'):
        part=r['part']
        external=r['old_key'].split('@',1)[1]
        if part in ('B','C'):external=external.removeprefix('W:')
        k=part,external,r['identity']
        tid,state=prior.pop(k)
        require((r['taxon_id'] or None)==tid and (state in ('fixed','reconcile-prior','hold')
                or (state is None and tid is None and r['disposition'] in ('unlinked','conflict'))),'Stale prior mapping')
        by_reason[r['disposition']]+=1
        by_stage[state or 'unlinked-source']+=1
    require(not prior and by_reason==old['grade_rows'] and
            sum(by_reason.values())-by_reason['single']==intake['pending-grade-rows'],'Lost grade evidence')
    return dict(intake=intake,cn_source_count=len(cn),pending_names=pending,regional_holds=states,
                quarantine=quarantine,prior_dispositions=by_stage)

def audit_scope(db,scope):
    db.execute('CREATE TEMP TABLE china(taxon_id TEXT,identity TEXT,PRIMARY KEY(taxon_id,identity)) WITHOUT ROWID')
    china={key(r):r for r in records(BEFORE/'china-targets.tsv')}
    excluded={key(r) for r in records(BASE/'excluded.tsv')}
    require(len(china)==scope['china_targets'] and {china[k]['name']for k in excluded}=={'Homo','Homo sapiens'}
            and len(excluded)==2,'China scope changed')
    with db:db.executemany('INSERT INTO china VALUES(?,?)',china.keys())
    scores={(k,i):(g,m,p,b)for k,i,g,m,p,b in db.execute('SELECT * FROM scores.score')}
    require(china.keys()-scores.keys()==excluded,'Missing an eligible China grade')
    missing_signals={k for k,r in china.items() if r['evidence']!='ancestor' and not r['reason']}
    require(len(missing_signals)==scope['source_checks']['missing-regional-grade-signals']
            and missing_signals-scores.keys()==excluded,'Regional issue still open')
    direct=set(db.execute("""SELECT DISTINCT t.taxon_id,f.identity FROM region_target r JOIN taxon t
        ON t.taxon_id=r.taxon_id JOIN form f ON f.taxon_id=t.taxon_id WHERE t.state='candidate'"""))
    require(direct-scores.keys()==excluded,'Unrated confirmed regional target')
    absent=paths(db,'china')
    require(not any(r[4]=='candidate' and r[:2] in china and r[:2] not in excluded for r in absent),
            'Not an ancestor-only gap')
    added=extend(db,{r[:2] for r in absent if r[4]=='candidate' and r[:2] not in excluded})
    new={(k,i):(v,'ordinary',None,'verified-parent') for k,i,_,_,v in added}
    require(not scores.keys()&new.keys(),'No replacement of prior grades')
    scores.update(new)
    inactive=paths(db,'scores.score')
    require(not any(r[4]=='candidate' for r in inactive),'Missing required ancestor')
    require(not db.execute("""SELECT 1 FROM scores.score s LEFT JOIN form f USING(taxon_id,identity)
            WHERE f.taxon_id IS NULL LIMIT 1""").fetchone(),'Grade for missing form')
    require(not db.execute("""SELECT 1 FROM q.ledger l LEFT JOIN scores.score s USING(taxon_id,identity)
            WHERE l.stage='fixed' AND (l.grade IS NOT s.grade OR l.anchor IS NOT s.anchor
            OR l.basis IS NOT s.method) LIMIT 1""").fetchone(),'Fixed grade drift')
    require(not db.execute("""SELECT 1 FROM taxon t LEFT JOIN taxon p ON p.taxon_id=t.parent_id
           WHERE (t.parent_id IS NOT NULL AND (p.taxon_id IS NULL OR p.depth+1<>t.depth))
              OR (t.parent_id IS NULL AND t.state='candidate') LIMIT 1""").fetchone(),'Disconnected hierarchy')
    require(not db.execute("""SELECT 1 FROM taxon t LEFT JOIN form f USING(taxon_id)
           WHERE t.state='candidate' AND f.taxon_id IS NULL LIMIT 1""").fetchone(),'Missing identity')
    reviewed={(x['taxon_id'],'O',x['inactive_genus'])for x in records(RC/'reviewed-gaps.tsv')}
    links=verify(db,scores,reviewed)
    return dict(china_scope=len(china),china_graded=len(china)-len(excluded),excluded=len(excluded),
        prior_signal_gaps_scored=len(missing_signals)-len(excluded),region_active=len(direct)-len(excluded),
        additional_parents=len(added),now=len(scores),comparisons=links,inactive_groups=Counter(r[4] for r in inactive),
        graded_before=len(scores)-len(added)),added,inactive

def build():
    require(not OUT.exists(),'Use a new edition')
    scope,old,pins=sources()
    subprocess.run(['node','--import','tsx','scripts/taxonomy/check-ranks.mjs',
                    str(RC/'catalogue/catalogue.sqlite')],cwd=Path(__file__).resolve().parents[2],check=True)
    stage=OUT.with_name(OUT.name+f'-{os.getpid()}.building')
    a,b=stage/'catalogue',stage/'scores'
    a.mkdir(parents=True);b.mkdir()
    cat,grades=a/'catalogue.sqlite',b/'scores.sqlite'
    copy_new(RC/'catalogue'/cat.name,cat)
    copy_new(RC/'scores'/grades.name,grades)
    with closing(sqlite3.connect(cat.as_uri(),uri=True)) as db:
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA cache_size=-393216')
        db.execute("ATTACH ? AS scores",(grades.as_uri(),))
        db.execute("ATTACH ? AS q",(uri(LEDGER),))
        require(dict(db.execute('SELECT * FROM snapshot')).get('publication')=='draft','Expected draft')
        source=audit_inputs(db,scope,old)
        print('Input audit',source,flush=True)
        totals,added,holds=audit_scope(db,scope)
        print('Coverage audit',totals,flush=True)
        write(stage/'additional-parents.tsv','taxon_id identity name answer grade',added,new=True)
        write(stage/'inactive-paths.tsv','taxon_id identity name rank state',holds,new=True)
        require(not db.execute('PRAGMA main.foreign_key_check').fetchone() and
                not db.execute('PRAGMA scores.foreign_key_check').fetchone(),'Invalid reference')
        require(not db.execute("""SELECT 1 FROM sqlite_master WHERE name IN
           ('grade_candidate','grade_import','grade_order','rarity_cache')""").fetchone(),'Stale runtime tables')
        require(all(digest(RC/f)==pins[k] for f,k in [('catalogue/catalogue.sqlite','catalogue'),
                      ('scores/scores.sqlite','scores')]),'Input changed during audit')
        report=dict(edition=EDITION,source=source,coverage=totals,inputs=pins,
                    supplement=digest(stage/'additional-parents.tsv'),holds=digest(stage/'inactive-paths.tsv'),
                    required_checks=GATES)
        record(stage/'acceptance.json',report)
        gate_hash=digest(stage/'acceptance.json')
        with db:
            db.execute('BEGIN IMMEDIATE')
            # Keep the technical intake register intact. Production checks refer to the reconciled
            # catalogue + effective scores; none are inserted until the preceding audits pass.
            db.execute("ALTER TABLE gate RENAME TO source_gate")
            db.execute("CREATE TABLE gate(check_name TEXT PRIMARY KEY,blockers INTEGER NOT NULL CHECK(blockers>=0))")
            db.executemany('INSERT INTO gate VALUES(?,0)',((name,)for name in GATES))
            db.executemany("INSERT OR REPLACE INTO snapshot VALUES(?,?)",[
                ('previous',load(RC/'catalogue/report.json')['snapshot']),('previous_sha256',pins['catalogue']),
                ('version',EDITION),('release_audit',gate_hash),('publication','released')])
        require(db.execute("PRAGMA main.integrity_check").fetchall()==[('ok',)],'Catalogue failed integrity check')
    cat_hash=digest(cat)
    meta=dict(version=EDITION,status='released',catalogue_sha256=cat_hash,input_sha256=gate_hash,
              grade_version='bt-1.0-release-'+gate_hash[:24])
    with closing(sqlite3.connect(grades.as_uri(),uri=True)) as db:
        with db:db.executemany("INSERT OR REPLACE INTO metadata VALUES(?,?)",meta.items())
        require(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)] and
                db.execute('SELECT count(*) FROM score').fetchone()[0]==totals['now'],'Invalid score package')
    record(a/'report.json',dict(snapshot=EDITION,publication='released',runtime='fixed-only',
        registry=load(RC/'catalogue/report.json')['registry'],parent=pins['catalogue'],release_audit=gate_hash,
        sha256={cat.name:cat_hash}))
    record(b/'report.json',dict(**meta,now=totals['now'],branches_checked=totals['comparisons'],
        parent=pins['scores'],hashes={grades.name:digest(grades)}))
    # An independent pair of DBs stays local until an authorized cutover.
    stage.rename(OUT)
    print('Ready for local fixed-mode tests',EDITION,meta['grade_version'])

if __name__=='__main__':build()
