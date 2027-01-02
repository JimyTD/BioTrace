import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { requireUser, type Variables } from "../auth.js";
import { db } from "../db/index.js";
import { collectionEntries, petCollectionEntries } from "../db/schema.js";
import { currentCatalogue } from "../taxonomy/runtime.js";
import { isTaxonId, type CatalogNode } from "../taxonomy/contract.js";
import type { Catalogue, Taxon } from "../taxonomy/catalogue.js";

export const catalogueRoutes = new Hono<{ Variables: Variables }>();
catalogueRoutes.use("*", requireUser);
function publicNode(catalogue: Catalogue,n: Taxon): CatalogNode {
  const displayName = catalogue.preferredChinese(n) ?? catalogue.preferredChinese(n,"D") ?? n.name;
  return { taxonId:n.taxonId, speciesId:n.speciesId, rank:n.rank, name:n.name, displayName };
}

catalogueRoutes.get("/search", c => {
  const q = c.req.query("q")?.trim() ?? "";
  if (!q || q.length > 160) return c.json({code:"invalid_query"},400);
  const { catalogue } = currentCatalogue();
  const hits = catalogue.searchPrefix(q).map(n => ({
    ...publicNode(catalogue,n), kingdom:n.kingdom,
    parent:n.parentId ? catalogue.displayName(n.parentId) : null,
  }));
  return c.json({version:catalogue.version,hits});
});

catalogueRoutes.get("/branch", async c => {
  const { catalogue, gradeVersion } = currentCatalogue();
  let id = c.req.query("id") ?? "";
  const offset = Number(c.req.query("offset") ?? 0);
  if (!Number.isSafeInteger(offset) || offset<0 || offset>3000000) return c.json({code:"invalid_offset"},400);
  const legacy = /^([0-6]):(.{1,160})$/.exec(id);
  if (legacy) {
    const rank = ["kingdom","phylum","class","order","family","genus","species"][Number(legacy[1])];
    const hit = catalogue.resolve({name:legacy[2],rank,kingdom:c.req.query("kingdom") || undefined});
    if (hit.status !== "unique") return c.json({code:"not_found"},404);
    id = hit.node.taxonId;
  }
  if (!isTaxonId(id)) return c.json({code:"invalid_id"},400);
  const node = catalogue.node(id);
  if (!node || (node.state!=="candidate" && !(node.state==="unplaced" && node.rank==="domain"))) {
    return c.json({code:"not_found"},404);
  }
  const page = catalogue.children(id,offset,48);
  const count = catalogue.childCount(id);
  const who=c.get("user").id;
  const [wild,domestic] = await Promise.all([
    db.select({key:collectionEntries.taxonKey}).from(collectionEntries).where(eq(collectionEntries.userId,who)),
    db.select({key:petCollectionEntries.taxonKey}).from(petCollectionEntries).where(eq(petCollectionEntries.userId,who)),
  ]);
  // Query only the user's cards. Never expand a worldwide subtree for counts.
  const direct=new Map<string,number>(),below=new Map<string,number>();
  for (const {key} of [...wild,...domestic]) {
    if (!isTaxonId(key)) continue;
    direct.set(key,(direct.get(key) ?? 0)+1);
    for (const p of catalogue.lineage(key).slice(0,-1)) below.set(p.taxonId,(below.get(p.taxonId) ?? 0)+1);
  }
  const describe=(child: Taxon)=>({...publicNode(catalogue,child),
    direct:direct.get(child.taxonId) ?? 0, descendants:below.get(child.taxonId) ?? 0,
    childCount:catalogue.childCount(child.taxonId)});
  return c.json({ version:catalogue.version,gradeVersion,node:describe(node),
    lineage:catalogue.lineage(id).map(n=>publicNode(catalogue,n)),
    children:page.map(describe),next:offset+page.length<count ? offset+page.length : null });
});
