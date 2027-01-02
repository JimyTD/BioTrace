/**
 * Read a single pinned classification snapshot. Caller opens a read-only
 * connection. No upstream API, user database, scoring or card writes here.
 */
export interface CatalogueDatabase {
  prepare(sql: string): {
    all(...args: (string | number)[]): Record<string, unknown>[];
  };
}

export type Form = "O" | "D";
export type ChineseName = {
  label: string;
  source: string;
  external: string;
  basis: string;
  raw: string;
};
export type Taxon = {
  taxonId: string;
  speciesId: string | null;
  parentId: string | null;
  kingdom: string;
  rank: string;
  name: string;
  authority: string;
  state: string;
};

export type Lookup = {
  name: string;
  rank: string;
  kingdom?: string;
  /** Optional already-resolved ancestors. Never trust a raw parent name as an ID. */
  ancestors?: readonly string[];
  authority?: string;
};
export type Resolution =
  | { status: "unique"; node: Taxon }
  | { status: "ambiguous"; candidates: Taxon[]; acceptedNameId?: string }
  | { status: "unresolved" };

const columns =
  "t.taxon_id AS taxonId, t.species_id AS speciesId, t.parent_id AS parentId, " +
  "t.kingdom, t.rank, t.canonical AS name, t.authority, t.state";

function normalize(text: string): string {
  return text.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
}

/** Optional author metadata must tolerate initials and punctuation in an
 * otherwise identical citation. It cannot settle a tie between namesakes. */
function authorMatches(left: string, right: string): boolean {
  const parts = (raw: string) => {
    const s = normalize(raw).replace(/\b(and|et)\b(?!\s+al\b)/gu, "&");
    const years = (s.match(/\b(?:1[5-9]|20)\d{2}\b/gu) || []).join(",");
    const words = s.match(/\p{L}+/gu) || [];
    return {
      years, key: s.replace(/[^\p{L}&]/gu, ""),
      long: words.filter(x => x.length > 1).join(" "),
    };
  };
  const a = parts(left), b = parts(right);
  if (a.years && b.years && a.years !== b.years) return false;
  return Boolean(a.key && a.key === b.key) ||
    Boolean(a.years && a.years === b.years && a.long.length >= 3 && a.long === b.long);
}

export class Catalogue {
  readonly version: string;
  readonly publication: string;
  private hasIdentityHints?: boolean;
  private hasFormerParents?: boolean;
  private hasChineseNames?: boolean;

  constructor(private readonly db: CatalogueDatabase, opts: { preview?: boolean } = {}) {
    const info = new Map(db.prepare("SELECT name,value FROM snapshot").all().map(x => [x.name, x.value]));
    this.version = String(info.get("version") ?? "");
    this.publication = String(info.get("publication") ?? "");
    if (!this.version || !this.publication) throw new Error("Incomplete catalogue snapshot");
    if (!opts.preview && (this.publication !== "released" || this.blockers().length)) {
      throw new Error("Unreleased catalogue");
    }
  }

  blockers() {
    return this.db.prepare("SELECT check_name,blockers FROM gate WHERE blockers>0 ORDER BY check_name").all();
  }

  node(id: string): Taxon | null {
    const rows = this.db.prepare("SELECT " + columns + " FROM taxon t WHERE t.taxon_id=?").all(id);
    return (rows[0] as Taxon | undefined) ?? null;
  }

  /** Ordered evidence, including aliases. O and D never borrow each other's names. */
  chineseNames(taxonId: string, identity: Form = "O"): ChineseName[] {
    this.hasChineseNames ??= this.db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='display_zh_name'",
    ).all().length > 0;
    if (!this.hasChineseNames) return [];
    return this.db.prepare(
      "SELECT n.label,n.source,n.external,n.basis,n.raw FROM display_zh_name n JOIN taxon t USING(taxon_id) " +
      "WHERE n.taxon_id=? AND n.identity=? ORDER BY n.priority,CASE WHEN EXISTS (" +
      "SELECT 1 FROM name_index i WHERE i.lookup=lower(t.canonical) AND i.taxon_id=n.taxon_id " +
      "AND i.source=n.source AND i.external=n.external AND i.label=t.canonical AND i.role='scientific'" +
      ") THEN 0 ELSE 1 END,n.label,n.source,n.external,n.basis",
    ).all(taxonId, identity) as ChineseName[];
  }

  /** V2 has no curated display table. Keep the scientific name available there too. */
  displayName(taxonId: string, identity: Form = "O"): string | null {
    const node=this.node(taxonId);
    if (!node) return null;
    return this.preferredChinese(node, identity) ?? node.name;
  }

  preferredChinese(node: Taxon, identity: Form = "O"): string | null {
    // Legacy backbone labels can refer to a narrower rank than the accepted
    // node. Keep them searchable without giving the branch the wrong heading.
    const disallowed: Record<string, RegExp> = {
      order: /[亚总下]目$/, family: /[亚总]科$/, genus: /亚属$/, class: /[亚总下]纲$/, phylum: /亚门$/,
    };
    const blocked=disallowed[node.rank];
    return this.chineseNames(node.taxonId,identity).find(n=>!blocked?.test(n.label))?.label ?? null;
  }

  /** Full path for counting, rendering and resolving a direct link, regardless of visible folds. */
  lineage(id: string): Taxon[] {
    return this.db.prepare(
      "WITH RECURSIVE path(id) AS (SELECT ? UNION SELECT n.parent_id FROM taxon n " +
      "JOIN path p ON n.taxon_id=p.id WHERE n.parent_id IS NOT NULL) SELECT " +
      columns + " FROM taxon t JOIN path p ON t.taxon_id=p.id ORDER BY t.depth",
    ).all(id) as Taxon[];
  }

  children(id: string, offset = 0, limit = 50): Taxon[] {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 300) {
      throw new RangeError("Invalid catalogue page");
    }
    return this.db.prepare("SELECT " + columns + " FROM taxon t WHERE t.parent_id=? " +
      "AND t.state='candidate' ORDER BY t.rank,t.canonical,t.taxon_id LIMIT ? OFFSET ?",
    ).all(id, limit, offset) as Taxon[];
  }

  childCount(id: string): number {
    return Number(this.db.prepare("SELECT count(*) AS n FROM taxon WHERE parent_id=? AND state='candidate'")
      .all(id)[0]?.n ?? 0);
  }

  /** Obsolete parent names are scoped to a particular moved branch. */
  formerParent(branch: string, rank: string, name: string): boolean {
    this.hasFormerParents ??= this.db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='former_parent'",
    ).all().length > 0;
    return this.hasFormerParents && this.db.prepare(
      "SELECT 1 FROM former_parent WHERE branch=? AND rank=? AND lookup=?",
    ).all(branch, rank, normalize(name)).length > 0;
  }

  /** A collecting form can span historical names. It is not a global synonym.
   * Only use a curated name + optional cultivar pairing at the stated species rank. */
  domesticTarget(scientific: string, common: string, selected: string): string | null {
    this.hasIdentityHints ??= this.db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='identity_hint'",
    ).all().length > 0;
    if (!this.hasIdentityHints) return null;
    const zh = normalize(common).replace(/\s*\([^()]*\)\s*$/u, "").trim();
    if (!scientific.trim()) {
      if (!zh) return null;
      const labels = this.db.prepare(
        "SELECT DISTINCT identity FROM display_zh_name WHERE taxon_id=? AND lookup=?",
      ).all(selected, zh);
      return labels.length === 1 && labels[0].identity === "D" ? selected : null;
    }
    const options=this.db.prepare(
      "SELECT DISTINCT taxon_id AS tid FROM identity_hint WHERE lookup=? AND (common='' OR common=?) AND identity='D'",
    ).all(normalize(scientific),zh);
    return options.length === 1 ? String(options[0].tid) : null;
  }

  /** Bounded index scan. A search hit can locate a branch but never award a card. */
  searchPrefix(raw: string, limit = 20): Taxon[] {
    const q = normalize(raw);
    if (!q || q.length > 160 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) return [];
    const rows = this.db.prepare("SELECT " + columns + " FROM name_index i JOIN taxon t USING(taxon_id) " +
      "WHERE i.lookup >= ? AND i.lookup < ? AND i.role <> 'alternative' AND t.state='candidate' " +
      "ORDER BY i.lookup LIMIT ?").all(q, q + "\u{10ffff}", limit * 12) as Taxon[];
    const seen = new Map<string,Taxon>();
    for (const node of rows) {
      seen.set(node.taxonId,node);
      if (seen.size >= limit) break;
    }
    return [...seen.values()];
  }

  resolve(input: Lookup): Resolution {
    const name = normalize(input.name);
    const rank = normalize(input.rank);
    if (!name || !rank) return { status: "unresolved" };
    const matches = this.db.prepare(
      "SELECT " + columns + ", i.role FROM name_index i JOIN taxon t ON t.taxon_id=i.taxon_id " +
      "WHERE i.lookup=? AND t.rank=? ORDER BY t.taxon_id",
    ).all(name, rank);
    const candidates = new Map<string, Taxon>();
    const supported = new Set<string>();
    const accepted = new Set<string>();
    for (const row of matches) {
      const { role, ...fields } = row;
      const node = fields as Taxon;
      if (input.kingdom && normalize(node.kingdom) !== normalize(input.kingdom)) {
        const domain=normalize(input.kingdom);
        if (!["bacteria","archaea"].includes(domain) ||
            !this.lineage(node.taxonId).some(a=>a.rank==="domain" && normalize(a.name)===domain)) continue;
      }
      if (input.authority && !authorMatches(input.authority, node.authority)) continue;
      if (input.ancestors?.length) {
        const ids = new Set(this.lineage(node.taxonId).slice(0, -1).map(n => n.taxonId));
        if (input.ancestors.some(id => !ids.has(id))) continue;
      }
      candidates.set(node.taxonId, node);
      if (role !== "alternative" && node.state === "candidate") supported.add(node.taxonId);
      if (role === "scientific" && node.state === "candidate" && normalize(node.name) === name) {
        accepted.add(node.taxonId);
      }
    }
    const all = [...candidates.values()];
    if (all.length === 1 && supported.has(all[0].taxonId)) return { status: "unique", node: all[0] };
    // Retain all options for searches and explicit counterevidence. A synonym
    // of another species may also be a single supported current binomial.
    if (rank === "species" && accepted.size === 1 && all.filter(n => normalize(n.name) === name).length === 1) {
      return { status: "ambiguous", candidates: all, acceptedNameId: [...accepted][0] };
    }
    return all.length ? { status: "ambiguous", candidates: all } : { status: "unresolved" };
  }

  /** A separate association, never a source of taxon IDs, grades or observations. */
  topics(taxonId: string, identity: Form): string[] {
    return this.db.prepare("SELECT topic_id FROM topic_member WHERE taxon_id=? AND identity=? ORDER BY topic_id")
      .all(taxonId, identity).map(x => String(x.topic_id));
  }

  encounterPolicy(taxonId: string, identity: Form) {
    return this.db.prepare("SELECT basis, observation_unit AS observationUnit FROM encounter_policy " +
      "WHERE taxon_id=? AND identity=? ORDER BY observation_unit").all(taxonId,identity);
  }

  /** Diagnostic only. A missing grade is never interpreted as an obscure species. */
  inspectCard(taxonId: string, identity: Form) {
    const [row] = this.db.prepare(
      "SELECT f.identity, g.grade, g.reason FROM form f LEFT JOIN grade_candidate g " +
      "USING (taxon_id,identity) WHERE f.taxon_id=? AND f.identity=?",
    ).all(taxonId, identity);
    if (!row) return null;
    return { taxonId, identity, grade: row.grade === null ? null : String(row.grade),
      state: String(row.reason ?? "ungraded") };
  }
}
