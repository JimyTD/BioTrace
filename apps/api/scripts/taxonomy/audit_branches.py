"""Independent reader of the published *preview* folder. Does not modify the input."""
from collections import Counter
from contextlib import closing
import argparse
import sqlite3
from branch_batch import V,WORK,OUT,digest,key,load,records,require,chain
from branch_grades import allowed,LEVEL,fallback,source_exceptions,A,B,C,order_graph

def audit(run):
    require(run.startswith('run-') and run.replace('-','').isalnum(),'Unsafe run name')
    folder=WORK/run
    summary=load(folder/'report.json')
    require(summary['status']=='draft-only' and summary['version']==V,'Unpinned release')
    require(digest(OUT/'catalogue.sqlite')==summary['catalogue_sha256'],'Base snapshot changed')
    require(digest(WORK/'manifest.json')==summary['input_sha256'],'Manifest changed')
    frozen=load(WORK/'manifest.json')
    if 'old_answers' in frozen:
        old=WORK.parent/'taxonomy-grades-cn-r1'
        require(digest(old/'manifest.json')==frozen['previous_manifest'],'Prior campaign changed')
        for tag,h in frozen['old_answers'].items():
            require(digest(old/tag/'answers.txt')==h,'Changed original answer '+tag)
        for tag,packet in frozen['groups'].items():
            raw=(old/tag/'answers.txt').read_text(encoding='utf-8-sig').splitlines()
            carried=(WORK/tag/'answers.txt').read_text(encoding='utf-8-sig').splitlines()
            original=list(records(old/tag/'input.tsv'))
            for row in records(WORK/tag/'input.tsv'):
                i,j=int(row['i'])-1,int(row['original_i'])-1
                require(key(row)==key(original[j]) and
                        raw[j].split('|',1)[1]==carried[i].split('|',1)[1],'Rebase modified an answer')
            require(digest(WORK/tag/'answers.txt')==packet['answer_sha256'],'Altered imported packet')
    for part,archive in zip('ABC',(A,B,C),strict=True):
        require(digest(archive/'release/candidates.tsv')==summary['previous_archives'][part],'Previous score table changed')
    for name,checksum in summary['hashes'].items():
        require(digest(folder/name)==checksum,'Output changed '+name)
    for tag,checksum in summary['answer_sha256'].items():
        require(digest(WORK/tag/'answers.txt')==checksum,'Raw file changed '+tag)
        meta=summary['group_inputs'].get(tag) or load(WORK/tag/'packet.json')
        require(digest(WORK/tag/'input.tsv')==meta['sha256'],'Input file changed '+tag)
    t={key(x):x for x in records(OUT/'china-targets.tsv')}
    c={key(x):x for x in records(folder/'candidates.tsv')}
    pend={key(r):r for r in records(folder/'remaining.tsv')}
    if 'exceptions_sha256' in summary:
        require(digest(A/'china-final/exceptions.tsv')==summary['exceptions_sha256'],'Original referrals changed')
        for k,why in source_exceptions(t).items():
            require(k in pend and pend[k]['action']=='separate' and pend[k]['reason']==why,'Excluded key received a grade')
    require(not (c.keys()&pend.keys()) and c.keys()|pend.keys()==t.keys(),'Not a disjoint cover')
    require(len(c)==summary['now'] and len(t)==summary['scope'],'Duplicate or lost entry')
    require(sum(1 for _ in records(folder/'candidates.tsv'))==len(c) and
            sum(1 for _ in records(folder/'remaining.tsv'))==len(pend),'Duplicate record')
    n=Counter()
    full=Counter()
    revisions={key(r):r for r in records(folder/'revisions.tsv')} if 'revisions.tsv' in summary['hashes'] else {}
    reviewed={key(r):r for r in records(folder/'judgments.tsv')}
    ordered=order_graph(t) if 'transparent_order_edges' in summary else t
    for k,r in c.items():
        require((r['name'],r['rank'],r['parent_id'])==(t[k]['name'],t[k]['rank'],t[k]['parent_id']),'Wrong node')
        if t[k]['draft_grade'] and r['grade']!=t[k]['draft_grade']:
            rev=revisions.pop(k)
            require((rev['old_grade'],rev['new_grade'])==(t[k]['draft_grade'],r['grade']),'Untracked baseline change')
            ref=k if r['kind']=='ordinary' else (r['anchor'],k[1])
            require(reviewed[ref]['packet']==rev['source'] and
                    load(WORK/rev['source']/'packet.json')['purpose']=='bounds','Unreviewed grade adjustment')
        require(r['source'] and r['note'],'Missing evidence')
        if 'observation_unit' in r:require(r['confidence'] and r['observation_unit'],'Missing observation unit')
        path=list(chain(t,k))
        if all(a in c for a in path) and t[path[-1]]['rank']=='kingdom':full['complete']+=1
        else:full['incomplete']+=1
        comparisons=list(chain(ordered,k))[1:]
        n['links']+=sum(a in c for a in comparisons)
        require(all(LEVEL[c[a]['grade']]<=LEVEL[r['grade']] for a in comparisons if a in c),'Grade inversion')
        if r['kind']=='ordinary':
            require(r['grade'] in allowed(r['base'],r['appeal']) and len(r['facts'])==5,'Outside answer range')
        else:
            anchor=(r['anchor'],k[1])
            require(anchor in c and anchor in path[1:] and c[anchor]['kind']=='ordinary' and
                    all(a in c and c[a]['kind']=='obscure' for a in path[1:path.index(anchor)]),
                    'Wrong anchor or incomplete obscure chain')
            require(fallback(c[anchor]['grade'])==r['grade'] and
                    c[anchor]['grade']==r.get('anchor_grade',c[anchor]['grade']),'Wrong obscure grade')
        n[r['kind']]+=1
    require(not revisions and n==summary['branches'],'Branch accounting drift')
    counts=Counter()
    for k,r in pend.items():
        if r['action']=='wait':
            a=(r['depends_on'],k[1])
            require(a in pend and pend[a]['action']!='wait' and a in list(chain(t,k))[1:],'Invalid dependency')
            counts[a]+=1
    require(all(int(r['waiting_descendants'])==counts[k] for k,r in pend.items()),'Fan-out mismatch')
    with closing(sqlite3.connect((folder/'scores.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        meta=dict(db.execute('SELECT name,value FROM metadata'))
        require(all(meta[k]==summary[k] for k in ('version','input_sha256','status','catalogue_sha256')),
                'Candidate file does not belong to this snapshot')
        if 'grade_version' in summary:
            require(meta.get('grade_version')==summary['grade_version']=='bt-1.0-cn-'+summary['hashes']['candidates.tsv'][:24],
                    'Wrong grading version')
        require(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)],'Invalid score file')
        require(not db.execute('PRAGMA foreign_key_check').fetchone(),'Orphan score')
        require(db.execute('SELECT count(*) FROM score').fetchone()==(len(c),),'Missing cards in score file')
        for tid,identity,grade,anchor in db.execute('SELECT taxon_id,identity,grade,anchor FROM score'):
            r=c[tid,identity]
            require((grade,anchor or '')==(r['grade'],r['anchor']),'Incorrect SQLite grade')
    print('OK',run,len(c),'candidates,',len(pend),'pending.',dict(n),dict(full))
    return full

if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('run')
    audit(cli.parse_args().run)
