"""Recover missing backbone rows by explicit independent evidence. Leave original holds intact."""
from collections import Counter
import csv
import io
import re
import zipfile

from align import authors, same_author
from ingest import A, COL, CN, search_name, require

HOLD_SOURCE = "cn-2023-original-hold"
ELIGIBLE = {"unplaced-class", "unplaced-order", "unplaced-family", "unplaced-genus",
            "ambiguous-family", "ambiguous-genus"}
BINOMIAL = re.compile(r"([A-Z][a-z]+) [a-z][a-z-]*")
UNKNOWN = {"", "incertae sedis", "unplaced", "unknown", "unclassified"}
STRUCTURE = """
    CREATE TABLE intake (
        seq INTEGER PRIMARY KEY, source_id TEXT NOT NULL, name TEXT NOT NULL,
        original_reason TEXT NOT NULL, kingdom TEXT, author TEXT, raw_genus TEXT, raw_family TEXT,
        target_id TEXT REFERENCES taxon, result TEXT NOT NULL,
        CHECK((result='verified-lineage')=(target_id IS NOT NULL))
    );
    CREATE INDEX intake_target ON intake(target_id) WHERE target_id IS NOT NULL;
"""


def decide(entry, original_reason, candidates):
    """Only unambiguous, independently attested species can return via this route."""
    if original_reason not in ELIGIBLE:
        return None, 'outside-lineage-review'
    if entry is None or entry.get('taxonomicStatus')!='Accepted':
        return None,'missing-accepted-record'
    m=BINOMIAL.fullmatch(entry['scientificName'].strip())
    if not m or m.group(1)!=entry['genus'].strip():
        return None,'uncertain-rank'
    typed={row[0] for row in candidates if row[1]==entry['kingdom'] and row[2]=='species'}
    if len(typed)!=1:
        return None,'no-match' if not typed else 'ambiguous'
    tid,=typed
    valid=False
    for target,kingdom,rank,author,status,state,path in candidates:
        if (target,kingdom,rank)!=(tid,entry['kingdom'],'species'):
            continue
        if state!='candidate' or status!='accepted':
            continue
        if not same_author(authors(entry['scientificNameAuthorship']),authors(author)):
            continue
        if path.get('genus')!=entry['genus'].strip():
            continue
        family=entry['family'].strip()
        if search_name(family) not in UNKNOWN and path.get('family')!=family:
            continue
        valid=True
    return (tid,'verified-lineage') if valid else (None,'insufficient-evidence')


def recover(db):
    """Resolve imported CN exceptions without changing any A/B/C source or inventing grades."""
    db.executescript(STRUCTURE)
    flags=list(db.execute('SELECT external,name,reason FROM src.quarantined WHERE source=? ORDER BY external,name,reason',(CN,)))
    ids={r[0] for r in flags}
    originals={}
    if ids:
        with zipfile.ZipFile(A/'source/col2023.zip') as z, z.open('taxon.txt') as raw:
            for row in csv.DictReader(io.TextIOWrapper(raw,encoding='utf-8-sig'),
                                      delimiter='\t',quoting=csv.QUOTE_NONE):
                if row['taxonID'] in ids:
                    require(row['taxonID'] not in originals,'Duplicate original source ID')
                    originals[row['taxonID']]=row
    paths={}
    def lineage(uid):
        if uid not in paths:
            rank,name,parent=db.execute('SELECT rank,canonical,parent_id FROM taxon WHERE taxon_id=?',(uid,)).fetchone()
            paths[uid]={**(lineage(parent) if parent else {}),rank:name}
        return paths[uid]
    counts=Counter()
    for seq,(source_id,name,reason) in enumerate(flags,1):
        raw=originals.get(source_id)
        if raw and raw['scientificName'].strip()!=name.strip():
            raw=None
        candidates=[]
        if raw and reason in ELIGIBLE:
            for uid,k,r,au,status,state in db.execute("""
                SELECT t.taxon_id,t.kingdom,t.rank,u.author,u.status,t.state
                FROM src.usage AS u INDEXED BY usage_lookup CROSS JOIN alignment a USING(source,external)
                CROSS JOIN taxon t ON t.taxon_id=a.taxon_id
                WHERE u.lookup=? AND u.source=?""",(search_name(name),COL)):
                candidates.append((uid,k,r,au,status,state,lineage(uid)))
        target,result=decide(raw,reason,candidates)
        row=raw or {}
        db.execute('INSERT INTO intake VALUES (?,?,?,?,?,?,?,?,?,?)',
                   (seq,source_id,name,reason,row.get('kingdom'),row.get('scientificNameAuthorship'),
                    row.get('genus'),row.get('family'),target,result))
        counts[result]+=1
        if target:
            db.execute("INSERT INTO coverage VALUES (?,?,?)",(HOLD_SOURCE,source_id,'original-verified'))
    print("Original source holds:",dict(counts),flush=True)
