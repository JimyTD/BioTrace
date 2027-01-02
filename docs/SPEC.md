# BioTrace 实现与功能规格

> **本文件是功能真源**：已做 / 本期要做 / 明确后置。查「某能力做没做」以此为准。  
> 部署与线上现状看 [`OPS.md`](./OPS.md)；专题手册在 [`features/`](./features/)；当初的取舍理由在 [`planning/`](./planning/)。  
> 变更历史看 git log，本文不留手抄变更记录。  
> 更新日期：2026-09-09

## 0. 当前阶段

| 阶段 | 状态 | 说明 |
|------|------|------|
| Cut 1 / 1.1 | 已完成 | 旅途、识图、相册、地图、删除、详情、术语表（当时登录是临时假登录，见 Cut 5） |
| Cut 2 | 已完成 | 待开包 → 抽卡结算、图鉴、引入警示 UI |
| Cut 3 | 已收口 | 引入名录/识图韧性；稀有度采用离线固定表（§3.2），本地候选待发布；名录标签对用户可见（§3.2 / §3.5） |
| Cut 4 | 已上线 | 腾讯云轻量；手册 [`OPS.md`](./OPS.md) |
| Cut 5 | 已上线 | 邮箱+密码主路径（取代魔法链接）；Resend 仅用于找回码；持久会话；见 §5 |
| Cut 6 | 制品就绪 | Capacitor Android 侧载壳；手册 [`features/Android套壳.md`](./features/Android套壳.md) |
| 皮肤主题 | 已落地 | 默认 `clear`（随行影集 / Field Album），备选 `daylight`（日光图版）；手册 [`features/皮肤主题.md`](./features/皮肤主题.md) |
| 图鉴首页走片 | 已落地 | 两套主题共用连续走片、暂停 / 拖动 / 续播；账号隔离缓存，点片进入原有种卡；完整目录、宠物与物种树路径保留 |
| 管理后台 | 已落地 | 独立登录；总览/用户/观察/平台密钥/存储/审计；手册 [`features/管理后台.md`](./features/管理后台.md) |
| 地图补标 | 已完成 | 详情准星补标，`PATCH …/location` 更新地点和当地引入提示，保留档位（见 §1.3） |
| 旅途元数据 | 已完成 | 列表/相册时间·地点摘要；自动聚合 + 可选手填覆盖（见 §1.5） |
| 识图护栏 | 已收口 | 账号日额度 + 自备 OpenAI 兼容 Key；手册 [`features/识图护栏.md`](./features/识图护栏.md) |
| 共享旅途 | 已收口 | 邀请码共享相册（≤10）；手册 [`features/共享旅途.md`](./features/共享旅途.md) |
| 宠物图鉴 | 已收口 | 驯养分轨；手册 [`features/宠物图鉴.md`](./features/宠物图鉴.md) |
| 后置 | 未做 | 全量灌库、iOS/上架；好友/Feed |

本机：`pnpm.cmd dev` → Web `http://127.0.0.1:5173/` · API `http://127.0.0.1:8787`

---

## 1. 仓库与栈（已落地）

```text
apps/api     Hono + Drizzle + libsql(SQLite) + Gemini/TokenHub + sharp/exifr
apps/web     Vite + React + MapLibre
  src/themes/   皮肤主题（配色/字体/圆角；与流程页分离，见 §10）
  src/styles.css  结构与组件样式（只用语义 var(--*)）
apps/mobile  Capacitor Android 薄壳（WebView → 线上站点）
packages/messages   统一 UI/术语文案（默认 zh）
apps/api/data/      cn-protected / cn-sanyou / cn-extinct 名录 + introduced-index（GRIIS）/ introduced-seed（补丁）+ breeds（品种对照表）
apps/api/src/taxonomy/  本地名录、固定档、身份与版本约束
apps/api/src/identify/  识图编排（健康状态 / Gemini / TokenHub 视觉链回退）
data/        本地 DB 与 uploads（gitignore）
docs/        筹划 + 本实现规格
```

数据对象：`User` / `Trip` / `TripMember` / `Observation` / `CollectionEntry` / `PetCollectionEntry` / `SharedCollectionCredit` / `catalogue_binding` / `collection_redirects`。

**表现层五分离（加功能时勿搅在一起）：**

| 层 | 职责 | 位置 |
|----|------|------|
| 文案 | 用户可见句子 / 术语 | `packages/messages`（皮肤换说法走 `voices/`） |
| 配色 | 色、字、圆角、氛围底、稀有度徽章色 | `apps/web/src/themes/<id>.css` |
| 结构摆放 | 零件一次渲全，位置由 CSS 决定 | `styles.css` + 各皮肤 `[data-theme]` |
| 整块换实现 | 开包舞台、稀有度物件、动作 | `themes/slots.ts` |
| 流程与数据 | 路由、状态机、请求 | `apps/web/src/pages/` |

---

## 1.1 识图韧性

- **识图队列**（默认 concurrency=2），只跑视觉识别。免费档 Flash 约 15 次/分钟，并发 2 贴边，再高饱和时易 429。
- **结算队列**与识图分开。观察在本地解名和取档完成前保持 `analyzing`，有固定档才可进入 `pending_settle`。
- **Gemini 健康态**（进程内）：短限流 → 保持 `analyzing` 等待（≤90s）再试；瞬时 5xx/503 → 冷却约 20s 再试 **1 次**；日额耗尽/长冷却 → **切 TokenHub 视觉链**（同一把 `TOKENHUB_API_KEY`，只换模型名：`glm-5v-turbo` → `kimi-k2.6` → `hy-vision-2.0-instruct`）。编排：[`orchestrator.ts`](../apps/api/src/identify/orchestrator.ts)；链：[`vl-chain.ts`](../apps/api/src/identify/vl-chain.ts)。
- 观察记下 `identify_provider`（`gemini` / `tokenhub`）和真正出货的 `identify_model`。
- 两侧都不可用才 `failed`，文案温和（不提配额/账单）。
- `/api/health` 可看 Gemini、TokenHub 配置与冷却状态。平台识图**不再走智谱**。

## 1.2 识图合格性闸门

在开包 / 稀有度 / 图鉴之前分流「不是现场真实生物」的结果。2026-09-08 起改为**三档**：
相遇 / 未相遇（软档）/ 留影，**不再有「不可收集」硬拦**（旧码仅兼容历史数据）。

- Prompt 要求模型声明 `subject_kind` / `subject_living` / `eligibility`；有坐标时带上离线判定的国家中文名作分布先验（不打天地图）；代码：[`eligibility.ts`](../apps/api/src/identify/eligibility.ts)、[`prompt.ts`](../apps/api/src/identify/prompt.ts)。
- **相遇**：`living_organism` + `collectible` + 有界（死活不限；含饲养；空壳/海胆壳/完整蟹蜕按该动物；寄居蟹收蟹）→ 正常结算、开包、进图鉴（驯养进宠物图鉴，见 §1.9）。
- **未相遇**（软档，2026-09-07）：真生物但非野外相遇——影像/印刷（海报、画布、屏幕、直播里的真牛）与馆藏标本（`specimen`）。有身份+有界 → `settled` + `identify_soft_encounter`：识别放行、全套字段保留（含保护级别标签），但**不进**结算/图鉴/物种树；详情页「NC · 未收录」印章占稀有度徽章位（置首），相册格灰徽章「未相遇」。
- **留影**（2026-09-08）：其余全部——无生物、仅背景、不明、人、器物、没界。`settled` + `identify_keepsake`，复用软档结构故**身份字段不清空**；标题走 `subject_title_zh`（agent 短名），无稀有度/学名/taxonomy，不进图鉴或物种树，重识别可翻身。相册中性灰徽章「留影」+ 留影印章「留影 · 未收录」。
- **硬拦红字只留给真故障**：`identify_unavailable` / `identify_quota` / `identify_daily_limit` / `identify_user_key_incomplete`。非故障类（留影/软档/太粗）一律中性灰 `badge.soft` + 陈述句。
- 过粗（真生物但粗于科）仍用 `identify_too_coarse`，视觉改中性灰。
- 详情可点进：留影/软档不渲染分类链（taxonomy 为 null 自动跳过）；软档渲染全套识别 UI。
- 三档统一标题回落链：`subjectTitle ?? commonName ?? scientificName ?? t("detail.unnamed")`。细节见 [`识图护栏.md`](./features/识图护栏.md) §5。

验收：真鸟可开包（相遇）；海报真牛 / 馆藏标本 → 名字+分类+「未相遇」+ 不进图鉴；书 / 卡通人 / 玩具熊 / 茶杯 → 相册留「留影」+ agent 短名 + 无分类，不用红字；过粗仍「未理想识别」但中性灰；断网/额度尽 → 才出红字。

## 1.3 无 GPS 地图补标（已收口）

照片无 EXIF GPS 时，事后在地图补点；**不挡上传/识图**（维持 planning/05 B.6）；**不重跑识图**。

- **API**：`PATCH /api/observations/:id/location`，body `{ lat, lng }`（有限、纬 ±90、经 ±180）。保存坐标并更新 `countryCode` / `countrySource` / `locationLabel` / `locationPrecise`。有分类键的待开包和已结算观察按真实地点重查 `alertIntroduced`。补标不调用识图、学名匹配或稀有度判卷，保留状态、分类、档位和共享收录。
- **analyzing 竞态**：识别中允许补标，只更新地理字段。[`jobs/identify.ts`](../apps/api/src/jobs/identify.ts) 在 `computeSettle` 前再读库内最新 lat/lng（Prompt 仍可用上传闭包坐标）。
- **UI**：观察详情大图在上；名字 / 学名 / 稀有度徽章（色底）/ 简介 / 分类 / 记录（时间、位置、识别、坐标）均展开；重识别与删除沉底。「设位置 / 改位置」→ `/observations/:id/pin`；**挪地图 + 中心准星 +「确认此处」**（不手打地址）。足迹图 `/map` 底图铺满主区，选中为底部条（图+名，点进详情），不在地图上弹卡。天地图审图号与 attribution 留在图面右下角。底图与足迹图共用 [`map/style.ts`](../apps/web/src/map/style.ts)（缩放上限；瓦片失败：备用天地图 key → 内置简图）。
- **文案**：`detail.setLocation` 等，均在 `packages/messages`。

验收：无 GPS 可识图开包。补标后上地图，海外点国别正确（如福冈→JP），俗名、分类、档位和中国名录标签不变。

## 1.4 原图上传 / 可读地名 / 同图去重（已收口）

- **Android 相册**：默认传**原图**（`@capawesome/capacitor-file-picker` + `ACCESS_MEDIA_LOCATION`），不再走会把 GPS 涂成 `0,0` 的 Photo Picker 重编码。服务端 `readExif` 将近 Null Island 视为无定位；历史 `0,0` 启动时清洗。落盘 **原图 + display.jpg**（列表/识图用 display；详情优先原图若浏览器可显示）。单张上限默认 25MB（`UPLOAD_MAX_BYTES`）。
- **现场拍照**：相册页「拍照」走系统相机（`@capacitor/camera`）。系统相机 Intent / `Camera.getPhoto` 回传图通常没有 EXIF GPS（Android 会重编码），因此拍照时另取设备定位（`@capacitor/geolocation`；Web 用 `navigator.geolocation`），上传表单可带 `lat` / `lng` / `capturedAt`。服务端把缺的 GPS / 拍摄时间**写进 JPEG EXIF** 再落盘原图（已有有效 EXIF 不覆盖）。库字段仍以读到的 EXIF 优先、表单补缺。定位权限被拒或旧壳没有该插件时不挡上传，之后仍可地图补标。要让 App 里拍照带上定位，需重打含 Geolocation 与定位权限的 APK。
- **可读地名**：天地图逆地理同一调用取 `province/city/county`，写入 `location_label`（国内省市区连写；海外「国家 · 城市」）。详情/地图优先展示；失败不挡主路径。
- **同图去重**：上传原字节 SHA-256 → `content_hash`，按用户唯一；重复 `409 duplicate_photo`。删观察后可再传。不做感知哈希。

## 1.5 旅途时间 / 地点摘要（已收口）

列表与相册展示「张数 · 时间 · 地点」；封面仍用最新观察图。

- **自动**：时间 = 观察 `capturedAt`（缺则 `createdAt`）首末日；地点从 `locationLabel` / `countryCode` 抽层级（最细到市），段内 `·`、多处 `-`（如 `江西·井冈山-湖南·湘潭`）。实现：[`trips/summary.ts`](../apps/api/src/trips/summary.ts)。
- **手填覆盖**：旅途字段 `meta_manual_enabled` + `manual_date_text` / `manual_place_text`。开关开且该项非空才覆盖；关开关仍保留手填、展示回落自动。`PATCH /api/trips/:id` 可改。
- **UI**：旅途列表副行；相册标题下同行；「管理旅途」二级页里开关与输入框。

## 1.6 Android 壳应用内更新（已收口）

- **范围**：仅侧载 APK；Web/API 仍按服务器部署静默更新，用户无感。
- **真源**：服务器 `/opt/biotrace/data/android-release/`（`BioTrace.apk` + `latest.json`，只留最新）；`GET /api/app/android` / `.../apk`。
- **行为**：「我的」检查更新；下载后唤起系统安装。minor/major 落后 → 进 App 强提示不可跳过；仅 patch 落后不挡用。
- **运维**：发版后必须把包覆盖到上述目录，见 [`OPS.md`](./OPS.md) §7.2。
- **好友分发**：公开页 `/download`（免登录），按钮指向 `/api/app/android/apk`。

## 1.7 识图护栏（已收口）

挡住刷平台 Key。**手册：[`features/识图护栏.md`](./features/识图护栏.md)**。

- 账号日额度：默认 100 / UTC 日；`IDENTIFY_DAILY_LIMIT`（`0`=关）；只计平台 Key 实际调用。
- 超限可上传、不识图（`identify_daily_limit`）；自备 OpenAI 兼容 Key + 开关，开则硬失败不回落平台。
- 「我的」展示今日已用；后台可查看/改配额/清自备 Key。

## 1.8 共享旅途相册（已收口）

共同出行共享相册（不做好友/Feed）。**手册：[`features/共享旅途.md`](./features/共享旅途.md)**。

- 邀请码 +「允许加入」；上限 10；创建者为管理员（退出顺位继承）。
- 谁传谁额度；只能删自己的；团员共看、可代开包；开包全员图鉴加点；入伙补算、离团收回。
- 解散：各自同名私有旅途承接自己的观察。

## 1.9 驯化位与宠物图鉴（已收口）

家犬和狼共用分类节点，按驯化身份分开收录。**手册：[`features/宠物图鉴.md`](./features/宠物图鉴.md)**。

- 识图：`domesticated` / `breed_zh` / `dom_evidence_zh`。只认生物本体；`null` 折野生。
- `domesticated=true` 进 `pet_collection_entries`，不进 `collectionEntries`。已收录混排两表；「已收录 N」= 两表之和。
- 树上挂种级节点，不新开家犬枝。
- 同一版本按分类 ID 与驯化身份查固定档。驯养豁免保护名录，仍按种查引入警报。
- 品种库只纠偏，写在该次观察上，卡上不设品种排。空 / 排除词展示「品种不详」；其余非空展示标准名或原文。驯养章出现在相册 / 开包 / 详情 / 图鉴；地图不标。
- 旧照片沿用原识图记录，按新表同步所有已开包和待开包的有效身份。

---

## 2. Cut 2（已收口）

主路径：上传 → `analyzing` → `pending_settle` → 开包 → `settled` → 图鉴。  
待开包 redact；弱结算不降稀有度；引入警示 UI 已有（名录命中才显示）。

**重识别与删除（易踩）**：重识别**必须**填修正文本（`POST /:id/reidentify`，前端 `ReidentifyDialog` 强制），结果**覆盖同一条观察、不另存**；重识别开始与删除都要先 `detachFromCollection`，否则图鉴留残档。

**纠正口径（已定 · 对应 early W3）**：认错只走「修正线索 → 重识别」。文字是辅助，**以照片为准、模型再判**。**不做**用户直接改学名 / 阶元 / taxonomy 并落库（那会砸识图与抽卡根基；见 `planning/03` Out `X8`）。早期「手改分类」措辞已废止，勿再当成待办。

---

## 3. Cut 3：稀有度与名录

### 3.1 理念

稀有度 = **旅行抽卡遇见价值**（收获感 / 好不好遇见），不是科研丰度，也不是公民科学上传量。

| 原则 | 含义 |
|------|------|
| 同身份同档 | 同一 `taxonKey` 和驯化身份共用一个评分，境内、境外、无 GPS 一致 |
| 中国视角 | 按中国普通旅行者在全球旅行时的遇见价值评定。实际拍摄地点仍用于地图、识图地点线索和当地引入提示 |
| 不叠首次 | 不挂钩「旅途/个人首次收集」 |
| 弱结算不降档 | 按可靠阶元对应类群查；full/weak 不打折稀有度 |
| 禁止物种硬编码 | 不靠科/属/种黑白名单刷分；靠普适判定键。物种不稀有一定有切实原因，找那个原因，别写死名字 |
| 保护级和引入提示 | 单独查标签。服务端不根据名录加减档 |
| 驯化身份 | 独立于宠物专题、拍摄场景和品种。植物及真菌的栽培型与普通型合并 |

### 3.2 离线定档

离线制作采用稀有度 1.0 标准。同一名录和评分版本下，分类节点 ID 与收集身份对应唯一档位。档位依次为 N、R、SR、SSR、UR、LR，灭绝 XR 单独处理。没有固定分的观察保留识图结果和照片，不临时补档，不调用答题模型。

### 3.3 识图、结算与收录

1. 识图记录保存原学名、可靠阶元、父链和可用的本体证据。通过本地名录统一异名。存在有依据的多个候选时，可复判一次分类。仅确认上级时按可靠上级处理。
2. [结算](../apps/api/src/settle/rules.ts)按最终节点和身份查同一版固定表。种、亚种、属、亚属完整结算，科、亚科、族、亚族、总科弱结算。分类链保留真实亚级，目及以上不独立发卡。点亮祖先不增加开包次数。
3. 观察、普通及驯化图鉴只存当前档。旧开包时间和已开包状态保持，旧评分全面替换。后台不能用问卷重判。合并或更换身份时保留原照片，通过账号限定的旧链接找到当前卡。
4. [迁移与验收](../apps/api/scripts/taxonomy/README.md)在隔离副本执行。删除所有版本的共享评分缓存及判据，旧分只存在于切换前的回滚备份中。

### 3.4 版本与运行配置

- `BIOTRACE_CATALOGUE_MODE=fixed` 是默认模式。生产只读通过发布检查的名录和固定表。两库路径由 `BIOTRACE_CATALOGUE_PATH` 和 `BIOTRACE_SCORES_PATH` 指定，随库提供各自的版本与校验文件。
- `preview` 只供隔离测试。生产拒绝预览文件、未迁移数据库及不配套的版本。运行中没有旧判卷回退路径。
- `BIOTRACE_PHOTO_REVIEW=1` 只开启有边界的候选复判，不提供评分输入。

### 3.5 引入/关注种警示（与稀有度分通道）

产品原则（见 [`planning/05-技术方案.md`](./planning/05-技术方案.md) C.4）：结算揭示；文案「当地引入/关注种」；国家级；无国家不警示；**仅种/亚种可靠识别**才警示；**不**折进稀有度。驯养不另开例外：按折叠后的种查表（家犬 = `Canis lupus`）。  
（相对 05 旧表述「弱结算能对上名录仍可警示」：已废止，以本节与代码种级闸门为准。）

```text
computeSettle
  → resolveIntroducedAlert（introduced/）
      → 无国家 / 非种级可靠识别 → false
      → 查 introduced-index ∪ introduced-seed overlay
      → 二项名精确匹配（禁止属名模糊）
  → 写 alertIntroduced → 开包/详情/图鉴与保护名录同一行芯片（`tags`）；相册格仍用 intro-tag
```

| 文件 | 职责 |
|------|------|
| [`introduced/`](../apps/api/src/introduced/) | 匹配与加载 |
| [`introduced-index.json`](../apps/api/data/introduced-index.json) | 公开主索引：GRIIS Country Compendium（全球）+ GBIF GRIIS-China 覆盖 CN |
| [`introduced-seed.json`](../apps/api/data/introduced-seed.json) | 手写补丁（漏种/别名，如清道夫） |
| `apps/api/scripts/build-introduced-index.ts` | 重建索引：`pnpm --filter @biotrace/api introduced:build`（可缓存 Compendium CSV） |
| `apps/api/scripts/smoke-introduced.mjs` | 命中/不命中冒烟（含 JP/US 样例） |

名录口径：保留 Compendium 全部引入/外来记录（**不**仅 `isInvasive`）。TW/HK/MO 源行（若有）并入 `CN`，与结算 `iso3166` 一致。  
图鉴：`GET /api/collection` 对野生种聚合「任意已结算**野生**观察曾 `alertIntroduced`」；宠物卡对驯养观察做同样聚合。驯养**不豁免**引入提示：家犬与狼同种，当地不产这种就亮。  
相册：已结算且本条 `alertIntroduced` → 格内更小一档轻标（字段已有，不改 API）。开包/详情不再用整条横幅。

验收锚点（种级 + 有国家）：CN 红耳龟 / 福寿螺 / 非洲大蜗牛类 → 警示；JP 牛蛙、US 斑马贻贝 → 警示；无 GPS、仅科/属、麻雀等本土常见 → 不警示。

### 3.6 验收标准

同一身份在不同国家、无定位、换封面和共享时取同档。历史评分变化仅用于评估影响。验收以来源完整、身份去重、同身份父子顺序和重复处理不发奖为准。

### 3.7 代际演化（简史）

三代都推翻过一次。留着是为了别再走回头路——每一代的死因都是**下一代的设计约束**。

| 代 | 做法 | 死因 |
|----|------|------|
| 一代 · GBIF 计数 | occurrence 数量分档 | 量的是公民科学上传量，不是好不好遇见。城市常见种上传多，冷门无脊椎上传少，方向常常反 |
| 二代 · 模型选桶 | 模型从 8 个近义桶名（`scarce`/`hard`/`legend`…）里单选 | 靠形容词区分，模型分不开，会偏心某一个桶 |
| 三代 · 频次 + 偏移 | 模型答 0–5 频次定基础档，再用 `1.2×向往 − 0.7×成群 + 0.5×难拍` 偏移 ±1，另加害虫/灭绝两道硬闸 | 两条致命：**频次本身就是要判的结论**，让模型直接估等于把整个判断交给一次含糊的自我评估；**害虫闸一票否决一次能错 4 档**（判错直接 UR→N，实测锁死野猪），而修好它的唯一办法是往 rubric 里写物种清单，违反「禁止物种硬编码」 |
| 四代 · 原子量表（已退役） | 12 道题与名录加权 | 不再在线判卷或保存答卷 |
| 五代 · 固定表 | 离线统一审阅，识图后按分类 ID 和身份取档 | 版本与迁移同步验收 |

## 4. Cut 4：腾讯云部署

- **操作手册（唯一入口）**：[`OPS.md`](./OPS.md)（架构背景见其附录 A）
- 仓库已含：`Dockerfile`、`docker-compose.yml`、`deploy/*`；生产项 `CORS_ORIGIN` / `COOKIE_SECURE`
- 规格：2C2G40G、Ubuntu 22.04/24.04；SQLite + 本地盘；不上 COS
- **主线不再代劳上机**；购机/DNS/证书/compose 按 [`OPS.md`](./OPS.md) 由部署侧完成并跑冒烟清单（现网 `DEV_AUTH=0`，假登录只在本机可用）

## 5. Cut 5：账号登录（邮箱+密码）

- **主路径**：`POST /api/auth/register` / `POST /api/auth/login`（邮箱+密码）→ 设 `bt_session`；`/me` 滑动续期（约 90 天）。
- **不强制验邮**：假邮箱可注册；收不到信则无法找回。
- **找回**：`POST /api/auth/request-reset` → Resend 发 **6 位码** → `POST /api/auth/reset-password`（App 内填码，利 Android）。
- **「我的」**：昵称、改密、退出；外观切换皮肤（`daylight` / `clear`），写入账号 `users.theme`，换端跟着走（本机 `bt_theme` 只作首屏缓存）；**平台识图日额度与自备 OpenAI 兼容 Key**（见 §1.7 / [`features/识图护栏.md`](./features/识图护栏.md)；后台可查看/清除，见 [`features/管理后台.md`](./features/管理后台.md)）。
- **UI**：登录页默认只露登录；注册与找回切卡，不并排抢主按钮。
- 本机可 `DEV_AUTH=1` 开发登录；生产 `DEV_AUTH=0`。测试库可清（密码模型不迁移旧魔法链接用户）。
- 发信仍用 Resend（`RESEND_API_KEY` + `MAIL_FROM`）；日常登录不发信。

## 6. Cut 6：Android 薄壳（侧载）

- **手册**：[`features/Android套壳.md`](./features/Android套壳.md)
- 形态：Capacitor WebView，`apps/mobile`；`server-url.txt` / `BIOTRACE_SERVER_URL` 指向线上站点（当前 `http://公网IP`）
- cleartext + 相机/相册权限已配；**不上架**；与后端部署不冲突（只读站点）
- 服务器侧 HTTP 阶段保持 `COOKIE_SECURE=0`，`APP_ORIGIN`/`CORS_ORIGIN` 与壳内地址一致（见 [`OPS.md`](./OPS.md)）

## 7. 后置

- ~~旅途元数据增强（时间 / 地点摘要）~~：已做——自动聚合 + 可选手填覆盖（见旅途列表 / 管理旅途）
- ~~识图账号日额度 / 自备 Key~~：已做——见 §1.7
- ~~共享旅途相册~~：已做——见 §1.8；好友 / Feed / 广场仍后置
- 完整分类树动态够格（现为固定阶元门槛）；对象存储
- iOS / Play 上架 / 备案后 HTTPS 域名 + App Links
- IP / 全局限流、识图用量看板（护栏明确不做项）

---

## 8. 文案与术语

- [`packages/messages`](../packages/messages) 为**唯一**用户可见文案表；禁止在 `apps/web` / `apps/api` 业务代码写死中文句子（见 `.cursor/rules/messages-glossary.mdc`）
- 删除观察用应用内确认弹层（不用 `window.confirm`）
- 删除旅途确认语：key `trips.deleteConfirmPhrase`（文案在术语表）

---

## 9. Web 皮肤主题

已拆为独立专题：**[`features/皮肤主题.md`](./features/皮肤主题.md)**（token 表、加皮肤清单、明确不做）。

要点：色/字/圆角写在 `themes/<id>.css`，结构只用 `var(--*)`，换物件或演法走槽位，**流程页不写死品牌色、不为换皮分叉页面**。加功能清单见 [`.cursor/rules/web-themes.mdc`](../.cursor/rules/web-themes.mdc)。

## 10. 管理后台

独立产品面，与用户登录、共享旅途「管理员」都分开。

**手册：[`features/管理后台.md`](./features/管理后台.md)**（页面、识图线路、密钥、存储、明确不做）。

运维入口与引导账号只在 [`OPS.md` §8.1](./OPS.md)。
