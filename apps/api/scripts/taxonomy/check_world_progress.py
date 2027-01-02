"""Check that the current edition and the restart ledger agree. No writes or network."""
import sqlite3
from contextlib import closing
from world_ledger import uri
from world_zh import BASE,WORK,load,digest,require,records
from world_merge import DEST,check

def main():
    m,t,a,receipts,changed,chosen,issues,waiting=check(True)
    require(not issues and not waiting and len(chosen)==m['total'],'Unresolved rows')
    receipt=load(DEST/'inputs.json')
    require(receipt['receipts']==receipts and digest(DEST/'delta.tsv')==receipt['expanded'] and
            digest(DEST/'revisions.tsv')==receipt['revisions'] and
            digest(DEST/'reviewed-gaps.tsv')==receipt['gaps'] and
            digest(WORK/'reassessment.json')==receipt['recheck'] and
            digest(WORK/'domestic.txt')==receipt['domestic'],'Evidence drift')
    pack=load(DEST/'scores/report.json')
    standalone=load(WORK/'after/report.json')
    cat=DEST/'catalogue/catalogue.sqlite'
    scores=DEST/'scores/scores.sqlite'
    ledger=WORK/'after/progress.sqlite'
    require(digest(cat)==pack['catalogue_sha256'] and digest(scores)==pack['hashes'][scores.name] and
            digest(ledger)==standalone['sha256'],'Restart files changed')
    with closing(sqlite3.connect(uri(ledger),uri=True)) as db:
        for schema,path in [('c',cat),('s',scores),('old',BASE/'scores/scores.sqlite'),
                            ('initial',WORK/'before/progress.sqlite')]:
            db.execute('ATTACH ? AS '+schema,(uri(path),))
        db.execute('PRAGMA query_only=ON')
        db.execute('PRAGMA cache_size=-196608')
        meta=dict(db.execute('SELECT * FROM main.meta'))
        require(meta['catalogue']==pack['version'] and meta['grades']==pack['grade_version'] and
                meta['catalogue_sha256']==pack['catalogue_sha256'] and meta['scores_sha256']==pack['hashes'][scores.name],
                'Unexpected snapshot')
        require(not db.execute("""SELECT 1 FROM old.score o LEFT JOIN s.score n USING(taxon_id,identity)
                                  WHERE n.grade IS NULL LIMIT 1""").fetchone(),'Lost existing ID')
        diff=set(db.execute("""SELECT o.taxon_id,o.identity,o.grade,n.grade FROM old.score o
          JOIN s.score n USING(taxon_id,identity) WHERE o.grade<>n.grade"""))
        require(diff=={(r['taxon_id'],r['identity'],r['before'],r['after']) for r in records(DEST/'revisions.tsv')},
                'Unrecorded change')
        for left,right in [('initial','main'),('main','initial')]:
            require(not db.execute(f'SELECT * FROM {left}.history EXCEPT SELECT * FROM {right}.history LIMIT 1').fetchone(),
                    'Missing legacy batch reference')
        require(not db.execute("""SELECT 1 FROM main.ledger l LEFT JOIN s.score s USING(taxon_id,identity)
            WHERE (l.stage='fixed')<>(s.grade IS NOT NULL) OR l.grade IS NOT s.grade LIMIT 1""").fetchone(),
            'Assigned score found in next queue')
        require(not db.execute("""SELECT 1 FROM main.wave w JOIN main.ledger l USING(taxon_id,identity)
            WHERE l.stage<>'fixed' LIMIT 1""").fetchone(),'Incomplete priority batch')
        require(not db.execute("""SELECT 1 FROM c.display_zh_name n JOIN c.taxon t USING(taxon_id)
            WHERE t.rank='species' AND t.state='candidate' AND t.canonical NOT LIKE 'Homo %'
            AND NOT EXISTS (SELECT 1 FROM s.score s WHERE s.taxon_id=t.taxon_id) LIMIT 1""").fetchone(),
            'A named species still lacks a score')
        counts=dict(db.execute("SELECT stage,count(*) FROM main.ledger GROUP BY stage"))
        require(counts==standalone['counts'] and counts['fixed']==pack['now'],'Incorrect summary')
        print('OK restart inventory',counts,'changed',len(diff),'original batches',
              db.execute('SELECT count(DISTINCT part||"/"||batch) FROM main.history').fetchone()[0])
        print('Unassigned by rank',db.execute("""SELECT rank,count(*) FROM next_unassigned
            GROUP BY rank ORDER BY count(*) DESC LIMIT 5""").fetchall())

if __name__=='__main__':main()
