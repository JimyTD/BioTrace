"""Offline safety checks for alias review. No network or project data."""
import sqlite3
from unittest import TestCase
from synonym_review import examine,revisited,unannotated

class AliasReview(TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript("""
          CREATE TABLE taxon(taxon_id,canonical,authority,kingdom,rank,state,parent_id,species_id);
          CREATE TABLE name_index(taxon_id,lookup,role);
          INSERT INTO taxon VALUES
           ('k','Fungi','','Fungi','kingdom','candidate',NULL,NULL),
           ('f','Family','','Fungi','family','candidate','k',NULL),
           ('g','Demo','','Fungi','genus','candidate','f',NULL),
           ('s','Demo nova','(A.) B.','Fungi','species','candidate','g','s');
          INSERT INTO name_index VALUES ('s','demo nova','scientific');
        """)
        self.r=dict(rank='species',kingdom='Fungi',name='Demo old',authority='True, 1900',family='Family')
        self.h=dict(route='one-with-author',possible_ids='s')
        self.v=dict(source='Revision',status='synonym',authorship='True, 1900',accepted_name='Demo nova',
                    accepted_authority='(A.) B.',accepted_id='sp3',record_id='p3',rank='species',parent='Demo',
                    kingdom='Fungi',name='Demo old',independence='independent',release='V1',record_url='https://example.org',
                    dataset_origin='Specialist',note='')
        self.old=[('fungi',dict(self.v,source='Compiler',independence='same'))]

    def decide(self,*fresh):
        return examine(self.db,self.r,'x',self.h,self.old,[('micro',v) for v in fresh])[0]

    def test_support(self):
        self.assertEqual(self.decide(self.v),'merge-proposal')
        for field,val in [('rank',''),('accepted_id',''),('authorship','True, 1990'),('independence','unknown'),
                          ('accepted_authority','(A.) C.'),('record_url',''),('note','targetRank=subspecies;')]:
            with self.subTest(field=field):
                self.assertNotEqual(self.decide(dict(self.v,**{field:val})),'merge-proposal')
        self.assertEqual(self.decide(),'needs-source')

    def test_crosschecks(self):
        for extra in [dict(status='accepted',accepted_name='Demo old'),dict(status='ambiguous'),
                      dict(accepted_name='Demo nova var. nova'),dict(accepted_name='Demo novum')]:
            self.assertEqual(self.decide(self.v,dict(self.v,**extra)),'relationship-review')
        self.assertEqual(self.decide(dict(self.v,status='ambiguous',note='incorrect subsequent spelling')),'spelling-review')

    def test_sanction_is_limited(self):
        san=dict(self.v,accepted_authority='(A.: Fr.) B.')
        self.assertEqual(self.decide(san),'merge-proposal')
        self.assertEqual(unannotated('Animalia','(A.: Fr.) B.'),'(A.: Fr.) B.')
        self.assertEqual(unannotated('Fungi','(A.: X.) B.'),'(A.: X.) B.')
        self.old=[]
        self.assertNotEqual(self.decide(san),'merge-proposal')

    def test_lineage_and_homonym(self):
        self.r['family']='Other'
        self.assertNotEqual(self.decide(self.v),'merge-proposal')
        self.r['family']='Family'
        self.db.execute("INSERT INTO name_index VALUES ('g','demo nova','alias')")
        self.assertEqual(self.decide(self.v),'target-review')

    def test_repeated_archive(self):
        v=dict(self.v,source='TaiCOL',release='2026-12-22')
        self.assertTrue(revisited(v,[('insects',dict(v,release='v1 / 2026-12-22'))]))
        self.assertFalse(revisited(v,[('insects',dict(v,release='2025-12-22'))]))
