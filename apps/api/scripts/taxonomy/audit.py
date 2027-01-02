"""Read only the built snapshot; export actionable conflicts separately from the inputs."""
import csv
import json
import os
import sqlite3
from backbone import connect_source, metadata, SCHEMA, DECISIONS
from grades import TARGET
from ingest import COL, CN, OUT, digest, fingerprints, require


def table(db, name, query, params=()):
    filename=OUT/(name+'.tsv')
    temp=filename.with_suffix('.new')
    cursor=db.execute(query,params)
    count=0
    with temp.open("w", encoding="utf-8-sig",newline="") as f:
        writer=csv.writer(f,delimiter="\t",lineterminator="\n")
        writer.writerow([c[0] for c in cursor.description])
        for row in cursor:
            writer.writerow(row)
            count+=1
    os.replace(temp,filename)
    return count


def check(db):
    def scalar(sql,params=()):
        return db.execute(sql,params).fetchone()[0]
    def counts(sql):
        return dict(db.execute(sql))
    meta=metadata(db)
    require(meta['publication']=='draft','Run only on the draft')
    require(json.loads(meta['inputs'])==fingerprints(),'Sources changed')
    require(meta['schema']==digest(SCHEMA) and meta['decisions']==digest(DECISIONS),'Stale rules')
    require(not db.execute('PRAGMA foreign_key_check').fetchone(),'Broken foreign key')
    # Strictly increasing depth, matching species ID and single parent jointly
    # rule out cycles, accidental subrank folding and ambiguous reachability.
    require(not db.execute("""SELECT t.taxon_id FROM taxon t LEFT JOIN taxon p ON p.taxon_id=t.parent_id
        WHERE (t.parent_id IS NULL AND t.depth<>0)
            OR (t.parent_id IS NOT NULL AND (p.depth IS NULL OR t.depth<>p.depth+1))
            OR (t.rank='species' AND t.species_id IS NOT t.taxon_id)
            OR (t.rank<>'species' AND t.species_id IS NOT p.species_id)
            OR (t.rank IN ('subspecies','variety','form','subform','subvariety')
                AND t.species_id IS NULL AND t.state='candidate')
            OR (t.kingdom<>'' AND p.kingdom<>'' AND p.kingdom<>t.kingdom) LIMIT 1""").fetchone(),
            'Invalid ancestry, cross-kingdom edge, or species aggregation')
    require(not db.execute("""SELECT 1 FROM form f JOIN taxon t USING(taxon_id)
        WHERE identity='D' AND t.kingdom<>'Animalia' LIMIT 1""").fetchone(),'Invalid domestic form')
    require(scalar('SELECT count(*) FROM topic')==scalar('SELECT count(*) FROM topic_member')==0,
            'The draft must contain no gameplay')
    require(scalar('SELECT count(*) FROM grade_order')==0,'Unexpected scoring job')
    require(scalar('SELECT count(*) FROM src.usage')==scalar('SELECT count(*) FROM alignment'),
            'Source row count mismatch')
    require(not db.execute("""SELECT 1 FROM src.candidate c LEFT JOIN grade_import i USING(part,old_key)
                WHERE i.old_key IS NULL OR c.identity<>i.identity OR c.grade<>i.source_grade LIMIT 1""").fetchone(),
            'Missing grade input or changed identity')
    require(scalar("SELECT count(*) FROM grade_import WHERE disposition='single'")==
            scalar("SELECT count(*) FROM grade_candidate WHERE grade IS NOT NULL"),'Duplicate grades')
    gates=counts("SELECT check_name,blockers FROM gate")
    totals=counts("SELECT part,count(*) FROM grade_import GROUP BY part")
    approved=counts("SELECT part,count(*) FROM grade_import WHERE disposition='single' GROUP BY part")
    rows=counts("SELECT disposition,count(*) FROM grade_import GROUP BY disposition")
    cards=counts("SELECT reason,count(*) FROM grade_candidate GROUP BY reason")
    cn=dict(db.execute("""SELECT a.reason,count(*) FROM alignment a JOIN src.usage s USING(source,external)
                 WHERE a.source=? AND s.status='accepted' GROUP BY a.reason""",(CN,)))
    print('Keys, parent chains, grades and topic separation checked',flush=True)
    results={}
    results['cn-identities']=table(db,'cn-identities',"""SELECT u.external,u.kingdom,u.rank,u.name,u.author,u.zh,
        u.parent,a.reason,a.taxon_id,t.canonical,t.species_id,t.parent_id
        FROM src.usage u JOIN alignment a USING(source,external)
        LEFT JOIN taxon t ON t.taxon_id=a.taxon_id
        WHERE u.source=? AND u.status='accepted' ORDER BY u.external""",(CN,))
    results['cn-review']=table(db,'cn-review',"""SELECT u.external,u.kingdom,u.rank,u.name,u.author,u.zh,u.parent,
        a.reason,x.taxon_id AS suggestion,x.evidence,t.canonical,t.authority,t.parent_id
        FROM src.usage u JOIN alignment a USING(source,external)
        LEFT JOIN alternative x USING(source,external)
        LEFT JOIN taxon t ON t.taxon_id=x.taxon_id
        WHERE u.source=? AND u.status='accepted' AND a.taxon_id IS NULL
        ORDER BY a.reason,u.external,x.taxon_id""",(CN,))
    results['grade-ledger']=table(db,'grade-ledger',"""SELECT i.part,i.old_key,c.source_version,c.source_name,
        c.kingdom,c.rank,i.identity,i.source_grade,c.kind,c.old_parent,c.anchor,c.batch,c.pos,
        i.taxon_id,t.canonical,t.parent_id,t.species_id,i.disposition
        FROM grade_import i JOIN src.candidate c USING(part,old_key) LEFT JOIN taxon t USING(taxon_id)
        ORDER BY i.part,i.old_key""")
    results['merged']=table(db,'merged',"""SELECT g.taxon_id,g.identity,g.reason,t.canonical,t.rank,t.kingdom,
        i.part,i.old_key,c.source_name,i.source_grade,c.kind,c.batch,c.pos
        FROM grade_candidate g JOIN grade_import i USING(taxon_id,identity)
        JOIN src.candidate c USING(part,old_key) JOIN taxon t ON t.taxon_id=g.taxon_id
        WHERE g.source_count>1 ORDER BY g.taxon_id,g.identity,i.part,i.old_key""")
    results['cn-evidence']=table(db,'cn-evidence',"""SELECT r.source,r.external,r.evidence,r.reason,r.taxon_id,
        t.kingdom,t.rank,t.canonical,t.state,f.identity,g.reason AS scoring,g.grade AS draft_grade
        FROM region_target r LEFT JOIN taxon t USING(taxon_id) LEFT JOIN form f USING(taxon_id)
        LEFT JOIN grade_candidate g USING(taxon_id,identity) ORDER BY r.source,r.external,r.evidence,f.identity""")
    results['source-hold']=table(db,'source-hold','SELECT * FROM intake ORDER BY seq')
    require(results['source-hold']==scalar('SELECT count(*) FROM src.quarantined'),'Source hold accounting')
    require(scalar("SELECT count(*) FROM intake WHERE target_id IS NOT NULL")==
            scalar("SELECT count(*) FROM region_target WHERE evidence='original-verified'"),
            "Missing regional evidence for reviewed source hold")
    results['previous-splits']=table(db,'previous-splits',"""WITH repeated AS
        (SELECT dispatch_cn FROM src.world WHERE owner='A' GROUP BY dispatch_cn HAVING count(*)>1)
        SELECT w.dispatch_cn,u.name AS old_name,w.id AS global_id,w.name AS global_name,
            w.reason AS old_link,a.taxon_id AS mapped_id,a.reason AS resolution,t.canonical AS projected_name
        FROM repeated r JOIN src.world w USING(dispatch_cn)
        JOIN src.usage u ON u.source=? AND u.external=w.dispatch_cn
        JOIN alignment a ON a.source=? AND a.external=w.dispatch_cn
        LEFT JOIN taxon t ON t.taxon_id=a.taxon_id
        WHERE w.owner='A' ORDER BY w.dispatch_cn,w.id""",(CN,CN))
    require(results['grade-ledger']==sum(totals.values())==scalar("SELECT count(*) FROM src.candidate"),
            'Grade accounting error')
    require(results['cn-identities']==sum(cn.values()),'CN accounting error')
    return dict(snapshot=meta["version"],publication=meta["publication"],registry=scalar("SELECT count(*) FROM taxon"),
                sources=counts("SELECT source,count(*) FROM alignment GROUP BY source"),
                cn=cn,totals=totals,single_candidate_rows=approved,grade_rows=rows,grade_keys=cards,checks=gates,exports=results,
                intake=counts('SELECT result,count(*) FROM intake GROUP BY result'),
                external_coverage_ids=scalar("SELECT count(DISTINCT external) FROM coverage WHERE source=?",(COL,)),
                unresolved=scalar("SELECT count(*) FROM alignment WHERE source=? AND reason IN ('conflict','unlinked')",(CN,)),
                prior_multilinks=scalar("""SELECT count(*) FROM (SELECT dispatch_cn FROM src.world
                           WHERE owner='A' GROUP BY dispatch_cn HAVING count(*)>1)"""))


def main():
    db=sqlite3.connect(TARGET.as_uri()+"?mode=ro&immutable=1",uri=True)
    try:
        connect_source(db)
        db.executescript("PRAGMA query_only=ON; PRAGMA cache_size=-2097152; PRAGMA temp_store=MEMORY;")
        s=check(db)
    finally:
        db.close()
    s['sha256']={p.name:digest(p) for p in [TARGET,*(OUT/(n+'.tsv') for n in s['exports'])]}
    tmp=OUT/'report.new'
    tmp.write_text(json.dumps(s,indent=2,ensure_ascii=False),encoding="utf8")
    os.replace(tmp,OUT/'report.json')
    print(s['checks'],s['exports'],flush=True)


if __name__=='__main__':main()
