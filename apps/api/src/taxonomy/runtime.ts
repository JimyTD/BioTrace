import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Catalogue, type Form } from "./catalogue.js";
import { catalogueMode } from "./mode.js";

function sha256(path: string) {
  const fd = openSync(path, "r");
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (let n; (n = readSync(fd, chunk)) > 0;) hash.update(chunk.subarray(0, n));
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

function sidecar(path: string) {
  return JSON.parse(readFileSync(join(dirname(path), "report.json"), "utf8").replace(/^\uFEFF/, ""));
}

export type CatalogueHandle = {
  catalogue: Catalogue;
  gradeVersion: string;
  close(): void;
};

/** The two files are read-only, pinned to each other and checked once at startup.
 * No candidate from an earlier import is used to fill an absent score. */
function openPair(catalogueFile: string, scoreFile: string, preview: boolean): CatalogueHandle {
  if (preview && process.env.NODE_ENV === "production") throw new Error("Preview catalogue is local only");
  const base = sidecar(catalogueFile);
  const run = sidecar(scoreFile);
  const publication = preview ? "draft" : "released";
  const status = preview ? "draft-only" : "released";
  if (base.publication !== publication || run.status !== status || !run.grade_version ||
      run.version !== base.snapshot || base.sha256?.["catalogue.sqlite"] !== run.catalogue_sha256 ||
      run.hashes?.["scores.sqlite"] !== sha256(scoreFile) || run.catalogue_sha256 !== sha256(catalogueFile)) {
    throw new Error("Catalogue and score snapshot mismatch");
  }
  const db = new DatabaseSync(catalogueFile, { readOnly: true });
  let scores: DatabaseSync | undefined;
  try {
    scores = new DatabaseSync(scoreFile, { readOnly: true });
    const info = new Map(scores.prepare("SELECT name,value FROM metadata").all().map(r => [r.name, r.value]));
    if (info.get("catalogue_sha256") !== run.catalogue_sha256 || info.get("version") !== run.version ||
        info.get("status") !== status || info.get("grade_version") !== run.grade_version ||
        info.get("input_sha256") !== run.input_sha256 ||
        scores.prepare("SELECT count(*) AS n FROM score").get()?.n !== run.now) {
      throw new Error("Invalid score metadata");
    }
    const query = scores.prepare("SELECT grade,method FROM score WHERE taxon_id=? AND identity=?");
    const form = db.prepare("SELECT 1 FROM form WHERE taxon_id=? AND identity=?");
    if (!preview && (base.runtime !== "fixed-only" ||
        db.prepare("SELECT value FROM snapshot WHERE name='runtime'").get()?.value !== "fixed-only" ||
        db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('grade_candidate','grade_import','grade_order')").get())) {
      throw new Error("Expected a serving catalogue without embedded grade drafts");
    }
    class PinnedCatalogue extends Catalogue {
      override inspectCard(id: string, identity: Form) {
        if (!form.get(id,identity)) return null;
        const row = query.get(id,identity);
        if (!row) return { taxonId:id, identity, grade:null, state:"ungraded" };
        if (!["N","R","SR","SSR","UR","LR","XR"].includes(String(row.grade))) {
          throw new Error("Invalid fixed grade");
        }
        return { taxonId:id, identity, grade:String(row.grade), state:String(row.method) };
      }
    }
    const catalogue = new PinnedCatalogue(db, { preview });
    if (catalogue.version !== run.version || catalogue.publication !== publication) throw new Error("Unpinned catalogue");
    if (!preview) {
      const required = ["china-scope","region-coverage","prior-disposition","unconfirmed-links",
        "taxonomy-paths","form-coverage","fixed-integrity","grade-paths","obscure-anchors","archive-consistency"];
      const checks = new Map(db.prepare("SELECT check_name,blockers FROM gate").all().map(r=>[r.check_name,r.blockers]));
      const audit = db.prepare("SELECT value FROM snapshot WHERE name='release_audit'").get()?.value;
      if (typeof audit !== "string" || !/^[a-f0-9]{64}$/.test(audit) ||
          audit !== base.release_audit || audit !== run.input_sha256 ||
          required.some(name => checks.get(name) !== 0)) {
        throw new Error("Incomplete or inconsistent publication checks");
      }
    }
    let closed = false;
    return { catalogue, gradeVersion: run.grade_version, close() {
      if (!closed) { closed = true; scores?.close(); db.close(); }
    } };
  } catch (error) {
    scores?.close();
    db.close();
    throw error;
  }
}

export function openPreviewCatalogue(catalogueFile: string, scoreFile: string) {
  return openPair(catalogueFile,scoreFile,true);
}

let pinned: CatalogueHandle | undefined;
export function currentCatalogue(): CatalogueHandle {
  const preview = catalogueMode() === "preview";
  if (pinned) {
    if (preview !== (pinned.catalogue.publication === "draft")) throw new Error("Restart after mode change");
    return pinned;
  }
  const path = process.env.BIOTRACE_CATALOGUE_PATH;
  const scores = process.env.BIOTRACE_SCORES_PATH;
  if (!path || !scores) throw new Error("Both BioTrace snapshot paths are required");
  return pinned = openPair(resolve(path),resolve(scores),preview);
}
export function closeCatalogue() {
  pinned?.close();
  pinned = undefined;
}
