"""Regression tests use invented classifications, not player or reference grades."""
from unittest import TestCase
from pathlib import Path
from tempfile import TemporaryDirectory
from branch_grades import compute,verify_picks,parse,read_packet,pending_list,digest,write,direct_answer

def ident(n,form='O'):return (n,form)

def row(name,parent,depth,grade='',form='O'):
    return dict(taxon_id=name,identity=form,name=name,zh='',rank='genus' if not depth else 'species',
                depth=str(depth),parent_id=parent,kingdom='Plantae',draft_grade=grade)

def previous(r,kind,grade):
    return dict(name=r['name'],rank=r['rank'],kingdom=r['kingdom'],kind=kind,final=grade)

def answer(base,natural,appeal='0'):
    return parse('1|区c斑00|'+base+'|'+appeal+'|'+natural+'|'+natural+'|M|组|样本')

class Recheck(TestCase):
    def setUp(self):
        a,b,c,d=[ident(n) for n in 'ABCD']
        self.a,self.b,self.c,self.d=a,b,c,d
        self.t={a:row('A','',0,'R'),b:row('B','A',1),c:row('C','B',2),d:row('D','C',3)}
        self.work={b:dict(action='needs-assessment',reason='no-prior'),
                   c:dict(action='wait',reason='parent-pending'),
                   d:dict(action='wait',reason='parent-pending')}
        self.old={a:[previous(self.t[a],'ordinary','R')],
                  c:[previous(self.t[c],'obscure','SSR')],d:[previous(self.t[d],'obscure','SSR')]}

    def solve(self,claims):
        got,blocked,waiting=compute(self.t,self.work,self.old,claims)
        verify_picks(self.t,got,claims,self.old)
        pending=pending_list(self.t,self.work,got,blocked,waiting)
        self.assertEqual(len(got)+len(pending),len(self.t))
        return got,blocked,waiting

    def test_one_increase_and_rekey(self):
        got,blocked,waiting=self.solve({self.b:answer('SSR','SSR')})
        self.assertFalse(blocked or waiting)
        self.assertEqual([got[k].grade for k in self.t],['R','SSR','UR','UR'])
        self.assertEqual(got[self.d].anchor,self.b)
        self.assertEqual(got[self.d].reason,'anchor-recomputed')
        other=self.solve({self.b:parse('1|僻|不认识')})[0]
        self.assertEqual(other[self.d].anchor,self.a)
        self.assertEqual(other[self.d].grade,'SSR')

    def test_do_not_guess_when_not_reviewed(self):
        got,_,waiting=self.solve({})
        self.assertEqual(set(got),{self.a})
        self.assertEqual(waiting[self.c],self.b)
        self.assertEqual(waiting[self.d],self.c)

    def test_parent_correction_replays_only_its_derived_descendants(self):
        self.t[self.a]['draft_grade']='SSR'
        self.old[self.a]=[previous(self.t[self.a],'ordinary','SSR')]
        self.t[self.b]['draft_grade']='UR'
        del self.work[self.b]
        self.old[self.b]=[previous(self.t[self.b],'obscure','UR')]
        self.assertRaises(ValueError,compute,self.t,self.work,self.old,{self.a:answer('R','R')})
        revised=dict(answer('R','R'),revises='SSR')
        got,_,_=self.solve({self.a:revised})
        self.assertEqual(got[self.a].reason,'ancestor-revision')
        self.assertEqual(got[self.b].reason,'reanchored-revision')
        self.assertEqual(got[self.d].anchor,self.a)
        self.assertEqual([got[k].grade for k in self.t],['R','SSR','SSR','SSR'])
        self.assertEqual(self.t[self.b]['draft_grade'],'UR')

    def test_old_survival_referral_overrides_an_ordinary_vote(self):
        special={self.b:'survival-review'}
        picked,broken,waiting=compute(self.t,self.work,self.old,{self.b:answer('LR','LR')},special=special)
        self.assertNotIn(self.b,picked)
        self.assertNotIn(self.c,picked)
        self.assertEqual(broken[self.b],'survival-review')
        pending=pending_list(self.t,self.work,picked,broken,waiting)
        self.assertEqual(pending[0][5],'separate')
        self.assertEqual(pending[0][-1],2)

    def test_held_member(self):
        self.old[self.b]=[previous(self.t[self.b],'ordinary','UR')]
        got,blocked,_=self.solve({self.b:parse('1|僻|不认识')})
        self.assertNotIn(self.b,got)
        self.assertEqual(blocked[self.b],'prior-facts')

    def test_no_identity_leak(self):
        self.t[self.b]['parent_id']='X'
        k=ident('X','D')
        self.t[k]=row('X','',0,'LR','D')
        self.old[k]=[previous(self.t[k],'ordinary','LR')]
        got,blocked,_=self.solve({self.b:parse('1|僻|缺本体线索')})
        self.assertEqual(blocked[self.b],'no-anchor')
        self.assertNotIn(self.c,got)

    def test_disagreeing_obscure_records_follow_new_parent_once(self):
        self.work[self.c]=dict(action='review',reason='merge-grade-conflict')
        self.old[self.c].append(previous(self.t[self.c],'obscure','LR'))
        got,_,_=self.solve({self.b:answer('SSR','SSR')})
        self.assertEqual(got[self.c].grade,'UR')
        self.assertEqual(got[self.c].reason,'anchor-recomputed')
        self.assertEqual(got[self.d].anchor,self.b)
        self.old[self.c][-1]['kind']='ordinary'
        got,_,_=self.solve({self.b:answer('SSR','SSR')})
        self.assertNotIn(self.c,got)
        self.assertNotIn(self.d,got)

    def test_identity_recheck_requires_full_parent_path(self):
        self.work[self.c]=dict(action='review',reason='check-parent')
        self.old[self.c]=[previous(self.t[self.c],'ordinary','R')]
        moves={self.c:'verified-name-change'}
        got,_,wait=compute(self.t,self.work,self.old,{},moves)
        self.assertNotIn(self.c,got)
        self.assertEqual(wait[self.c],self.b)
        _,before,_=compute(self.t,self.work,self.old,{self.b:answer('SR','SR')},moves)
        self.assertEqual(before[self.c],'ancestry-gap')
        self.t[self.a]['rank']='kingdom'
        self.old[self.a][0]['rank']='kingdom'
        got,broken,_=compute(self.t,self.work,self.old,{self.b:answer('SR','SR')},moves)
        self.assertEqual(broken[self.c],'reuse-order')
        self.assertNotIn(self.c,got)
        got,_,_=compute(self.t,self.work,self.old,{self.b:answer('R','R')},moves)
        self.assertEqual(got[self.c].grade,'R')

    def test_recognized_accepted_name_can_explain_matching_old_answer(self):
        t=self.t[self.c]
        known=dict(previous(t,'ordinary','SSR'),note='可见实体',facts='广c斑01',unit='植株')
        alias=dict(previous(t,'obscure','SSR'),unit='植株',name='Older')
        self.assertEqual(direct_answer(t,[alias,known]),known)
        self.assertEqual(direct_answer(t,[known,alias]),known)
        self.assertIsNone(direct_answer(t,[alias,dict(known,name='Other')]))
        self.assertIsNone(direct_answer(t,[alias,dict(known,final='UR')]))
        self.assertIsNone(direct_answer(t,[alias,dict(known,unit='显微个体')]))

    def test_known_member_constrains_only_within_interval(self):
        self.t[self.c]['draft_grade']='SR'
        self.old[self.c]=[previous(self.t[self.c],'ordinary','SR')]
        del self.work[self.c]
        got,_,_=self.solve({self.b:answer('SR/SSR','SSR')})
        self.assertEqual(got[self.b].grade,'SR')
        got,blocked,_=self.solve({self.b:answer('UR','UR')})
        self.assertNotIn(self.b,got)
        self.assertEqual(blocked[self.b],'outside-known-bounds')
        got,blocked,_=self.solve({self.b:parse('1|僻|缺线索')})
        self.assertEqual(blocked[self.b],'member-facts')
        self.assertEqual(got[self.c].grade,'SR')

    def test_order_independence(self):
        answers={self.b:answer('N/R','N'),self.c:answer('SR/SSR','SR')}
        one=self.solve(answers)
        self.t=dict(reversed(list(self.t.items())))
        self.assertEqual(self.solve(dict(reversed(list(answers.items())))),one)
        self.assertEqual(one[0][self.b].grade,'R')

    def test_order_through_inactive_node_but_no_obscure_shortcut(self):
        self.t[self.c]['parent_id']='provisional'
        order={**self.t,self.c:dict(self.t[self.c],parent_id='B')}
        self.t[self.c]['draft_grade']='SR'
        self.old[self.c]=[previous(self.t[self.c],'ordinary','SR')]
        del self.work[self.c]
        picked,broken,_=compute(self.t,self.work,self.old,{self.b:answer('SR/SSR','SSR')},order=order)
        self.assertEqual(picked[self.b].grade,'SR')
        self.assertFalse(broken)
        self.t[self.c]['draft_grade']=''
        self.work[self.c]=dict(action='wait',reason='parent-pending')
        self.old[self.c]=[previous(self.t[self.c],'obscure','SSR')]
        picked,broken,_=compute(self.t,self.work,self.old,{self.b:answer('R','R')},order=order)
        self.assertNotIn(self.c,picked)
        self.assertEqual(broken[self.c],'no-anchor')

    def test_packet_position_and_repeat(self):
        with TemporaryDirectory() as d:
            f=Path(d)
            write(f/'input.tsv','i taxon_id identity name rank',[(1,'B','O','B','species'),(2,'C','O','C','species')])
            manifest={'sha256':digest(f/'input.tsv'),'count':2}
            (f/'answers.txt').write_text('1|僻|陌生\n1|僻|陌生\n',encoding='utf8')
            self.assertRaises(ValueError,read_packet,f,self.t,manifest)
            (f/'answers.txt').write_text('1|僻|陌生\n2|审|有疑问\n',encoding='utf8')
            self.assertEqual(len(read_packet(f,self.t,manifest)),2)
