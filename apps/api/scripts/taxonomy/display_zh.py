"""Sparse Chinese labels for a preview. Never assign a taxon or a form here."""
import csv
import io
import json
from pathlib import Path
import re
import unicodedata
import zipfile

from ingest import A, CN, CO, COL, search_name


WEB = Path(__file__).resolve().parents[3] / "web/src/data"
HAN = r"[\u3400-\u4dbf\u4e00-\u9fff\U00020000-\U000323af]"
NAME = re.compile(HAN + r"{1,24}(?:[-·]" + HAN + r"{1,12})?")
BAD = re.compile(r"中文名|学名|未知|不详|暂无|未定|未命名|未鉴定|未描述|待定|"
                 r"别名|俗名|异名|又名|分布于|常见于|主要分布|一种|原产|栖息|"
                 r"仅见|记录于|尚无|缺失|不适用|未提供|无资料|没有|备注|说明")
SUFFIX = dict(kingdom="界", phylum="门", subphylum="亚门", **{"class": "纲"},
              subclass="亚纲", order="目", suborder="亚目", family="科",
              superfamily="总科", subfamily="亚科", tribe="族", genus="属", subgenus="亚属")


def labels(raw, rank, identity):
    """Split explicit lists only. Keep autonyms and domestic qualifiers intact."""
    text = unicodedata.normalize("NFKC", raw).strip()
    if any(x in text for x in ("&", "#", "�")) or BAD.search(text):
        return
    if rank == "species" and re.search(r"(?:亚种|变种|变型)\)?(?:$|[,、;/])", text):
        return
    text = re.sub(r"(?:,\s*新(?:亚)?种|\s+新名)$", "", text)
    for token in re.split(r"[,、;/]", text):
        token = token.strip()
        if " " in token:
            if not all(len(word) == 1 for word in token.split()):
                continue
            token = "".join(token.split())
        m = re.fullmatch(r"(.+)\((.+)\)", token)
        if m:
            base, note = m.groups()
            if not NAME.fullmatch(base) or not NAME.fullmatch(note):
                continue
            if identity == "D" or note in ("原变种", "原亚种", "原变型", "指名亚种"):
                yield f"{base}（{note}）"
                continue
            if len(note) < 3:  # Includes missing-glyph descriptions such as (虫责).
                continue
            parts = (base, note)
        else:
            parts = (token,)
        for name in parts:
            if not NAME.fullmatch(name) or name in {"无", "无名", "无记录", "新种", "新亚种", "待查"}:
                continue
            if rank in SUFFIX and (not name.endswith(SUFFIX[rank]) or name == SUFFIX[rank]):
                continue
            yield name


def archive_names():
    # The frozen importer dropped vernacular names on synonym rows.
    path = A / "source/col2023.zip"
    if path.is_file():
        with zipfile.ZipFile(path) as z, z.open("taxon.txt") as stream:
            rows = csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"),
                                  delimiter="\t", quoting=csv.QUOTE_NONE)
            for row in rows:
                if row["taxonomicStatus"] == "Synonym" and row["vernacularName"]:
                    yield CN, row["taxonID"], row["vernacularName"], "cn-synonym", 40
    path = CO / "2025_dwca.zip"
    if path.is_file():
        with zipfile.ZipFile(path) as z, z.open("VernacularName.tsv") as stream:
            for line in stream:
                parts = line.decode("utf8").rstrip().split("\t")
                if len(parts) == 3 and parts[1] in ("zh", "zho", "chi"):
                    yield COL, parts[0], parts[2], "col-zho", 20


def higher_names():
    # GBIF IDs are unrelated to COL IDs. Match by kingdom + rank + exact
    # accepted name only, and reject homonyms within the same kingdom.
    if not (WEB / "backboneZh.ts").is_file() or not (WEB / "backbone.json").is_file():
        return
    data = json.loads((WEB / "backbone.json").read_text(encoding="utf8"))
    names = dict(re.findall(r'^\s*"([^"]+)":\s*"([^"]+)"',
                            (WEB / "backboneZh.ts").read_text(encoding="utf8"), re.M))
    for key, _, rank, name, zh, kingdom in data["nodes"]:
        label = names.get(key) or zh
        if label:
            yield search_name(name), name, data["ranks"][rank], kingdom, label, key


def build(db):
    """Run after alignment on a private snapshot with src attached. Caller commits."""
    if not db.in_transaction:
        db.execute("BEGIN")
    db.execute("""CREATE TEMP TABLE display_zh_extra(
        source TEXT, external TEXT, raw TEXT, basis TEXT, priority INTEGER)""")
    db.executemany("INSERT INTO display_zh_extra VALUES(?,?,?,?,?)", archive_names())
    db.execute("""CREATE TEMP TABLE display_zh_upper(
        lookup TEXT, canonical TEXT, rank TEXT, kingdom TEXT, raw TEXT, ref TEXT)""")
    db.executemany("INSERT INTO display_zh_upper VALUES(?,?,?,?,?,?)", higher_names())
    db.execute("""CREATE TABLE display_zh_name(
        taxon_id TEXT NOT NULL REFERENCES taxon, identity TEXT NOT NULL CHECK(identity IN ('O','D')),
        label TEXT NOT NULL, lookup TEXT NOT NULL, source TEXT NOT NULL, external TEXT NOT NULL,
        basis TEXT NOT NULL, raw TEXT NOT NULL, priority INTEGER NOT NULL,
        FOREIGN KEY(source,external) REFERENCES alignment,
        PRIMARY KEY(taxon_id,identity,priority,label,source,external,basis)
        ) WITHOUT ROWID""")
    # Only small inputs drive indexed probes. No Python queries per taxon.
    queries = [
        """SELECT a.taxon_id,'O',t.rank,u.zh,u.source,u.external,'usage',
                  CASE WHEN u.status='accepted' THEN 0 ELSE 40 END
           FROM src.usage u NOT INDEXED CROSS JOIN alignment a USING(source,external)
           CROSS JOIN taxon t ON t.taxon_id=a.taxon_id
           WHERE u.zh<>'' AND u.status IN ('accepted','synonym')
             AND (u.rank=t.rank OR u.status='synonym')""",
        """SELECT a.taxon_id,c.identity,t.rank,c.label,c.source,c.external,'candidate-A',10
           FROM src.candidate c CROSS JOIN alignment a USING(source,external)
           CROSS JOIN taxon t ON t.taxon_id=a.taxon_id
           CROSS JOIN src.usage u USING(source,external)
           WHERE c.part='A' AND c.label<>'' AND c.rank=t.rank AND c.identity IN ('O','D')
             AND u.status='accepted' AND (c.identity='D' OR c.label IS NOT u.zh)""",
        """SELECT a.taxon_id,'O',t.rank,x.raw,x.source,x.external,x.basis,x.priority
           FROM display_zh_extra x CROSS JOIN alignment a USING(source,external)
           CROSS JOIN taxon t ON t.taxon_id=a.taxon_id
           CROSS JOIN src.usage u USING(source,external)
           WHERE (x.basis='cn-synonym' AND u.status='synonym')
              OR (x.basis='col-zho' AND u.status='accepted' AND u.rank=t.rank)""",
        """WITH matches AS (
           SELECT t.taxon_id,t.rank,h.raw,i.source,i.external,h.ref,
                  row_number() OVER (PARTITION BY h.ref ORDER BY i.source,i.external) AS seq
           FROM display_zh_upper h CROSS JOIN name_index i USING(lookup)
           CROSS JOIN taxon t ON t.taxon_id=i.taxon_id
           WHERE i.role='scientific' AND t.canonical=h.canonical AND t.rank=h.rank
             AND t.kingdom=h.kingdom)
           SELECT taxon_id,'O',rank,raw,source,external,'backbone:'||ref,30
           FROM matches WHERE seq=1 AND ref IN (
             SELECT ref FROM matches GROUP BY ref HAVING count(DISTINCT taxon_id)=1)""",
    ]
    rejected = 0

    def records():
        nonlocal rejected
        for sql in queries:
            for tid, form, rank, raw, source, external, basis, priority in db.execute(sql):
                names = list(labels(raw, rank, form))
                if not names:
                    rejected += 1
                for n, label in enumerate(names):
                    yield (tid, form, label, search_name(label), source, external,
                           basis, raw, priority + min(n, 9))

    db.executemany("INSERT OR IGNORE INTO display_zh_name VALUES(?,?,?,?,?,?,?,?,?)", records())
    db.execute("DROP TABLE temp.display_zh_extra")
    db.execute("DROP TABLE temp.display_zh_upper")
    # Remove unfiltered CN imports (including placeholders and unsplit lists)
    # in this preview only. Keep other providers and all non-vernacular roles.
    db.execute("""DELETE FROM name_index AS i WHERE role='vernacular' AND source=?
        AND NOT EXISTS (SELECT 1 FROM display_zh_name n WHERE n.taxon_id=i.taxon_id
            AND n.source=i.source AND n.external=i.external AND n.lookup=i.lookup)""", (CN,))
    # The leading primary key columns give a stable first label and ordered aliases.
    db.execute("""INSERT INTO name_index(lookup,label,taxon_id,role,source,external)
        SELECT DISTINCT n.lookup,n.label,n.taxon_id,'vernacular',n.source,n.external
        FROM display_zh_name n WHERE NOT EXISTS (
            SELECT 1 FROM name_index i WHERE i.lookup=n.lookup AND i.taxon_id=n.taxon_id
              AND i.source=n.source AND i.external=n.external AND i.role='vernacular')""")
    indexed = db.execute("SELECT changes()").fetchone()[0]
    counts = dict(db.execute("""SELECT identity,count(*) FROM (
        SELECT DISTINCT taxon_id,identity FROM display_zh_name) GROUP BY identity"""))
    return {"ordinary": counts.get("O", 0), "domestic": counts.get("D", 0),
            "evidence": db.execute("SELECT count(*) FROM display_zh_name").fetchone()[0],
            "indexed": indexed, "rejected": rejected}
