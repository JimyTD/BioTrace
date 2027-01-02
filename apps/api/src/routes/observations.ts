import { join } from "node:path";
import { Hono } from "hono";
import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { z } from "zod";
import { t } from "@biotrace/messages";
import { requireUser, type Variables } from "../auth.js";
import { db } from "../db/index.js";
import { observations, type Observation } from "../db/schema.js";
import { apiError } from "../errors.js";
import { env } from "../env.js";
import { enqueueIdentify } from "../jobs/identify.js";
import { getIdentifyQuota, isPlatformIdentifyQuotaExhausted } from "../services/identify-quota.js";
import { usesOwnIdentifyKey } from "../services/user-identify.js";
import { hasCardIdentity, repairCollectionAfterObservationDeleted } from "../services/collection.js";
import {
  grantSharedProgressToAllMembers,
  revokeCreditsForObservation,
} from "../services/shared-progress.js";
import { isTripMember, listTripsForUser, uploaderNamesForObservations } from "../services/trip-share.js";
import { removeObservationFiles } from "../services/observationFiles.js";
import { serializeObservation } from "../serialize.js";
import { validCoords } from "../settle/geo/coords.js";
import { resolveIntroducedAlert } from "../introduced/index.js";
import { geoSettleFields } from "../settle/country.js";
import { matchNamesForObservation } from "../settle/rules.js";
import { collectionScientificName, parseCatalogTaxon, parseTaxonomy } from "../settle/taxon.js";
export const observationRoutes = new Hono<{ Variables: Variables }>();

observationRoutes.use("*", requireUser);

async function serializeObs(row: Observation, opts?: { redactPending?: boolean }) {
  const names = await uploaderNamesForObservations([row]);
  return serializeObservation(row, { ...opts, uploaderName: names.get(row.id) ?? null });
}

async function loadAccessibleObservation(
  obsId: string,
  userId: string,
): Promise<Observation | null> {
  const row = await db.query.observations.findFirst({
    where: eq(observations.id, obsId),
  });
  if (!row) return null;
  if (row.userId === userId) return row;
  if (await isTripMember(row.tripId, userId)) return row;
  return null;
}

observationRoutes.get("/", async (c) => {
  const user = c.get("user");
  const mappedOnly = c.req.query("mapped") === "1";
  const memberTrips = await listTripsForUser(user.id);
  const tripIds = memberTrips.map((t) => t.id);

  const scope =
    tripIds.length > 0
      ? or(eq(observations.userId, user.id), inArray(observations.tripId, tripIds))
      : eq(observations.userId, user.id);

  /* 地图只画「相遇」档（2026-09-08 拍板）：未相遇（软档）与留影档坐标照存，
     但不产生地图点，否则地图会从「生物分布图」变成「我去过的地方」。 */
  const rows = await db.query.observations.findMany({
    where: mappedOnly
      ? and(
          scope,
          inArray(observations.status, ["pending_settle", "settled"]),
          isNotNull(observations.lat),
          isNotNull(observations.lng),
          isNotNull(observations.taxonKey),
          isNotNull(observations.rarity),
          isNull(observations.error),
        )
      : scope,
    orderBy: [desc(observations.createdAt)],
  });
  const visible = mappedOnly ? rows.filter(hasCardIdentity) : rows;
  const names = await uploaderNamesForObservations(visible);
  return c.json({
    observations: visible.map((r) =>
      serializeObservation(r, { redactPending: true, uploaderName: names.get(r.id) ?? null }),
    ),
  });
});

observationRoutes.get("/:id", async (c) => {
  const user = c.get("user");
  const row = await loadAccessibleObservation(c.req.param("id"), user.id);
  if (!row) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }
  const forSettle = c.req.query("forSettle") === "1";
  const redactPending = !(forSettle && row.status === "pending_settle");
  const names = await uploaderNamesForObservations([row]);
  return c.json({
    observation: serializeObservation(row, {
      redactPending,
      uploaderName: names.get(row.id) ?? null,
    }),
  });
});

observationRoutes.patch("/:id/location", async (c) => {
  const user = c.get("user");
  const row = await db.query.observations.findFirst({
    where: and(eq(observations.id, c.req.param("id")), eq(observations.userId, user.id)),
  });
  if (!row) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  const parsed = z
    .object({
      lat: z.number().finite().gte(-90).lte(90),
      lng: z.number().finite().gte(-180).lte(180),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return c.json({ error: t("detail.locationInvalid"), code: "location_invalid" }, 400);
  }

  const coords = validCoords(parsed.data.lat, parsed.data.lng);
  if (!coords) {
    return c.json({ error: t("detail.locationInvalid"), code: "location_invalid" }, 400);
  }
  const { lat, lng } = coords;
  // 补标只影响地理和当地引入提示。保留已判档位、分类键、相遇资格与共享收录。
  const geo = await geoSettleFields(lat, lng);
  const selected = parseCatalogTaxon(row.acceptedTaxonomyJson);
  const bt = selected?.taxonId === row.taxonKey ? selected : null;
  const alertIntroduced =
    row.taxonKey && (row.status === "pending_settle" || row.status === "settled")
      ? resolveIntroducedAlert({
          countryCode: geo.countryCode,
          finestReliableRank: bt?.speciesId ? "species" : bt?.rank ?? row.finestReliableRank,
          scientificName: bt?.name ?? row.scientificName,
          taxonKey: collectionScientificName(row),
          matchNames: [
            ...(bt?.lineage.map(node => node.name) ?? []),
            ...matchNamesForObservation(row.scientificName, parseTaxonomy(row.taxonomyJson)),
          ],
        }).alert
      : undefined;
  await db
    .update(observations)
    .set({ lat, lng, ...geo, alertIntroduced, updatedAt: new Date() })
    .where(eq(observations.id, row.id));

  const updated = await db.query.observations.findFirst({
    where: eq(observations.id, row.id),
  });
  if (!updated) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  return c.json({
    observation: await serializeObs(updated, { redactPending: true }),
  });
});

observationRoutes.post("/:id/settle", async (c) => {
  const user = c.get("user");
  const row = await loadAccessibleObservation(c.req.param("id"), user.id);
  if (!row) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }
  if (row.status !== "pending_settle" || !hasCardIdentity(row) || !row.rarity || row.error || row.settleTier === "none") {
    return c.json({ error: t("settle.notPending"), code: "not_pending" }, 400);
  }

  const now = new Date();
  // 多名同行者可同时揭晓。只有完成状态迁移的请求可以发放共享贡献。
  const [updated] = await db
    .update(observations)
    .set({
      status: "settled",
      settledAt: now,
      updatedAt: now,
    })
    .where(and(eq(observations.id, row.id), eq(observations.status, "pending_settle")))
    .returning();
  if (!updated) {
    return c.json({ error: t("settle.notPending"), code: "not_pending" }, 400);
  }

  await grantSharedProgressToAllMembers(updated);

  return c.json({
    observation: await serializeObs(updated, { redactPending: false }),
  });
});

observationRoutes.delete("/:id", async (c) => {
  const user = c.get("user");
  const row = await db.query.observations.findFirst({
    where: and(eq(observations.id, c.req.param("id")), eq(observations.userId, user.id)),
  });
  if (!row) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  await revokeCreditsForObservation(row.id);
  await db.delete(observations).where(eq(observations.id, row.id));
  await removeObservationFiles(row.displayPath);
  await repairCollectionAfterObservationDeleted(user.id, row.id, row.taxonKey);

  return c.json({ ok: true, id: row.id });
});

observationRoutes.post("/:id/reidentify", async (c) => {
  const user = c.get("user");
  const row = await db.query.observations.findFirst({
    where: and(eq(observations.id, c.req.param("id")), eq(observations.userId, user.id)),
  });
  if (!row) {
    const err = apiError("not found", 404);
    return c.json(err.body, err.status);
  }

  const body = z
    .object({
      description: z.string().trim().min(1).max(2000),
    })
    .parse(await c.req.json());

  // Soft cap: refuse re-run before wiping identity (photo stays; try again tomorrow / BYOK later).
  if (!(await usesOwnIdentifyKey(user.id)) && (await isPlatformIdentifyQuotaExhausted(user.id))) {
    const identifyQuota = await getIdentifyQuota(user.id);
    return c.json(
      {
        error: t("error.identifyDailyLimit"),
        code: "identify_daily_limit",
        identifyQuota,
      },
      429,
    );
  }

  await revokeCreditsForObservation(row.id);
  const now = new Date();
  await db
    .update(observations)
    .set({
      status: "analyzing",
      description: body.description,
      commonName: null,
      scientificName: null,
      finestReliableRank: null,
      confidence: null,
      taxonomyJson: null,
      blurb: null,
      habitatZh: null,
      habitZh: null,
      phenologyZh: null,
      notes: null,
      error: null,
      settleTier: null,
      rarity: null,
      alertIntroduced: false,
      taxonKey: null,
      acceptedTaxonomyJson: null,
      identifyProvider: null,
      identifyModel: null,
      identifySubjectKind: null,
      identifyReason: null,
      domesticated: false,
      breedZh: null,
      domEvidenceZh: null,
      settledAt: null,
      updatedAt: now,
    })
    .where(eq(observations.id, row.id));

  // 先撤下旧身份再重建，避免并发读取图鉴按旧观察补回已撤销的卡。
  await repairCollectionAfterObservationDeleted(user.id, row.id, row.taxonKey);
  const absolutePath = join(env.uploadDir, row.displayPath);
  enqueueIdentify({
    observationId: row.id,
    imagePath: absolutePath,
    mimeType: "image/jpeg",
    lat: row.lat,
    lng: row.lng,
    capturedAt: row.capturedAt,
    description: body.description,
  });

  const updated = await db.query.observations.findFirst({
    where: eq(observations.id, row.id),
  });
  return c.json({ observation: await serializeObs(updated!, { redactPending: true }) });
});
