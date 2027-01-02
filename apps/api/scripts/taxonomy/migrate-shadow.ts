/**
 * Node 24, from apps/api (no app config, server, uploads or provider).
 * node --import tsx scripts/taxonomy/migrate-shadow.ts --local-preview --copy <absolute *.copy.sqlite> --out <absolute new.json>
 * Both files live under the local OS temp directory. Supply a closed standalone
 * backup, including all committed transactions. Never copy a live WAL database.
 * The private report references the unmodified archive by hash + observation ID.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { buildAudit, parseFormReview } from "./migration-replay.js";

import { localPath, digest } from "./closed-copy.js";

async function main() {
  const { values } = parseArgs({ options: {
    "local-preview": { type: "boolean" }, copy: { type: "string" }, out: { type: "string" }, review: { type: "string" },
  } });
  if (!values["local-preview"] || !values.copy || !values.out || process.env.NODE_ENV === "production") {
    throw new Error("Requires local --local-preview --copy <backup.copy.sqlite> --out <new.json>");
  }
  const copy = localPath(values.copy, true);
  const out = localPath(values.out, false);
  const sourceSha256 = await digest(copy);
  const review = values.review === undefined ? null : readFileSync(localPath(values.review, "review"));
  const forms = review ? parseFormReview(JSON.parse(review.toString("utf8")), sourceSha256) : undefined;
  const reviewSha256 = review ? createHash("sha256").update(review).digest("hex") : undefined;
  // immutable prevents SQLite itself creating -shm/-wal beside a read-only WAL snapshot.
  const db = new DatabaseSync(pathToFileURL(copy).href + "?mode=ro&immutable=1", { readOnly: true });
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY");
    const { openPreviewCatalogue } = await import("../../src/taxonomy/runtime.js");
    const snapshot=process.env.BIOTRACE_CATALOGUE_PATH;
    const scores=process.env.BIOTRACE_SCORES_PATH;
    if (!!snapshot !== !!scores) throw new Error("Choose both a catalogue and a score snapshot");
    const preview = openPreviewCatalogue(
      snapshot || fileURLToPath(new URL("../out/taxonomy-v3-cn/catalogue.sqlite", import.meta.url)),
      scores || fileURLToPath(new URL("../out/taxonomy-grades-cn-r1/run-6/scores.sqlite", import.meta.url)),
    );
    try {
      const audit = await buildAudit(db, preview.catalogue, preview.gradeVersion, forms);
      if (await digest(localPath(values.copy, true)) !== sourceSha256) throw new Error("Copy changed during replay");
      writeFileSync(out, JSON.stringify({ sourceSha256, reviewSha256, ...audit }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      console.log(JSON.stringify(audit.summary));
    } finally {
      preview.close();
    }
  } finally {
    db.close();
  }
}

main().catch(error => {
  console.error("Migration rehearsal failed:", error.message);
  process.exitCode = 1;
});
