// From apps/api: tsx scripts/taxonomy/check-vision.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text as readText } from "node:stream/consumers";
import { mock } from "node:test";
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from "undici";

// Override paths, flags and credentials before importing any application module.
const root = mkdtempSync(join(tmpdir(), "bt-vision-"));
const databasePath = join(root, "vision.db");
Object.assign(process.env, {
  NODE_ENV: "test", DATABASE_URL: "file:" + databasePath, UPLOAD_DIR: root, ANDROID_RELEASE_DIR: root,
  BIOTRACE_CATALOGUE_MODE: "", BIOTRACE_CATALOGUE_PATH: "", BIOTRACE_SCORES_PATH: "",
  SESSION_SECRET: "vision-test-only", IDENTIFY_DAILY_LIMIT: "2", IDENTIFY_MOCK: "1",
  GEMINI_API_KEY: "fake-gemini", GEMINI_MODEL: "fake-flash", IDENTIFY_VL_MODELS: "first,second",
  TOKENHUB_API_KEY: "fake-tokenhub", TOKENHUB_BASE_URL: "https://platform.invalid/v1",
  HTTP_PROXY: "", HTTPS_PROXY: "", GBIF_ENABLED: "0", TIANDITU_SERVER_KEY: "",
});
const input = {
  imagePath: join(root, "private.jpg"), mimeType: "image/jpeg", description: "PRIVATE_NOTE",
  lat: 14.91234, lng: 127.91234,
};
const photo = Buffer.from("synthetic photo bytes");
writeFileSync(input.imagePath, photo);
const transport = new MockAgent();
transport.disableNetConnect();
const previous = getGlobalDispatcher();
setGlobalDispatcher(transport);
const sockets = mock.method(Socket.prototype, "connect", () => { throw new Error("network forbidden"); });
const sent = [];
let geminiAnswer = '{"choice":1}';
mock.method(globalThis, "fetch", async (_url, init) => {
  const parts = JSON.parse(init.body).contents[0].parts;
  sent.push({ provider: "gemini", prompt: parts[0].text, image: parts[1].inlineData.data });
  if (geminiAnswer === "timeout") {
    return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  }
  return Response.json({ candidates: [{ content: { parts: [{ text: geminiAnswer }] } }] });
});
function chatReply(host, answer, status = 200) {
  transport.get("https://" + host + ".invalid")
    .intercept({ path: "/v1/chat/completions", method: "POST" }).reply(status, async request => {
      const { model, messages } = JSON.parse(typeof request.body === "string" ? request.body : await readText(request.body));
      const [text, image] = messages[0].content;
      sent.push({ provider: host, model, prompt: text.text, image: image.image_url.url.split(",")[1] });
      return { choices: [{ message: { content: answer } }] };
    });
}

let client;
try {
  const { env } = await import("../../src/env.ts");
  assert.equal(env.databasePath, databasePath);
  // Use a memory database so libSQL's Windows handles cannot delay fixture cleanup.
  env.databaseUrl = "file::memory:";
  const { tokenhubDirectAgent } = await import("../../src/llm/tokenhub.ts");
  mock.method(tokenhubDirectAgent(), "dispatch", transport.dispatch.bind(transport));
  const { db, migrate } = await import("../../src/db/index.ts");
  client = db.$client;
  await migrate();
  const { users } = await import("../../src/db/schema.ts");
  for (const id of ["one", "two", "three"]) {
    await db.insert(users).values({ id, email: id + "@example.invalid", passwordHash: "test", createdAt: new Date() });
  }
  const { buildIdentifyPrompt, extractIdentifyJson } = await import("../../src/identify/prompt.ts");
  const { normalizeTaxonomy, TAXONOMY_RANKS } = await import("../../src/identify/types.ts");
  const { evaluateEligibility } = await import("../../src/identify/eligibility.ts");
  const { createPhotoReview } = await import("../../src/identify/review.ts");
  const { resolveIdentification } = await import("../../src/taxonomy/identify.ts");
  const { getIdentifyQuota } = await import("../../src/services/identify-quota.ts");
  const { providerStatsToday } = await import("../../src/services/identify-provider-stats.ts");
  const { updateUserIdentify } = await import("../../src/services/user-identify.ts");
  const parse = value => extractIdentifyJson(JSON.stringify(value));
  const review = (user = "one", provider = "gemini", model = "fake-flash") =>
    createPhotoReview(user, input, provider, model);
  assert.deepEqual(Object.keys(parse({ taxonomy: { kingdom: "Animalia" } }).taxonomy), TAXONOMY_RANKS);
  assert.equal(review(), undefined);
  process.env.BIOTRACE_CATALOGUE_MODE = "preview";
  const prompt = buildIdentifyPrompt(input);
  assert.match(prompt, /alternatives/);
  assert.match(prompt, /subspecies/);
  assert.match(prompt, /只看生物本体/);
  assert.equal(review(), undefined); // mock enabled even if given a real provider
  env.identifyMock = false;
  process.env.BIOTRACE_CATALOGUE_MODE = "preview";
  for (const [provider, model] of [["mock", "fake-flash"], ["gemini", null], ["tokenhub", "other"], ["gemini", "other"]]) {
    assert.equal(review("one", provider, model), undefined);
  }
  const forged = { rank: "species", name: "FORGED", taxonId: "bt_" + "0".repeat(24) };
  const original = {
    subject_kind: "living_organism", eligibility: "collectible", finest_reliable_rank: "species",
    scientific_name: "Example alpha", domesticated: false, bt: forged,
    taxonomy: [{ rank: "kingdom", name: "Animalia" }, { rank: "genus", la: "Example" }],
    alternatives: [{ rank: "species", scientific_name: "Example beta", bt: forged }],
  };
  const rows = parse({
    ...original, authority: "Author, 1920", scientific_name: "Example alpha subsp. minor",
    finest_reliable_rank: "subspecies",
    taxonomy: [...original.taxonomy, { rank: "subgenus", name_la: "Example (One)" },
      { rank: "subgenus", name_la: "Example (Two)", authority: "Old", bt: forged },
      { rank: "subspecies", name_la: "Example alpha subsp. minor" }, { rank: "bt", name: "FORGED" }],
    alternatives: [null, {}, " ", ...original.alternatives, "Example gamma", { zh: "测试", rank: "种" }, "extra"],
  });
  assert.equal(rows.authority, "Author, 1920");
  assert.equal(rows.taxonomy.subspecies.name_la, rows.scientific_name);
  assert.equal(rows.taxonomy.subgenus.name_la, null);
  assert.equal(rows.lineage.length, 5);
  assert.equal(rows.lineage[3].authority, "Old");
  assert.equal(rows.alternatives.length, 3);
  assert.doesNotMatch(JSON.stringify(rows), /FORGED|"bt"|taxonId/);
  const keyed = parse({ taxonomy: { kingdom: "Animalia", subfamily: ["One", "Two"], bt: forged } });
  assert.deepEqual(keyed.lineage.map(n => n.name_la), ["Animalia", "One", "Two"]);
  assert.equal(normalizeTaxonomy({ subfamily: { la: "One" } }).subfamily.name_la, "One");
  assert.deepEqual(normalizeTaxonomy({ bt: forged, constructor: "x" }), normalizeTaxonomy(null));
  assert.ok("keepsake" in evaluateEligibility(parse({ ...original, taxonomy: { bt: forged } })));
  assert.ok("soft" in evaluateEligibility(parse({ ...original, subject_kind: "specimen" })));
  assert.ok("keepsake" in evaluateEligibility(parse({ ...original, scientific_name: "Homo sapiens" })));
  assert.ok("keepsake" in evaluateEligibility(parse({
    ...original, taxonomy: [...original.taxonomy, { rank: "genus", name: "Homo" }],
  })));
  assert.equal(parse({
    ...original, lineage: [{ rank: "kingdom", name_la: "Animalia", name_zh: "动物界" }],
  }).taxonomy.kingdom.name_la, "Animalia");

  const options = ["Example alpha", "Example beta"].map((name, i) => ({
    name, number: i + 1, rank: "species", displayName: name, grade: "SECRET_GRADE", bt: forged,
    parents: [{ rank: "genus", name: "Example", grade: "SECRET_GRADE" }],
  }));
  const signal = new AbortController().signal;
  assert.equal(await review().choose(options.slice(0, 1), signal), null);
  assert.equal(await review().choose(options, AbortSignal.abort()), null);
  assert.equal((await getIdentifyQuota("one")).used, 0);
  const first = review();
  assert.deepEqual(await Promise.all([first.choose(options, signal), first.choose(options, signal)]), [1, null]);
  assert.equal(sent.length, 1);
  assert.equal((await getIdentifyQuota("one")).used, 1);
  chatReply("platform", '{"choice":"unsure"}');
  assert.equal(await review("one", "tokenhub", "second").choose(options, signal), "unsure");
  assert.equal(sent.at(-1).model, "second");
  assert.equal(await review().choose(options, signal), null); // account cap
  assert.equal(sent.length, 2);
  await updateUserIdentify("one", { useOwnKey: true, model: "own", baseUrl: "https://own.invalid/v1" });
  assert.equal(await review("one", "user", "own").choose(options, signal), null);
  await updateUserIdentify("one", { apiKey: "fixture-private" });
  assert.equal(await review("one", "user", "stale").choose(options, signal), null);
  assert.equal(await review().choose(options, signal), null);
  assert.equal(await review("two", "user", "own").choose(options, signal), null);
  chatReply("own", '{"choice":"none"}');
  assert.equal(await review("one", "user", "own").choose(options, signal), "none");
  assert.equal(sent.at(-1).model, "own");
  assert.equal((await getIdentifyQuota("one")).used, 2);
  assert.equal(sent.length, 3);
  chatReply("platform", "PRIVATE_ERROR", 503);
  const failing = review("two", "tokenhub", "first");
  await assert.rejects(failing.choose(options, signal), { message: "identify_review_unavailable" });
  assert.equal(await failing.choose(options, signal), null);
  assert.equal(sent.length, 4);

  // Resolve against a four-node fixture. The resolver shuffles before sending.
  const nodes = ["Animalia", "Example", "Example alpha", "Example beta"].map((name, i) => {
    const taxonId = "bt_" + String(i).repeat(24);
    return { name, taxonId, rank: ["kingdom", "genus", "species", "species"][i],
      kingdom: "Animalia", speciesId: i >= 2 ? taxonId : null, state: "candidate" };
  });
  const node = id => nodes.find(n => n.taxonId === id);
  const catalogue = {
    version: "test", node, displayName: id => node(id).name,
    lineage: id => [...nodes.slice(0, Math.min(nodes.indexOf(node(id)), 2)), node(id)],
    resolve: ({ rank, name }) => {
      const found = nodes.find(n => n.name === name && n.rank === rank);
      return found ? { status: "unique", node: found } : { status: "unresolved" };
    },
    inspectCard: (taxonId, identity) => ({ taxonId, identity, grade: "SECRET_GRADE" }),
    encounterPolicy: () => [],
  };
  const identified = parse(original);
  const observation = { ...identified, taxonomy: identified.lineage };
  const result = await resolveIdentification(catalogue, observation, review("two"));
  assert.equal(result.method, "review");
  assert.equal(result.review.calls, 1);
  assert.equal(result.name, JSON.parse(sent.at(-1).prompt.split("\n").at(-1))[0].name);
  geminiAnswer = '{"choice":3}';
  const invalid = await resolveIdentification(catalogue, observation, review("three"));
  assert.equal(invalid.method, "ancestor");
  assert.equal(invalid.rank, "genus");
  geminiAnswer = "timeout";
  const timed = await resolveIdentification(catalogue, observation, { ...review("three"), timeoutMs: 150 });
  assert.equal(timed.review.outcome, "timeout");
  assert.equal(timed.rank, "genus");
  assert.equal(sent.length, 7);
  for (const request of sent) {
    assert.equal(request.image, photo.toString("base64"));
    assert.doesNotMatch(request.prompt, /PRIVATE|SECRET|FORGED|14\.91234|127\.91234|bt_|grade|rarity|private\.jpg/);
    assert.match(request.prompt, /Example beta/);
  }
  // The transport observes the timeout asynchronously after the resolver returns.
  let stats;
  for (let i = 0; i < 50; i++) {
    stats = await providerStatsToday();
    if (stats.gemini.fail === 2) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.deepEqual([stats.gemini.success, stats.gemini.fail, stats.tokenhub.success, stats.tokenhub.fail], [2, 2, 1, 1]);

  // All three primary paths still use the same switched prompt and parser.
  const { identifyWithGemini } = await import("../../src/identify/gemini.ts");
  const { identifyWithOpenAICompatible } = await import("../../src/identify/openai-compatible.ts");
  const { identifyWithVlChain } = await import("../../src/identify/vl-chain.ts");
  const credentials = { model: "own", baseUrl: "https://own.invalid/v1", apiKey: "fixture-only" };
  geminiAnswer = JSON.stringify(original);
  chatReply("platform", geminiAnswer);
  chatReply("own", geminiAnswer);
  assert.deepEqual(await identifyWithGemini(input), identified);
  assert.deepEqual((await identifyWithVlChain(input, { attemptsPerModel: 1 })).result, identified);
  assert.deepEqual(await identifyWithOpenAICompatible(input, credentials), identified);
  assert.ok(sent.slice(-3).every(request => request.prompt === prompt));
  geminiAnswer = JSON.stringify({ ...original, taxonomy: { kingdom: "Animalia", genus: "Example" } });
  assert.equal((await identifyWithGemini(input)).taxonomy.genus.name_la, "Example");
  assert.equal(sent.at(-1).prompt, prompt);
  transport.assertNoPendingInterceptors();
  assert.equal(sockets.mock.callCount(), 0);
  console.log("vision OK: original taxonomy, lineage, guards, mock, one-shot, quota, BYOK, redaction, fallback, timeout");
} finally {
  mock.restoreAll();
  setGlobalDispatcher(previous);
  await transport.close();
  client?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
