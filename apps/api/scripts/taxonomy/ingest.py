"""Build a read-only source snapshot from the existing local archives. No scoring or network."""
from __future__ import annotations
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import unicodedata
import zipfile

ROOT = Path(__file__).resolve().parents[1] / "out"
A, B, C, CO = [ROOT / ("rarity-v1" + s) for s in ("", "-world-animals", "-world-other", "-coord")]
_snapshot_dir = os.environ.get("BIOTRACE_CATALOGUE_DRAFT", "taxonomy-v1")
_suffix = _snapshot_dir.removeprefix("taxonomy-")
if (not _snapshot_dir.startswith("taxonomy-") or not _suffix
        or any(not ((s.isascii() and s.isalnum()) or s in "_-") for s in _suffix)):
    raise ValueError("Draft folder must be taxonomy- followed by letters, digits, '_' or '-'")
OUT = ROOT / _snapshot_dir
SOURCES = OUT / "sources.sqlite"
COL = "col-2025"
CN = "cn-2023+local-20261229"
RANK_MARKERS = {"subspecies": "subsp.", "variety": "var.", "form": "f.",
                "subvariety": "subvar.", "subform": "subf."}


def require(test, message):
    if not test:
        raise ValueError(message)


def read(path):
    with path.open(encoding="utf-8-sig", newline="") as file:
        yield from csv.DictReader(file, delimiter="\t", quoting=csv.QUOTE_NONE)


def sheet(archive, member):
    with archive.open(member) as f:
        next(f)
        for line in f:
            yield line.rstrip(b"\r\n").decode("utf8").split("\t")


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def search_name(name):
    # Keep rank markers, hybrid signs, hyphens and punctuation in the strict index.
    return " ".join(unicodedata.normalize("NFKC", name).lower().split())


def author_key(author):
    return "".join(c for c in unicodedata.normalize("NFKC", author).casefold()
                   if c.isalnum() or c == "&")


def canonical(t):
    name, author = t[8].strip(), t[9].strip()
    if author and name.endswith(author):
        name = name[:-len(author)].strip()
    # Do not collapse an infrataxon, hybrid or cultivar into a binomial.
    if (t[7] == "species" and t[11] and t[13] and not any((t[10], t[14], t[15]))
            and "×" not in name and " x " not in name):
        name = f"{t[11]} {t[13]}"
    elif t[7] in RANK_MARKERS and t[11] and t[13] and t[14] and not (t[10] or t[15]):
        name = " ".join((t[11], t[13], RANK_MARKERS[t[7]], t[14]))
    return " ".join(name.split())


def fingerprints():
    frozen = load(CO / "READY.json")
    expected = {A / "source" / k: v for k, v in frozen["sources"].items()}
    expected[CO / "ownership.tsv"] = frozen["ownership_sha256"]
    expected[CO / "2025_dwca.zip"] = frozen["archive"]
    expected[A / "source/col2023.zip"] = load(A / "source/manifest.json")["hashes"]["col2023.zip"]
    for folder in (A, B, C):
        expected[folder / "release/candidates.tsv"] = load(folder / "progress.json")["sha256"]["candidates.tsv"]
    result = {}
    for path, pin in expected.items():
        h = digest(path)
        require(h == pin, f"Input drift: {path.name}")
        result[path.relative_to(ROOT).as_posix()] = h
    return result


def scratch(path):
    # These pragmas apply only to a brand new, private, rebuildable database.
    path.touch(exist_ok=False)
    db = sqlite3.connect(path.as_uri(), uri=True)
    db.executescript("""PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;
        PRAGMA temp_store=MEMORY; PRAGMA cache_size=-524288; PRAGMA foreign_keys=ON;""")
    return db


def ingest(db, hashes):
    db.executescript("""
        CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE world (id TEXT PRIMARY KEY, owner TEXT, kingdom TEXT, rank TEXT,
            name TEXT, parent TEXT, dispatch_cn TEXT, reason TEXT) WITHOUT ROWID;
        CREATE TABLE usage (source TEXT, external TEXT, status TEXT, rank TEXT, name TEXT,
            lookup TEXT, author TEXT, target TEXT, parent TEXT, kingdom TEXT, zh TEXT, ref TEXT);
        CREATE TABLE region (external TEXT, area TEXT, status TEXT, source TEXT);
        CREATE TABLE quarantined (source TEXT, external TEXT, name TEXT, reason TEXT);
        CREATE TABLE candidate (part TEXT, old_key TEXT, source TEXT, external TEXT, identity TEXT,
            source_version TEXT, source_name TEXT, rank TEXT, kingdom TEXT, unit TEXT, label TEXT,
            grade TEXT, kind TEXT, old_parent TEXT, anchor TEXT, batch TEXT, pos INTEGER,
            PRIMARY KEY(part,old_key)) WITHOUT ROWID;
    """)
    db.execute("INSERT INTO metadata VALUES ('inputs', ?)", (json.dumps(hashes, sort_keys=True),))
    db.executemany("INSERT INTO world VALUES (?,?,?,?,?,?,?,?)",
                   (tuple(r[k] for k in ("taxonID","owner","kingdom","rank","canonical","parentID","cn_id","reason"))
                    for r in read(CO / "ownership.tsv")))
    print("Loaded global hierarchy", flush=True)
    insert = "INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?,?,?,?)"
    with zipfile.ZipFile(CO / "2025_dwca.zip") as z:
        def records():
            for t in sheet(z, "Taxon.tsv"):
                name = canonical(t)
                yield COL, t[0], t[6], t[7], name, search_name(name), t[9], t[2], t[1], t[20], "", t[5]
        db.executemany(insert, records())
        db.executemany("INSERT INTO region VALUES (?,?,?,?)",
                       ((t[0], t[4], t[1], t[5]) for t in sheet(z, "Distribution.tsv")
                        if t[4] in ("CN", "HK", "MO", "TW")))
    print("Loaded source names, relationships and distribution signals", flush=True)
    src = A / "source"
    with zipfile.ZipFile(src / "col2023.zip") as z, z.open("taxon.txt") as f:
        authors = {x["taxonID"]: x["scientificNameAuthorship"]
                   for x in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"),
                                            delimiter="\t", quoting=csv.QUOTE_NONE)}
    db.executemany(insert, ((CN, r["id"], "accepted", r["rank"], r["name"], search_name(r["name"]),
                              authors.get(r["id"], ""), "", r["parent"], r["kingdom"], r["zh"], r["source"])
                             for r in read(src / "nodes.tsv")))
    db.executemany(insert, ((CN, r["alias_id"], "synonym", "", r["alias"], search_name(r["alias"]),
                              authors.get(r["alias_id"], ""), r["accepted_id"], "", r["kingdom"], "", "")
                             for r in read(src / "aliases.tsv")))
    db.executemany("INSERT INTO quarantined VALUES (?,?,?,?)",
                   ((CN, r["source_id"], r["name"], r["reason"]) for r in read(src / "quarantine.tsv")))
    for part, path in zip("ABC", (A, B, C)):
        def candidates():
            for r in read(path / "release/candidates.tsv"):
                require(r["status"] == "accepted" and r["identity"] in ("O", "D"), r["key"])
                yield (part, r["key"], CN if part == "A" else COL, r["id"], r["identity"], r["version"],
                       r["name"], r["rank"], r["kingdom"], r["unit"], r["label"], r["final"],
                       r["kind"], r["same_parent"], r["anchor"], r["batch"], int(r["i"]))
        db.executemany("INSERT INTO candidate VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", candidates())
    db.executescript("""
        CREATE UNIQUE INDEX usage_source ON usage(source,external);
        CREATE INDEX usage_lookup ON usage(lookup);
        CREATE INDEX usage_target ON usage(source,target) WHERE target<>'';
        CREATE INDEX candidate_source ON candidate(source,external);
        CREATE INDEX region_id ON region(external);
    """)
    require(not db.execute("""SELECT c.part,c.old_key FROM candidate c
        LEFT JOIN usage u ON u.source=c.source AND u.external=c.external
        LEFT JOIN world w ON w.id=c.external AND c.source=?
        WHERE u.status IS NOT 'accepted' OR u.rank<>c.rank OR
        (c.part<>'A' AND (w.owner IS NOT c.part OR w.kingdom<>c.kingdom))
        LIMIT 1""", (COL,)).fetchone(), "Candidate source mismatch")
    db.commit()


def main():
    hashes = fingerprints()
    OUT.mkdir(exist_ok=True)
    if SOURCES.exists():
        with sqlite3.connect(SOURCES.as_uri()+"?mode=ro&immutable=1",uri=True) as s:
            require(json.loads(s.execute("SELECT value FROM metadata WHERE key='inputs'").fetchone()[0]) == hashes,
                    "Freeze a new source snapshot for changed inputs")
        print("Using existing identical frozen source snapshot")
        return
    temporary = OUT / f"sources.{os.getpid()}.building"
    db = scratch(temporary)
    try:
        ingest(db, hashes)
        require(fingerprints() == hashes, "Inputs changed during ingest")
        print("Loaded", list(db.execute("SELECT part,count(*) FROM candidate GROUP BY part")), flush=True)
    finally:
        db.close()
    require(not SOURCES.exists(), "Snapshot already installed")
    temporary.rename(SOURCES)


if __name__ == "__main__":
    main()
