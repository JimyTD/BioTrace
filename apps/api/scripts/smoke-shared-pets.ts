/** Node 24：pnpm --filter @biotrace/api shared-pets:smoke。仅用进程内数据库。 */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { eq } from "drizzle-orm";

// 隔离真实配置和数据库，测试中不创建图片、目录或数据库文件。
const config = 'export const env = {databaseUrl: "file::memory:"}';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith("/env.js")) {
      return { url: "data:text/javascript," + encodeURIComponent(config), shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { env } = await import("../src/env.js");
assert.equal(env.databaseUrl, "file::memory:");
const { db, migrate } = await import("../src/db/index.js");
const { observations, petCollectionEntries, sharedCollectionCredits, tripMembers, trips, users } =
  await import("../src/db/schema.js");
const { grantSharedProgressToAllMembers } = await import("../src/services/shared-progress.js");
const { joinTripByInviteCode, leaveTrip } = await import("../src/services/trip-share.js");
const { sanitizeUserPets } = await import("../src/services/pets.js");

await migrate();
const now = new Date();
const tripId = "test-trip";
const inviteCode = "TESTABCD";
for (const id of ["owner", "member", "late"]) {
  await db.insert(users).values({ id, email: id + "@example.invalid", passwordHash: "-", createdAt: now });
}
await db.insert(trips).values({
  id: tripId, userId: "owner", title: "test", inviteCode, allowJoin: true, createdAt: now,
});
for (const userId of ["owner", "member"]) {
  await db.insert(tripMembers).values({ tripId, userId, joinedAt: now });
}
const [dog] = await db.insert(observations).values({
  id: "dog", userId: "owner", tripId, displayPath: "dog.jpg", status: "settled",
  taxonKey: "Canis lupus", domesticated: true, rarity: "N",
  createdAt: now, updatedAt: now, settledAt: now,
}).returning();

async function check(userId: string, expectedCards: number, expectedCredits: number) {
  const cards = await db.query.petCollectionEntries.findMany({
    where: eq(petCollectionEntries.userId, userId),
  });
  assert.equal(cards.length, expectedCards, userId + " 宠物卡数");
  if (expectedCards) {
    assert.equal(cards[0].coverObservationId, dog.id);
    assert.equal(cards[0].rarity, dog.rarity);
  }
  const credits = await db.query.sharedCollectionCredits.findMany({
    where: eq(sharedCollectionCredits.userId, userId),
  });
  assert.equal(credits.length, expectedCredits, userId + " 共享记录数");
}

await grantSharedProgressToAllMembers(dog);
await check("owner", 1, 0);
await check("member", 1, 1);
await check("late", 0, 0);
await grantSharedProgressToAllMembers(dog);
await check("member", 1, 1);
await joinTripByInviteCode("late", inviteCode);
await check("late", 1, 1);

// 旧版可能已经写入共享记录，却没有生成同行者的首张卡。
await db.delete(petCollectionEntries).where(eq(petCollectionEntries.userId, "member"));
await check("member", 0, 1);
await Promise.all([sanitizeUserPets("member"), sanitizeUserPets("member")]);
await check("member", 1, 1);
await leaveTrip(tripId, "member");
await sanitizeUserPets("member");
await check("member", 0, 0);
await check("late", 1, 1);
await check("owner", 1, 0);
assert.equal((await db.query.collectionEntries.findMany()).length, 0, "家犬不能点亮狼卡");
console.log("共享宠物首次开包、重复授予、入团补录、旧记录并发补卡、退出回收通过");
