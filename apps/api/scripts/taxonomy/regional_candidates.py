"""Build recall-only alternative spellings from the two frozen inputs.
No edit distance, shared epithet or missing match can assign a card here.
"""
from collections import defaultdict, Counter
from contextlib import closing
import json
import re
import sqlite3

from align import authors, same_author
from backbone import connect_source
from ingest import CN, COL, OUT, ROOT, load, digest, require, read
from review import write
from screen import variants, stem, near

PREV=ROOT/'taxonomy-v2'
CHOICES=ROOT/'taxonomy-choices-r3'
SPECIFIC={'species','subspecies','variety','form'}
def plain(s):
    return re.sub(r'\s+(?:ssp\.|subsp\.|var\.|f\.)\s+',' ',s.replace('-',''))

def collect(db,rows):
    exact,heads,parts,people,genus,shared=[defaultdict(set) for _ in range(6)]
    details={}
    for key,r in rows.items():
        n=plain(r['name'].casefold())
        exact[n].add(key)
        if r['rank'] not in SPECIFIC:
            if r['rank'] in ('genus','family') and len(n)>5:
                for token in variants(n):genus[token].add(key)
            continue
        if ' ' not in n:continue
        head,tip=n.rsplit(' ',1)
        au=authors(r['author'])
        details[key]=head,tip,au
        heads[head].add(stem(tip))
        for v in variants(tip):parts[head,v].add(key)
        if len(au[0])>=3 and len(tip)>=4:people[stem(tip),au[0]].add(key)
    for ref,lookup in db.execute("SELECT target,lookup FROM src.usage WHERE source=? AND status='synonym' AND target<>''",(CN,)):
        if ref in rows and lookup:shared[lookup].add(ref)
    roots={k[0] for k in people}
    hits=set()
    for src,i,n,a,rank,status,ref in db.execute("""SELECT source,external,lookup,author,rank,status,target
           FROM src.usage NOT INDEXED WHERE lookup<>''"""):
        if src==CN and status!='accepted':continue
        alt=plain(n)
        found={}
        if n in shared:found.update((k,'shared-alias') for k in shared[n])
        if alt in exact:found.update((k,'normalized') for k in exact[alt])
        if ' ' in alt:
            head,tip=alt.rsplit(' ',1)
            root=stem(tip)
            if root in roots and a:
                au=authors(a)
                for key in people.get((root,au[0]),()):
                    if same_author(au,details[key][2]):found.setdefault(key,'same-author-epithet')
            if head in heads and len(tip)<100:
                for v in variants(tip):
                    for key in parts.get((head,v),()):
                        if near(details[key][1],tip):found.setdefault(key,'near-spelling')
                if root in heads[head]:
                    for end in ('us','a','um',''):
                        for key in exact.get(head+' '+root+end,()):found.setdefault(key,'grammatical-ending')
        elif rank in ('genus','family') and 5<len(alt)<60:
            for v in variants(alt):
                for key in genus.get(v,()):
                    if rows[key]['rank']==rank and near(alt,rows[key]['name'].casefold()):
                        found.setdefault(key,'higher-spelling')
        for key,why in found.items():
            if src==CN and key==i:continue
            hits.add((key,why,src,i,ref or i,n,a,rank,status))
    return sorted(hits)

def main():
    require(OUT!=PREV and (OUT/'backbone.sqlite').exists(),'Use a new fork')
    prev=load(PREV/'report.json')
    require(digest(PREV/'cn-review.tsv')==prev['sha256']['cn-review.tsv'],'Changed cases')
    rows={x['external']:x for x in read(PREV/'cn-review.tsv') if x['reason']=='unlinked'}
    require(len(rows)==prev['cn']['unlinked'],'Missing cases')
    with closing(sqlite3.connect((OUT/'backbone.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        connect_source(db)
        db.execute('PRAGMA query_only=ON')
        hits=collect(db,rows)
    write('spelling-candidates','external basis source record destination lookup authority rank status',hits)
    stamp={'previous':prev['snapshot'],'input':len(rows),'records':len(hits),
           'inputs_with_candidates':len({s[0] for s in hits}),'basis':Counter(s[1] for s in hits),
           'hash':digest(OUT/'spelling-candidates.tsv')}
    (OUT/'spelling.json').write_text(json.dumps(stamp,indent=2),encoding='utf8')
    print(stamp)
if __name__=='__main__':main()
