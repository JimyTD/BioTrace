import sqlite3
import unittest
from package_release import choose_parent, parse, extend, paths


class PackagingChecks(unittest.TestCase):
    def test_parent_cannot_leave_reviewed_range(self):
        a=parse('1|局d斑10|SSR/UR|0|UR|UR|M|自|普通成员不易察觉')
        self.assertEqual(choose_parent(a,2,3),'SSR')
        self.assertEqual(choose_parent(a,2,4),'UR')
        with self.assertRaises(ValueError):choose_parent(a,1,2)
        with self.assertRaises(ValueError):choose_parent(a,5,5)
        with self.assertRaises(ValueError):choose_parent(parse('2|僻|未知'),1,5)

    def test_active_ancestor_above_unpublished_intermediate_is_checked(self):
        with sqlite3.connect(':memory:') as db:
            db.executescript("""
                ATTACH ':memory:' AS scores;
                CREATE TABLE taxon(taxon_id TEXT PRIMARY KEY, parent_id TEXT, rank TEXT, canonical TEXT, state TEXT);
                CREATE TABLE china(taxon_id TEXT,identity TEXT);
                CREATE TABLE scores.score(taxon_id TEXT,identity TEXT,grade TEXT);
                INSERT INTO taxon VALUES ('top',NULL,'kingdom','Animalia','candidate'),
                  ('parent','top','family','Parent','candidate'),
                  ('skip','parent','subfamily','Skip','provisional'),
                  ('leaf','skip','genus','Leaf','candidate');
                INSERT INTO china VALUES('leaf','O');
                INSERT INTO scores.score VALUES ('leaf','O','SSR'),('parent','D','SR'),('top','O','N');
            """)
            self.assertEqual({r[0] for r in paths(db,'china')},{'skip','parent'})
            db.execute("INSERT INTO scores.score VALUES('parent','O','SR')")
            self.assertEqual({r[0] for r in paths(db,'china')},{'skip'})
            with self.assertRaises(ValueError):paths(db,'unrelated')
            with self.assertRaises(ValueError):extend(db,{('other','O')})
        db.close()


if __name__=='__main__':unittest.main()
