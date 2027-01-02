// Optional isolated mobile layout smoke. Build the web bundle into ../out/taxonomy-ui-smoke first.
// Use the project's installed Playwright or pass an installed module path as PLAYWRIGHT_CORE.
// Requests stay in this process. This test never opens a listening socket or loads app secrets.
import assert from "node:assert/strict";
import { registerHooks, createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { extname, join, resolve, sep } from "node:path";
import { readFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Hono } from "hono";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const origin="http://biotrace.test";
const released=process.argv.includes("--released");
const worldZh=released||process.argv.includes("--world-zh");
const closeout=worldZh||process.argv.includes("--closeout");
const serving=closeout||process.argv.includes("--serving");
const edition=released?"taxonomy-release-1":worldZh?"taxonomy-fixed-rc3":closeout?"taxonomy-fixed-rc2":"taxonomy-fixed-rc1";
const collection=serving || process.argv.includes("--collection");
const root=fileURLToPath(new URL(closeout?"../out/taxonomy-ui-closeout":collection?"../out/taxonomy-ui-fixed":"../out/taxonomy-ui-smoke",import.meta.url));
const run=process.argv[2] || "run-6";
const modern=process.argv.includes("--v4");
assert.match(run,/^(?:app|run)-[a-z0-9-]+$/);
const shots=fileURLToPath(new URL(released?"../out/check-release-1/":worldZh?"../out/preview-world-zh/":closeout?"../out/preview-closeout/":collection?"../out/preview-fixed/":"../out/preview-browser/",import.meta.url));
await mkdir(shots,{recursive:true});
const temp=join(tmpdir(),crypto.randomUUID());
const opts={databaseUrl:"file::memory:",databasePath:join(temp,"preview.db"),uploadDir:temp,
  identifyMock:true,sessionSecret:crypto.randomUUID(),sessionTtlMs:600000,cookieSecure:false};
const url="data:text/javascript,"+encodeURIComponent("export const env="+JSON.stringify(opts));
registerHooks({resolve(spec,ctx,next){return /\/env\.(ts|js)$/.test(spec)?{url,shortCircuit:true}:next(spec,ctx)}});
process.env.BIOTRACE_CATALOGUE_MODE=released?"fixed":"preview";
process.env.BIOTRACE_CATALOGUE_PATH=fileURLToPath(new URL("../out/"+(collection?"taxonomy-v5-collection-r3":modern?"taxonomy-v4-cn":"taxonomy-v3-cn")+"/catalogue.sqlite",import.meta.url));
process.env.BIOTRACE_SCORES_PATH=fileURLToPath(new URL("../out/"+(collection?"taxonomy-grades-collection-r1":modern?"taxonomy-grades-cn-r2":"taxonomy-grades-cn-r1")+"/"+run+"/scores.sqlite",import.meta.url));
if(serving){
  process.env.BIOTRACE_CATALOGUE_PATH=fileURLToPath(new URL("../out/"+edition+"/catalogue/catalogue.sqlite",import.meta.url));
  process.env.BIOTRACE_SCORES_PATH=fileURLToPath(new URL("../out/"+edition+"/scores/scores.sqlite",import.meta.url));
}
const {env}=await import("../../src/env.js");
assert.equal(env.databaseUrl,"file::memory:");
const {db,migrate}=await import("../../src/db/index.ts");
const {users,trips,observations}=await import("../../src/db/schema.ts");
const {createSessionToken}=await import("../../src/auth.ts");
const {catalogueRoutes}=await import("../../src/routes/catalogue.ts");
const {collectionRoutes}=await import("../../src/routes/collection.ts");
const {closeCatalogue}=await import("../../src/taxonomy/runtime.ts");
const {resolveLocal}=await import("../../src/taxonomy/local.ts");
const {observationRoutes}=await import("../../src/routes/observations.ts");
await migrate();
const api=new Hono();
api.route("/api/catalogue",catalogueRoutes);
api.route("/api/collection",collectionRoutes);
api.route("/api/observations",observationRoutes);
const browser=await chromium.launch({headless:true,args:["--enable-unsafe-swiftshader","--use-angle=swiftshader"]});
const types={".js":"text/javascript",".json":"application/json",".css":"text/css",".html":"text/html",
  ".woff2":"font/woff2",".png":"image/png",".svg":"image/svg+xml",".webp":"image/webp",".jpg":"image/jpeg"};
try {
 for(const theme of ["clear","daylight"]) {
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:"reduce",isMobile:true,hasTouch:true});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.setDefaultTimeout(12000);
  const me={id:theme,email:theme+"@example.invalid",theme,displayName:"Fixture",createdAt:new Date().toISOString()};
  await db.insert(users).values({...me,createdAt:new Date(),passwordHash:"-"});
  const token=createSessionToken(theme);
  await page.addInitScript(uid=>localStorage.setItem("bt_onboard_seen_v1:"+uid,"1"),theme);
  await page.route("**/*",async route=>{
    const req=route.request();
    const target=new URL(req.url());
    if(target.origin!==origin)return route.abort();
    const path=target.pathname;
    if(path==="/api/auth/me")return route.fulfill({json:{user:me}});
    if(req.resourceType()==="image" && path.startsWith("/api/")){
      return route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"></svg>'});
    }
    if(path.startsWith("/api/")){
      const res=await api.request(path+target.search,{headers:{cookie:"bt_session="+token}});
      return route.fulfill({status:res.status,body:await res.text(),contentType:"application/json"});
    }
    const asset=resolve(root,req.isNavigationRequest()?"index.html":decodeURIComponent(path.slice(1)));
    if(!asset.startsWith(root+sep))return route.abort();
    try{return await route.fulfill({body:await readFile(asset),contentType:types[extname(asset)]||"application/octet-stream"});}
    catch{return route.fulfill({status:404,body:""});}
  });
  try {
   await page.goto(origin+"/collection/tree");
   const search=page.locator(".field-tree-index input[type=search]");
   await search.waitFor();
   await search.fill("杜鹃花属");
   await page.locator(".field-tree-branch").filter({hasText:"Rhododendron"}).first().click();
   await page.locator(".field-tree-index h2").filter({hasText:"Rhododendron"}).waitFor();
   const next=page.locator(".field-tree-branch").filter({hasText:"再看一批"});
   await next.waitFor();
   const before=await page.locator(".field-tree-branch").count();
   await next.click();
   await page.waitForFunction(n=>document.querySelectorAll(".field-tree-branch").length>n,before);
   await search.fill("籼稻");
   await page.locator(".field-tree-branch").filter({hasText:"Oryza sativa subsp. indica"}).first().click();
   await page.locator(".field-tree-index h2").filter({hasText:"籼稻"}).waitFor();
   await page.locator(".field-tree-index").evaluate(n=>n.scrollTo(0,0));
   const visible=await page.locator(".field-tree-index").innerText();
   assert.ok(visible.includes("亚种") && !visible.includes("bt_"),visible);
   assert.equal(await page.locator(".field-tree-faces button").count(),0);
   assert.equal(await page.locator(".field-tree-index").evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
   await page.screenshot({path:join(shots,theme+".png")});
   await page.locator(".tree-static-controls button").last().click();
   await page.locator(".lt-switch").waitFor();
   await page.locator(".page-tree3d canvas").first().waitFor({state:"attached"});
   await page.locator(".lt-info > button.lt-circle").click();
   await page.locator(".lt-info").waitFor({state:"detached"});
   await page.locator(".lt-switch button").nth(1).click();
   await page.waitForFunction(()=>document.querySelector(".lt-switch [aria-pressed=true]")?.getAttribute("aria-label")==="图谱");
   await page.locator(".tree3d-boot").waitFor({state:"hidden"});
   await page.screenshot({path:join(shots,theme+"-atlas.png")});
   await page.locator(".lt-switch button").first().click();
   await page.waitForFunction(()=>document.querySelector(".lt-switch [aria-pressed=true]")?.getAttribute("aria-label")==="画卷");
   await page.locator(".tree3d-boot").waitFor({state:"hidden"});
   await page.screenshot({path:join(shots,theme+"-painting.png")});
   assert.ok(!(await page.locator("body").innerText()).includes("bt_"));
   if(collection) {
     const now=new Date();
     await db.insert(trips).values({id:theme,userId:theme,title:"fixture",createdAt:now});
     for(const domestic of [false,true]) {
       const form=domestic?"D":"O";
       const raw=JSON.stringify({kingdom:"Animalia"});
       const picked=await resolveLocal({scientificName:"Canis lupus",finestReliableRank:"species",taxonomyJson:raw,domesticated:domestic});
       assert.equal(picked.taxon.identity,form);
       await db.insert(observations).values({id:theme+form,userId:theme,tripId:theme,status:"settled",
         createdAt:now,updatedAt:now,settledAt:now,displayPath:"sample.jpg",lat:32,lng:domestic?109:117,
         scientificName:"Canis lupus",taxonomyJson:raw,acceptedTaxonomyJson:JSON.stringify(picked.accepted),
         finestReliableRank:"species",domesticated:domestic,taxonKey:picked.taxon.taxonId,settleTier:"full",rarity:picked.grade});
       await db.$client.execute({sql:"INSERT INTO collection_redirects VALUES(?,?,?,?,?)",
         args:[theme,domestic?"O":"D","old"+form,picked.taxon.taxonId,form]});
     }
     await page.goto(origin+"/collection/species");
     await page.getByText("家犬",{exact:true}).first().waitFor();
     for(const [old,expect,label] of [["/collection/species/oldD","/collection/species/pet/","家犬"],
         ["/collection/pets/oldO","/collection/species/","狼"]]){
       await page.goto(origin+old);
       await page.locator(".page-species-card").getByText(label,{exact:true}).filter({visible:true}).first().waitFor();
       assert.ok(page.url().startsWith(origin+expect));
       assert.ok(!(await page.locator("body").innerText()).includes("bt_"));
     }
     await page.goto(origin+"/map");
     await page.locator(".maplibregl-marker[aria-label*=家犬]").first().waitFor();
     const labels=await page.locator(".maplibregl-marker").evaluateAll(nodes=>nodes.map(n=>n.getAttribute("aria-label")));
     assert.ok(labels.some(s=>s?.includes("狼") && s.includes("UR")));
     assert.ok(labels.some(s=>s?.includes("家犬") && s.includes("N")));
     console.log("OK signed-in collection, two legacy links, map markers",theme);
     if(released) {
       const raw=JSON.stringify({kingdom:"Animalia"});
       const scientificName="Dunckerocampus dactyliophorus";
       const fish=await resolveLocal({scientificName,finestReliableRank:"species",taxonomyJson:raw,domesticated:false});
       assert.equal(fish.taxon.name,scientificName);
       await db.insert(observations).values({id:theme+"fish",userId:theme,tripId:theme,status:"settled",
         createdAt:now,updatedAt:now,settledAt:now,displayPath:"fish.jpg",scientificName,taxonomyJson:raw,
         acceptedTaxonomyJson:JSON.stringify(fish.accepted),finestReliableRank:"species",domesticated:false,
         taxonKey:fish.taxon.taxonId,settleTier:"full",rarity:fish.grade});
       await page.goto(origin+"/observations/"+theme+"fish");
       const chain=page.locator(".detail-page .taxonomy-chain");
       await chain.waitFor();
       const ranks=await chain.locator(".tax-rank").allTextContents();
       assert.deepEqual(ranks,["域","界","门","亚门","下门","小门","巨纲","总纲","纲","目","科","亚科","属","种"]);
       for(const [label,name] of [["小门","Osteichthyes"],["巨纲","Actinopterygii"]]){
         const row=chain.locator("li").filter({hasText:name});
         assert.equal(await row.locator(".tax-rank").innerText(),label);
         assert.equal(await row.locator(".tax-rank").evaluate(el=>{
           const text=document.createRange();
           text.selectNodeContents(el);
           return text.getClientRects().length;
         }),1);
       }
       await chain.screenshot({path:join(shots,theme+"-fish-ranks.png")});
       console.log("OK fish rank labels",theme,ranks.join(" / "));
     }
   }
   if(closeout) {
     await page.goto(origin+"/me/about");
     const credits=page.locator("details").filter({hasText:"分类资料与许可"});
     await credits.locator("summary").click();
     await credits.locator("a[href*='by-nc/4.0']").waitFor();
     assert.equal(await credits.locator("a").count(),9);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
     await page.screenshot({path:join(shots,theme+"-licences.png"),fullPage:true});
   }
   assert.deepEqual(errors,[]);
   console.log("OK mobile tree",theme,"390x844, empty collection, search, pagination and subspecies");
  } catch(e){
   console.error((await page.locator("body").innerText()).slice(0,260),errors);
   await page.screenshot({path:join(shots,theme+"-error.png")});
   throw e;
  } finally {await page.close();}
 }
}finally{await browser.close();closeCatalogue();}
