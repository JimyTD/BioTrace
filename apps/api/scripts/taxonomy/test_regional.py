"""Small test cases for the decision policy. No network or real catalogue required."""
from unittest import TestCase
import sqlite3

from regional_triage import decide, eligible_evidence, overlaps, effective
from regional_audit import synonym_hint

class Triage(TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE taxon(taxon_id,canonical,authority,kingdom,rank,state);
            CREATE TABLE name_index(taxon_id,lookup,role);
            INSERT INTO taxon VALUES ('gen','Demo','','Plantae','genus','candidate');
            INSERT INTO taxon VALUES ('old','Other renata','Wu, 2016','Plantae','species','candidate');
            INSERT INTO name_index VALUES ('old','other renata','scientific');
        """)
        self.subject=dict(name='Demo nova',authority='Liu, 2000',rank='species',kingdom='Plantae',
                          parent_name='Demo',mapped_parent='gen')
        self.hit=dict(name='Demo nova',authorship='Liu, 2000',rank='species',kingdom='Plantae',
                      independence='independent',source='Test',release='2',record_id='ov1',record_url='https://example.org/ov1',
                      dataset_origin='independent treatment',status='accepted',parent='Demo',accepted_name='Demo nova',
                      accepted_id='ov1',accepted_authority='Liu, 2000',note='')
        self.alias=dict(self.hit,status='synonym',accepted_id='ov2',accepted_name='Other renata',
                        accepted_authority='Wu, 2016')

    def result(self,*items):
        return decide(self.db,self.subject,[('plants',x) for x in items])[:2]

    def test_admit(self):
        self.assertEqual(self.result(self.hit),('new-proposal',''))
        self.assertEqual(self.result(self.alias),('merge-proposal','old'))
        self.assertEqual(self.result(self.hit,self.alias),('review-conflict',''))
        self.assertEqual(self.result(self.alias,self.hit),('review-conflict',''))

    def test_inconclusive(self):
        for key,val in [('independence','same'),('independence','unknown'),('parent','Other'),
                        ('rank','genus'),('kingdom','Fungi'),('name','Demo novum'),
                        ('authorship','Liu, 1999'),('dataset_origin',''),('release',''),('record_id','')]:
            hit=dict(self.hit,**{key:val})
            self.assertTrue(eligible_evidence(self.subject,hit))
            self.assertNotIn(self.result(hit)[0],('merge-proposal','new-proposal'))
        self.assertEqual(decide(self.db,self.subject,[('crosscheck',self.hit)])[0],'evidence-only')
        self.assertEqual(self.result(dict(self.hit,status='unmatched'))[0],'no-match')
        self.assertEqual(self.result(dict(self.hit,status='unavailable'))[0],'source-unavailable')

    def test_no_double_issue(self):
        self.db.execute("INSERT INTO name_index VALUES ('old','demo nova','alias')")
        self.assertEqual(self.result(self.hit)[0],'review-conflict')
        self.db.execute("INSERT INTO taxon SELECT 'dup',canonical,authority,kingdom,rank,state FROM taxon WHERE taxon_id='old'")
        self.db.execute("INSERT INTO name_index VALUES ('dup','other renata','scientific')")
        self.assertEqual(self.result(self.alias)[0],'review-conflict')

    def test_ambiguous_and_mirrored(self):
        repeated={'x':[('plants',self.hit)],'y':[('plants',self.hit)]}
        self.assertEqual(overlaps(repeated),{'x','y'})
        self.assertEqual(self.result(dict(self.hit,note='expired site certificate'))[0],'review-conflict')
        self.assertEqual(self.result(dict(self.hit,note='lineage family=Other(!), genus=Demo'))[0],'review-conflict')
        self.assertEqual(self.result(self.hit,dict(self.hit,status='ambiguous'))[0],'review-conflict')
        self.assertEqual(self.result(self.hit,dict(self.alias,independence='same'))[0],'review-conflict')
        self.assertEqual(self.result(dict(self.hit,independence='same'))[0],'evidence-only')

    def test_scope(self):
        self.assertEqual(effective(dict(self.hit,kingdom='',source='TaxoDros'),[])['kingdom'],'Animalia')
        self.assertFalse(effective(dict(self.hit,kingdom='',source='unknown'),[])['kingdom'])

    def test_auxiliary_may_stop_but_never_admit(self):
        evidence=[('plants',self.hit)]
        other=dict(self.hit,source='NCBI Taxonomy',independence='unknown',status='occurrence',
                   authorship='Demo nova Liu, 2000')
        def compare(item):
            return decide(self.db,self.subject,evidence+[('crosscheck',item)])[0]
        self.assertEqual(compare(other),'new-proposal')
        self.assertEqual(compare(dict(other,authorship='Demo nova Wu, 1901')),'review-conflict')
        self.assertEqual(self.result(self.hit,dict(self.hit,independence='same',authorship='Wu, 1901'))[0],
                         'review-conflict')
        self.db.executescript("""
            ALTER TABLE taxon ADD COLUMN parent_id;
            INSERT INTO taxon VALUES ('fam','Testaceae','','Plantae','family','candidate',NULL);
            UPDATE taxon SET parent_id='fam' WHERE taxon_id='gen';
        """)
        self.subject['family']='Testaceae'
        gbif=dict(self.hit,source='GBIF Backbone',independence='unknown',note='辅助核对；原状态 accepted；Testaceae')
        self.assertEqual(compare(gbif),'new-proposal')
        self.assertEqual(compare(dict(gbif,note='辅助核对；原状态 accepted；Otheraceae')),'review-conflict')
        self.assertEqual(compare(dict(gbif,rank='genus')),'review-conflict')

    def test_review_is_not_a_merge(self):
        subject=dict(self.subject,external='x',zh='')
        alias=dict(self.alias,independence='unknown')
        evidence=[('crosscheck',alias)]
        self.assertEqual(decide(self.db,subject,evidence)[0],'review-synonym')
        self.assertEqual(synonym_hint(self.db,subject,evidence)[:2],('one-with-author',''))
        self.assertEqual(synonym_hint(self.db,subject,evidence+[('plants',self.hit)])[1],'also-accepted')
        for changes,route in [({'accepted_authority':'Wu, 1800'},'name-only'),
                              ({'accepted_name':'Absent name'},'absent'),
                              ({'accepted_name':''},'missing-target')]:
            other=[('crosscheck',dict(alias,**changes))]
            self.assertEqual(synonym_hint(self.db,subject,other)[0],route)
