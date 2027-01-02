"""Reconcile source usages. No choice is based on queue ownership or import order."""
from collections import defaultdict
from dataclasses import dataclass
import os
import re
import shutil
import sqlite3
from backbone import BASE, DECISIONS, SCHEMA, connect_source, metadata
from ingest import COL, CN, OUT, digest, require, author_key

ALIGNED = OUT / 'aligned.sqlite'

_JOIN = re.compile(r'\b(?:and|et)\b(?!\s+al\b)', re.I)
_YEAR = re.compile(r'(?<!\d)(?:1[5-9]|20)\d{2}(?!\d)')


def authors(text):
    """Compare author spellings conservatively. No fuzzy edit distance on people."""
    token = _JOIN.sub('&',text)
    years = tuple(_YEAR.findall(token))
    return author_key(_YEAR.sub('',token)), years


def same_author(a,b):
    # A missing publication year is not a competing attribution. Two explicit
    # different publication dates are not evidence of identity.
    return bool(a[0] and a[0]==b[0] and (not a[1] or not b[1] or a[1]==b[1]))


@dataclass(frozen=True)
class Match:
    target: str
    authority: bool
    direct: bool
    exact: bool
    rank_ok: bool
    parent_ok: bool
    source_status: str

    @property
    def explanation(self):
        return '/'.join([self.source_status,
                         'strict' if self.exact else 'punctuation',
                         'same-author' if self.authority else 'unverified-author',
                         'same-rank' if self.rank_ok else 'rank-change',
                         'lineage' if self.parent_ok else 'unverified-lineage'])


def choose(options):
    """An orthographic or synonym join needs independent evidence. Ties never pick the first row."""
    if not options:
        return None, 'unlinked'
    same = {m.target for m in options if m.rank_ok and m.authority
            and m.source_status in ('synonym', 'accepted')}
    if same:
        if len(same) != 1:
            return None, 'conflict'
        target, = same
        return target, 'author-match'
    aligned = {m.target for m in options if m.rank_ok and m.direct and m.exact and m.parent_ok}
    if len(aligned) == 1 and len({m.target for m in options if m.parent_ok and m.rank_ok}) == 1:
        return next(iter(aligned)), 'lineage-match'
    return None, 'conflict'


def shared_alias(aliases, source, authorship, rank):
    """A common name-usage is evidence only when both sources agree on a single concept.

    A single conflicting same-rank target vetoes the entire bridge. Never transfer
    an ambiguous synonym, an author-free epithet or a different-rank name.
    """
    if rank not in ('species','subspecies','variety','form'):
        return None
    candidates={t for t, _, _, _ in aliases}
    if len(candidates)!=1:
        return None
    eligible={t for t,original,via,global_author in aliases if original==source
              and same_author(via,global_author) and same_author(authorship,via)}
    return next(iter(eligible)) if len(eligible)==1 else None


def reconcile(db):
    local = {}
    looking = defaultdict(list)
    for ext,k,r,name,auth,parent in db.execute("""SELECT external,kingdom,rank,lookup,author,parent
            FROM src.usage WHERE source=? AND status='accepted'""", (CN,)):
        local[ext] = k,r,name,authors(auth),parent
        looking[name.replace('-','')].append(ext)
    alias_refs = defaultdict(list)
    for via,x,n,au in db.execute("""SELECT external,target,lookup,author FROM src.usage
            WHERE source=? AND status='synonym' AND target<>''""",(CN,)):
        if x in local and n:
            alias_refs[n].append((x,via,authors(au)))
    # Limit the in-memory outline to possible matches and ancestors.
    matches = defaultdict(list)
    via_matches=defaultdict(set)
    wanted = set()
    for ext,r,n,auth,target,status in db.execute("""SELECT external,rank,lookup,author,target,status
            FROM src.usage NOT INDEXED WHERE source=? AND status IN ('accepted','synonym','ambiguous synonym')""",(COL,)):
        ids = looking.get(n.replace('-',''))
        if ids:
            for x in ids:
                dest = target or ext
                matches[x].append((dest,r,n,authors(auth),status))
                wanted.add(dest)
        if n in alias_refs:
            for x,via,alias_author in alias_refs[n]:
                dest=target or ext
                if local[x][1]!=r:
                    continue
                allowed=(status in ('accepted','synonym') and
                         len({v[0] for v in alias_refs[n]})==1 and
                         not any(other!=x and local[other][0]==local[x][0]
                                 for other in looking.get(n.replace('-',''),())))
                via_matches[x].add((dest,via,alias_author,authors(auth) if allowed else ('',())))
                wanted.add(dest)
    world = {}
    for ext,k,rank,parent in db.execute('SELECT id,kingdom,rank,parent FROM src.world'):
        world[ext] = k,rank,parent
    registered = {e:i for e,i in db.execute("SELECT external,taxon_id FROM alignment WHERE source=?",(COL,)) if e in wanted}
    # A missing or differently ranked intermediate parent must not shadow the
    # entire branch. A uniquely authored child can corroborate an exact higher
    # name. Never infer a child's identity from there being only one descendant.
    witnesses = defaultdict(set)
    for x, hits in matches.items():
        k,r,n,author,parent = local[x]
        if not author[0] or not parent:
            continue
        strong={dest for dest,rank,name,a,status in hits
                if dest in world and world[dest][:2]==(k,r) and rank==r
                and same_author(a,author) and name==n and status=='accepted'}
        if len(strong)!=1:
            continue
        chain={}
        dest=world[next(iter(strong))][2]
        while dest:
            chain.setdefault(world[dest][1],set()).add(dest)
            dest=world[dest][2]
        while parent:
            witnesses[parent].update(chain.get(local[parent][1],()))
            parent=local[parent][4]
    links = dict(db.execute('SELECT external,taxon_id FROM alignment WHERE source=?',(CN,)))
    extra = []
    records = []
    targets = {}

    def decide(x):
        if x in targets:return targets[x]
        k,r,n,auth,p = local[x]
        parent=decide(p) if p else None
        if x in links:
            targets[x]=None
            return None
        options=set()
        for dest,rank,name,author,status in matches[x]:
            if dest not in world or dest not in registered:continue
            kingdom,actual,up=world[dest]
            if k!=kingdom:continue
            ok=not p and r=='kingdom'
            while up and parent:
                if up==parent:
                    ok=True
                    break
                up=world[up][2]
            options.add(Match(dest,same_author(auth,author),status=='accepted',n==name,
                              r==actual==rank,ok,status))
        dest,reason=choose(options)
        if not options:
            # Preserve competing or unverified evidence for review even if it
            # is not strong enough to join the two records automatically.
            via={item for item in via_matches.get(x,())
                 if item[0] in registered and world[item[0]][:2]==(k,r)}
            supported={shared_alias(via,rec,auth,r) for _,rec,_,_ in via}
            supported.discard(None)
            if len(supported)==1:
                dest,reason=next(iter(supported)),'shared-synonym'
            for candidate in sorted({v[0] for v in via}):
                if candidate!=dest:
                    reason='conflict'
                    extra.append((CN,x,registered[candidate],'shared-synonym-needs-review'))
        if not dest and len(witnesses[x])==1 and not auth[0]:
            supported,=witnesses[x]
            if any(m.direct and m.rank_ok and m.exact and m.target==supported for m in options):
                dest,reason=supported,'member-match'
        targets[x]=dest
        links[x]=registered[dest] if dest else None
        records.append((CN,x,links[x],reason))
        for other in sorted({m.target for m in options}):
            if other!=dest:
                why=';'.join(sorted({m.explanation for m in options if m.target==other}))
                extra.append((CN,x,registered[other],why))
        return dest

    for x in sorted(local):decide(x)
    db.executemany('INSERT INTO alignment VALUES (?,?,?,?)',records)
    db.executemany('INSERT INTO alternative VALUES (?,?,?,?)',extra)
    print('CN alignment',len(records),len(extra),'alternatives',flush=True)


def names(db):
    db.execute("""INSERT INTO alignment
        SELECT u.source,u.external,CASE WHEN u.status='synonym' THEN a.taxon_id END,
               CASE WHEN u.status<>'synonym' THEN 'ambiguous-usage'
                    WHEN a.taxon_id IS NULL THEN 'unknown-target' ELSE 'alias' END
        FROM src.usage AS u NOT INDEXED
        LEFT JOIN alignment a ON a.source=u.source AND a.external=u.target
        WHERE u.status NOT IN ('accepted','provisionally accepted')
          AND NOT EXISTS (SELECT 1 FROM alignment old WHERE old.source=u.source AND old.external=u.external)""")
    db.execute("""INSERT INTO alternative
        SELECT u.source,u.external,a.taxon_id,u.status FROM src.usage AS u NOT INDEXED
        JOIN alignment a ON a.source=u.source AND a.external=u.target
        WHERE u.status IN ('ambiguous synonym','misapplied') AND a.taxon_id IS NOT NULL""")
    db.execute("""INSERT INTO name_index
        SELECT u.lookup,u.name,a.taxon_id,
            CASE WHEN a.reason='alias' THEN 'alias' ELSE 'scientific' END,u.source,u.external
        FROM src.usage AS u NOT INDEXED JOIN alignment a ON a.source=u.source AND a.external=u.external
        WHERE a.taxon_id IS NOT NULL AND u.lookup<>''""")
    db.execute("""INSERT INTO name_index
        SELECT u.lookup,u.name,a.taxon_id,'alternative',u.source,u.external
        FROM alternative a JOIN src.usage u ON a.source=u.source AND a.external=u.external
        WHERE u.lookup<>''""")
    db.execute("""INSERT INTO name_index
        SELECT lower(trim(u.zh)),trim(u.zh),a.taxon_id,'vernacular',u.source,u.external
        FROM src.usage u JOIN alignment a ON a.source=u.source AND a.external=u.external
        WHERE u.source=? AND a.taxon_id IS NOT NULL AND trim(u.zh)<>''""",(CN,))
    db.execute('CREATE INDEX exact_lookup ON name_index(lookup,taxon_id)')
    db.execute('CREATE INDEX resolved_concepts ON alignment(taxon_id) WHERE taxon_id IS NOT NULL')
    db.execute("""INSERT INTO coverage SELECT source,external,'CN-list'
               FROM src.usage WHERE source=? AND status='accepted'""",(CN,))
    db.execute("""INSERT OR IGNORE INTO coverage
        SELECT ?,external,'region-'||area FROM src.region""",(COL,))
    require(db.execute('SELECT COUNT(*) FROM alignment').fetchone()==
            db.execute('SELECT COUNT(*) FROM src.usage').fetchone(), 'Unaccounted source record')
    db.commit()


def main():
    require(not ALIGNED.exists(),'Keep the existing snapshot')
    temp=OUT/f'aligned.{os.getpid()}.building'
    require(not temp.exists(),'Temporary file already exists')
    shutil.copyfile(BASE,temp)
    db=sqlite3.connect(temp.as_uri(),uri=True)
    try:
        connect_source(db)
        m=metadata(db)
        require(m['schema']==digest(SCHEMA) and m['decisions']==digest(DECISIONS),'Rebuild the changed input')
        require(m['inputs']==db.execute("SELECT value FROM src.metadata WHERE key='inputs'").fetchone()[0],'Source version mismatch')
        db.executescript('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-2390000;')
        reconcile(db)
        names(db)
        print(list(db.execute('SELECT reason,count(*) FROM alignment GROUP BY reason')),flush=True)
        require(not db.execute('PRAGMA foreign_key_check').fetchone(),'Unbound link')
    finally:db.close()
    temp.rename(ALIGNED)


if __name__=='__main__':main()
