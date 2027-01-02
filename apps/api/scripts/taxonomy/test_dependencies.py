from unittest import TestCase
from grade_dependencies import split,obscure_floor
from supplement_zh import simplified
import sys

def target(name,parent,depth,grade='',reason='',rank='species'):
    return dict(name=name,kingdom='Animalia',rank=rank,depth=depth,parent_id=parent,
                draft_grade=grade,reason=reason)

def prior(t,kind='ordinary',grade=''):
    return dict(kind=kind,rank=t['rank'],kingdom=t['kingdom'],source_name=t['name'],source_grade=grade or t['draft_grade'])

class DependencyTests(TestCase):
    def test_single_floor(self):
        self.assertEqual([obscure_floor(g) for g in ('N','R','SR','SSR','UR','LR')],
                         ['SSR','SSR','SSR','UR','LR','LR'])
        a,b,c=('g','O'),('s','O'),('sub','O')
        t={a:target('A','',0,'SSR',rank='genus'),b:target('A b','g',1,reason='check-parent'),
           c:target('A b subsp. c','s',2,rank='subspecies',reason='check-anchor')}
        old={a:[prior(t[a])],b:[prior(t[b],'obscure','UR')],c:[prior(t[c],'obscure','UR')]}
        result,kept=split(t,old)
        self.assertEqual(kept[b],kept[c])
        self.assertEqual(result[c],('reuse-proposal','obscure-anchor',a))
        t[a]['draft_grade']=''
        old[a]=[]
        result,kept=split(t,old)
        self.assertEqual(result[c],('wait','parent-pending',a))
        self.assertFalse(kept)
    def test_no_arbitration(self):
        a,b=('alpha','O'),('beta','D')
        t={a:target('Alpha','',0,reason='merge-grade-conflict'),b:target('Beta','alpha',1,reason='check-parent')}
        old={a:[prior(t[a],grade='N'),prior(t[a],grade='SSR')],b:[prior(t[b],'obscure','SSR')]}
        result,kept=split(t,old)
        self.assertFalse(kept)
        self.assertEqual(result[a][0],'review')
        self.assertEqual(result[b][1],'missing-lineage')
    def test_grade_bounds(self):
        a,b=('g','O'),('s','O')
        t={a:target('A','',0,reason='merge-same-grade',rank='genus'),b:target('A b','g',1,'R')}
        old={a:[prior(t[a],grade='SSR')]*2,b:[prior(t[b])]}
        result,kept=split(t,old)
        self.assertNotIn(a,kept)
        self.assertEqual(result[a][1],'order-risk')
    def test_existing_script(self):
        self.assertEqual(simplified('猫科'),'猫科')
        if sys.platform=='win32': self.assertEqual(simplified('薔薇屬'),'蔷薇属')
