"""Explain changes and group blockers by their cause. This operation never emits or alters grades."""
from __future__ import annotations
import argparse
import csv
import json
from collections import Counter,defaultdict
from contextlib import closing
from pathlib import Path
import sqlite3
import os

from backbone import connect_source,metadata
from grades import TARGET
from ingest import CN, COL, OUT, A, require, load, digest, read
from align import authors

def write(name,columns,rows):
    temp=OUT/(name+'.new')
    with temp.open('w',encoding='utf-8-sig',newline='') as out:
        w=csv.writer(out,delimiter='\t',lineterminator='\n')
        w.writerow(columns.split())
        w.writerows(rows)
    temp.replace(OUT/(name+'.tsv'))


def compare(db):
    changes=list(db.execute("""SELECT u.external,u.name,u.rank,u.kingdom,b.reason,a.reason,b.taxon_id,a.taxon_id
        FROM src.usage u JOIN alignment a USING(source,external)
        JOIN prev.alignment b USING(source,external)
        WHERE u.source=? AND u.status='accepted' AND
            (a.taxon_id IS NOT b.taxon_id OR a.reason<>b.reason)
        ORDER BY u.external""",(CN,)))
    write('alignment-delta','external name rank kingdom old_evidence new_evidence old_id new_id',changes)
    require(not db.execute("""SELECT 1 FROM prev.taxon p LEFT JOIN taxon t USING(taxon_id)
        WHERE t.taxon_id IS NULL OR t.canonical<>p.canonical OR t.rank<>p.rank
        OR t.parent_id IS NOT p.parent_id OR t.species_id IS NOT p.species_id LIMIT 1""").fetchone(),
        "An existing internal ID changed meaning")
    new=Counter(r[5] for r in changes if not r[6] and r[7])
    return dict(new=dict(new),deferred=sum(bool(r[6] and not r[7]) for r in changes),
                retargeted=sum(bool(r[6] and r[7]) and r[6]!=r[7] for r in changes),
                same_id_new_evidence=sum(bool(r[6] and r[7]) and r[6]==r[7] for r in changes))


def blockers(db):
    nodes={x:(p,r,n) for x,p,r,n in db.execute("SELECT taxon_id,parent_id,rank,canonical FROM taxon")}
    by_card={(x,i):reason for x,i,reason in db.execute("SELECT taxon_id,identity,reason FROM grade_candidate")}
    original=dict(db.execute("SELECT old_key,taxon_id FROM grade_import"))
    impacts=Counter()
    reasons=Counter()
    samples=defaultdict(list)
    def add(cause,ident,uid,part,key,name):
        bucket=(cause,ident,uid)
        impacts[bucket]+=1
        reasons[cause]+=1
        if len(samples[bucket])<3:
            samples[bucket].append(f'{part} {name} [{key}]')
    for part,key,n,i,uid,why,p,anchor in db.execute("""SELECT g.part,c.old_key,c.source_name,g.identity,
           g.taxon_id,g.disposition,c.old_parent,c.anchor
           FROM grade_import g JOIN src.candidate c USING(part,old_key)
           WHERE g.disposition IN ('check-parent','check-anchor') ORDER BY g.part,c.old_key"""):
        if why=='check-parent':
            parent=original.get(p)
            if parent:
                add('parent-moved',i,parent,part,key,n)
            else:
                add('parent-unresolved',i,p,part,key,n)
            continue
        stop=original.get(anchor)
        curr=nodes[uid][0]
        while curr and curr!=stop and by_card.get((curr,i))=='single':
            curr=nodes[curr][0]
        if curr and curr!=stop:
            issue='intermediate-review' if (curr,i) in by_card else 'intermediate-missing'
        elif not stop or not curr:
            issue='anchor-unresolved'
        else:
            issue='anchor-review'
        add(issue,i,curr or anchor,part,key,n)
    local={k:(n,r) for k,n,r in db.execute("SELECT old_key,source_name,rank FROM src.candidate")}
    def detail():
        for (reason,i,u),count in sorted(impacts.items(),key=lambda r:(-r[1],r[0])):
            if u in nodes:n,r=nodes[u][2],nodes[u][1]
            else:n,r=local.get(u,('',''))
            yield reason,i,u,r,n,count,' / '.join(samples[reason,i,u])
    write('branch-impact','issue identity dependency rank name affected sample',detail())
    return dict(counts=reasons,groups=len(impacts),missing_intermediates=sum(k[0]=='intermediate-missing' for k in impacts))


def shortlist(db):
    # Diagnostic only. Even passing this filter cannot assign an ID or put a
    # taxon into a scoring queue. Check source aliases, spelling neighbours and
    # provenance separately before allowing any regional addition.
    holds={r['key'][2:] for r in read(A/'china-final/exceptions.tsv')}
    cn=Counter(n for n, in db.execute("SELECT lookup FROM src.usage WHERE source=?",(CN,)))
    # A collision with another kingdom still needs a positive identity check.
    rows=db.execute("""SELECT u.external,u.name,u.lookup,u.author,u.rank,u.kingdom,u.parent,
           p.taxon_id,t.canonical,t.rank,t.kingdom,t.state,pu.lookup,u.ref
        FROM alignment a JOIN src.usage u USING(source,external)
        LEFT JOIN alignment p ON p.source=a.source AND p.external=u.parent
        LEFT JOIN taxon t ON t.taxon_id=p.taxon_id
        LEFT JOIN src.usage pu ON pu.source=u.source AND pu.external=u.parent
        WHERE a.source=? AND a.reason='unlinked' ORDER BY u.external""",(CN,)).fetchall()
    loose={r[2].replace('-','') for r in rows}
    overlaps=set()
    for n, in db.execute("SELECT lookup FROM src.usage NOT INDEXED WHERE source=?",(COL,)):
        word=n.replace('-','')
        if word in loose:overlaps.add(word)
    counts=Counter()
    def inspect():
        for key,n,lookup,author,r,k,p,t,name,parent_rank,kingdom,state,old_parent,ref in rows:
            if key in holds:reason='old-hold'
            elif lookup.replace('-','') in overlaps or cn[lookup]!=1:reason='other-name-usage'
            elif not t or state!='candidate' or kingdom!=k:reason='parent-not-verified'
            elif r not in ('species','subspecies','form','variety'):reason='higher-rank'
            elif parent_rank!=('genus' if r=='species' else 'species') or not lookup.startswith(old_parent+' ') or old_parent!=name.lower():
                reason='parent-name-mismatch'
            elif not authors(author)[0] or ref not in ('CN-accepted-binomial','CN-explicit-marker+matched-accepted'):
                reason='insufficient-source'
            else:reason='check-regional'
            counts[reason]+=1
            yield key,k,r,n,author,p,t,name,reason
    write('regional-screen','external kingdom rank name author old_parent mapped_parent parent_name first_check',inspect())
    return counts


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('previous',type=Path)
    args=cli.parse_args()
    prev=args.previous.resolve()
    with closing(sqlite3.connect(TARGET.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        connect_source(db)
        require(digest(prev)==metadata(db)['previous_sha256'],'Wrong comparison base')
        require(digest(TARGET)==load(OUT/'report.json')['sha256'][TARGET.name],'Invalid target')
        db.execute('ATTACH ? AS prev',(prev.as_uri()+'?mode=ro&immutable=1',))
        db.executescript("PRAGMA query_only=ON; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-1048576;")
        out=dict(snapshot=metadata(db)['version'],delta=compare(db),branches=blockers(db),screen=shortlist(db))
    report=load(OUT/'report.json')
    require(sum(out['screen'].values())==report['cn']['unlinked'],'Screen count mismatch')
    require(sum(out['branches']['counts'].values())==sum(report['grade_rows'].get(n,0) for n in ('check-parent','check-anchor')),'Parent check count mismatch')
    temp=OUT/'review.new'
    temp.write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding='utf8')
    temp.replace(OUT/'review.json')
    print(out)

if __name__=='__main__':main()
