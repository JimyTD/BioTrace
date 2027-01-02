"""Small isolated fixtures. No project data, credentials or network required."""
from __future__ import annotations
import sqlite3
import tempfile
import unittest
from pathlib import Path
from align import Match, authors, choose, same_author, shared_alias
from backbone import ancestry, birth, create
from grades import add_gates, remap
from intake import decide as assess_original
from ingest import CN, COL, canonical
from screen import near, threats


def fixture(db, reverse=False):
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('ATTACH DATABASE ":memory:" AS src')
    db.executescript("""
        CREATE TABLE src.metadata(key,value);
        INSERT INTO src.metadata VALUES ('inputs','{}');
        CREATE TABLE src.world(id,parent,rank,kingdom,reason);
        CREATE TABLE src.usage(source,external,name,author,status,parent,rank,lookup,kingdom);
        CREATE TABLE src.candidate(part,old_key,source,external,identity,rank,unit,label,grade,kind,old_parent,anchor);
        CREATE TABLE src.region(external,area);
        CREATE TABLE src.quarantined(source,external,name,reason);
    """)
    for key,parent,rank,kingdom,name in [
       ('a','','kingdom','Animalia','Animalia'), ('p','','kingdom','Plantae','Plantae'),
       ('f','','kingdom','Fungi','Fungi'), ('sf','a','subfamily','Animalia','F'),
       ('s','sf','species','Animalia','Demo animal'), ('sub','s','subspecies','Animalia','Demo animal subsp. minor'),
       ('crop','p','species','Plantae','Demo crop'), ('fungus','f','species','Fungi','Demo fungus')
    ][::-1 if reverse else 1]:
        db.execute("INSERT INTO src.world VALUES (?,?,?,?,?)",(key,parent,rank,kingdom,'global'))
        db.execute("INSERT INTO src.usage VALUES (?,?,?,?,?,?,?,?,?)",(COL,key,name,'','accepted',parent,rank,name.lower(),kingdom))
    db.commit()


def build(db, reverse=False, previous=None, bindings=None):
    fixture(db,reverse)
    create(db,dict(version='test',bindings=bindings or [],extensions=[],changes=[]),previous)


def scored():
    db=sqlite3.connect(':memory:')
    build(db)
    db.executemany("INSERT INTO src.candidate VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",[
        ('B','ordinary',COL,'s','O','species','wild','','SR','ordinary','',''),
        ('A','dom',COL,'s','D','species','domestic','pet name','N','ordinary','',''),
        ('C','apple',COL,'crop','O','species','growing plant','','R','ordinary','',''),
        ('C','mush',COL,'fungus','O','species','fruiting body','','SSR','ordinary','',''),
        ('A','new',COL,'sub','O','subspecies','wild','','UR','ordinary','ordinary',''),
        ('B','old',COL,'sub','O','subspecies','wild','','SSR','ordinary','ordinary','')
    ])
    remap(db)
    add_gates(db)
    return db


class TestCatalogue(unittest.TestCase):
    def test_spelling_flags_are_not_mappings(self):
        self.assertTrue(near('aurantium','auranitum'))
        self.assertTrue(near('aurantium','aurantiun'))
        self.assertTrue(near('aurantium','aurantum'))
        self.assertFalse(near('flora','folia'))
        db=sqlite3.connect(':memory:')
        db.execute("ATTACH DATABASE ':memory:' AS src")
        db.execute("CREATE TABLE src.usage(source,external,lookup,author,target,status)")
        db.executemany('INSERT INTO src.usage VALUES (?,?,?,?,?,?)',[
            (CN,'a','alpha alpha','He & Xu, 2015','','accepted'),
            (CN,'s','delta example','He & Xu, 2015','a','synonym'),
            (COL,'b','beta alpha','He et Xu, 2015','','accepted'),
            (COL,'c','alpha alpa','Smith, 2016','','accepted'),
            (COL,'d','delta example','Smith, 2010','','accepted')])
        pending={'a':dict(name='Alpha alpha',author='He & Xu, 2015'),
                 'k':dict(name='Other novel',author='Smith, 2012')}
        findings=threats(db,pending)
        self.assertEqual(set(findings['a']),{'near-name','shared-alias','author-epithet'})
        self.assertNotIn('k',findings)
        db.close()

    def test_original_missing_order_does_not_create_a_taxon(self):
        raw=dict(taxonomicStatus='Accepted',scientificName='Demo crop',
                 scientificNameAuthorship='Smith, 1903',kingdom='Plantae',
                 genus='Demo',family='Incertae sedis')
        row=('BT-example','Plantae','species','Smith, 1903','accepted',
             'candidate',{'genus':'Demo','family':'Demaceae'})
        self.assertEqual(assess_original(raw,'unplaced-order',[row]),('BT-example','verified-lineage'))
        for change in (dict(genus='Other'),dict(family='Otheraceae'),dict(kingdom='Animalia'),
                       dict(scientificNameAuthorship='Smith, 1991'),dict(scientificNameAuthorship='')):
            self.assertIsNone(assess_original(dict(raw,**change),'unplaced-order',[row])[0])
        self.assertIsNone(assess_original(raw,'unplaced-order',[row,('BT-2',*row[1:])])[0])
        self.assertIsNone(assess_original(raw,'unconfirmed-or-alias',[row])[0])
        self.assertIsNone(assess_original(raw,'unplaced-order',[(*row[:5],'extinct',row[6])])[0])
    def test_author_and_rank_boundaries(self):
        self.assertTrue(same_author(authors('He et Xu，2015'),authors('He & Xu, 2015')))
        self.assertFalse(same_author(authors('He and Xu, 2014'),authors('He & Xu, 2015')))
        self.assertFalse(same_author(authors('1811'),authors('1811')))
        direct=Match('family',False,True,True,True,True,'accepted')
        changed=Match('subfamily',False,False,True,False,True,'synonym')
        self.assertEqual(choose({direct,changed}),('family','lineage-match'))
        same_rank=Match('other',False,False,True,True,True,'synonym')
        self.assertEqual(choose({direct,same_rank}),(None,'conflict'))

    def test_shared_name_usage_requires_independent_evidence(self):
        a=authors('He & Xu, 2015')
        b=authors('He et Xu, 2015')
        c=authors('He et Xu, 2016')
        links={('new','via',b,a)}
        self.assertEqual(shared_alias(links,'via',a,'species'),'new')
        self.assertIsNone(shared_alias(links,'via',c,'species'))
        self.assertIsNone(shared_alias(links,'via',a,'genus'))
        self.assertIsNone(shared_alias(links|{('other','via',b,c)},'via',a,'species'))

    def test_evidence(self):
        one=Match('A',True,False,True,True,True,'synonym')
        two=Match('B',True,True,True,True,True,'accepted')
        self.assertEqual(choose({one,two}),(None,'conflict'))
        self.assertEqual(choose({one})[0],'A')
        self.assertIsNone(choose({Match('C',False,True,False,True,True,'accepted')})[0])
        self.assertIsNone(choose({Match('C',True,False,True,False,True,'synonym')})[0])
        self.assertIsNone(choose({Match('C',True,False,True,True,True,'ambiguous synonym')})[0])
        self.assertIsNone(choose(set())[0])

    def test_bad_trees(self):
        for nodes in ({'a':('b','genus','1')},{'a':('a','species','1')}):
            with self.assertRaises(ValueError):ancestry(nodes)

    def test_marker(self):
        t=['']*16
        t[7]='subspecies'
        t[11],t[13],t[14]='Demo','animal','minor'
        self.assertEqual(canonical(t),'Demo animal subsp. minor')

    def test_stability(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'first.db'
            first=sqlite3.connect(path)
            build(first)
            query='SELECT taxon_id,parent_id,species_id FROM taxon ORDER BY taxon_id'
            old=first.execute(query).fetchall()
            first.close()
            db=sqlite3.connect(':memory:',uri=True)
            build(db,True,path)
            self.assertEqual(old,db.execute(query).fetchall())
            self.assertEqual(db.execute("SELECT species_id FROM taxon WHERE rank='subspecies'").fetchone()[0],birth(COL,'s'))
            db.close()

    def test_new_external_record_same_concept(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'old.db'
            old=sqlite3.connect(path)
            build(old)
            old.close()
            db=sqlite3.connect(':memory:',uri=True)
            fixture(db)
            db.executescript("""
                UPDATE src.world SET id='new' WHERE id='s';
                UPDATE src.world SET parent='new' WHERE parent='s';
                UPDATE src.usage SET external='new',name='Renamed animal' WHERE external='s';
                UPDATE src.usage SET parent='new' WHERE parent='s';
            """)
            create(db,dict(version='test',extensions=[],changes=[],bindings=[
                dict(source=COL,external='new',taxon_id=birth(COL,'s'),evidence='Explicit revision')
            ]),path)
            self.assertEqual(db.execute("SELECT taxon_id FROM taxon WHERE canonical='Renamed animal'").fetchone()[0],birth(COL,'s'))
            db.close()

    def test_topic_independence(self):
        db=scored()
        def before():
            return [db.execute(f"SELECT * FROM {table} ORDER BY 1,2").fetchall()
                    for table in ('taxon','grade_candidate','form','encounter')]
        original=before()
        db.executemany('INSERT INTO topic VALUES (?,NULL)',[('demo1',),('demo2',)])
        add='INSERT INTO topic_member VALUES (?,?,?)'
        for title in ('demo1','demo2'):
            db.execute(add,(title,birth(COL,'crop'),'O'))
            db.execute(add,(title,birth(COL,'s'),'D'))
        self.assertEqual(db.execute('SELECT count(*) FROM topic_member').fetchone()[0],4)
        self.assertEqual(original,before())
        for x in ('crop','fungus'):
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute("INSERT INTO form VALUES (?,'D')",(birth(COL,x),))
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute(add,('demo1',birth(COL,'crop'),'O'))
        db.execute("DELETE FROM topic WHERE topic_id='demo1'")
        self.assertEqual(original,before())
        self.assertEqual(db.execute('SELECT count(*) FROM topic_member').fetchone()[0],2)
        db.close()

    def test_grade_conflict_and_lock(self):
        db=scored()
        self.assertEqual(db.execute("SELECT grade,reason FROM grade_candidate WHERE taxon_id=?",
                                    (birth(COL,'sub'),)).fetchone(),(None,'merge-grade-conflict'))
        self.assertEqual(dict(db.execute("SELECT identity,grade FROM grade_candidate WHERE taxon_id=?",
                                        (birth(COL,'s'),))),{'O':'SR','D':'N'})
        self.assertEqual(db.execute('SELECT count(*) FROM grade_import').fetchone()[0],6)
        with self.assertRaises(sqlite3.IntegrityError):
            db.execute("INSERT INTO grade_order VALUES (?,'O','queued')",(birth(COL,'s'),))
        self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(),[])
        db.close()

    def test_queue_excludes_duplicates_and_unresolved(self):
        db=scored()
        # Add a real coverage signal, then prove the pre-compatibility lock works.
        db.execute("INSERT INTO coverage VALUES (?, 'f','region-CN')",(COL,))
        row=(birth(COL,'f'),'O','queued')
        queue='INSERT INTO grade_order VALUES (?,?,?)'
        with self.assertRaises(sqlite3.IntegrityError):db.execute(queue,row)
        # Only this in-memory fixture simulates a completed review.
        db.execute('UPDATE gate SET blockers=0')
        db.execute(queue,row)
        with self.assertRaises(sqlite3.IntegrityError):db.execute(queue,row)
        with self.assertRaises(sqlite3.IntegrityError):db.execute(queue,(birth(COL,'crop'),'O','queued'))
        db.close()


if __name__=='__main__':
    unittest.main()
