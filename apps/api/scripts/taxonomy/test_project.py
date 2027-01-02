"""Unit tests for the local project policy, independent of a particular animal."""
from unittest import TestCase
from pathlib import Path
from tempfile import TemporaryDirectory
import sqlite3
from project_alignment import (Plan, Node, Source, canon_form, soft_author, load_choices,
                               birth, CN, PACKS)

def local(author='G. Author,1905',parent='g'):
    return Source('s','Example alpha','species','Animalia',author,parent,'conflict',None,'CN-accepted-binomial')

class ProjectPolicy(TestCase):
    def setUp(self):
        self.p=Plan.__new__(Plan)
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript("""
        CREATE TABLE taxon(taxon_id,rank,kingdom);
        CREATE TABLE name_index(lookup,taxon_id);
        CREATE TABLE concept(taxon_id);
        """)
        self.p.db=self.db
        self.p.local={'g':Source('g','Example','genus','Animalia','','','conflict',None,'CN-column')}
        self.parent=Node('gen','Example','genus','Animalia','',None,None,0,'candidate')
        self.t=Node('a','Example alpha','species','Animalia','Author, 1905','gen','a',1,'candidate')
        nodes={'gen':self.parent,'a':self.t}
        self.p.node=nodes.get
        self.p.new={}
        self.p.matches={}
        self.p.registered={('Animalia','species','example alpha'):set()}
        self.p.cn_names={('Animalia','species','example alpha'):1}
        self.why='accepted/strict/unverified-author/same-rank/unverified-lineage'

    def test_unresolved_parent_does_not_hide_name(self):
        self.assertEqual(self.p.unique(local('Other, 1905'),self.t,self.why),('a','name-parent'))
        self.assertEqual(self.p.unique(local('Other, 1905',''),self.t,self.why),('a','name-year'))
        self.assertTrue(soft_author('G. Author,1905','Author, 1905'))
        self.assertFalse(soft_author('G. Author,1903','Author, 1905'))

    def test_namesakes_and_state(self):
        from dataclasses import replace
        for t in (replace(self.t,kingdom='Plantae'), replace(self.t,state='extinct'),
                  replace(self.t,state='provisional'),replace(self.t,rank='genus')):
            self.assertFalse(self.p.unique(local(),t,self.why)[0])
        self.assertFalse(self.p.unique(local(),self.t,'ambiguous synonym/strict/same-author/same-rank/lineage')[0])

    def test_regional_birth(self):
        uid=birth(CN,'s')
        self.assertEqual(self.p.extend(local(),self.parent),(uid,'regional-add'))
        self.assertEqual(self.p.new[uid].species,uid)
        self.assertFalse(self.p.extend(local(),self.parent)[0])
        self.assertFalse(self.p.extend(local(),None)[0])

    def test_shared_phylum_cannot_merge_unrelated_genera(self):
        nodes = {}
        for i,(rank,name) in enumerate([('phylum','Arthropoda'),('class','Insecta'),
                                        ('order','Lepidoptera'),('family','Exampleidae'),('genus','Example')]):
            nodes[str(i)]=Node(str(i),name,rank,'Animalia','',str(i-1) if i else None,None,i,'candidate')
        self.p.node=nodes.get
        for i,(rank,name) in enumerate([('phylum','Arthropoda'),('class','Malacostraca'),
                                        ('order','Stomatopoda'),('family','Otheridae'),('genus','Example')]):
            k='cn'+str(i)
            self.p.local[k]=Source(k,name,rank,'Animalia','','cn'+str(i-1) if i else '', 'conflict',None,'CN-column')
        self.assertTrue(self.p.separate_class(self.p.local['cn4'],nodes['4']))
        self.assertFalse(self.p.unique(self.p.local['cn4'],nodes['4'],self.why)[0])
        from dataclasses import replace
        self.p.local['cn1']=replace(self.p.local['cn1'],name='Insecta')
        self.assertFalse(self.p.separate_class(self.p.local['cn4'],nodes['4']))

    def test_existing_node_is_never_reissued(self):
        self.db.execute("INSERT INTO name_index VALUES('example alpha','old')")
        self.db.execute("INSERT INTO taxon VALUES('old','species','Animalia')")
        self.assertEqual(self.p.extend(local(),self.parent),('','existing-name'))

    def test_keep_subrank(self):
        r=Source('sub','Example alpha subsp. beta','subspecies','Animalia','','s','conflict',None,'CN')
        self.p.local['s']=local()
        self.p.matches['s']=self.t.tid
        sig=('Animalia','subspecies','example alpha subsp. beta')
        self.p.cn_names[sig]=1
        self.p.registered[sig]=set()
        self.assertTrue(canon_form(r,self.t))
        self.assertFalse(canon_form(r,self.parent))
        child,method=self.p.unique(r,self.t,'synonym/strict/same-author/rank-change/lineage')
        self.assertEqual(method,'regional-subrank')
        self.assertNotEqual(child,self.t.tid)
        self.assertEqual(self.p.new[child].species,self.t.tid)
        self.assertEqual(self.p.new[child].parent,self.t.tid)

    def test_reviewer_cannot_invent_a_target(self):
        with TemporaryDirectory() as temp:
            root=Path(temp)
            for group in PACKS:
                (root/group).mkdir()
                (root/group/'decisions.tsv').write_text('external\tdecision\ttaxon_id\treason\n',encoding='utf8')
            def add(record):
                with (root/'animals/decisions.tsv').open('a',encoding='utf8') as fp:fp.write(record+'\n')
            def choices():return load_choices({'s':{'x':'a','y':'b'}},{'s':local()},root)
            self.assertRaises(ValueError,choices)
            add('s\tmap\ty\tbranch')
            self.assertEqual(choices(),{'s':('y','branch')})
            add('s\tmap\tz\tmissing')
            self.assertRaises(ValueError,choices)
