"""Re-key, account for, and gate legacy candidates. No automatic grade arbitration."""
from collections import defaultdict
import os
import shutil
import sqlite3
from align import ALIGNED
from backbone import connect_source, metadata, SCHEMA, DECISIONS
from ingest import CN, OUT, require, digest
from intake import HOLD_SOURCE, recover

TARGET = OUT/'catalogue.sqlite'
GRADES = ('N','R','SR','SSR','UR','LR')


def remap(db):
    # Some archived infraspecific usages lead to a genus or an order without
    # an intervening species. Never manufacture a species from the first words.
    db.execute("""UPDATE taxon SET state='unplaced'
               WHERE state='candidate' AND species_id IS NULL
                 AND rank IN ('subspecies','variety','form','subvariety','subform')""")
    # The input parent refers to the old card key, not necessarily to the immediate
    # parent on the merged tree. Fetch each real lineage once, across all partitions.
    db.execute("""CREATE TEMP TABLE mapped AS
        SELECT c.*,a.taxon_id,a.reason AS method,t.state,t.rank AS current_rank
        FROM src.candidate c JOIN alignment a ON a.source=c.source AND a.external=c.external
        LEFT JOIN taxon t ON t.taxon_id=a.taxon_id""")
    db.row_factory = sqlite3.Row
    rows = {}
    groups = defaultdict(list)
    for x in db.execute("SELECT * FROM mapped"):
        key = x['old_key']
        require(key not in rows, "Duplicate legacy card key "+key)
        rows[key] = x
        if x['taxon_id']:
            groups[x['taxon_id'],x['identity']].append(key)
    db.row_factory = None
    require(len(rows)==db.execute('SELECT count(*) FROM src.candidate').fetchone()[0],"Missing alignment rows")
    # Existing ordinary vs domesticated identities remain distinct, including the
    # higher nodes used for bounds. No O card is inferred from a D-only record.
    db.executemany("INSERT INTO form VALUES (?,?)",sorted(groups))
    db.execute("""INSERT INTO encounter SELECT DISTINCT taxon_id,identity,unit
                FROM mapped WHERE taxon_id IS NOT NULL""")
    db.execute("""INSERT INTO name_index SELECT DISTINCT trim(label),label,taxon_id,
                'domestic-label',source,external FROM mapped
                WHERE identity='D' AND rank='species' AND label<>'' AND taxon_id IS NOT NULL""")
    db.execute("""CREATE TEMP TABLE ancestors AS WITH RECURSIVE path(id,par,dist) AS (
            SELECT t.taxon_id,t.parent_id,1 FROM taxon t JOIN (SELECT DISTINCT taxon_id FROM form) f
              ON f.taxon_id=t.taxon_id
            UNION ALL
            SELECT path.id,t.parent_id,dist+1 FROM path JOIN taxon t ON path.par=t.taxon_id
        ) SELECT id,par,dist FROM path WHERE par IS NOT NULL""")
    parents = defaultdict(list)
    intern = {}
    for u,p in db.execute('SELECT id,par FROM ancestors ORDER BY id,dist'):
        parents[intern.setdefault(u,u)].append(intern.setdefault(p,p))
    why = {}
    for (uid,identity),keys in groups.items():
        x=rows[keys[0]]
        if len(keys)>1:
            why[uid,identity]=('merge-grade-conflict' if len({rows[k]['grade'] for k in keys})>1
                               else 'merge-same-grade')
        elif x['state']!='candidate':
            why[uid,identity]='check-'+x['state']
        elif x['current_rank']!=x['rank']:
            why[uid,identity]='rank-change'
        elif x['old_parent']:
            parent=rows.get(x['old_parent'])
            if not parent or parent['identity']!=identity or parent['taxon_id'] not in parents[uid]:
                why[uid,identity]='check-parent'
            elif x['kind']=='obscure':
                anchor=rows.get(x['anchor'])
                if not anchor or anchor['identity']!=identity or anchor['taxon_id'] not in parents[uid]:
                    why[uid,identity]='check-anchor'
    # Don't inherit an old floor through a newly introduced or disputed ancestor.
    # Detect known facts contradicting a formerly obscure parent before promoting it.
    for (uid,identity),keys in groups.items():
        if all(rows[k]['kind']=='obscure' for k in keys):continue
        for p in parents[uid]:
            pk=(p,identity)
            if pk in groups and len(groups[pk])==1 and rows[groups[pk][0]]['kind']=='obscure':
                why.setdefault(pk,'known-descendant')
    for card in sorted(groups,key=lambda a:len(parents[a[0]])):
        if card in why:continue
        uid,identity=card
        x=rows[groups[card][0]]
        if x['kind']=='obscure':
            anchor=rows.get(x['anchor'])
            if not anchor or anchor['kind']!='ordinary' or anchor['identity']!=identity:
                why[card]='check-anchor'
                continue
            anchor_id=anchor['taxon_id']
            # A new ungraded intermediate rank might become the nearest anchor.
            if anchor_id not in parents[uid] or any(
                (p,identity) not in groups or (p,identity) in why or
                rows[groups[p,identity][0]]['kind']!='obscure'
                for p in parents[uid][:parents[uid].index(anchor_id)]):
                why[card]='check-anchor'
                continue
            if x['grade']!=GRADES[min(5,max(3,GRADES.index(anchor['grade'])+1))]:
                why[card]='fallback-drift'
                continue
        for p in parents[uid]:
            pk=(p,identity)
            if pk not in groups:continue
            if pk in why:
                if x['kind']=='obscure' and p==rows[x['anchor']]['taxon_id']:
                    why[card]='check-anchor'
                continue
            if GRADES.index(rows[groups[pk][0]]['grade'])>GRADES.index(x['grade']):
                why[card]='order-conflict'
                break
    def disposition(r):
        if not r['taxon_id']:return r['method']
        return why.get((r['taxon_id'],r['identity']),'single')
    db.executemany("INSERT INTO grade_import VALUES (?,?,?,?,?,?)",
        ((r['part'],k,r['taxon_id'],r['identity'],r['grade'],disposition(r)) for k,r in rows.items()))
    db.executemany("INSERT INTO grade_candidate VALUES (?,?,?,?,?)",
        ((u,i,None if (u,i) in why else rows[keys[0]]['grade'],len(keys),why.get((u,i),'single'))
         for (u,i),keys in groups.items()))
    db.execute('CREATE INDEX imported_card ON grade_import(taxon_id,identity)')
    db.execute('DROP TABLE ancestors')
    db.execute('DROP TABLE mapped')
    print("Imported",len(rows),"candidate records;",len(groups),"resolved keys before review",flush=True)


def add_gates(db):
    recover(db)
    db.executescript(f"""
        -- A topic can reference a valid concept even when grading is pending.
        -- Existing domestic-only registrations must not grow a second card.
        INSERT INTO form
            SELECT taxon_id,'O' FROM taxon t WHERE t.state='candidate'
            AND NOT EXISTS(SELECT 1 FROM form f WHERE f.taxon_id=t.taxon_id);
        CREATE TRIGGER only_domestic_animals BEFORE INSERT ON form
            WHEN NEW.identity='D' AND
                 (SELECT kingdom FROM taxon WHERE taxon_id=NEW.taxon_id)<>'Animalia'
            BEGIN SELECT RAISE(ABORT,'Only animals can use the domestic card identity'); END;
        CREATE TRIGGER immutable_form BEFORE UPDATE ON form BEGIN
            SELECT RAISE(ABORT,'Card identity is immutable'); END;
        CREATE INDEX topics_by_card ON topic_member(taxon_id,identity);
        CREATE VIEW encounter_policy AS
        SELECT f.taxon_id,f.identity,
            CASE WHEN f.identity='D' THEN 'domestic'
                 WHEN t.kingdom='Animalia' THEN 'wild-population'
                 WHEN t.kingdom IN ('Plantae','Fungi') THEN 'ordinary-growing-body'
                 ELSE 'review-observation-unit' END AS basis,
            e.unit AS observation_unit
        FROM form f JOIN taxon t USING(taxon_id)
        LEFT JOIN encounter e USING(taxon_id,identity);
        CREATE VIEW region_target AS
        SELECT DISTINCT c.source,c.external,c.evidence,a.taxon_id,a.reason
        FROM coverage c LEFT JOIN alignment a
          ON c.source=a.source AND c.external=a.external
        WHERE c.source<>'{HOLD_SOURCE}'
        UNION ALL
        SELECT '{HOLD_SOURCE}',source_id,'original-verified',target_id,result
        FROM intake WHERE target_id IS NOT NULL;
        CREATE VIEW conflicting_names AS
        SELECT lookup,count(DISTINCT taxon_id) AS targets
          FROM name_index GROUP BY lookup HAVING count(DISTINCT taxon_id)>1;
        CREATE VIEW eligible_missing AS
        SELECT DISTINCT r.taxon_id,f.identity
        FROM region_target r JOIN taxon t ON r.taxon_id=t.taxon_id
        JOIN form f ON f.taxon_id=t.taxon_id
        WHERE t.state='candidate'
          AND NOT EXISTS(SELECT 1 FROM grade_candidate g WHERE g.taxon_id=r.taxon_id AND g.identity=f.identity)
          AND NOT EXISTS(SELECT 1 FROM grade_order q WHERE q.taxon_id=r.taxon_id AND q.identity=f.identity);
        CREATE TRIGGER prevent_premature_grading BEFORE INSERT ON grade_order
            WHEN NOT EXISTS(SELECT 1 FROM gate)
              OR EXISTS(SELECT 1 FROM gate WHERE check_name IN
                ('unresolved-cn-nodes','pending-grade-rows','source-quarantine') AND blockers>0)
              OR NOT EXISTS(SELECT 1 FROM eligible_missing e WHERE e.taxon_id=NEW.taxon_id AND e.identity=NEW.identity)
            BEGIN SELECT RAISE(ABORT,'Unreconciled, already scheduled, or ineligible identity'); END;
    """)
    # A missing input row is a hard error. A scientific disagreement is a
    # recorded block, not a failed import or implicit permission to score.
    checks = {
        "unresolved-cn-nodes": "SELECT count(*) FROM alignment WHERE source=? AND taxon_id IS NULL AND reason IN ('conflict','unlinked')",
        "pending-grade-rows": "SELECT count(*) FROM grade_import WHERE disposition<>'single'",
        "missing-regional-grade-signals": "SELECT count(*) FROM eligible_missing",
        "regional-exceptions": "SELECT count(*) FROM region_target r JOIN taxon t ON t.taxon_id=r.taxon_id WHERE t.state<>'candidate'",
        "source-quarantine": "SELECT count(*) FROM intake WHERE target_id IS NULL",
    }
    for name,sql in checks.items():
        n=db.execute(sql,(CN,) if '?' in sql else ()).fetchone()[0]
        db.execute('INSERT INTO gate VALUES (?,?)',(name,n))
    db.commit()


def main():
    require(not TARGET.exists(),'Keep the existing draft. Select a fresh build folder.')
    temp=OUT/f'catalogue.{os.getpid()}.building'
    require(not temp.exists(),'Temporary file exists')
    shutil.copyfile(ALIGNED,temp)
    db=sqlite3.connect(temp.as_uri(),uri=True)
    try:
        connect_source(db)
        require(metadata(db)['schema']==digest(SCHEMA) and metadata(db)['decisions']==digest(DECISIONS),
                "Classification definitions changed, rebuild the draft")
        require(metadata(db)['inputs']==db.execute("SELECT value FROM src.metadata WHERE key='inputs'").fetchone()[0],
                "Source version mismatch")
        db.executescript('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA foreign_keys=ON; PRAGMA cache_size=-2097152; PRAGMA temp_store=MEMORY;')
        remap(db)
        add_gates(db)
        print("Draft gates",dict(db.execute('SELECT * FROM gate')),flush=True)
        require(not db.execute('PRAGMA foreign_key_check').fetchone(),"Foreign key violations")
    finally:
        db.close()
    temp.rename(TARGET)


if __name__=='__main__':main()
