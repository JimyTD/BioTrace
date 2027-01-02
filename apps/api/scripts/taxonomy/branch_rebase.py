"""Carry a completed, reviewed batch across a local revision without transferring a grade by name.
Original answers remain byte-for-byte intact. Only exact ID, identity and full-path matches may travel.
"""
from collections import defaultdict,Counter
import json,os
from branch_batch import WORK,OUT,ROOT,V,records,key,chain,digest,load,write,verify,require
from branch_grades import read_packet
from preferred_zh import apply_labels

OLD=ROOT/'taxonomy-grades-cn-r1'
SOURCE=ROOT/'taxonomy-v3-cn'

def read_answers(partial=False):
    """Keep last authorized explicit answer per key, never a guessed missing row."""
    run=load(OLD/'run-6/report.json')
    manifest=load(OLD/'manifest.json')
    require(run['input_sha256']==digest(OLD/'manifest.json'),'Old batch changed')
    jobs=load(OLD/'sweep.json')['jobs']
    raw={};seen={};reserved=set();counts=Counter();hashes={}
    for name in [*run['answer_sha256'],*jobs]:
        folder=OLD/name
        spec=manifest['groups'].get(name) or load(folder/'packet.json')
        require(digest(folder/'input.tsv')==spec['sha256'],'Source packet changed '+name)
        if name in jobs:
            require(digest(folder/'compact.txt')==spec['compact'],'Incorrect compressed input')
            require(jobs[name]==spec['count'],'Changed size')
        rows=list(records(folder/'input.tsv'))
        answer=folder/'answers.txt'
        if partial and name in jobs and (not answer.exists() or
              len(answer.read_text(encoding='utf-8-sig').splitlines())!=len(rows)):
            reserved.update(key(r) for r in rows)
            continue
        h=digest(answer)
        if name in run['answer_sha256']:require(h==run['answer_sha256'][name],'Old answer changed '+name)
        hashes[name]=h
        parsed=read_packet(folder,{key(r):r for r in rows},spec)
        lines=answer.read_text(encoding='utf-8-sig').splitlines()
        for row in rows:
            k=key(row)
            require(k in parsed and k not in reserved,'Unverified original')
            if k in raw:
                require(spec['purpose']=='resolve' and raw[k][0] in spec['previous'],'Overlapping original')
                counts['amendments']+=1
            seen[k]=row
            raw[k]=(name,lines[int(row['i'])-1])
    require(not (reserved&set(raw)),'In-flight collision')
    return raw,seen,reserved,hashes,counts

def plan(partial=False):
    require(OUT.name=='taxonomy-v4-cn','Use a fresh V4 Chinese draft')
    checks=verify()
    prior=load(SOURCE/'report.json')
    old_coverage=load(SOURCE/'coverage.json')
    require(prior['sha256']['cn-identities.tsv']==digest(SOURCE/'cn-identities.tsv') and
        old_coverage['hashes']['china-targets.tsv']==digest(SOURCE/'china-targets.tsv'),'Wrong previous inputs')
    before={r['external']:r for r in records(SOURCE/'cn-identities.tsv')}
    old={key(r):r for r in records(SOURCE/'china-targets.tsv')}
    t={key(r):r for r in records(OUT/'china-targets.tsv')}
    apply_labels(t)
    d={key(r):r for r in records(OUT/'grade-dependencies.tsv')}
    changed=[];avoid=set();moved_names=set()
    for new in records(OUT/'cn-identities.tsv'):
        prev=before[new['external']]
        if new['taxon_id']!=prev['taxon_id'] or new['parent_id']!=prev['parent_id']:
            changed.append((new['external'],new['name'],prev['taxon_id'],new['taxon_id'],prev['parent_id'],new['parent_id']))
            avoid.update([prev['taxon_id'],new['taxon_id']])
            moved_names.add(new['name'])
    require(len(changed)==17 and all(x[3] for x in changed),'Unexpected revision outside the reviewed groups')
    raw,inputs,reserved,hashes,tally=read_answers(partial)
    groups=defaultdict(list)
    withheld=[]
    for k,(name,answer) in raw.items():
        why=''
        if k not in t:why='outside-new-scope'
        elif k not in d:why='already-verified'
        elif k[0] in avoid:why='changed-scope'
        elif (old[k]['name'],old[k]['rank'],old[k]['kingdom'])!=(t[k]['name'],t[k]['rank'],t[k]['kingdom']):why='changed-identity'
        elif list(chain(t,k))!=list(chain(old,k)):why='changed-ancestry'
        elif any(label.split('/')[0] in moved_names for label in inputs[k].get('members','').split('; ')):
            why='changed-examples'
        if why:
            withheld.append((*k,old[k]['name'],why,name,inputs[k]['i']))
            continue
        groups[name].append(k)
    tally.update({'carried':sum(map(len,groups.values())),'withheld':len(withheld),'in_flight':len(reserved)})
    require(tally['carried']+len(withheld)==len(raw),'Lost answers')
    print('CN rebase',dict(tally),Counter(v[3] for v in withheld),flush=True)
    if partial:return
    require(not WORK.exists() and not reserved,'Choose a new batch directory')
    tmp=WORK.with_name(WORK.name+f'-{os.getpid()}.building')
    tmp.mkdir()
    write(tmp/'differences.tsv','external name old_id new_id old_parent new_parent',changed,new=True)
    write(tmp/'withheld.tsv','taxon_id identity name reason packet i',withheld,new=True)
    packets={}
    for name,keys in sorted(groups.items()):
        folder=tmp/name
        folder.mkdir()
        rows=[];answers=[]
        for i,k in enumerate(keys,1):
            row=inputs[k]
            rows.append((i,*k,t[k]['rank'],t[k]['name'],t[k]['zh'],row['i']))
            answers.append(str(i)+'|'+raw[k][1].split('|',1)[1])
        write(folder/'input.tsv','i taxon_id identity rank name zh original_i',rows,new=True)
        (folder/'answers.txt').write_text('\n'.join(answers)+'\n',encoding='utf8')
        packets[name]=dict(count=len(keys),sha256=digest(folder/'input.tsv'),
                           original_sha256=hashes[name],answer_sha256=digest(folder/'answers.txt'))
        read_packet(folder,t,packets[name])
    result=dict(version=V,checks=checks,roots=0,assigned=tally['carried'],groups=packets,rebase=tally,
                old_answers=hashes,previous=prior['snapshot'],previous_manifest=digest(OLD/'manifest.json'),
                previous_version=old_coverage['old_version'],first_priority='current')
    (tmp/'manifest.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')
    tmp.rename(WORK)

if __name__=='__main__':
    import argparse
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--audit-only',action='store_true')
    plan(p.parse_args().audit_only)
