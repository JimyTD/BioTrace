/** Offline adapter only. The caller owns the pinned catalogue and the original photo. */
import { evaluateEligibility } from "../identify/eligibility.js";
import { normalizeTaxonomy, type IdentifyResult } from "../identify/types.js";
import type { Catalogue, Form, Taxon } from "./catalogue.js";

type Names = {
  name_la?: string | null;
  name_zh?: string | null;
  la?: string | null;
  zh?: string | null;
  name?: string;
  scientific_name?: string;
  common_name_zh?: string;
  authority?: string;
};
type Alternative = string | (Names & { rank?: string });
export type OfflineObservation = Omit<IdentifyResult, "taxonomy"> & {
  taxonomy: Readonly<Record<string, string | Names | null>> | readonly (Names & { rank: string })[];
  authority?: string;
  alternatives?: readonly Alternative[];
};

type Source = Pick<Catalogue,
  "version" | "resolve" | "node" | "lineage" | "inspectCard" | "encounterPolicy" | "displayName">
  & Partial<Pick<Catalogue,"domesticTarget" | "formerParent">>;
export type ReviewOption = {
  number: number;
  name: string;
  displayName: string;
  rank: string;
  parents: { rank: string; name: string }[];
};
/** The photo can be captured in the closure. Only a one-based option number is accepted. */
export type ReviewChoice = number | "none" | "unsure" | null;
export type ReviewOptions = {
  choose: (options: readonly ReviewOption[], signal: AbortSignal) => ReviewChoice | Promise<ReviewChoice>;
  timeoutMs?: number;
};

// Only used to discard claims below the reliability ceiling. Never derive a path from this list.
const ranks = (
  "domain realm kingdom subkingdom phylum subphylum infraphylum parvphylum " +
  "megaclass gigaclass superclass class subclass infraclass subterclass superorder order " +
  "suborder infraorder parvorder nanorder section_zoology subsection_zoology " +
  "superfamily epifamily family subfamily supertribe tribe subtribe infratribe genus subgenus " +
  "section_botany subsection_botany series subseries species subspecies variety subvariety form subform"
).split(" ").map(r => r.replace("_", " "));
const aliases = new Map(Object.entries({
  界: "kingdom", 门: "phylum", 纲: "class", 目: "order", 亚目: "suborder", 总科: "superfamily",
  科: "family", 亚科: "subfamily", 族: "tribe", 亚族: "subtribe", 属: "genus", 亚属: "subgenus",
  种: "species", 亚种: "subspecies", 变种: "variety", 变型: "form",
  ssp: "subspecies", subsp: "subspecies", var: "variety", f: "form",
}));
function rankOf(raw: string) {
  const key = raw.trim().toLowerCase().replace(/[\s_.-]/g, "");
  return aliases.get(key) ?? ranks.find(r => r.replace(" ", "") === key) ?? "";
}
function names(value: Alternative) {
  if (typeof value === "string") return { la: value, zh: undefined, authority: undefined };
  return {
    la: value.name_la || value.la || value.scientific_name || value.name,
    zh: value.name_zh || value.zh || value.common_name_zh,
    authority: value.authority,
  };
}

// Keep the epithet. A binomial is never a substitute for an unrecognized trinomial.
function scientific(raw: string, rank: string, authority?: string) {
  let name = raw.normalize("NFKC").trim().replace(/\s+/g, " ");
  const marker = new Map([["subspecies", "subsp."], ["variety", "var."], ["form", "f."]]).get(rank);
  if (marker) {
    name = name.replace(/\b(?:ssp|subsp|subspecies)\.? /i, "subsp. ")
      .replace(/\b(?:var|variety)\.? /i, "var. ").replace(/\b(?:f|forma)\.? /i, "f. ");
    const bare = name.match(/^([A-Za-z-]+ [a-z-]+) ([a-z-]+)$/);
    if (bare) name = bare[1] + " " + marker + " " + bare[2];
  }
  // Only split recognizable author suffixes and require a catalogue author match.
  const split = name.match(/^(.+? [a-z-]+) (\(?[A-Z].*(?:\d{4}|\.|\)))$/);
  if (split && (!authority || authority === split[2])) {
    name = split[1];
    authority = split[2];
  }
  return { name, authority: authority?.trim() || undefined };
}

type ReviewLog = {
  calls: 0 | 1;
  elapsedMs: number;
  outcome: "skipped" | "selected" | "none" | "unsure" | "invalid" | "timeout" | "error";
};
async function reviewOnce(
  candidates: Taxon[], catalogue: Source, review: ReviewOptions, log: ReviewLog,
) {
  const shuffled = candidates.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const options = shuffled.map((node, i) => ({
    number: i + 1, name: node.name, rank: node.rank,
    displayName: catalogue.displayName(node.taxonId) || node.name,
    parents: catalogue.lineage(node.taxonId).slice(0, -1).map(({ rank, name }) => ({ rank, name })),
  }));
  const controller = new AbortController();
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  log.calls = 1;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("timeout"));
        controller.abort();
      }, review.timeoutMs ?? 15_000);
    });
    const choice = await Promise.race([review.choose(options, controller.signal), deadline]);
    if (choice === "none" || choice === "unsure" || choice === null) log.outcome = choice ?? "unsure";
    else if (Number.isInteger(choice) && choice >= 1 && choice <= shuffled.length) {
      log.outcome = "selected";
      return shuffled[choice - 1];
    } else log.outcome = "invalid";
  } catch {
    log.outcome = controller.signal.aborted ? "timeout" : "error";
  } finally {
    clearTimeout(timer);
    log.elapsedMs = Date.now() - start;
  }
}

/** Resolve one observation, with no writes, remote lookup, rarity inference or retries. */
export async function resolveIdentification(
  catalogue: Source, original: OfflineObservation, review?: ReviewOptions,
) {
  const log: ReviewLog = { calls: 0, elapsedMs: 0, outcome: "skipped" };
  const evidence: { rank: string; name: string; ids: string[] }[] = [];
  const audit = { original, version: catalogue.version, evidence, review: log };
  function retain(reason: "ineligible" | "rank" | "unresolved" | "conflict" | "identity") {
    return { ...audit, status: "observation" as const, reason, taxonId: null, speciesId: null,
      rank: null, identity: null, card: null };
  }
  const chain: [string, ReturnType<typeof names>][] = [];
  for (const [key, row] of Object.entries(original.taxonomy)) {
    if (!row) continue;
    const level = typeof row === "object" && "rank" in row ? row.rank : key;
    if (typeof level === "string") chain.push([rankOf(level), names(row)]);
  }
  const taxonomy = normalizeTaxonomy(Object.fromEntries(chain));
  const gate = evaluateEligibility({ ...original, taxonomy });
  if (!gate.ok || "keepsake" in gate || "soft" in gate) return retain("ineligible");
  const kingdom = taxonomy.kingdom.name_la?.trim();
  if (!kingdom) return retain("ineligible");
  const rank = rankOf(original.finest_reliable_rank);
  const ceiling = ranks.indexOf(rank);
  const floor = ranks.indexOf("superfamily");
  if (ceiling < floor) return retain("rank");

  const ancestors: string[] = [];
  const uncertainParents: Set<string>[] = [];
  // A synonym can preserve a former genus. Match all independent scientific
  // claims before weighing translations or obsolete intermediate ranks.
  const mainClaims = [names(original), ...chain.filter(([r]) => r === rank).map(([, value]) => value)];
  const exact = new Set<string>();
  const spellings = new Set<string>();
  let ambiguous = false;
  for (const claim of mainClaims) {
    if (!claim.la || !/^[A-Za-z]/.test(claim.la.trim())) continue;
    const q = scientific(claim.la,rank,claim.authority);
    const hit = catalogue.resolve({...q,rank,kingdom});
    if (hit.status === "unique") {
      exact.add(hit.node.taxonId);
      spellings.add(q.name.toLowerCase());
    } else if (hit.status === "ambiguous") ambiguous = true;
  }
  const single = !ambiguous && exact.size === 1 ? [...exact][0] : null;
  const trusted = rank === "species" ? single : null;
  const currentPath = trusted ? catalogue.lineage(trusted) : [];
  const genus = currentPath.find(x=>x.rank==="genus")?.name.toLowerCase();
  const validGenera = new Set([...spellings].filter(s=>s.includes(" ")).map(s=>s.split(" ")[0]));
  if (genus) validGenera.add(genus);
  const suppliedGenera = chain.filter(([r,v])=>r==="genus" && !!v.la);
  const confirmsGenus = !!genus && suppliedGenera.length>0 &&
    suppliedGenera.every(([,v])=>validGenera.has(v.la!.trim().toLowerCase()));
  const family = currentPath.find(x=>x.rank==="family")?.name.toLowerCase();
  const suppliedFamilies = chain.filter(([r,v])=>r==="family" && !!v.la);
  const confirmsFamily = !!family && suppliedFamilies.length>0 &&
    suppliedFamilies.every(([,v])=>v.la!.trim().toLowerCase()===family);
  type Match = { nodes: Taxon[]; certain: boolean; conflict?: boolean };
  function match(level: string, claims: ReturnType<typeof names>[]): Match {
    const hits: Taxon[][] = [];
    const unique = new Set<string>();
    // Preserve collisions among scientific names. A vernacular name may
    // disambiguate them but cannot veto a unique, supported Latin name.
    const latin = claims.flatMap(({la,authority})=>la ? [scientific(la,level,authority)] : []);
    const translated = claims.flatMap(({zh})=>zh ? [{name:zh}] : []);
    const lookup = (query: { name: string; authority?: string }) => ({
      query, result: catalogue.resolve({ ...query, rank: level, kingdom, ancestors }),
    });
    const matches = latin.map(lookup);
    if (!matches.some(m => m.result.status === "unique")) matches.push(...translated.map(lookup));
    for (const { query, result } of matches) {
        if (result.status === "unresolved") {
          // An absent translation is harmless. A known name pointing outside the
          // supplied chain (or contradicting its author) is positive counterevidence.
          const loose = catalogue.resolve({ name: query.name, rank: level });
          if (loose.status !== "unresolved") {
            const rejected = loose.status === "unique" ? [loose.node] : loose.candidates;
            evidence.push({ rank: level, name: query.name, ids: rejected.map(n => n.taxonId) });
            return { nodes: [], certain: false, conflict: true };
          }
          continue;
        }
        const nodes = result.status === "unique" ? [result.node] : result.candidates;
        if (result.status === "unique") unique.add(result.node.taxonId);
        evidence.push({ rank: level, name: query.name, ids: nodes.map(n => n.taxonId) });
        hits.push(nodes);
    }
    if (!hits.length) return { nodes: [], certain: false };
    const common = hits[0].filter(n => hits.every(group => group.some(m => m.taxonId === n.taxonId)));
    const pool = common.length ? common : hits.flat();
    const nodes = [...new Map(pool.filter(n => n.state === "candidate").map(n => [n.taxonId, n])).values()];
    if (uncertainParents.length && nodes.some(n => {
      const path = catalogue.lineage(n.taxonId).slice(0, -1);
      return !uncertainParents.every(ids => path.some(p => ids.has(p.taxonId)));
    })) return { nodes: [], certain: false, conflict: true };
    if (level === "species" && common.length > 1 && nodes.length > 1 && latin.length) {
      const current = new Set(matches.slice(0,latin.length).map(({result}) =>
        result.status === "ambiguous" ? result.acceptedNameId : undefined));
      const preferred = nodes.find(n => current.has(n.taxonId));
      if (current.size === 1 && preferred) return {nodes:[preferred],certain:true};
    }
    return { nodes, certain: common.length === 1 && unique.has(common[0].taxonId) };
  }

  let fallback: Taxon | undefined;
  for (const level of ranks.slice(0, ceiling)) {
    const claims = chain.filter(([r]) => r === level).map(([, value]) => value).filter(value => {
      if (single && rank === "genus" && level === "family" && value.la &&
          catalogue.formerParent?.(single, level, value.la)) {
        evidence.push({rank: level, name: value.la, ids: []});
        return false;
      }
      return true;
    });
    if (!claims.length) continue;
    if (confirmsGenus && level==="genus") {
      // Use the resolved genus of the accepted species even if the specific
      // name was supplied in an older genus. Never use this for an unknown name.
      const accepted = currentPath.find(n=>n.rank==="genus")!;
      if (ancestors.some(id=>!currentPath.some(n=>n.taxonId===id))) return retain("conflict");
      ancestors.push(accepted.taxonId);
      evidence.push({rank:level,name:accepted.name,ids:[accepted.taxonId]});
      fallback=accepted;
      continue;
    }
    if (confirmsGenus && ((ranks.indexOf(level)>=floor && ranks.indexOf(level)<ranks.indexOf("genus")) ||
        (confirmsFamily && ranks.indexOf(level)>=ranks.indexOf("order") && ranks.indexOf(level)<floor))) {
      const actual = currentPath.find(x=>x.rank===level);
      if (!actual || claims.some(v=>v.la && v.la.trim().toLowerCase()!==actual.name.toLowerCase())) {
        for (const v of claims) evidence.push({rank:level,name:v.la || v.zh || "",ids:[]});
        continue;
      }
    }
    const parent = match(level, claims);
    if (parent.conflict) return retain("conflict");
    if (!parent.certain) {
      if (parent.nodes.length) uncertainParents.push(new Set(parent.nodes.map(n => n.taxonId)));
      continue;
    }
    const node = parent.nodes[0];
    ancestors.push(node.taxonId);
    if (ranks.indexOf(level) >= floor) fallback = node;
  }
  const main = match(rank, mainClaims);
  if (main.conflict) return retain("conflict");
  const pool = new Map(main.nodes.map(n => [n.taxonId, n]));
  const alternatives = original.alternatives?.slice(0, 3) ?? [];
  for (const other of alternatives) {
    if (typeof other !== "string" && other.rank && rankOf(other.rank) !== rank) continue;
    for (const node of match(rank, [names(other)]).nodes) pool.set(node.taxonId, node);
  }
  const candidates = [...pool.values()];
  let selected = main.certain && candidates.length === 1 ? main.nodes[0] : undefined;
  let method: "direct" | "ancestor" | "review" = selected ? "direct" : "ancestor";
  if (candidates.length > 1 && candidates.length <= 5 && review) {
    selected = await reviewOnce(candidates, catalogue, review, log);
    if (selected) method = "review";
  } else if (selected && review) {
    // A finer choice requires explicit competing suggestions below a confirmed
    // node. Never enumerate its children or infer the only known descendant.
    const finer = new Map<string, Taxon>();
    ancestors.push(selected.taxonId);
    for (const other of alternatives) {
      if (typeof other === "string" || !other.rank) continue;
      const level = rankOf(other.rank);
      if (ranks.indexOf(level) <= ceiling) continue;
      for (const node of match(level, [names(other)]).nodes) finer.set(node.taxonId, node);
    }
    const options = [...finer.values()];
    if (options.length >= 2 && options.length <= 5 && options.every(n => n.rank === options[0].rank)) {
      const refined = await reviewOnce(options, catalogue, review, log);
      if (refined) {
        selected = refined;
        method = "review";
      }
    }
  }
  if (!selected && candidates.length > 1 && log.outcome !== "none") {
    const paths = candidates.map(n => catalogue.lineage(n.taxonId).slice(0, -1));
    fallback = paths[0].reverse().find(n => n.state === "candidate" && ranks.indexOf(n.rank) >= floor &&
      ranks.indexOf(n.rank) < ceiling && paths.every(path => path.some(p => p.taxonId === n.taxonId)));
  }
  const target = selected ?? fallback;
  if (!target) return retain(candidates.length > 1 ? "conflict" : "unresolved");
  const hintName = scientific(original.scientific_name || "", rank).name;
  const useLatin = selected && trusted === selected.taxonId && spellings.has(hintName.toLowerCase());
  const useCommon = !hintName && exact.size === 0 && !ambiguous && method === "direct";
  const hint = selected && selected.rank === "species" && selected.kingdom === "Animalia" && (useLatin || useCommon)
    ? catalogue.domesticTarget?.(hintName, original.common_name_zh || "", selected.taxonId) : null;
  const node = catalogue.node(hint || target.taxonId);
  if (!node || node.state !== "candidate" || node.rank !== target.rank) return retain("unresolved");
  const lineage = catalogue.lineage(node.taxonId);
  if (lineage.at(-1)?.taxonId !== node.taxonId ||
      ancestors.some(id => !lineage.some(n => n.taxonId === id)) ||
      lineage.some(n => n.rank === "genus" && n.name.toLowerCase() === "homo")) return retain("conflict");
  const speciesId = lineage.find(n => n.rank === "species")?.taxonId ?? null;
  if (node.speciesId !== speciesId || (!speciesId && ranks.indexOf(node.rank) >= ranks.indexOf("species"))) {
    return retain("conflict");
  }

  // A dedicated domestic node may have only D. Never use grade availability to switch forms.
  const animal = node.kingdom === "Animalia";
  const preferred: Form = animal && (hint || original.domesticated === true) ? "D" : "O";
  const card = catalogue.inspectCard(node.taxonId, preferred) ??
    (animal ? catalogue.inspectCard(node.taxonId, preferred === "O" ? "D" : "O") : null);
  if (!card) return retain("identity");
  const identity = card.identity;
  return {
    ...audit, status: "resolved" as const, method,
    taxonId: node.taxonId, rank: node.rank, speciesId, identity, lineage, card,
    name: node.name, displayName: catalogue.displayName(node.taxonId, identity) || node.name,
    encounterPolicy: catalogue.encounterPolicy(node.taxonId, identity),
  };
}
