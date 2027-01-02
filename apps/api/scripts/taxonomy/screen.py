"""Compare provisional regional additions against names and relationships; never assign an ID."""
from collections import Counter,defaultdict
from contextlib import closing
import json
import os
import re
import sqlite3

from align import authors, same_author
from backbone import connect_source, metadata
from grades import TARGET
from ingest import CN, COL, OUT, digest, read, load, require
from review import write

_LATIN = re.compile(r'^[a-z]+ [a-z-]+(?: (?:subsp\.|var\.|f\.) [a-z-]+)?$')


def variants(epithet):
    """Recall-only spelling search. Shared deletions flag changes and transpositions."""
    yield epithet
    for i in range(len(epithet)):
        yield epithet[:i]+epithet[i+1:]


def stem(epithet):
    for ending in ('us','um','a'):
        if len(epithet)>4 and epithet.endswith(ending):
            return epithet[:-len(ending)]
    return epithet


def near(a,b):
    if abs(len(a)-len(b))>1:return False
    if len(b)<len(a):a,b=b,a
    if len(a)!=len(b):
        i=next((i for i,(x,y) in enumerate(zip(a,b)) if x!=y),len(a))
        return a[i:]==b[i+1:]
    pos=[i for i,(x,y) in enumerate(zip(a,b)) if x!=y]
    if len(pos)<2:return True
    if len(pos)>2:return False
    i,j=pos
    return j==i+1 and a[i]==b[j] and a[j]==b[i]


def threats(db, pending):
    index=defaultdict(set)
    by_author=defaultdict(set)
    primary={}
    by_parent=set()
    by_stem=defaultdict(set)
    issues=defaultdict(dict)
    def flag(x,kind,other):
        found=issues[x]
        if kind not in found or found[kind]>other:found[kind]=other
    for key,r in pending.items():
        n=r['name'].lower()
        if not _LATIN.fullmatch(n):
            flag(key,'check-spelling',n)
            continue
        group,tip=n.rsplit(' ',1)
        tip=tip.replace('-','')
        au=authors(r['author'])
        primary[key]=(group,tip,au)
        by_parent.add(group)
        for v in variants(tip):
            index[group,v].add(key)
        by_stem[group,stem(tip)].add(key)
        if len(au[0])>=3:
            by_author[stem(tip),au[0]].add(key)
    # An alias can be evidence against adding a new taxon even when authors
    # disagree too much to establish a positive match.
    alias_names=defaultdict(set)
    for target,n in db.execute("""SELECT target,lookup FROM src.usage WHERE source=?
                        AND status='synonym' AND target<>''""",(CN,)):
        if target in pending and n:alias_names[n].add(target)
    wanted={k[0] for k in by_author}
    for s,i,n,a,dest in db.execute('SELECT source,external,lookup,author,target FROM src.usage NOT INDEXED'):
        if n in alias_names:
            for x in alias_names[n]:
                if s!=CN or (i!=x and dest!=x):flag(x,'shared-alias',n)
        if ' ' not in n:continue
        group,tip=n.rsplit(' ',1)
        if not tip:continue
        tip=tip.replace('-','')
        def eligible(x):
            return s!=CN or (i!=x and dest!=x)
        root=stem(tip)
        if root in wanted:
            author=authors(a)
            for x in by_author.get((root,author[0]),()):
                if eligible(x) and same_author(primary[x][2],author):
                    flag(x,'author-epithet',n)
        if group not in by_parent or len(tip)>100:continue
        for x in by_stem.get((group,root),()):
            if eligible(x):flag(x,'same-stem',n)
        for v in variants(tip):
            for x in index.get((group,v),()):
                if eligible(x) and near(primary[x][1],tip):flag(x,'near-name',n)
    return issues


def main():
    pending={r['external']:r for r in read(OUT/'regional-screen.tsv') if r['first_check']=='check-regional'}
    with closing(sqlite3.connect(TARGET.as_uri()+"?mode=ro&immutable=1",uri=True)) as db:
        connect_source(db)
        db.execute('PRAGMA query_only=ON')
        require(len(pending)==load(OUT/'review.json')['screen'].get('check-regional',0),'Review input mismatch')
        issues=threats(db,pending)
        result=dict(snapshot=metadata(db)['version'],draft_only=True,examined=len(pending),
                    flagged=len(issues),remaining=len(pending)-len(issues),
                    signals=Counter(k for items in issues.values() for k in items))
        write('regional-preflight','external kingdom rank name authority mapped_parent parent_name disposition evidence',
              ((x,r['kingdom'],r['rank'],r['name'],r['author'],r['mapped_parent'],r['parent_name'],
                'hold' if x in issues else 'proposal',
                ' | '.join(k+': '+n for k,n in sorted(issues.get(x,{}).items()))) for x,r in sorted(pending.items())))
    result['sha256']={f:digest(OUT/f) for f in ('alignment-delta.tsv','branch-impact.tsv','regional-screen.tsv','regional-preflight.tsv','review.json')}
    tmp=OUT/'preflight.new'
    tmp.write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf8')
    os.replace(tmp,OUT/'preflight.json')
    print(result['examined'],result['flagged'],result['remaining'],result['signals'])


if __name__=='__main__':main()
