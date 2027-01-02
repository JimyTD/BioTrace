-- One immutable snapshot per build. The registry survives version changes.
CREATE TABLE snapshot (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE concept (
    taxon_id TEXT PRIMARY KEY,
    birth_source TEXT NOT NULL, birth_id TEXT NOT NULL,
    UNIQUE(birth_source, birth_id)
) WITHOUT ROWID;
CREATE TABLE taxon (
    taxon_id TEXT PRIMARY KEY REFERENCES concept,
    kingdom TEXT NOT NULL, rank TEXT NOT NULL, canonical TEXT NOT NULL,
    authority TEXT NOT NULL, parent_id TEXT REFERENCES taxon,
    species_id TEXT REFERENCES taxon, depth INTEGER NOT NULL CHECK(depth>=0),
    state TEXT NOT NULL CHECK(state IN ('candidate','provisional','extinct','unplaced')),
    CHECK(parent_id IS NULL OR parent_id<>taxon_id),
    CHECK(rank<>'species' OR species_id IS taxon_id)
);
CREATE TABLE lineage_change (
    previous_id TEXT NOT NULL REFERENCES concept, next_id TEXT NOT NULL REFERENCES concept,
    event TEXT NOT NULL CHECK(event IN ('split','merge','replace')),
    evidence TEXT NOT NULL CHECK(length(evidence)>0),
    PRIMARY KEY(previous_id,next_id), CHECK(previous_id<>next_id)
) WITHOUT ROWID;

-- All source records remain in sources.sqlite. An ambiguous record has no
-- automatic assignment. Its alternative targets can be inspected independently.
CREATE TABLE alignment (
    source TEXT NOT NULL, external TEXT NOT NULL,
    taxon_id TEXT REFERENCES taxon, reason TEXT NOT NULL,
    PRIMARY KEY(source,external)
) WITHOUT ROWID;
CREATE TABLE alternative (
    source TEXT NOT NULL, external TEXT NOT NULL, taxon_id TEXT NOT NULL REFERENCES taxon,
    evidence TEXT NOT NULL,
    PRIMARY KEY(source,external,taxon_id),
    FOREIGN KEY(source,external) REFERENCES alignment
) WITHOUT ROWID;
CREATE TABLE name_index (
    lookup TEXT NOT NULL, label TEXT NOT NULL, taxon_id TEXT NOT NULL REFERENCES taxon,
    role TEXT NOT NULL, source TEXT NOT NULL, external TEXT NOT NULL,
    FOREIGN KEY(source, external) REFERENCES alignment
);
CREATE TABLE coverage (
    source TEXT NOT NULL, external TEXT NOT NULL, evidence TEXT NOT NULL,
    PRIMARY KEY(source,external,evidence)
) WITHOUT ROWID;

-- A form is independent of any topic and of the context of an observation.
CREATE TABLE form (
    taxon_id TEXT NOT NULL REFERENCES taxon,
    identity TEXT NOT NULL CHECK(identity IN ('O','D')),
    PRIMARY KEY(taxon_id,identity)
) WITHOUT ROWID;
CREATE TABLE encounter (
    taxon_id TEXT NOT NULL, identity TEXT NOT NULL, unit TEXT NOT NULL,
    PRIMARY KEY(taxon_id,identity,unit),
    FOREIGN KEY(taxon_id,identity) REFERENCES form
) WITHOUT ROWID;
CREATE TABLE topic (
    topic_id TEXT PRIMARY KEY,
    parent_topic TEXT REFERENCES topic, CHECK(parent_topic IS NULL OR parent_topic<>topic_id)
);
CREATE TABLE topic_member (
    topic_id TEXT NOT NULL REFERENCES topic ON DELETE CASCADE,
    taxon_id TEXT NOT NULL, identity TEXT NOT NULL,
    PRIMARY KEY(topic_id,taxon_id,identity),
    FOREIGN KEY(taxon_id,identity) REFERENCES form
) WITHOUT ROWID;

-- Import decisions are not a published rarity table.
CREATE TABLE grade_import (
    part TEXT NOT NULL, old_key TEXT NOT NULL,
    taxon_id TEXT REFERENCES taxon, identity TEXT NOT NULL,
    source_grade TEXT NOT NULL, disposition TEXT NOT NULL,
    PRIMARY KEY(part,old_key)
) WITHOUT ROWID;
CREATE TABLE grade_candidate (
    taxon_id TEXT NOT NULL, identity TEXT NOT NULL,
    grade TEXT CHECK(grade IN ('N','R','SR','SSR','UR','LR','XR')),
    source_count INTEGER NOT NULL CHECK(source_count>0), reason TEXT NOT NULL,
    PRIMARY KEY(taxon_id,identity),
    FOREIGN KEY(taxon_id,identity) REFERENCES form,
    CHECK((reason='single')=(grade IS NOT NULL))
) WITHOUT ROWID;
CREATE TABLE grade_order (
    taxon_id TEXT NOT NULL, identity TEXT NOT NULL, status TEXT NOT NULL
        CHECK(status IN ('queued','running','done','review')),
    PRIMARY KEY(taxon_id,identity),
    FOREIGN KEY(taxon_id,identity) REFERENCES form
) WITHOUT ROWID;
CREATE TABLE gate (check_name TEXT PRIMARY KEY, blockers INTEGER NOT NULL CHECK(blockers>=0));
