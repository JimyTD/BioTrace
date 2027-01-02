"""Prefer a mainland label on the accepted spelling to an alias at equal priority.
Changes presentation only. Original snapshots and every search alias are retained.
"""
from contextlib import closing
import sqlite3
from ingest import OUT

# Keep in sync with Catalogue.chineseNames. Limit each correlated query to an
# exact name index key. A text match with another source record is insufficient.
LABEL_ORDER="""n.priority,CASE WHEN EXISTS (
             SELECT 1 FROM name_index i WHERE i.lookup=lower(t.canonical) AND i.taxon_id=n.taxon_id
             AND i.source=n.source AND i.external=n.external AND i.label=t.canonical AND i.role='scientific'
             ) THEN 0 ELSE 1 END,n.label,n.source,n.external,n.basis"""

def preferred_changes(t):
    changes={}
    with closing(sqlite3.connect((OUT/'catalogue.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        keys=db.execute("""SELECT taxon_id,identity FROM display_zh_name
               GROUP BY taxon_id,identity HAVING count(DISTINCT label)>1""")
        for k in keys:
            if k not in t:continue
            name=db.execute("""SELECT n.label FROM display_zh_name n JOIN taxon t USING(taxon_id)
                   WHERE n.taxon_id=? AND n.identity=? ORDER BY """+LABEL_ORDER+" LIMIT 1",k).fetchone()[0]
            if name!=t[k]['zh']:
                changes[k]=(t[k]['name'],t[k]['zh'],name)
    return changes

def apply_labels(t):
    delta=preferred_changes(t)
    for k,(_,_,new) in delta.items():t[k]['zh']=new
    return delta
