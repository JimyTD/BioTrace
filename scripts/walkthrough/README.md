# 本地走查台

**正式页面竖屏验收**：用正在运行的本地 Web 端口打开 `/devpages/field-check.html`。这个入口只把正式首页放进 390 × 844 的手机画幅，不接管登录，不修改 API 和存储。它使用当前 Web 服务代理的数据库，修改会实际写入该库，请在隔离测试库里操作。仅看原型则打开 `/devpages/field-tour.html`，两者分开。

**只看开包演示**：运行 `pnpm.cmd dev:web`，打开 [相纸显影对照](http://127.0.0.1:5173/devpages/settle-concept.html)。不需要下方的 API、登录和灌数据。入口和验收流程见[设计资产索引](../../docs/wip/设计资产索引.md#开包显影对照)。

改表现层（皮肤、结构摆放、动效）时用来**自己看见自己改出了什么**，以及给改造类改动做验收。

结论先说：**改造类改动（只搬结构、不改观感）的验收标准是「默认皮肤下改造前后逐像素 0 差异」**。
"看起来一样"不算验收——2026-08-25 就是靠肉眼过的，结果示意稿里打在卡纸下沿的说明字实现成了框外正文。

## 一次准备

```powershell
# 1. API（另开一个终端，别关）
pnpm.cmd --filter @biotrace/api start

# 2. Web dev server，端口固定 5190（shot.ps1 默认连这个）
pnpm.cmd --filter @biotrace/web exec vite --host 127.0.0.1 --port 5190 --strictPort

# 3. 建 dev 用户（浏览器访问一次，或让下面的 shot.ps1 跑一次也会建）
#    然后灌假数据：一条共享旅途 + 覆盖全部状态的九条观察
python scripts/walkthrough/seed.py
```

`shot.ps1` 会把 `dev-login.html` 拷进 `apps/web/public/`（那份已 gitignore，
不入库、发版从 git 干净检出所以也不会带上）。它做三件事：换一个 dev 会话、
标记引导页已看过、跳到目标路由。

## 截图

```powershell
# 旅途列表
powershell -ExecutionPolicy Bypass -File scripts\walkthrough\shot.ps1 `
  -To "/" -Out ".shot\before.png" -Width 430 -Height 932

# 指定皮肤
... -Theme clear

# 开包三个阶段（预览页认 ?phase= / ?rarity= / ?hold=1 / ?photo= / ?when= / ?where=）
# hold=1 让阶段停在原地不自己往下走——揭示只有几百毫秒，不冻住就只能截到它演完的样子
# photo= 换样张：默认那张 _sample-photo.jpg 是棕褐铜版画，判断不了「颜色显出来」这类效果
... -To "/dev/settle-art?phase=revealing&rarity=SSR&hold=1&photo=/themes/_demo/demo-photo-dragonfly.jpg"

# 落在开书动画里（预置交接）
... -To "/trips/<tripId>" -Extra "book=<tripId>"

# 落在照片飞行动画里：预置交接，进详情页就自己演，不必点鼠标
... -To "/observations/<obsId>" -Extra "lift=<obsId>&trip=<tripId>" -Wait 3000

# 登录页：它是「没有会话」时才出现的覆盖层，得跳过 dev 登录
... -To "/" -Extra "anon=1" -Theme clear -Out ".shot\login.png"
```

产物统一放 `.shot/`（gitignore）。

## 图鉴目录

`/devpages/collection-review.html` 并排展示清透和日光，iframe 内使用真实 `CollectionPage`、主题 CSS 与 390×844 竖屏尺寸。
下拉框可检查有收录、空收录、单张、无封面、长名称、加载、错误与缓存首帧；另有 refresh（延时刷新插入条目）、pet-error（宠物请求失败）、broken（失效封面）、large（5000 条）。数据仅在该独立走查页内替换 API 方法，不写库或账号。
`?width=320` 检查窄屏，`?width=720` 检查宽屏，`?live=1` 显示当前本地登录账号的正式页面。

静态校验（照片挑选、资源存在、两套 token 对齐）：

```powershell
pnpm.cmd --filter @biotrace/api exec tsx ../../scripts/walkthrough/collection-check.ts
pnpm.cmd --filter @biotrace/api exec tsx ../../scripts/walkthrough/reel-check.ts
```

树入口资源来自 `/devpages/collection-tree-art.html` 的 `Export PNG`。
它复用 `TreeScene` 的定稿几何，只在 poster 模式下固定镜头、透明底、单帧渲染，不改变正式树的构图或交互。
将导出的 PNG 作为下面命令的参数（省略时读取 `.shot/collection-tree.png`）：

```powershell
node scripts/walkthrough/collection-tree.mjs .shot/collection-tree.png
```

脚本校验非空与透明通道，收掉透明外边并保留安全边距，再生成两套资源包的 720×800 WebP。
入口图只作预览，树的真实点亮数量仍由页面上的计数和进入后的树展示。正式图鉴首页不创建 WebGL 上下文。

## 比对

```powershell
python scripts/walkthrough/diff.py .shot/before.png .shot/after.png
```

输出不同像素数、最大通道差、差异外接框；有差异时写一张 `*-diff.png` 把差异点涂红。

## 和风格示意页并排

`diff.py` 只能比两张同源截图。要验「示意页上那个东西到底做出来没有」，
得把示意和实现拼在一起看——这是**出过 `public/themes/*.html` 的皮肤在汇报前必做的一步**。

```powershell
# 示意页是多栏的，先切出要比的那一栏（x,y,w,h）
python scripts/walkthrough/side.py .shot/demo.png .shot/impl.png .shot/cmp.png --crop-left=24,172,381,728
```

两图按同高缩放后左右拼。分开看两张图都「像那么回事」，拼一起才看得出
卡纸下沿该有的字是不是跑到框外去了、片子是不是小了一圈。

## 拿改造前的基准图

工作区里改了一半也能拿到基准：把要比的文件临时 stash 掉，截一张，再 pop 回来。

```powershell
git stash push -- apps/web/src/styles.css apps/web/src/pages/TripsPage.tsx
powershell -ExecutionPolicy Bypass -File scripts\walkthrough\shot.ps1 -To "/" -Out ".shot\before.png"
git stash pop
```

## 四个坑

- **`-Width` 低于约 500 是假的**。Windows 上无头窗口有最小宽度，给 430 会按 500 渲染再裁成 430，
  于是你以为在看手机宽度、其实在看 500 宽的布局右边被切掉。逐像素比不受影响（两边一样宽），
  所以这个坑会一直藏着。真要验手机窗口宽度得改走 CDP 的设备模拟，现在没接。

- **`-Wait` 太小会挂住**。它是无头浏览器的虚拟时钟预算，而虚拟时钟在等网络时不走。
  相册页有「鉴定中」的观察时会一直轮询，预算给小了浏览器就永远不出图。默认 9000 够用，
  要截动画中间帧再往下调，调到不出图就是撞上这条了。
- **渲染是确定性的**。同一份代码连截两次应当 0 差异。先验这一条，再去解读改造前后的差异，
  否则分不清是改动还是噪声。虚拟时钟也是确定的，所以连中间帧都可重复——
  但**卡不准想要的那一帧**：虚拟时钟在等图片解码时不走，动画真正开演的预算值很窄，
  给 3000 可能停在「页面已淡出、飞行体还没画」的空档上。动作类改动最终仍得人工过一遍。
- **`cqw` 有 1/64px 的舍入**。从百分比换算成容器查询单位时会有零点几像素的偏移，
  逐像素比得出来、肉眼看不出。这类差异要在汇报里点名，不能当成 0 差异蒙混。
