"""Fork frozen INPUTS (not decisions or grades) into a separate draft."""
import argparse
from contextlib import closing
import os
from pathlib import Path
import shutil
import sqlite3

from ingest import OUT, ROOT, SOURCES, digest, fingerprints, load, require
from backbone import BASE, SCHEMA, DECISIONS, metadata


def copy_new(src: Path, dst: Path):
    require(src.is_file() and not dst.exists(), f"Expected new file: {dst}")
    with src.open("rb") as reader, dst.open("xb") as writer:
        shutil.copyfileobj(reader, writer, length=4*1024*1024)
    require(digest(src)==digest(dst), "Snapshot copy differs")


def prepare(original: Path, version: str):
    require(original.resolve().parent == ROOT.resolve() and original.name.startswith("taxonomy-"),
            "Expected a local catalogue draft")
    require(OUT!=original and not OUT.exists(), "Choose an unused BIOTRACE_CATALOGUE_DRAFT")
    require(version.strip() == version and version, "Specify the new version")
    before=load(original/'report.json')
    require(before["snapshot"]!=version, "Version already used")
    require(digest(original/'catalogue.sqlite')==before['sha256']['catalogue.sqlite'],
            "Earlier audit does not match the published bytes")
    with closing(sqlite3.connect((original/'backbone.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        m=metadata(db)
        require(m['schema']==digest(SCHEMA) and m['decisions']==digest(DECISIONS), 'Rebuild from sources if schema or backbone changed')
        require(m['version']==before['snapshot'], 'Incorrect source version')
    import json
    require(json.loads(m['inputs'])==fingerprints(), 'Frozen input versions changed')
    stage=ROOT/f"{OUT.name}-{os.getpid()}.staging"
    stage.mkdir()
    copy_new(original/SOURCES.name,stage/SOURCES.name)
    copy_new(original/BASE.name,stage/BASE.name)
    with closing(sqlite3.connect(stage/BASE.name)) as db:
        with db:
            db.execute("UPDATE snapshot SET value=? WHERE name='version'",(version,))
            # A fork of a fork already has the previous snapshot's provenance.
            # Keep the immediate predecessor here. Its audit retains older hops.
            db.executemany("INSERT INTO snapshot VALUES (?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",[
                ('previous',before['snapshot']),('previous_sha256',before['sha256']['catalogue.sqlite'])])
    stage.rename(OUT)
    print('Same data and backbone, new mapping revision:',version)


if __name__=='__main__':
    args=argparse.ArgumentParser(description=__doc__)
    args.add_argument('previous',type=Path)
    args.add_argument('version')
    opts=args.parse_args()
    prepare(opts.previous.resolve(),opts.version)
