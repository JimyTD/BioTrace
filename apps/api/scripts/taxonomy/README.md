# BioTrace 统一分类底库 · 离线预览

## 最新断点 · 本地发布包 1

本地运行包 `../out/taxonomy-release-1.zip`只提供成对的名录、评分表、两个校验文件、验收摘要和资料声明。它没有应用库、照片、私密复核记录或旧评分。打包不改变线上状态。

从已验证的 RC3 构建一次时使用 `python -B package_release.py`，再运行 `python -B world_ledger.py release-1` 和 `python -B verify_release.py --archive`。已有产物只需 `python -B verify_release.py` 复核。原始导入统计保留在 `source_gate`。构建器核对每类原始记录、确认目标、有效上级和生僻依据，验证通过后才生成独立的运行检查记录。禁止直接改草稿标记。

在 `apps/api` 运行以下本地回归，变量 `$sample`、`$forms` 为旧脱敏样本和对应复核表。浏览器测试另需已构建的隔离 Web 包，见下文。

```powershell
$env:BIOTRACE_CATALOGUE_PATH = (Resolve-Path scripts/out/taxonomy-release-1/catalogue/catalogue.sqlite).Path
$env:BIOTRACE_SCORES_PATH = (Resolve-Path scripts/out/taxonomy-release-1/scores/scores.sqlite).Path
node --import tsx scripts/taxonomy/check-api.mjs app-13 --released
node --import tsx scripts/taxonomy/check-world-zh.mjs --released
node --import tsx scripts/taxonomy/check-replacement.mjs $sample $forms --released
node --import tsx scripts/taxonomy/check-browser.mjs app-13 --released
```

正式切换必须另行获准。切换点应暂停写入，排空分析任务，保存最新的完整 SQLite 一致性备份及照片关联。复核表不能按行号复用。以下命令在隔离环境中查验身份并生成新副本，不在服务进程内执行。不要将复核文件、用户备份、ID 或原始模型说明放进仓库。

```powershell
node --import tsx scripts/taxonomy/bind-review.ts --sample $sample --review $forms --copy $copy --out $bound
if ($LASTEXITCODE -ne 0) { throw 'Stop and reconcile changed observations' }
node --import tsx scripts/taxonomy/replace-scores.ts --released --copy $copy --review $bound --out $converted
```

重新绑定仅按分类键、学名、中文、可靠阶元、原身份、结算类型、主体类型与两份分类链的完整组合提出匹配。每组数量必须相同且组内判断一致。任何新增、缺失或有歧义的组都停止自动转换，退出码 2 的文件不是有效复核表。身份匹配不是照片鉴定，切换时还要核对最新识别说明及新增数据，尤其是从原描述补判的两条驯化记录。

## RC3 全球中文名优先批次

本机进度和备份参见工作档案「稀有度全球评分进度」。RC2 作为本轮不可变的起点。RC3 保留旧键，增加 14,230 个位置，并在独立变更表记录两条既有档位修订。两版都是草稿。最新续跑使用 `taxonomy-world-zh-r1/release-1/progress.sqlite`，不要重复派发本轮目标。

在本目录运行 `python -B world_zh.py status` 核对 36 份封卷，`python -B world_merge.py` 查看约束，`python -B check_world_progress.py` 验证当前进度库和版本。为恢复干净副本而重新生成时，先有 RC2 与冻结答卷，再按 `world_ledger.py before`、`world_release.py`、`world_ledger.py after` 的顺序运行，只在缺少相应输出时生成。生成器拒绝覆盖。

在 `apps/api` 下，使用 `scripts/out/taxonomy-fixed-rc3/` 的名录和评分库运行以下检查。历史测试通过环境变量明确指定同一版本的两库，见下文的隔离条件。

```powershell
$env:BIOTRACE_CATALOGUE_PATH = (Resolve-Path scripts/out/taxonomy-fixed-rc3/catalogue/catalogue.sqlite).Path
$env:BIOTRACE_SCORES_PATH = (Resolve-Path scripts/out/taxonomy-fixed-rc3/scores/scores.sqlite).Path
node --import tsx scripts/taxonomy/check-world-zh.mjs
node --import tsx scripts/taxonomy/check-api.mjs app-12 --world-zh
node --import tsx scripts/taxonomy/check-replacement.mjs $sample $forms
node --import tsx scripts/taxonomy/check-browser.mjs app-12 --world-zh
```

## 固定档迁移和回滚

当前业务只使用固定表。名录、评分文件和应用库配套，旧评分库不会在启动时被原地清理。不直接把本次代码部署到仍在使用旧库的实例。

### 中国组收尾与资料许可

先完成下文的 RC1，再执行 `python -B closeout.py`，生成独立的 `../out/taxonomy-fixed-rc2/`。保留前一包全部档位。中国目标中新增 157 个固定档，另有 37 个补充评分，含辅助上级和本轮抽查发现的海外空档。人属和人明确排除，没有其他中国目标空档。未归一的来源行不等于可评分的独立分类节点。原导入检查仍随包保留，不代表可以自动上线。

- 原卷确认为生僻时，只跳过暂未采信的中间层，找到最近有普通答案的同身份有效上级，再按原规则加一次。不能越过尚未审阅的有效上级。区分无独立认识和未排到判卷。
- `closeout-answers.txt` 记录补答。`closeout-review.json` 单列存续专审、依据和中文补充。仅已确认灭绝的三个种和本名录中只含白鲟一个物种的白鲟属进入 XR。野外灭绝与存续未明不自动使用 XR。
- [来源、许可与版本](../../../../docs/wip/分类资料与许可.md)按个人非商业用途记录。应用署名位于「我的 → 关于 → 分类资料与许可」。保留相应链接和改动说明。

### 本地验收

在本目录运行 `python -B serving_bundle.py` 生成独立的 `../out/taxonomy-fixed-rc1/`。输入是下文的第五版和 app-10。已有目录不会被覆盖。输出文件包含 `catalogue/catalogue.sqlite`、`scores/scores.sqlite`、各自的 `report.json` 和覆盖报告 `scope.json`。名录包移除制作阶段的评分导入、候选和派单表，固定库只提供一份档位。旧版标定资料不进入应用库。

从 `apps/api` 执行以下检查。`$sample` 是仅含匿名账号和业务关联的精简副本，`$forms` 是与它的摘要一致的身份表，均在本机系统临时目录。测试按当前应用结构补齐模拟字段和两条不同版本的测试缓存，不读取线上图片、凭据或真实缓存内容。

```powershell
$env:BIOTRACE_CATALOGUE_PATH = (Resolve-Path scripts/out/taxonomy-fixed-rc2/catalogue/catalogue.sqlite).Path
$env:BIOTRACE_SCORES_PATH = (Resolve-Path scripts/out/taxonomy-fixed-rc2/scores/scores.sqlite).Path
node --import tsx scripts/taxonomy/check-api.mjs app-11 --closeout
node --import tsx scripts/taxonomy/check-closeout.mjs
node --import tsx scripts/taxonomy/check-replacement.mjs $sample $forms
```

使用 Node 24 和已安装的 Playwright。在 `apps/web` 运行 `pnpm exec vite build --outDir ../api/scripts/out/taxonomy-ui-closeout`，再在 `apps/api` 运行 `node --import tsx scripts/taxonomy/check-browser.mjs app-11 --closeout`。可用 `PLAYWRIGHT_CORE` 指定本机模块。两套主题均使用隔离路由和虚构测试卡，检查旧链接、图鉴、地图标记、亚种、索引和两种树视图。

### 离线转换

以下命令只在隔离工作区转换完整备份。输入为已关闭、无旁文件的 `*.copy.sqlite`，输出使用同一文件系统上的全新 `*.copy.sqlite`，输入输出与身份表均使用系统临时目录下的绝对路径。转换时使用真实应用表结构而非上述精简样本。工具不连接运行库，不自动替换文件。

```powershell
node --import tsx scripts/taxonomy/replace-scores.ts --local-preview --copy $copy --review $review --out $converted
```

- 转换前核对文件指纹、复核范围、共享来源、旧卡与未开包记录。身份表格式见下文。任何在途观察、旧卡无来源或一对多拆分、缺分、疑义及版本错误均停止，保持输入原状。
- 在新文件中事务写入。只替换当前档和归属，保留原识别与开包状态、时间和媒体关联，待开包不入图鉴。按账号保留旧卡或建立跳转，不跨账号查找。移除整张共享评分缓存表，清除行政日志中旧判据与分值。校验结果、压实数据库后才提供新文件。重跑需从原备份另建输出，已转换副本禁止再次套用旧结论。
- 目前文件仍为候选。生产模式会拒绝这些文件。发布前需明确资料使用许可及未决条目的处理范围，完成对应的正式版本校验。实际获准切换时，先冻结写入、排空任务、备份并校验最新完整库与照片关联，按最新记录重新绑定复核结果。只有已发布的配对文件可用 `--released` 取代 `--local-preview`。不能把候选库改标签、删门禁或套用旧匿名编号。
- 程序经 Git 部署，配套名录、固定表及转换后的用户库同步切换。写入仍冻结时复核各入口，失败时恢复上一版程序、配置与原始备份，校验后才恢复写入。若已产生新观察，先保护新增数据并做差量恢复，不能直接用旧备份覆盖。服务没有旧分开关，也没有旧分字段。

## 历史收藏试刷 · 第五版与 app-10

2027-01-02　第二次试刷 采用 `taxonomy-v5-collection-r3` 和 `taxonomy-grades-collection-r1/app-10`。这两份文件是成对的本地预览，只用于已批准的离线试刷。项目正式配置未变。下文第四版仍可独立复算。

1. 在本目录运行 `python -B collection_supplement.py`，从第四版复制一份独立草稿，按 `collection-supplement.json` 补入学名、中文、驯化名和目标，冻结题目。只在新目录构建，已有产物不重复生成。
2. 在该批次目录保留原始 `answers.txt` 和 `manifest.json`。按 `collection-lineage.json` 复核旧父链并补齐驯化上级。运行 `python -B collection_lineage.py`，再运行 `python -B collection_scores.py`。后一步校验同身份祖先、连续生僻、原评分和新增答案。单独保留两库的 `report.json`。全部文件保持草稿状态。
3. 复算已有产物时直接运行以下命令。测试不连接生产服务。

```powershell
Push-Location ../..
$env:BIOTRACE_CATALOGUE_PATH = (Resolve-Path scripts/out/taxonomy-v5-collection-r3/catalogue.sqlite).Path
$env:BIOTRACE_SCORES_PATH = (Resolve-Path scripts/out/taxonomy-grades-collection-r1/app-10/scores.sqlite).Path
node --import tsx scripts/taxonomy/check-identify.mjs taxonomy-v4-cn taxonomy-v5-collection-r3
node --import tsx scripts/taxonomy/check-collection.mjs
node --import tsx scripts/taxonomy/check-branch-scores.mjs app-10 --collection
node --import tsx scripts/taxonomy/check-api.mjs app-10 --collection
node --import tsx scripts/taxonomy/migration-smoke.mjs
Pop-Location
```

运行真实历史的只读演练时，在 `apps/api` 使用同一对环境变量。将已授权的脱敏副本和本地身份复核结果置于系统临时目录的独立子目录。输入须为绝对路径、完整关闭的单文件副本。省略 `--review` 可对照仅靠结构化字段的结果。

```powershell
node --import tsx scripts/taxonomy/migrate-shadow.ts --local-preview --copy $copy --out $newOutput --review $review
```

复核文件仅接受 `{"sourceSha256":"副本摘要","forms":[["观察代号","O"],["另一观察代号","D"]]}`。每条有效已开包记录恰好一次，不能指定名称、档位或目标卡。旧键仍用于关联原卡和共享记录，复核身份只作用于新投影。临时文件不能进仓库。副本发生变化后须重新比对记录，禁止按行号移植结论。演练不改数据库，不发奖励。

## 中国覆盖基线 · 第四版名录与 app-9

本机输入为 `../out/taxonomy-v4-cn/catalogue.sqlite` 和 `../out/taxonomy-grades-cn-r2/app-9/scores.sqlite`，各自目录的 `report.json` 必须随库保留。正式服务仍沿用既有配置。当前代码默认使用 `fixed`，已移除旧评分模式。显式 `preview` 仅供非生产的隔离数据库，`fixed` 只接受已发布且无阻断的版本。启动时核对两份文件的校验值、名录版本、评分版本与行数。错误版本不能自动回退到在线询价。当前文件没有发布标记。

### 离线回归

在 `apps/api/scripts/taxonomy` 下运行以下 PowerShell。测试通过内存库或自行创建的临时库隔离测试数据，使用合成观察，不会迁移真实用户记录。

```powershell
$env:PYTHONUTF8 = '1'
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v4-cn'
$env:BIOTRACE_CATALOGUE_PATH = (Resolve-Path ../out/taxonomy-v4-cn/catalogue.sqlite).Path
$env:BIOTRACE_SCORES_PATH = (Resolve-Path ../out/taxonomy-grades-cn-r2/app-9/scores.sqlite).Path
python -B -m unittest discover -q -p 'test_*.py'
python -B audit_branches.py run-9
& '../../node_modules/.bin/tsx.cmd' check-branch-scores.mjs app-9 --v4
& '../../node_modules/.bin/tsx.cmd' check-api.mjs app-9 --v4
Push-Location ../..
node --import tsx scripts/taxonomy/migration-smoke.mjs
node --import tsx scripts/taxonomy/check-vision.mjs
Pop-Location
```

需要联调时另指定一个全新的临时 `DATABASE_URL` 和 `UPLOAD_DIR`，开启 `BIOTRACE_CATALOGUE_MODE=preview` 及 `IDENTIFY_MOCK=1`。不要指向原有用户库。原图复判由 `BIOTRACE_PHOTO_REVIEW=1` 单独启用，默认关闭；模拟模式不会发请求。真实请求仅在需要消歧的照片上走首判账号、模型与配额，限一次，去除原图元数据。服务端判定从已固定的名录读取，没分时保留照片，不调用旧稀有度模型，也不按缺档补 R 或 SSR。

浏览器回归使用独立本地资源包。在 `apps/web` 下运行 `pnpm exec vite build --outDir ../api/scripts/out/taxonomy-ui-smoke`，再到 `apps/api` 运行 `node --import tsx scripts/taxonomy/check-browser.mjs app-9 --v4`。需要本地 Playwright 与 Chromium，支持使用 `PLAYWRIGHT_CORE` 指向本机模块。该检查不启动对外服务，不请求线上地址。

### 来源与复算

1. `prepare.py` 从第二版冻结输入派生第四版，复用同一批有指纹的拼写候选。使用下文第三版构建顺序，输出目录改为 `taxonomy-v4`，版本设为 `biotrace-cn-global-preview-4`。再设置输出目录 `taxonomy-v4-cn`，调用 `supplement_zh.py --base taxonomy-v4`，继续执行 audit、review、coverage_project 与 grade_dependencies。第三版原件保持冻结，禁止在原目录重跑覆盖输入。
2. `branch_sweep.py` 在三版 run-6 上冻结 40 个互斥盲判包，每个包有完整 TSV 和压缩父链。压缩行以 @ 加保留的祖先数量开头，其余是新的父链后缀。已完成的 15,797 条原答留在 r1，不能覆盖。类别冲突修正在第四版执行。即使同名，一个昆虫属也不能仅凭同门去匹配甲壳或蛛形动物的属。
3. 第四版 `branch_rebase.py` 审核来源 ID、阶元、完整父链、例举成员与原答指纹，签出新的 r2 清单。更换分支的旧例子单列。run-7b 是加入跨暂定层级的上下界核对后的初次复算。未采信的层级只在比较高低时穿透，不能给生僻奖励提供依据。
4. `branch_last.py` 用于新增缺口和有争议判断的独立复审。`branch_bounds.py` 分别生成上下级冲突和旧事实核对表。只有提供原始成员反证、经独立复核并符合允许区间时才可修正上级。旧答与新档的差异在 revisions.tsv，原始材料不改动。
5. 在 r2 已有原答的情况下，可用以下命令得到独立的重复构建。发布目录及其输入均不应覆盖。

```powershell
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v4-cn'
$v = Get-Content ../out/taxonomy-grades-cn-r2/run-9/report.json -Raw -Encoding utf8 | ConvertFrom-Json
$jobs = @($v.answer_sha256.PSObject.Properties.Name | Where-Object { $_ -notin $v.group_inputs.PSObject.Properties.Name })
python -B branch_grades.py run-local9 --extra $jobs
python -B branch_progress.py run-local9
python -B audit_branches.py run-local9
python -B grade_bundle.py run-local9 app-local9
python -B branch_receipt.py app-local9
```

应用包只在中国目标之外附加通过兼容性检查的全球旧分，不能把暂缓的中国目标再从全球旧分补回来。表中缺失的键保持未定。held.tsv 里列出的技术占位不进入 SQLite。实际旧库切换前另做授权副本上的 `migrate-shadow.ts` 演练，先核照片、共享归属、封面和旧链接，禁止直接操作运行库。

## 第三版历史流程 · 中国上级复判与评分复算

工作目录为 `apps/api/scripts/taxonomy/`。输入固定在 `../out/taxonomy-v3-cn/`，复判成果与它分开保存在 `../out/taxonomy-grades-cn-r1/`。以下工具只做本地核对和候选档预演。原名录、旧分与实际派发门禁保持不变。

1. `branch_batch.py` 校验输入版本、三组评分去向、覆盖清单及去重结果，按优先级取上级并包含未决祖先。每个输入都用分类 ID 加收集身份定位，附有效父链、可用别名与代表成员。初判隐藏旧分。已建立同名批次时拒绝覆盖。
2. 每个分组只交付一个 UTF-8 的 `answers.txt`，严格按输入序号，使用第十一轮固定题面和原校验器。任何重复行、遗漏、错误阶元、跨身份、异常取值和超出候选的标识都不能通过。复判可见旧据与具体矛盾，保留原答。生僻资格须有强模型明确判断，不从缺行推断。
3. `branch_followup.py` 可按旧优先级、实际缺失路径、已有常见档的上级、异名合并冲突及脊椎动物分支划出互斥的新题组。复判只发给有具体冲突的受审节点。使用 `--reserved` 排除同时在做的题组。接收同键的后续答卷须有明确的修订来源。
4. `branch_grades.py` 逐条核对原答、等级和三组旧表。新分在问卷允许范围内同时受上级和已知成员约束，无法同时满足则待查。不按旧分取最高档。仅有生僻记录时，按最近有依据的同身份上级升一次，最低 SSR 最高 LR。中途缺档则等上级。换属后可复用单一普通旧答的前提是接受名关系与作者唯一吻合，或同名上级在中国名录下的成员集合一致，且新父链完整、阶元、身份、上下级约束通过。
5. `audit_branches.py` 从导出表和 SQLite 回读，核对输入输出摘要、成员范围、生僻依据和所有可比上下级。使用 `branch_progress.py` 分开报告自身有候选分与全路径有候选分的数量。后者只是本地验收指标，不能代替发布验收。
6. 主显示名在来源优先级相同的情况下，先取当前接受学名自身的中文标签，保留异名的中文作为可搜别名。`preferred-names.tsv` 对照冻结清单，名称修正不改分类或收集身份。

**当前检查点的只读验收**（run-6）

```powershell
$env:PYTHONUTF8 = '1'
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v3-cn'
python -B -m unittest discover -q -p 'test_*.py'
python -B audit_branches.py run-6
& '../../node_modules/.bin/tsx.cmd' check-branch-scores.mjs run-6
```

复算前请核对 manifest 和 packet.json 的版本，旧批次被引用时不得重建对应冻结输入。每次写入新目录，禁止复用已完成的 run 名。下例复算第六批，初批五组无需重复传入。目录中的 `report.json` 保留输入、原答与评分文件校验值。

```powershell
$recheck = Get-Content ../out/taxonomy-grades-cn-r1/run-6/report.json -Encoding utf8 -Raw | ConvertFrom-Json
$packets = @($recheck.answer_sha256.PSObject.Properties.Name | Where-Object { $_ -notin $recheck.group_inputs.PSObject.Properties.Name })
python -B branch_grades.py run-replay6 --extra $packets
python -B branch_progress.py run-replay6
python -B audit_branches.py run-replay6
& '../../node_modules/.bin/tsx.cmd' check-branch-scores.mjs run-replay6
```

`scores.sqlite` 只保存属于本次范围的候选分。缺项与专审不发卡。评分版本绑定本次逐条展开表，分类版本单独校验。存续状态待核、人类不可收录和明确的专家复核项目在 `separate.tsv`，不进入普通补判。异名归并时仅在旧分完全相同、观察单位一致且当前接受名有完整普通答案的条件下，才可用该答案解释原本标生僻的别名。所有来源指针继续保留。全部旧答均明确为生僻时可按新上级复算，不能对同一连续生僻分支反复升级。

对应一期计划的名录兼容阶段。只有本地数据导入、交叉核对和只读查询。程序不访问业务库、识图服务或外网，不启动新评分。当前库是草案，默认拒绝作为正式库打开。

## 本地复现

Python 3.12，SQLite，已安装项目 Node 依赖。进入本目录运行。数据输入来自 `../out/` 下的 A、B、C 三个冻结工作目录和协调目录，均被 Git 忽略。缺档时先恢复相同快照，不可用空集代替。2023 中国名录、既有 GBIF 补链、全球 COL 2025 的原始归档和分区规则见各区 source/manifest.json 及协调区 archive.json。使用和发布另核来源许可。

```powershell
$env:PYTHONUTF8 = '1'
python -B ingest.py
python -B backbone.py
python -B align.py
python -B grades.py
python -B audit.py
python -B -m unittest -v test_catalogue
& '../../node_modules/.bin/tsx.cmd' check.mjs
& '../../node_modules/.bin/tsc.cmd' -p ../../tsconfig.json --noEmit
```

- 默认输出 `../out/taxonomy-v1/`。全量构建占用数 GB 磁盘，须在有足够内存的本机运行。阶段文件只在校验后改为正式文件名。导入器拒绝覆盖已封好的数据库。可用 `$env:BIOTRACE_CATALOGUE_DRAFT='taxonomy-v2'` 指定新目录。用 `python -B backbone.py --previous ../out/taxonomy-v1/catalogue.sqlite` 继承旧的概念注册表。首次运行不传 previous。
- `sources.sqlite` 保存来源记录、原归属、异名断言、区域线索、未入表记录和评分输入。旧分区归属只用于检查输入有没有串区。外部记录由带版本的 source 和 external 联合定位。新名录接入须使用新来源版本并核验指纹。
- `backbone.sqlite` 和 `aligned.sqlite` 是中间产物。`catalogue.sqlite` 是只读预览。每个文件对应一版，随同 `report.json` 保存。上级、学名和显示名可以变，首次注册使用带来源版本的记录身份确定内部编号。新版本外部 ID 变化时，必须在 decisions.json 的 bindings 显式绑定审核过的旧 ID。合并和拆分可在 changes 记录关系及依据。禁止按名称重算已有身份。旧注册概念不会在新快照中重新分配。
- `decisions.json` 的 extensions 记录按项目采纳的分支。稻属示例保留中国名录有依据的两个亚种。全球来源的原始异名断言保留在 sources.sqlite。未裁决关系不发永久业务键。中国版中缺少全球对应的记录可能是有效的补充、拼写差异或来源错误，不能静默丢弃。
- `align.py` 按界和阶元比较学名、命名作者及分类链。名称中的连字符变体只提供线索，不能独立决定身份。已确认的下级可为同名父级提供证据。多候选单列。自动归一只是草案，仍需审阅。仅当有充分依据且无冲突时才允许后续发布。
- `grades.py` 只重映射旧分，检查归并、同身份祖先、上下级顺序和最近有依据的生僻上级。多对一即使旧档相同也保留审查项。没有数据的空档不等于生僻。兼容未通过时，数据库拒绝插入扩量派单。门禁通过后还需按身份核定覆盖目标。
- `audit.py` 只读库，重新导出报告与台账。cn-identities 每个中国来源节点一行，cn-review 每个建议目标一行，按来源 ID 才能统计节点；previous-splits 追踪旧派单中多条全球记录指向一个中国节点的情况；grade-ledger 逐条追溯三组评分；merged 按目标与身份分组核查多条输入；cn-evidence 为各来源覆盖线索，不能当作已确认的物种总数；source-hold 保留导入前隔离记录。不同检查项有交集，不要直接相加。

## 与专题和业务的边界

`taxon` 表达分类树，`form` 表达普通型或驯化型，`encounter_policy` 读出评价口径和既有观察单位，`topic_member` 只将已有身份关联到专题。专题关联不能创建节点、重复卡片或评分。植物和真菌可以有栽培机会，不能写入 D。空的 topic 与 topic_member 是预留结构，正式的宠物入口、页面及玩家收录没有变动。专题内容不随这次构建发布。

`apps/api/src/taxonomy/catalogue.ts` 仅用于预览和验证，调用方传入只读连接。它提供节点、真实父链、分页下级、按界和可靠阶元消歧、卡片和归属查询。正式解析前还需要处理复判、可靠上级回退、未决名称、历史观察及版本切换，现有应用没有切换到这份预览。

当前门禁的统计指向不同工作。身份未解先查名录；档位合并有冲突时回看原答；外部父链变化后复核依赖项；区域记录需要核实适用性再计入缺档。不能把整个复核表重新交给模型打分。

## 保留第一版，对同一份输入复算映射

本次输出在 `../out/taxonomy-v2/`。第一版保持只读。以下命令用于空目录重建。若已存在第二版，请改用新的目录名和版本号。复算不访问在线服务，不触发评分。

```powershell
$env:PYTHONUTF8 = '1'
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v2'
python -B prepare.py ../out/taxonomy-v1 biotrace-cn-global-preview-2
python -B align.py
python -B grades.py
python -B audit.py
python -B review.py ../out/taxonomy-v1/catalogue.sqlite
python -B screen.py
python -B -m unittest -q test_catalogue
& '../../node_modules/.bin/tsx.cmd' check.mjs
```

1. `prepare.py` 核对输入、旧审计摘要、原始骨架和既有分支裁决。复制冻结的来源表和映射前骨架。更换名录、架构或人工分支裁决时应从原始归档另建版本，不能走这条复用路径。
2. 同名校验区分阶元和作者。姓名连接词的差异、单边漏记年份可作交叉线索。两边都有年份却不一致时，不能用它们证明作者相同。异名反查要求独立来源指向唯一同界、同阶元的目标，且有一致的作者信息。近似拼写单独不构成自动采信条件。
3. `intake.py` 重看原先导入时缺上级的记录。只将原始接受名、作者、明确的属及可用的科与全球有效种唯一吻合的行写入区域证据。保留首次隔离原因。已有全球 ID 不再新建。其他问题留在 `source-hold.tsv`。
4. `review.py` 校验旧内部 ID 对应的学名、阶元、父节点及物种汇总是否改变，生成 `alignment-delta.tsv` 和 `branch-impact.tsv`。后者每条依赖计一次，按受影响数量排序，区分旧上级未决、上级移位、中间层缺档、祖先复核等原因。不是派单表。
5. `regional-screen.tsv` 对尚无映射的原始记录做初筛。`screen.py` 再查同属近似拼写、词尾变化、其他来源的异名及同一作者在其他属使用相近种加词等疑点。只产生 `regional-preflight.tsv`，其中 proposal 表示初步未发现上述冲突，hold 保留触发依据。两者均不创建永久 ID 或评分任务。真实种级和种下节点分开统计。
6. `report.json` 和 `preflight.json` 分别列出主库、对账和筛查报告的指纹。`review.json` 汇总变更。所有输出仅限本地预览，兼容和发版仍需通过门禁。

### 中国来源补充节点的专业名录核对

本批绑定已冻结的 `../out/taxonomy-v2/` 和 4,913 个预筛候选。结果另存于 `../out/taxonomy-sources-r1/`。子目录里的 input、evidence、来源快照及各组说明是本地研究资料，保留出处与使用限制，不随应用打包。

以下为已有七份证据表时的离线复算命令。只更新本批汇总与候选增量，不动原库，也不触发识图、评分或发布。

```powershell
$env:PYTHONUTF8 = '1'
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v2'
python -B -m unittest -q test_catalogue test_regional
python -B regional_triage.py
python -B regional_stage.py
python -B regional_audit.py
```

1. 首次建批才执行 `regional_inputs.py`。它校验冻结输入，按 external 分五组，拒绝覆盖已建的输入文件。各组的 `summary.md` 记录取数范围、复算方法和缺口。另有 `regional_fetch.py` 联网取两个通用库的归档，`regional_check.py` 在本地核对归档校验值并提取记录。新快照要另建批次。
2. `regional_triage.py` 对账五组和两份辅助表。独立来源须提供能定位的接受名或异名断言。作者、阶元、父链、既有身份及冲突分别核对。镜像、同源、GBIF Backbone 和 NCBI Taxonomy 不能单独支持新增或归并。其他来源的作者或科名有疑点时暂停自动处理。缺失和明确冲突分开留痕。每个输入对应 `ledger.tsv` 一行，原始证据及补全字段见 `evidence-all.tsv`。
3. `regional_stage.py` 从冻结的来源和名录只读复算。新增用稳定候选 ID，异名只引用已有唯一目标。输出 `proposals.tsv` 和独立的 `delta.sqlite`，状态固定为 `draft-only`。它不含评分，不能作为业务库使用。
4. `regional_audit.py` 对账来源指纹、原库、候选 ID、父链、引文及导出表，写入 `audit.json` 和便于查阅的 `verified.tsv`。另列 `synonym-review.tsv`，其中 `one-with-author` 仅表示接受名、作者和阶元能定位唯一现有节点。即使 warnings 为空，仍须查明原名到目标的独立依据。所有待核记录均与候选增量隔离。

### 179 条异名的复核

第二轮固定输入为第一轮的 `synonym-review.tsv`。单独写入 `../out/taxonomy-synonyms-r2/`。仅补充现有节点的归并建议，不向第一轮和原库写入记录。

```powershell
$env:PYTHONUTF8 = '1'
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v2'
python -B synonym_regional.py
python -B synonym_review.py
python -B -m unittest -q test_catalogue test_regional test_synonym_review
```

- 上述离线复算使用已下载的四个地区原表、第一轮的 TaiCOL 和三组补充证据。每组的原文范围与限制见本机 `summary.md`。首次下载地区原表使用 `synonym_archives.py`，会联网。冻结的包和摘要需一同保留。未取到的英国包不参与复算。
- `synonym_regional.py` 从来源原表的记录 ID 追到目标，保留状态、阶元、命名作者和引文。`synonym_review.py` 对账来源清单、版本、现有名称索引、作者及父链。两轮重复的 TaiCOL 记录在证据表中标作 `recheck`。真菌接受名括号中的认可作者标记依据 [ICN F.3](https://www.iapt-taxon.org/nomen/pages/main/art_f3.html)单独比较，须另有原名同作者且目标作者未附标记的记录印证，不改变全库作者匹配规则。
- `ledger.tsv` 记录主分流与全部疑点。`priority.tsv` 保留最初 18 个优先项，`aliases.tsv` 与 `aliases.sqlite` 只含本轮拟归并项。误拼、种与种下差异、不同命名主张、证据不足均不自动并入。`grade-impact.tsv` 只读比较相同身份的评分。禁止直接使用其中任一分数解决冲突。
- **第三版历史预览** 为 `../out/taxonomy-v3-cn/`。版本为 `biotrace-cn-global-preview-3b-zh1`。旧 `taxonomy-v3` 是测试中间稿，存在 6 条歧义异名误入问题，不能用于接入。已在 3b 修复，第三版中文构建与 3b 的分类和评分相同。

### 第三版复算与离线验收

输入为冻结的第二版、第一轮和第二轮专业资料，以及 `taxonomy-choices-r3/{animals,plants,other}/decisions.tsv`。各组的 summary、脚本和原裁决放在相应目录。三组分别处理 570、437、226 条，程序只接受原候选集内同界同阶的有效目标。任何输入变化都应在新目录复算。下列构建示例用于没有同名成品的本机，已有预览只需运行验收部分。

```powershell
$env:PYTHONUTF8 = '1'
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v3b'
python -B prepare.py ../out/taxonomy-v2 biotrace-cn-global-preview-3b
python -B regional_candidates.py
python -B project_alignment.py
python -B materialize_project.py
python -B grades.py
python -B audit.py
python -B review.py ../out/taxonomy-v2/catalogue.sqlite
python -B coverage_project.py
python -B grade_dependencies.py

$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v3-cn'
python -B supplement_zh.py
python -B audit.py
python -B review.py ../out/taxonomy-v2/catalogue.sqlite
python -B coverage_project.py
python -B grade_dependencies.py
```

1. `regional_candidates.py` 在分类快照内找相近拼写和换属、共用异名线索。旧输入相同时可以复用已校验的 spelling.json 与 spelling-candidates.tsv。`project_alignment.py` 先处理祖先，同时接受同级父名相同、年份相同等依据。中国地区补充按原始来源记录签发 ID。分类身份和名称显示独立。旧版的审核通过项须逐项保留。明确歧义的异名不能独立作为归并证据。
2. `materialize_project.py` 重算校验裁决后生成新的名录。已核多目标候选历史单列，避免把每个备选都当作已确认别名。旧库和原文不回写。`display_zh.py` 用原归档和现有项目上级名称构建中文主名与别名。`supplement_zh.py` 在新副本补充常见科属和旧批次已下载的 TaiCOL 名称，保留原写法及出处。Windows 使用系统简繁转换。其他平台保留原文。本地研究资料的使用许可仍需在发布前核对。
3. `coverage_project.py` 验证旧映射保持不变，逐条核对旧评分并按相反顺序回放键和分组。中国范围包含多路证据和必要祖先，按节点与驯化位去重。`grade_dependencies.py` 只生成离线复核建议。旧分有冲突、分支发生大变化和无依据的节点不得自动取最高档或套用生僻档。`grade-priority.tsv` 中的等待后代数只表示依赖，不保证一次都能解决。所有派发与发布门禁仍保留。
4. `src/taxonomy/identify.ts` 接收已有识图输出，最多调用一次注入的复判函数。实际线上调用未接通。`src/taxonomy/replay.ts` 在内存按原观察 ID 和修订号演练去重、树路径、封面、共享和旧链接，保留历史分，不发奖励。

**只读验收**

```powershell
$env:BIOTRACE_CATALOGUE_DRAFT = 'taxonomy-v3-cn'
python -B -m unittest discover -q -p 'test_*.py'
& '../../node_modules/.bin/tsx.cmd' check.mjs
& '../../node_modules/.bin/tsx.cmd' check-zh.mjs
& '../../node_modules/.bin/tsx.cmd' check-identify.mjs taxonomy-v2 taxonomy-v3-cn
& '../../node_modules/.bin/tsx.cmd' check-project.mjs
& '../../node_modules/.bin/tsc.cmd' -p ../../tsconfig.json --noEmit
```
