"""Small in-memory checks for the additive global wave."""
import sqlite3
import unittest

from world_zh import parse, validate
from world_merge import bounds
from closeout import verify


class GlobalWaveTests(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript("""
          ATTACH ':memory:' AS s;
          CREATE TABLE s.score(taxon_id TEXT,identity TEXT,grade TEXT,mode TEXT,anchor TEXT);
          INSERT INTO s.score VALUES('root','O','SR','ordinary',NULL),
             ('root','D','N','ordinary',NULL),('prev','O','SSR','obscure','root');
          CREATE TABLE taxon(taxon_id TEXT,parent_id TEXT,depth INTEGER,state TEXT);
          INSERT INTO taxon VALUES('root',NULL,1,'candidate'),('gap','root',2,'extinct'),
             ('one','gap',3,'candidate'),('two','one',4,'candidate');
        """)

    def test_no_complement_or_duplicate(self):
        self.assertEqual(len(validate('1,3-4|僻|无独立认识\n2|审|有异名疑点',4)),4)
        for text in ('1-3|僻|缺口','1-4|僻|缺口\n1|僻|重复','0-4|僻|非法',
                     '1-4|广a常00|N|0|LR|LR|H|组|越界'):
            with self.assertRaises(ValueError):
                validate(text,4)

    def test_cross_packet_obscure_chain(self):
        t={'a':dict(effective_parent='prev',depth=3),'b':dict(effective_parent='a',depth=4)}
        a=parse('1|僻|无独立认识')
        chosen,issues,waiting=bounds(self.db,t,{'b':a})
        self.assertEqual((chosen,issues,waiting),({},{},{'b'}))
        chosen,issues,waiting=bounds(self.db,t,{'a':a,'b':a})
        self.assertFalse(issues or waiting)
        for v in chosen.values():self.assertEqual(v[:3],('SSR','obscure','root'))

    def test_impossible_interval_requires_review(self):
        t={'a':dict(effective_parent='root',depth=2)}
        a=parse('1|广a常00|N/R|0|R|R|H|自|近宅常遇')
        chosen,issues,waiting=bounds(self.db,t,{'a':a})
        self.assertEqual(issues,{'a':'parent-floor'})
        self.assertFalse(chosen or waiting)

    def test_gap_review_is_scoped_and_never_stacks(self):
        fixed={('root','O'):('SR','ordinary',None,'prior'),
               ('one','O'):('SSR','obscure','root','zh-obscure')}
        with self.assertRaises(ValueError):verify(self.db,fixed)
        allow={('one','O','gap')}
        self.assertEqual(verify(self.db,fixed,allow),1)
        fixed['two','O']=('UR','obscure','one','zh-obscure')
        with self.assertRaises(ValueError):verify(self.db,fixed,allow)

if __name__=='__main__':unittest.main()
