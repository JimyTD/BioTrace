import { randomBytes } from "node:crypto";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { env } from "../env.js";
import { bindingDDL } from "../taxonomy/binding.js";
import * as schema from "./schema.js";

const client = createClient({ url: env.databaseUrl });

export const db = drizzle(client, { schema });

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function genInviteCode(len = 8): string {
  const bytes = randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) {
    out += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length]!;
  }
  return out;
}

async function ensureColumn(table: string, name: string, ddl: string) {
  const cols = await client.execute(`PRAGMA table_info(${table})`);
  const names = new Set(cols.rows.map((r) => String(r.name)));
  if (!names.has(name)) {
    await client.execute(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

/** Reject the old database before running any startup DDL. Conversion is offline only. */
export async function checkCatalogueBinding(version: string, gradeVersion: string) {
  const names = new Set((await client.execute("SELECT name FROM sqlite_master WHERE type='table'"))
    .rows.map(row => row.name));
  if (names.has("users") && Number((await client.execute("PRAGMA user_version")).rows[0]?.user_version) < 4) {
    throw new Error("Legacy account database requires separate migration");
  }
  if (names.has("rarity_cache")) throw new Error("Old scoring data requires offline conversion");
  if (names.has("catalogue_binding")) {
    const { rows } = await client.execute("SELECT version,grade_version FROM catalogue_binding");
    if (rows.length) {
      if (rows.length !== 1 || rows[0].version !== version || rows[0].grade_version !== gradeVersion) {
        throw new Error("Application and fixed grade snapshots differ");
      }
      return;
    }
  }
  for (const name of ["observations","collection_entries","pet_collection_entries","shared_collection_credits"]) {
    if (names.has(name) && (await client.execute("SELECT 1 FROM " + name + " LIMIT 1")).rows.length) {
      throw new Error("Unconverted collection database");
    }
  }
}

export async function migrate(binding?: { version: string; gradeVersion: string }) {
  if (binding) await checkCatalogueBinding(binding.version, binding.gradeVersion);
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      invite_code TEXT UNIQUE,
      allow_join INTEGER
    );
    CREATE TABLE IF NOT EXISTS trip_members (
      trip_id TEXT NOT NULL REFERENCES trips(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (trip_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS observations (
      id TEXT PRIMARY KEY NOT NULL,
      trip_id TEXT NOT NULL REFERENCES trips(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL,
      description TEXT,
      captured_at INTEGER,
      lat REAL,
      lng REAL,
      display_path TEXT NOT NULL,
      common_name TEXT,
      scientific_name TEXT,
      finest_reliable_rank TEXT,
      confidence REAL,
      taxonomy_json TEXT,
      blurb TEXT,
      habitat_zh TEXT,
      habit_zh TEXT,
      phenology_zh TEXT,
      notes TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collection_entries (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      taxon_key TEXT NOT NULL,
      common_name TEXT,
      scientific_name TEXT,
      rarity TEXT NOT NULL,
      cover_observation_id TEXT,
      first_collected_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trips_user ON trips(user_id);
    CREATE INDEX IF NOT EXISTS idx_obs_trip ON observations(trip_id);
    CREATE INDEX IF NOT EXISTS idx_obs_user ON observations(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS collection_user_taxon ON collection_entries(user_id, taxon_key);
    CREATE TABLE IF NOT EXISTS pet_collection_entries (
      id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      taxon_key TEXT NOT NULL,
      common_name TEXT,
      scientific_name TEXT,
      rarity TEXT NOT NULL DEFAULT 'N',
      cover_observation_id TEXT,
      lit_breed_ids_json TEXT NOT NULL,
      lit_free_breeds_json TEXT NOT NULL,
      unregistered_lit INTEGER NOT NULL,
      first_collected_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS pet_collection_user_taxon
      ON pet_collection_entries(user_id, taxon_key);
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_password_reset_email ON password_reset_tokens(email);
    CREATE TABLE IF NOT EXISTS identify_daily_usage (
      user_id TEXT NOT NULL REFERENCES users(id),
      day TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (user_id, day)
    );
  `);

  await client.executeMultiple(bindingDDL);
  if (binding) {
    await client.execute({ sql: "INSERT OR IGNORE INTO catalogue_binding VALUES(1,?,?)",
      args: [binding.version, binding.gradeVersion] });
    await checkCatalogueBinding(binding.version, binding.gradeVersion);
  }

  await ensureColumn("observations", "blurb", "blurb TEXT");
  await ensureColumn("observations", "habitat_zh", "habitat_zh TEXT");
  await ensureColumn("observations", "habit_zh", "habit_zh TEXT");
  await ensureColumn("observations", "phenology_zh", "phenology_zh TEXT");
  await ensureColumn("observations", "settle_tier", "settle_tier TEXT");
  await ensureColumn("observations", "rarity", "rarity TEXT");
  await ensureColumn("observations", "country_code", "country_code TEXT");
  await ensureColumn("observations", "country_source", "country_source TEXT");
  await ensureColumn("observations", "location_precise", "location_precise INTEGER");
  await ensureColumn("observations", "alert_introduced", "alert_introduced INTEGER");
  await ensureColumn("observations", "taxon_key", "taxon_key TEXT");
  await ensureColumn("observations", "accepted_taxonomy_json", "accepted_taxonomy_json TEXT");
  await ensureColumn("observations", "identify_provider", "identify_provider TEXT");
  await ensureColumn("observations", "identify_model", "identify_model TEXT");
  /* 2026-09-11 加：模型原始判断留底。删掉器物词翻盘后代码不再改模型结论，
     模型说了什么必须能查，否则误判无从复盘。纯日志性质，不参与业务。 */
  await ensureColumn(
    "observations",
    "identify_subject_kind",
    "identify_subject_kind TEXT",
  );
  await ensureColumn("observations", "identify_reason", "identify_reason TEXT");
  await ensureColumn(
    "observations",
    "domesticated",
    "domesticated INTEGER NOT NULL DEFAULT 0",
  );
  await ensureColumn("observations", "breed_zh", "breed_zh TEXT");
  await ensureColumn("observations", "dom_evidence_zh", "dom_evidence_zh TEXT");
  await ensureColumn("observations", "settled_at", "settled_at INTEGER");
  await ensureColumn("observations", "content_hash", "content_hash TEXT");
  await ensureColumn("observations", "original_path", "original_path TEXT");
  await ensureColumn("observations", "location_label", "location_label TEXT");
  await ensureColumn(
    "pet_collection_entries",
    "rarity",
    "rarity TEXT NOT NULL DEFAULT 'N'",
  );
  await ensureColumn(
    "pet_collection_entries",
    "lit_free_breeds_json",
    "lit_free_breeds_json TEXT NOT NULL DEFAULT '[]'",
  );

  await ensureColumn("trips", "meta_manual_enabled", "meta_manual_enabled INTEGER");
  await ensureColumn("trips", "manual_date_text", "manual_date_text TEXT");
  await ensureColumn("trips", "manual_place_text", "manual_place_text TEXT");
  await ensureColumn("trips", "invite_code", "invite_code TEXT");
  await ensureColumn("trips", "allow_join", "allow_join INTEGER");

  await client.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS trips_invite_code_uq ON trips(invite_code)
  `);
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS trip_members (
      trip_id TEXT NOT NULL REFERENCES trips(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (trip_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS shared_collection_credits (
      user_id TEXT NOT NULL REFERENCES users(id),
      trip_id TEXT NOT NULL REFERENCES trips(id),
      observation_id TEXT NOT NULL REFERENCES observations(id),
      taxon_key TEXT NOT NULL,
      PRIMARY KEY (user_id, observation_id)
    );
    CREATE INDEX IF NOT EXISTS idx_shared_credits_trip_user
      ON shared_collection_credits(trip_id, user_id);
  `);

  // Backfill: every legacy trip owner becomes a member; ensure invite code exists.
  await client.execute(`
    INSERT OR IGNORE INTO trip_members (trip_id, user_id, joined_at)
    SELECT id, user_id, created_at FROM trips
  `);
  const tripsMissingCode = await client.execute(
    `SELECT id FROM trips WHERE invite_code IS NULL OR invite_code = ''`,
  );
  for (const row of tripsMissingCode.rows) {
    const id = String(row.id);
    let code = "";
    for (let attempt = 0; attempt < 8; attempt++) {
      code = genInviteCode();
      try {
        await client.execute({
          sql: `UPDATE trips SET invite_code = ?, allow_join = COALESCE(allow_join, 0) WHERE id = ?`,
          args: [code, id],
        });
        break;
      } catch {
        /* unique collision — retry */
      }
    }
  }

  // SQLite UNIQUE 允许多个 NULL；精确去重只约束已写入 hash 的行。
  await client.execute(`
    CREATE UNIQUE INDEX IF NOT EXISTS observations_user_content_hash
    ON observations(user_id, content_hash)
  `);

  // Android Photo Picker 涂零 GPS：历史脏数据清成无定位，引导补标。
  await client.execute(`
    UPDATE observations
    SET lat = NULL,
        lng = NULL,
        location_precise = 0,
        location_label = NULL
    WHERE lat IS NOT NULL AND lng IS NOT NULL
      AND ABS(lat) < 0.00001 AND ABS(lng) < 0.00001
  `);


  const ver = await client.execute(`PRAGMA user_version`);
  const userVersion = Number(ver.rows[0]?.user_version ?? 0);

  // Only initialize the schema version of a fresh account database. A legacy
  // database must never be reset by a scoring migration or an application reboot.
  if (userVersion < 4) {
    if ((await client.execute("SELECT 1 FROM users LIMIT 1")).rows.length) {
      throw new Error("Legacy accounts require separate migration");
    }
    await client.execute("PRAGMA user_version = 4");
  }

  await ensureColumn("users", "display_name", "display_name TEXT");
  await ensureColumn("users", "identify_use_own_key", "identify_use_own_key INTEGER");
  await ensureColumn("users", "identify_user_key_enc", "identify_user_key_enc TEXT");
  await ensureColumn("users", "identify_user_key_hint", "identify_user_key_hint TEXT");
  await ensureColumn("users", "identify_user_base_url", "identify_user_base_url TEXT");
  await ensureColumn("users", "identify_user_model", "identify_user_model TEXT");
  await ensureColumn("users", "theme", "theme TEXT");
  // 已有账号从未存过皮肤：写成清透。否则本机还停在日光图版的人登录后对不上新默认。
  await client.execute(`UPDATE users SET theme = 'clear' WHERE theme IS NULL`);

  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id TEXT PRIMARY KEY NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id TEXT PRIMARY KEY NOT NULL,
      admin_id TEXT NOT NULL,
      admin_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      summary TEXT,
      ok INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log(created_at);
    CREATE TABLE IF NOT EXISTS identify_provider_daily (
      provider TEXT NOT NULL,
      day TEXT NOT NULL,
      success INTEGER NOT NULL,
      fail INTEGER NOT NULL,
      exhausted_at INTEGER,
      success_at_exhaust INTEGER,
      PRIMARY KEY (provider, day)
    );
  `);

  await ensureColumn("identify_provider_daily", "exhausted_at", "exhausted_at INTEGER");
  await ensureColumn("identify_provider_daily", "success_at_exhaust", "success_at_exhaust INTEGER");

  await client.execute(`
    INSERT OR IGNORE INTO identify_provider_daily (provider, day, success, fail)
    SELECT identify_provider,
           strftime('%Y-%m-%d', created_at / 1000, 'unixepoch'),
           COUNT(*),
           0
    FROM observations
    WHERE identify_provider IN ('gemini', 'zhipu', 'tokenhub')
    GROUP BY identify_provider, strftime('%Y-%m-%d', created_at / 1000, 'unixepoch')
  `);
}
