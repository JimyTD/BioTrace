/**
 * 物种树的 WebGL 场景。框架无关 —— React 只负责挂容器、传数据、接回调。
 *
 * 从 prototypes/clear-tree/v2-roots.html 移植。原型里踩过的坑记在
 * docs/features/物种树.md「冠为什么不圆」等附录，改参数前先读那张表。
 *
 * ── 两套顶点缓冲 ────────────────────────────────────────────
 * tree 态（全树）与 fan 态（展开某一支）同时写进顶点属性，
 * 由 shader 的 uMorph 插值 —— 展开是连续变形，不是场景切换。
 *
 * ── 为什么展开层要单独一套高分辨率缓冲 ─────────────────────
 * 大树缓冲为省内存给深层枝只分 2~4 段（总览时它们只占几像素）。
 * 展开后同一根枝会放大到半个屏幕，2 段就是两条直线 —— 折线感的根因。
 * 全局提高段数太贵；展开时可见的枝最多几百根，单独给它们 10 段即可。
 */
import { formatRank, t } from "@biotrace/messages";
import { batchKids, FAN_BATCH, labelOf, orderKids, RANKS, type TreeNode } from "./treeModel";
import { lineage } from "./living/lineage";
import {
  type V3,
  add, bez3, dot, h01, kingdomHex, kvis, len3, lookAt, m4mul, nrm, ortho, persp, scl, sub, UP,
} from "./geom";

/** 每级枝的分段数，按 lvl+1 索引：主干/界/门/纲/目/科/属 */
const SEGS = [10, 8, 8, 6, 6, 4, 2];
const FOV = Math.PI / 4;
const BG: V3 = [0.933, 0.949, 0.965];
const GOLD = 2.399963;

const S = 62; // 扇形世界尺度
const FAN_LEN = [0, S * 0.5, S * 0.255, S * 0.15, S * 0.088];
const FAN_SPREAD = [0, 1.0, 0.72, 0.58, 0.5];
const MAXREL = 4;
/**
 * 大扇出的展开态怎么摆（见 docs/features/物种树.md「展开态（现行）」）。
 *
 * - **`on`（缺省）** 全部子级都成枝、枝端补叶丛、**不按收集褪色**、标签照摆。
 * - **`off`** 改造前：`FAN_BATCH = 8` 分页 + 枝梢「上一批 / 下一批」。留着并排比。
 * - **`haze`** = `on` 再加一层淡枝影。情况 3 的预研入口，见 fanHaze。
 *
 * 09-07 拍板收敛成一套。曾并排比过的 a（没点亮的退向背景）/ b（只有点亮的
 * 成枝、其余铺淡影）都撤了：两案的分歧只在「没点亮的怎么办」，而**展开态不
 * 按收集褪色**这个更上游的决定把分歧本身取消了。理由见 fanNode 里 dim 原址
 * 的注释与 §4.6。
 */
type FanMode = "on" | "off" | "haze";
const FAN_MODE: FanMode = (() => {
  if (typeof location === "undefined") return "on";
  const v = new URLSearchParams(location.search).get("fanout");
  return v === "off" || v === "haze" ? v : "on";
})();
/** 展开态是否走改造后那套。分页只在 off、以及超出 FAN_CAP 时才出现。 */
const FAN_NEW = FAN_MODE !== "off";
/** 枝端补几根细枝（按 rel 递减），每根挂几片叶。 */
const FAN_TWIG = [5, 4, 3, 2, 2];
const FAN_BLADE = [3, 3, 2, 2, 1];
/**
 * 一页摆几根枝（`?cap=N` 可覆盖，走查用）。
 *
 * 20 是按竖屏画面定的：再多，叠瓦上限就经常撞满、标签把树盖住。
 * 翻页是常态（保穷尽性），不是骨架最宽 62 才出现的异常。
 */
const FAN_CAP = (() => {
  if (typeof location === "undefined") return 20;
  const v = Number(new URLSearchParams(location.search).get("cap"));
  return Number.isFinite(v) && v >= 2 ? Math.min(200, Math.round(v)) : 20;
})();
/**
 * 淡枝影的长度与混色（`?fanout=haze`，见 fanHaze）。
 *
 * 必须混向**背景色**而不是灰度均值 —— 枝本来就是蓝灰的，往灰里混等于没混，
 * 线条照样实心可见，读作细枝而不是余光。
 */
const HAZE_LEN = 0.54;
const HAZE_MIX = 0.66;
/** 展开态内容在画面里抬高多少（占包围盒竖跨度）。`?lift=` 可覆盖，走查用。 */
const FAN_LIFT = (() => {
  if (typeof location === "undefined") return 0.05;
  const v = Number(new URLSearchParams(location.search).get("lift"));
  return Number.isFinite(v) ? Math.max(-0.3, Math.min(0.3, v)) : 0.09;
})();
/**
 * `?unlit=keep` 让展开态照样走 COLLECT_UNLIT（改造前的行为），留着并排比。
 *
 * 09-07 拍板「展开态不按收集褪色」时只撤了 a 案那档强褪色，漏了这条：叶是从
 * 枝色提亮到接近白黄的，底色先被灰化、提亮后还是灰的，而画面上占面积的正是
 * 叶。所以那次只落实了一半。见 §4.6。
 */
const FAN_UNLIT = typeof location !== "undefined"
  && new URLSearchParams(location.search).get("unlit") === "keep";
/** `?labels=old` 回到「碰撞就降成圆点」那套，留着并排比。见 layLabels。 */
const LAB_OLD = typeof location !== "undefined"
  && new URLSearchParams(location.search).get("labels") === "old";
/**
 * 标签叠瓦的步长与可挪范围（见 layLabels）。
 *
 * 26px 正好是一个 pill 的高度（0.76rem 字 + 5px 上下内边距），错开一步下层就
 * 露出完整的上半条，够手指点 —— 错得比这少，被压住的那个就点不到了。
 *
 * 上限 ±78px（3 步）：同一处最多 7 个能排开。再放大就脱离自己的枝 —— 展开态
 * 相邻枝尖在屏上只隔 30~60px，挪过百来像素标签就贴到邻居身上，比重叠更糟。
 */
const LAB_STEP = 26;
const LAB_OFFS = [0, -26, 26, -52, 52, -78, 78];
const ATLAS_OFFS = [0,...Array.from({length:19},(_,i)=>[-30*(i+1),30*(i+1)]).flat()];
/** 往背景色混。混向 BG 而不是灰度均值，色相才留得住。 */
function towardBg(c: V3, k: number): V3 {
  return [
    c[0] + (BG[0] - c[0]) * k,
    c[1] + (BG[1] - c[1]) * k,
    c[2] + (BG[2] - c[2]) * k,
  ];
}
const FUZZ = S * 0.032;
const ZOFF = S * 0.3;
const MAXEX = 1600;
const EX_SEGS = 10;
const TRUNK_H = 132;
/**
 * 主干露在外面的那一段有多高。
 *
 * 和 TRUNK_H 分开：冠的枝长、中枝、根系、地面全部以 TRUNK_H 为基准，缩主干不该
 * 把已经定稿的树冠一起缩小。缩的只是冠底到根系之间那截光秃的褐色干。
 */
const TRUNK_VIS = TRUNK_H * (2 / 3);
/** 目科属种未收集时往灰里收多少。界门纲不走这条。 */
const COLLECT_UNLIT = 0.52;
/**
 * 总览的树形写死。
 *
 * 每根枝分几根可见子枝按深度查 OV_B：真实子级多了只取这么多，少了补装饰枝
 * （见 decoFillOn）。深过 OV_D 层的枝不进总览 —— 一条真实收集会建出「门纲目
 * 科属各一个」的单链，那正是总览里那些又长又光的杆子。
 *
 * 这一屏只为好看：动物 34 门、植物 9 门画出来一样茂密。真实数量在展开后的
 * 层级里才体现，两屏之间有生长动画兜着，不必一一对应。
 *
 * ⚠ 分级要匀。冠面是由末梢的方位分布铺出来的，而末梢摊得开不开取决于每一
 * 级都摊一点：v1 是 6/5/4/4/4，逐级均匀。前一版 8/8/5/4/4/3 头重脚轻，枝都
 * 堆在中层，末梢数量一样多却成了「六束」，束与束之间是空的，冠的上轮廓因此
 * 起伏能有画面高度的 14%（v1 只有 4%）。这里的乘积与前一版相等 —— 换的是
 * 分布，不是密度。
 */
const OV_B = [0, 6, 6, 5, 4, 4, 4];
const OV_D = 6;
/** depth 这一层的枝各分几根可见子枝 */
const ovB = (depth: number) => OV_B[Math.min(depth, OV_B.length - 1)]!;
/** 不露在外面的枝塌成一小截：它仍需顶点区间（展开动画的形变起点），但不该被看见。 */
const OV_HIDE = 0.05;
/**
 * 枝短到这个长度就收尾，不再往下分。
 *
 * 层数一刀切的话，主干腰上那两根矮枝也要硬分五级 —— 同样多的叶挤进十分之一
 * 的体积，成了两颗实心球。枝长是写死的，按长度收尾同样与数据无关。
 */
const OV_LMIN = TRUNK_H * 0.09;
/** 地平线。地面那层沙粒散布在它上下一点点，根系的枝与叶都不许越过它。 */
const GROUND_Y = -TRUNK_H * 0.035;
/** 中枝整支放大后，收尾阈值同步放大，层数才不变。见 MID_K。 */
const lminOf = (nd: TreeNode) => (!LAYOUT_OLD && nd.zone === "basal" ? OV_LMIN * MID_K : OV_LMIN);

/**
 * 树冠布局表。
 *
 * tier：0=冠上主枝 1=中枝（从主干 3/4 高处分出的矮枝）
 * split：几何上拆成几支。**只影响形态，数据结构不变** —— 动物界 34 个门
 *   全挂一根枝上会粗得像根柱子，拆两支才有大枝杈的体量感。
 *
 * 三个界同档同拆分：画面上六根杈，和 v1 原型同一个骨架。动物不该比植物、
 * 真菌长一头 —— 六杈要能衬托在一起，不靠长短差异找自然感（铁律 §3）。
 */
type CanopyItem = { tier: 0 | 1; split: number };

const CANOPY: Record<string, CanopyItem> = {
  Animalia: { tier: 0, split: 2 },
  Plantae: { tier: 0, split: 2 },
  Fungi: { tier: 0, split: 2 },
  Chromista: { tier: 1, split: 1 },
  Protozoa: { tier: 1, split: 1 },
};
const CANOPY_DEF: CanopyItem = { tier: 0, split: 1 };
/** 两档枝长（主干高的倍数）。写死，也不加界级抖动。 */
const TIER_LEN = [0.72, 0.30];
/**
 * 中枝整体放大倍数，相对最初的 0.20 档。
 *
 * 「单纯长大到 1.5 倍」—— 是放大镜，不是长得更多：`OV_LMIN` 是绝对长度，枝一
 * 放大就会在同一处多分出一层，那是结构变了。所以中枝这一支的收尾阈值同步乘
 * 这个系数，分叉数、层数、叶数全部不动。
 */
const MID_K = 1.5;
/**
 * 六个枝位的杈长系数，按枝位取。就是 v1 那六个数（0.86~1.14），只是重排过。
 *
 * 六杈全等的话，冠顶是六个等高的尖围成一环，环心（中轴正上方）空着，转到任意
 * 两尖之间就看见一个凹口 —— 那个 M 形。v1 的六杈长短交错，短的那处由邻杈的叶
 * 补上，上轮廓就被抹平了。
 *
 * 重排的规矩：轮转发牌后同界两支落在 k 与 k+3，所以这里 (k, k+3) 两两配对、
 * 每对和都是 2.00，三个界的体量因此严格相等（铁律 §5 不破）；相邻枝位的高低
 * 则刻意不成周期，免得又摆出一圈规则的尖。
 */
const ARM_JIT = [0.86, 1.05, 0.86, 1.14, 0.95, 1.14];
/**
 * 中枝在主干上的分叉高度（占露出那段主干的比例）。
 *
 * 主干缩到 2/3 后只剩 88 个单位，而中枝那一团连叶竖直跨度就有 50 —— 位置得按
 * 「上下各留一截」重新分：贴着冠底它读作冠的下摆，贴着地面它读作根出土。
 */
const TIER2_AT = 0.52;

/**
 * 改造前的三段式布局开关，仅供 `?layout=old` 回看。
 * 定稿后本开关与 `growTrunkOld` 一并删除。
 */
const LAYOUT_OLD = typeof location !== "undefined"
  && new URLSearchParams(location.search).get("layout") === "old";
/** 拆枝：每根次主枝的分段数 */
const FORK_SEGS = 6;

/**
 * 一簇叶的尺度，按所在枝长取比例。取值对齐 v1 原型 —— 但对齐的是**绝对**尺寸，
 * 不是比例系数。我们的末梢比 v1 短三分之一（多一级衰减），照抄它的系数，簇就
 * 只有 v1 四成体积，18 片叶挤进去互相盖住，叶面积比 v1 还多两成，画面上却只
 * 覆盖到它六成。所以系数要放大回来：簇半径 0.35~0.67L ≈ v1 的 5~10 个单位。
 *
 * ⚠ 覆盖率相同时，「多而小」是簌簌的絮，「少而大」是一颗颗糖球。量过：叶点
 * 抬到 0.22L 后屏幕上一片叶 3.4px，是 v1（2.5px）的 1.85 倍面积，两边覆盖率
 * 却都是四成 —— 粗细这一档纯赔不赚。补覆盖靠叶多、靠簇大，不靠叶大。
 *
 * 另外簇不是球：叶取在垂直枝的环上（环半径逐片不同），沿枝方向再分三档错开，
 * 于是一簇是顺着枝拉长的一撮，有生长方向。正球贴在枝端会读成挂件。
 */
const LEAF_R = 0.125;
const CLUMP_R0 = 0.35;
const CLUMP_RD = 0.32;
/** 沿枝方向的三档错开：起点 + 档距，同样已按末梢偏短放大过。 */
const CLUMP_EL0 = 0.13;
const CLUMP_ELD = 0.295;
/** 每簇叶数，与枝长、与这根枝下面有多少物种都无关（总览不跟真实数据走）。 */
const CLUMP_N = 18;
/** 补足分叉数用的装饰枝，每根几段。见 decoFillOn。 */
const DECO_SEGS = 2;

type Fork = { A: V3; B: V3; C: V3 };

type Geo = {
  vs: number; ve: number; ls: number; le: number; selfVs: number;
  p0: V3; p1: V3; dir: V3; L: number; w0: number; w1: number; depth: number;
  bA: V3; bB: V3; bC: V3; tA: V3; tB: V3; tC: V3;
  centroid?: V3;
  /** 拆枝的界：标签锚在头一支臂上。叶重心会落回中轴，三个界的标签就叠一处 */
  labA?: V3;
  leafIdx: number[];
  fp?: V3;
  fbase?: V3;
};

export type AtlasCamera = {
  yaw: number; pitch: number; dist: number; spin: number; page: number;
  basis: [V3,V3,V3]; width: number; height: number;
};
export type TreeSceneEvents = {
  cameras?: Map<string, AtlasCamera>;
  reduce?: boolean;
  onDrag?: () => void;
  onTrace?: (node: TreeNode) => void;
  onFailure?: () => void;
  /** 点了某个节点。canExpand=false 表示末端，树不动只出卡 */
  onPick: (node: TreeNode, canExpand: boolean) => void;
  onBlank: () => void;
  /** 焦点变了（含动画开始时），用于同步 URL / 面包屑 */
  onFocus: (node: TreeNode) => void;
};

export type SceneStats = { branches: number; leaves: number; growMs: number };

/** 节点 id → 稳定整数，供 h01 使用 */
function strId(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 一根装饰枝连带其子树的规模：从第 d 层长到第 OV_D 层，每层按 ovB 分支。 */
function decoSize(d: number) {
  let branches = 0, tips = 1;
  for (let i = d; i <= OV_D; i++) { branches += tips; if (i < OV_D) tips *= ovB(i + 1); }
  return { branches, tips };
}

/**
 * 根区形态枝的规模预算（rootBushOn 的纯函数镜像）。
 *
 * 公式逐字同 rootBushGrow：虚拟 id 种子 + growFiller 枝数式 + SEGS 段数。
 * growAll 与 rootBushOn 必须共享同一套公式，否则缓冲算少、写几何越界。
 * tips × CLUMP_N 即叶槽预算（clump 无 extra 时每簇 CLUMP_N 片）。
 */
function rootBushSize(nd: TreeNode) {
  const f = (pid: string, lvl: number, breadth: number, depthLeft: number) => {
    const seed = strId(pid);
    const n = Math.max(2, Math.round(breadth * (0.6 + 0.8 * h01(seed, depthLeft, 0, 0))));
    let segs = 0, branches = 0, tips = 0;
    for (let j = 0; j < n; j++) {
      branches++;
      segs += SEGS[Math.min(SEGS.length - 1, lvl + 2)];
      if (depthLeft - 1 <= 0) tips++;
      else {
        const r = f(`${pid}/f${j}`, lvl + 1, Math.max(2, breadth - 2), depthLeft - 1);
        segs += r.segs; branches += r.branches; tips += r.tips;
      }
    }
    return { segs, branches, tips };
  };
  const breadth = nd.la === "Bacteria" ? 7 : nd.la === "Archaea" ? 5 : 4;
  /* lvl 基准必须与 rootBushGrow 完全一致：都从界.lvl 起、按 lvl+2 取段数
     （数学上等价于旧 filler 节点各自的 SEGS[lvl+1]）。差一级少算 308 段，
     缓冲 undersize、根系末段被静默截断 —— 2026-09-08 实测踩过。 */
  return f(nd.id, nd.lvl, breadth, 3);
}

/**
 * 第 depth 层枝的出枝张角（同 v1）。逐层收窄，另加同层内 ±18% 的稳定错落。
 *
 * 深层固定大张角会让每一级都往外炸，枝的方向越分越散，屏幕上就没有一条能从
 * 主干顶贯到冠顶的长线 —— 那正是 v1 看着「直」而我们看着「扭」的来路。
 */
function spreadAt(depth: number, j: number) {
  return (0.86 - depth * 0.085) * (0.72 + 0.36 * (((j * 5) % 4) / 3));
}

/** 二次贝塞尔的切线。装饰枝没有节点，取不到 bzTanTree，只能按显式控制点算。 */
function bezTan(A: V3, B: V3, C: V3, t: number): V3 {
  const u = 1 - t;
  return nrm([
    2 * (u * (B[0] - A[0]) + t * (C[0] - B[0])),
    2 * (u * (B[1] - A[1]) + t * (C[1] - B[1])),
    2 * (u * (B[2] - A[2]) + t * (C[2] - B[2])),
  ]);
}

const VS_BRANCH = `#version 300 es
layout(location=0) in vec3 aP0; layout(location=1) in vec3 aP1;
layout(location=2) in vec3 aF0; layout(location=3) in vec3 aF1;
layout(location=4) in vec2 aST; layout(location=5) in vec2 aW;
layout(location=6) in vec2 aWF; layout(location=7) in vec3 aCol;
layout(location=8) in float aFoc;
uniform mat4 uVP, uV;
uniform float uMorph, uOnly, uPx, uFogN, uFogF, uWK;
uniform vec2 uRes;
out vec3 vCol; out float vFog; out float vSide; out float vY;
void main(){
  float keep = (aFoc<-0.5) ? 0.0
             : ((uOnly>1.5) ? 1.0 : ((uOnly>0.5) ? aFoc : 1.0-aFoc));
  vec3 p0 = mix(aP0,aF0,uMorph);
  vec3 p1 = mix(aP1,aF1,uMorph);
  float t = aST.y;
  vec3 p  = mix(p0,p1,t);
  float w = mix(mix(aW.x,aW.y,t), mix(aWF.x,aWF.y,t), uMorph) * uWK;
  vec4 c0=uVP*vec4(p0,1.0), c1=uVP*vec4(p1,1.0), c=uVP*vec4(p,1.0);
  vec2 s0=c0.xy/max(abs(c0.w),1e-3)*uRes;
  vec2 s1=c1.xy/max(abs(c1.w),1e-3)*uRes;
  vec2 d=s1-s0;
  d = (dot(d,d)<1e-8)? vec2(1.0,0.0) : normalize(d);
  vec2 nn=vec2(-d.y,d.x);
  float wpx=max(w*uPx/max(abs(c.w),1e-3), 1.15);
  c.xy += nn*aST.x*wpx/uRes*c.w;
  float vz=-(uV*vec4(p,1.0)).z;
  vFog=clamp((vz-uFogN)/max(uFogF-uFogN,1.0),0.0,1.0);
  vCol=aCol; vSide=aST.x; vY=p.y;
  gl_Position = c*keep + vec4(0.0,0.0,2.0,1.0)*(1.0-keep);
}`;

const FS_BRANCH = `#version 300 es
precision highp float;
in vec3 vCol; in float vFog; in float vSide; in float vY;
uniform highp vec3 uFog;
uniform highp float uFogK, uDesat, uHorizon;
out vec4 o;
void main(){
  float m=abs(vSide);
  float sh = 0.74 + 0.20*(1.0-m) + 0.10*smoothstep(0.34,0.0,m);
  vec3 c = vCol*sh;
  float g = dot(c, vec3(0.34,0.5,0.16));
  c = mix(c, vec3(g), uDesat);
  float fog=vFog*uFogK;
  // 地平雾带：地面附近淡入背景色，让「地上／地下」有一条柔和的界
  if(uHorizon>0.0){
    float band=1.0-smoothstep(0.0,uHorizon,abs(vY));
    fog=max(fog, band*0.62);
  }
  o = vec4(mix(c, uFog, fog), 1.0);
}`;

const VS_LEAF = `#version 300 es
layout(location=0) in vec3 aP; layout(location=1) in vec3 aF;
layout(location=2) in vec3 aCol; layout(location=3) in float aSz;
layout(location=4) in float aFoc;
uniform mat4 uVP, uV;
uniform float uMorph, uOnly, uPx, uFogN, uFogF, uSzK;
uniform float uBudOn, uBudT;
uniform vec3 uBud;
out vec3 vCol; out float vFog; out float vLY; out float vPx; out float vSeed;
void main(){
  float keep=(aFoc<-0.5) ? 0.0
           : ((uOnly>1.5)?1.0:((uOnly>0.5)?aFoc:1.0-aFoc));
  vec3 p = (uBudOn>0.5) ? mix(uBud, aF, uBudT) : mix(aP, aF, uMorph);
  vec4 c=uVP*vec4(p,1.0);
  float vz=-(uV*vec4(p,1.0)).z;
  vFog=clamp((vz-uFogN)/max(uFogF-uFogN,1.0),0.0,1.0);
  vCol=aCol; vLY=p.y;
  float sz=clamp(aSz*uSzK*uPx/max(abs(c.w),1e-3),1.0,26.0);
  vPx=sz;
  vSeed=fract(sin(float(gl_VertexID)*12.9898)*43758.5453);
  gl_PointSize=sz;
  gl_Position=c*keep+vec4(0.0,0.0,2.0,1.0)*(1.0-keep);
}`;

const FS_LEAF = `#version 300 es
precision highp float;
in vec3 vCol; in float vFog; in float vLY; in float vPx; in float vSeed;
uniform highp vec3 uFog;
uniform highp float uFogK, uDesat, uAlpha, uDeep, uHorizon, uLeaf;
out vec4 o;
void main(){
  vec2 q=gl_PointCoord-0.5;
  float a;
  if(uLeaf<0.5){
    float r=length(q);
    if(r>0.5) discard;
    a=smoothstep(0.5,0.24,r);
  }else{
    // 点精灵本身无法旋转，但 UV 可以：按 seed 转 UV 就能画朝向各异的叶片
    float ang=vSeed*6.28318;
    float cs=cos(ang), sn=sin(ang);
    vec2 r2=vec2(q.x*cs-q.y*sn, q.x*sn+q.y*cs);
    vec2 e=vec2(r2.x*2.05, r2.y*0.86);
    float taper=pow(max(0.0,1.0-abs(e.y)*2.0),0.60);
    float d=abs(e.x)*2.0/max(taper,0.05);
    float leaf=(1.0-smoothstep(0.55,1.0,d))*(1.0-smoothstep(0.40,0.5,abs(e.y)));
    float r=length(q);
    float pt=smoothstep(0.5,0.24,r);
    a=mix(pt,leaf,smoothstep(4.0,10.0,vPx));
  }
  a*=uAlpha;
  if(uHorizon>0.0){
    a*=mix(1.0,0.34,1.0-smoothstep(0.0,uHorizon,abs(vLY)));
  }
  if(a<0.01) discard;
  vec3 c=vCol*mix(1.0,0.58,uDeep);
  float g=dot(c,vec3(0.34,0.5,0.16));
  c=mix(c,vec3(g),uDesat);
  o=vec4(mix(c,uFog,vFog*uFogK), a);
}`;

const VS_FS = `#version 300 es
layout(location=0) in vec2 aQ; out vec2 vUv;
void main(){vUv=aQ*0.5+0.5;gl_Position=vec4(aQ,0.0,1.0);}`;

const FS_BLUR = `#version 300 es
precision highp float; in vec2 vUv;
uniform highp sampler2D uT; uniform highp vec2 uDir; out vec4 o;
void main(){
  vec4 s=texture(uT,vUv)*0.227027;
  s+=texture(uT,vUv+uDir*1.3846)*0.316216;
  s+=texture(uT,vUv-uDir*1.3846)*0.316216;
  s+=texture(uT,vUv+uDir*3.2308)*0.070270;
  s+=texture(uT,vUv-uDir*3.2308)*0.070270;
  o=s;
}`;

const FS_BLIT = `#version 300 es
precision highp float; in vec2 vUv;
uniform highp sampler2D uT; uniform highp float uAmt, uKeep;
uniform highp vec3 uBg; out vec4 o;
void main(){
  vec3 c=texture(uT,vUv).rgb;
  c=mix(uBg,c,uKeep);
  o=vec4(mix(uBg,c,uAmt),1.0);
}`;

export class TreeScene {
  private cv: HTMLCanvasElement;
  private labelHost: HTMLDivElement;
  private gl: WebGL2RenderingContext;
  private ev: TreeSceneEvents;
  private root: TreeNode;
  private geo = new Map<TreeNode, Geo>();
  private raf = 0;
  private dead = false;

  private W = 0; private H = 0; private PX = 1; private SQ = 1;

  private NV = 0; private NI = 0; private leafCount = 0;
  private aP0!: Float32Array; private aP1!: Float32Array;
  private aF0!: Float32Array; private aF1!: Float32Array;
  private aST!: Float32Array; private aW!: Float32Array; private aWF!: Float32Array;
  private aCol!: Float32Array; private aFoc!: Float32Array; private idx!: Uint32Array;
  private lP!: Float32Array; private lF!: Float32Array;
  private lCol!: Float32Array; private lSz!: Float32Array; private lFoc!: Float32Array;

  private sP0!: Float32Array; private sP1!: Float32Array;
  private sF0!: Float32Array; private sF1!: Float32Array;
  private sW!: Float32Array; private sWF!: Float32Array; private sCol!: Float32Array;
  private exCount = 0;
  /** 叶丛密度系数，按当前这一扇的枝数定，见 fanNode。 */
  private fanK = 1;
  /**
   * 这一扇往下预览几层。**扇越宽，看得越浅。**
   *
   * 改造前靠 `FAN_BATCH = 8` 限流，所以递归满 MAXREL 层也不过几十段。a 案把
   * 34 个门全摆上，同样递归 4 层直接顶穿 MAXEX（实测 1600/1600）—— 而
   * pushExpand 超了是静默丢弃，表现为最后几根枝凭空秃掉，比裸枝更难查。
   *
   * 压深度也比压密度合理：34 根枝各带一层子枝加叶丛就已经饱满，再往下那几层
   * 在这个尺度上本来就糊成一片。
   */
  private fanMaxRel = MAXREL;

  private pB!: WebGLProgram; private uB: Record<string, WebGLUniformLocation | null> = {};
  private pL!: WebGLProgram; private uL: Record<string, WebGLUniformLocation | null> = {};
  private pBlur!: WebGLProgram; private uBlur: Record<string, WebGLUniformLocation | null> = {};
  private pBlit!: WebGLProgram; private uBlit: Record<string, WebGLUniformLocation | null> = {};
  private vaoB!: WebGLVertexArrayObject; private vaoL!: WebGLVertexArrayObject;
  private vaoS!: WebGLVertexArrayObject; private vaoQ!: WebGLVertexArrayObject;
  private vaoG!: WebGLVertexArrayObject;
  private eb!: WebGLBuffer; private ebS!: WebGLBuffer;
  private bF0!: WebGLBuffer; private bF1!: WebGLBuffer; private bWF!: WebGLBuffer;
  private bFoc!: WebGLBuffer; private blF!: WebGLBuffer; private blFoc!: WebGLBuffer;
  private bsP0!: WebGLBuffer; private bsP1!: WebGLBuffer; private bsF0!: WebGLBuffer;
  private bsF1!: WebGLBuffer; private bsW!: WebGLBuffer; private bsWF!: WebGLBuffer;
  private bsCol!: WebGLBuffer;
  private fboA: WebGLFramebuffer | null = null; private fboB: WebGLFramebuffer | null = null;
  private texA: WebGLTexture | null = null; private texB: WebGLTexture | null = null;
  private rbA: WebGLRenderbuffer | null = null;
  private FW = 0; private FH = 0;

  private GND_N = 4200;
  private gP!: Float32Array; private gC!: Float32Array; private gS!: Float32Array;

  private TREE_H = 1; private TREE_CY = 0;
  private bbCX = 0; private bbCZ = 0; private bbX0 = 0; private bbX1 = 0;
  private bbZ0 = 0; private bbZ1 = 0;
  private OV_TGT: V3 = [0, 0, 0];
  private fanBB: { r0: number; r1: number; u0: number; u1: number } | null = null;
  private fanBBRef: V3 = [0, 0, 0];
  private fanBBBasis: [V3, V3, V3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

  private cam = { yaw: 0.55, pitch: 0.11, dist: 1, tgt: [0, 0, 0] as V3, spin: 0.055, drag: false, px: 0, py: 0, moved: false };
  private camGoal = { yaw: 0.55, pitch: 0.11, dist: 1, tgt: [0, 0, 0] as V3 };
  private focus!: TreeNode;
  private pending: TreeNode | null = null;
  private phase: "idle" | "in" | "out" = "idle";
  private morph = 0; private morphGoal = 0;
  /** 换茬时只驱动展开缓冲，不动全局 morph（否则镜头里整棵树会跟着缩回去）。 */
  private bloom = 1;
  private bloomClock = 1;
  private batchAnim: "idle" | "out" | "in" = "idle";
  private pendingPage = 0;
  private exMode: "open" | "retract" | "grow" = "open";
  private budOrigin: V3 | null = null;
  /** 展开态真正要画的叶点。其余子树叶一律藏，避免收成梢上那一坨。 */
  private fanLeaf: number[] = [];
  private blurAmt = 0; private blurGoal = 0;
  private swayT = 0; private swayK = 0;
  private focusBasis: [V3, V3, V3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  private last = 0;

  private POOLN = 96;
  private lab: HTMLButtonElement[] = [];
  private ftitle!: HTMLDivElement;
  private ftitleName!: HTMLElement;
  private ftitleMeta!: HTMLElement;
  private budBtn!: HTMLButtonElement;
  private prevBtn!: HTMLButtonElement;
  /** 焦点标题行已占的屏幕位置。类群标签排布时先把它们算进去。 */
  private budSlots: { x: number; y: number; w: number; h: number }[] = [];
  private batchPage = 0;
  /** 这一扇一共多少子级、每页几个。翻批按钮上的字要说「还剩多少」。 */
  private batchTotal = 0;
  private batchPer = FAN_BATCH;
  private batchFocusId = "";
  private batchPages = 1;
  private cardOpen = false;
  private selected: TreeNode | null = null;
  private paused = false;
  private hits: { node: TreeNode; points: [number,number][] }[] = [];
  private vc = 0; private ic = 0; private lc = 0;

  stats: SceneStats = { branches: 0, leaves: 0, growMs: 0 };

  constructor(host: HTMLElement, root: TreeNode, ev: TreeSceneEvents, skipIntro = false, private poster = false) {
    this.root = root;
    this.ev = ev;
    this.cv = document.createElement("canvas");
    this.cv.className = "tree3d-canvas";
    host.appendChild(this.cv);
    this.labelHost = document.createElement("div");
    this.labelHost.className = "tree3d-labels";
    host.appendChild(this.labelHost);

    const gl = this.cv.getContext("webgl2", {
      antialias: true, alpha: poster, preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error(t("tree3d.webgl2"));
    this.gl = gl;
    if (ev.onFailure) this.cv.addEventListener("webglcontextlost", ev.onFailure);

    const t0 = performance.now();
    this.growAll();
    this.stats.growMs = Math.round(performance.now() - t0);
    this.initGL();
    this.buildLabels();
    this.resize();
    this.SQ = this.calcSQ();
    this.focus = root;
    this.applyFocus(root);
    /* 进场是镜头从 dist=1 缓到 ovDist。React 18 StrictMode 会把 effect 拆掉再
       建一次，同一段就会播两遍；正式页缓存后再拉 API 也会换掉 entries、重建
       场景。第二次起直接贴上目标距，进场只留第一次。 */
    if (poster) {
      // 静态资源只改变取景和背景，不改变定稿的树形；额外留边保护树冠和根系。
      this.cam.spin = 0;
      this.camGoal.dist *= 1.16;
    }
    if (skipIntro || poster) this.snapCam();
    if (!poster) {
      this.bindInput();
      window.addEventListener("resize", this.onResize);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    this.raf = requestAnimationFrame((t) => { this.last = t; this.frame(t); });
  }

  destroy() {
    this.dead = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.onResize);
    if (this.ev.onFailure) this.cv.removeEventListener("webglcontextlost", this.ev.onFailure);
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.cv.remove();
    this.labelHost.remove();
  }

  /** 概要卡开关。开着时焦点大标题让位（卡里已有同样的名字，重复是噪音）。 */
  setCardOpen(v: boolean) { this.cardOpen = v; }

  /** 外部（URL 变化 / 面包屑）驱动焦点。 */
  goTo(node: TreeNode) {
    if (node === this.focus) return;
    this.batchAnim = "idle";
    this.bloom = 1;
    this.bloomClock = 1;
    this.pending = node;
    if (this.morph > 0.02) this.phase = "out";
    else { this.applyFocus(node); this.phase = "in"; this.pending = null; }
    this.ev.onFocus(node);
  }

  getFocus() { return this.focus; }

  get settled() { return this.phase === "idle" && this.batchAnim === "idle"; }

  remember() {
    if (!this.settled) return;
    this.ev.cameras?.set(this.focus.id, {
      yaw:this.camGoal.yaw, pitch:this.camGoal.pitch, dist:this.camGoal.dist, spin:this.cam.spin,
      page:this.batchPage,basis:this.focusBasis,width:this.W,height:this.H,
    });
  }

  pause(value:boolean) {
    if (value === this.paused) return;
    this.paused=value;
    if (value) cancelAnimationFrame(this.raf);
    else { this.last=performance.now(); this.raf=requestAnimationFrame(this.frame); }
  }

  // Direct links, view changes and index selections should open already settled.
  jumpTo(node:TreeNode, child?:TreeNode) {
    this.pending=null;
    this.phase="idle";
    this.applyFocus(node);
    if(child) this.reveal(child);
    this.morph=this.morphGoal;
    this.blurAmt=this.blurGoal;
    this.snapCam();
    this.paintNow();
  }

  paintNow(){
    cancelAnimationFrame(this.raf);
    this.last=performance.now();
    this.frame(this.last);
  }

  select(node:TreeNode|null) {
    this.selected=node;
    if (node) this.reveal(node);
  }

  reveal(child:TreeNode) {
    if (this.focus===this.root) return;
    const page=Math.max(0,Math.floor(orderKids(this.focus.ch).indexOf(child)/this.batchPer));
    if (page!==this.batchPage || this.batchAnim!=="idle") {
      this.batchPage=page;
      this.batchAnim="idle";
      this.bloom=this.bloomClock=1;
      this.applyFocus(this.focus,true);
    }
  }

  /** 镜头立刻落到当前目标。进场动画只该播一次，重建场景时用这个跳过。 */
  private snapCam() {
    this.cam.yaw = this.camGoal.yaw;
    this.cam.pitch = this.camGoal.pitch;
    this.cam.dist = this.camGoal.dist;
    this.cam.tgt = [this.camGoal.tgt[0]!, this.camGoal.tgt[1]!, this.camGoal.tgt[2]!];
  }

  // ═══════════════════════ 生长 ═══════════════════════

  private G(n: TreeNode): Geo {
    let g = this.geo.get(n);
    if (!g) {
      g = {
        vs: 0, ve: 0, ls: 0, le: 0, selfVs: 0,
        p0: [0, 0, 0], p1: [0, 0, 0], dir: [0, 1, 0], L: 1, w0: 1, w1: 1, depth: 0,
        bA: [0, 0, 0], bB: [0, 0, 0], bC: [0, 0, 0],
        tA: [0, 0, 0], tB: [0, 0, 0], tC: [0, 0, 0], leafIdx: [],
      };
      this.geo.set(n, g);
    }
    return g;
  }

  private segsOf(n: TreeNode) { return SEGS[Math.min(SEGS.length - 1, n.lvl + 1)]!; }
  /** 画枝的节点（种只作为父级的叶点，不占枝） */
  private kidsOf(n: TreeNode) { return n.ch.filter((c) => c.lvl < 6); }
  /** 总览里哪几根子枝露在外面：按深度取 ovB 根，沿着真实子级均匀取。 */
  private visKids(n: number, depth: number): Set<number> {
    const s = new Set<number>();
    const b = ovB(depth);
    if (n <= b) {
      for (let i = 0; i < n; i++) s.add(i);
      return s;
    }
    for (let i = 0; i < b; i++) s.add(Math.round((i * (n - 1)) / Math.max(b - 1, 1)));
    return s;
  }
  /** 一根末梢的叶槽上界：枝端一簇。 */
  private tipLeaves(species = 0) {
    return CLUMP_N + species;
  }

  private growAll() {
    let segs = 0, leaves = 0, branches = 0, decoN = 0, tipN = 0;
    /* 预算必须和 grow / growForked 用同一套可见性判断，否则缓冲会算少。 */
    const walk = (n: TreeNode, depth: number, seen: boolean) => {
      if (n.lvl >= 6) return;
      segs += this.segsOf(n); branches++;
      const kids = this.kidsOf(n);
      // 主干的子级是八界，由 growTrunk 按枝位摆，不受 OV_B 约束
      const free = n.lvl < 0 || n.zone === "root";
      // 根区形态枝预算（rootBushOn 同一套公式，写死参数，与真实子级数无关）。
      // 必须挂界节点自身 —— 界以下门/纲/目不 walk（总览不画真门纲目），
      // 预算只能在这里吃。形态枝计「真实枝」口径：旧版 filler 走 walk 的
      // branches 统计，基线 2124 里含 3 主干 + 206 形态枝。
      if (seen && n.zone === "root" && n.lvl >= 0) {
        const b = rootBushSize(n);
        segs += b.segs; branches += b.branches; tipN += b.tips;
        leaves += b.tips * this.tipLeaves();
      }
      // 界拆成几支次主枝，每支各带一套子枝与装饰枝
      const fk = !LAYOUT_OLD && n.parent === this.root && n.zone !== "root"
        ? (CANOPY[n.kingdom] ?? CANOPY_DEF).split
        : 1;
      if (fk > 1) segs += fk * FORK_SEGS;
      const per = Math.ceil(kids.length / fk);
      const b = ovB(depth + 1);
      const visPer = free ? per : depth >= OV_D ? 0 : Math.min(per, b);
      if (seen && n.lvl >= 0) {
        if (depth >= OV_D || (free && visPer === 0)) {
          leaves += this.tipLeaves(n.ch.filter((c) => c.lvl >= 6).length);
          tipN++;
        } else if (!free) {
          // 每支次主枝各自补足（见 growForked），补出的枝又各自长成一棵满树
          const roots = fk * (b - visPer);
          const sz = decoSize(depth + 1);
          segs += roots * sz.branches * DECO_SEGS;
          leaves += roots * sz.tips * this.tipLeaves();
          decoN += roots * sz.branches; tipN += roots * sz.tips;
        }
      }
      const vis = free ? null : this.visKids(depth >= OV_D ? 0 : per, depth + 1);
      kids.forEach((c, j) => {
        // 根区界节点要进 walk（吃形态枝预算 + 主干段数），其下门/纲/目不 walk
        if (c.zone === "root" && c.lvl >= 1) return;
        // 拆枝时子级按 j % fk 分到各支上，支内序号才是可见性的依据
        const k = fk > 1 ? Math.floor(j / fk) : j;
        walk(c, depth + 1, seen && (!vis || vis.has(k)));
      });
    };
    walk(this.root, 0, true);

    this.NV = segs * 4; this.NI = segs * 6; this.leafCount = Math.max(1, leaves);
    this.stats.branches = branches; this.stats.leaves = leaves;

    this.aP0 = new Float32Array(this.NV * 3); this.aP1 = new Float32Array(this.NV * 3);
    this.aF0 = new Float32Array(this.NV * 3); this.aF1 = new Float32Array(this.NV * 3);
    this.aST = new Float32Array(this.NV * 2); this.aW = new Float32Array(this.NV * 2);
    this.aWF = new Float32Array(this.NV * 2); this.aCol = new Float32Array(this.NV * 3);
    this.aFoc = new Float32Array(this.NV); this.idx = new Uint32Array(this.NI);
    this.lP = new Float32Array(this.leafCount * 3); this.lF = new Float32Array(this.leafCount * 3);
    this.lCol = new Float32Array(this.leafCount * 3); this.lSz = new Float32Array(this.leafCount);
    this.lFoc = new Float32Array(this.leafCount);

    const sn = MAXEX * EX_SEGS * 4;
    this.sP0 = new Float32Array(sn * 3); this.sP1 = new Float32Array(sn * 3);
    this.sF0 = new Float32Array(sn * 3); this.sF1 = new Float32Array(sn * 3);
    this.sW = new Float32Array(sn * 2); this.sWF = new Float32Array(sn * 2);
    this.sCol = new Float32Array(sn * 3);

    this.vc = 0; this.ic = 0; this.lc = 0;
    this.growTrunk();
    this.measure();
    this.makeGround();
    if (import.meta.env.DEV) {
      console.info(
        `[tree] 真实枝 ${branches} · 装饰枝 ${decoN} · 末梢 ${tipN}`
        + ` · 叶槽 ${leaves} 实用 ${this.lc} · 顶点 ${this.NV}`,
      );
    }
  }

  /**
   * 主干 + 树冠 + 根系。
   *
   * 树冠不再按「界的子级数量」定长短，而是按 CANOPY 表写死枝长：
   * 数据一变形态就跟着乱是原来最大的毛病。三个界各拆两支、两支相邻
   * —— 同色成簇才读得出「这是一个界」。
   */
  private growTrunk() {
    if (LAYOUT_OLD) { this.growTrunkOld(); return; }
    const nd = this.root;
    const g = this.G(nd);
    this.growSelf(nd, [0, 0, 0], [0, 1, 0], TRUNK_VIS, 7.2, 4.6, 0);

    const canopy: TreeNode[] = [], roots: TreeNode[] = [];
    for (const c of this.kidsOf(nd)) (c.zone === "root" ? roots : canopy).push(c);
    const cf = (c: TreeNode) => CANOPY[c.kingdom] ?? CANOPY_DEF;
    /* 排序决定发牌顺序，同档按 CANOPY 表里的书写顺序。 */
    const order = Object.keys(CANOPY);
    const rank = (c: TreeNode) => { const i = order.indexOf(c.kingdom); return i < 0 ? 99 : i; };
    canopy.sort((a, b) => cf(a).tier - cf(b).tier || rank(a) - rank(b));

    const upper = canopy.filter((c) => cf(c).tier === 0);
    const lower = canopy.filter((c) => cf(c).tier === 1);
    /* 枝位是全树共用的角度刻度：拆枝的每一支各占一位，六杈就是 60° 等分。
       若只按「界」分角度，两支会挤在一起，另外半边全空 —— 树整个偏向一侧。 */
    const slots = upper.reduce((s, c) => s + cf(c).split, 0);
    const gap = (Math.PI * 2) / Math.max(1, slots);
    /* 外倾 0.62 ≈ 32°（v1 换算下来只有 27°）。冠的宽度不靠掰开主枝，靠每级
       分叉一层层往外摊 —— 把主枝掰大是治标，还会把六杈之间撕出缝。 */
    const slotDir = (k: number): V3 => {
      const a = gap * (k + 0.5) - Math.PI / 2;
      return nrm([Math.cos(a) * 0.62, 1.0, Math.sin(a) * 0.62]);
    };
    const TOP = g.p1, BASE = g.p0;

    /* 轮转发牌：先给每个界发一支，一轮发完再发第二支。同界两支因此落在
       对面，任一视角都能看到三个界的颜色。同色挨着排的话，三个界各占
       120° 一整块，总有一个界整个躲在背面 —— 这一屏「饱满圆润」的来路是
       六杈六色衬托，看不到的颜色不参与衬托。 */
    const armSlots = new Map<TreeNode, number[]>();
    for (const c of upper) armSlots.set(c, []);
    const maxSplit = upper.reduce((m, c) => Math.max(m, cf(c).split), 0);
    for (let r = 0, k = 0; r < maxSplit; r++) {
      for (const c of upper) if (r < cf(c).split) armSlots.get(c)!.push(k++);
    }

    for (const c of upper) {
      const { tier, split } = cf(c);
      /* 三界等量：一个界的两支可以一长一短（ARM_JIT），但两支之和三界相同，
         谁的门多、收得多都不影响它在画面上的体量。 */
      const L = TRUNK_H * TIER_LEN[tier]!;
      const [w0, w1] = [4.6, 2.8];
      const ks = armSlots.get(c)!;
      const arms = ks.map(slotDir);
      const jit = ks.map((k) => ARM_JIT[k % ARM_JIT.length]!);
      if (split > 1) {
        // 柄朝两臂的中间方向；两臂分处对面时水平分量抵消，柄便直上
        const stem = nrm(add(arms.reduce(
          (s, a) => [s[0] + a[0], s[1] + a[1], s[2] + a[2]] as V3,
          [0, 0, 0] as V3,
        ), scl(UP, 0.35)));
        this.growForked(c, TOP, stem, arms, jit, L, w0!, w1!);
      } else this.grow(c, TOP, arms[0]!, L * jit[0]!, w0!, w1!, 1);
    }

    /* 中枝：从主干 3/4 高处分出，短、细、外倾。它要读作「树冠下缘够不着的
       小枝」，不是第二层树冠 —— 所以角度插在上层枝位的空隙里（枝位在
       (k+0.5)·gap，空隙就在 k·gap），才不会被大枝正面盖住。 */
    const lowAt = this.bzAtTree(nd, TIER2_AT);
    lower.forEach((c, j) => {
      const a = -Math.PI / 2 + gap * Math.round((j * slots) / Math.max(1, lower.length));
      const L = TRUNK_H * TIER_LEN[1]!;
      // 放大 1.5 倍要连宽度一起（§5：改长度就同比改宽度），否则成了两根细杆挑着大球
      this.grow(c, lowAt, nrm([Math.cos(a) * 1.5, 0.5, Math.sin(a) * 1.5]), L, 3.3, 1.8, 1);
    });

    const rn = roots.length;
    roots.forEach((c, j) => {
      const a = (Math.PI * 2 * j) / Math.max(1, rn) + 2.1;
      /* 根要铺得比冠宽 —— 它读作「这棵树扎在地里」，不是树冠的倒影。起手就
         斜下去，别贴着地面走，不然第一段自己就压在地平线上。 */
      this.grow(c, BASE, nrm([Math.cos(a) * 1.5, -0.42, Math.sin(a) * 1.5]), TRUNK_H * 0.54, 4.2, 2.2, 1);
    });
    g.ve = this.vc; g.le = this.lc;
  }

  /** 改造前的三段式布局。仅供 `?layout=old` 对比，看完删。 */
  private growTrunkOld() {
    const nd = this.root;
    const g = this.G(nd);
    this.growSelf(nd, [0, 0, 0], [0, 1, 0], TRUNK_H, 7.2, 4.6, 0);
    const groups: Record<string, TreeNode[]> = { crown: [], basal: [], root: [] };
    for (const c of this.kidsOf(nd)) (groups[c.zone] ?? groups.crown!).push(c);
    const TOP = g.p1, BASE = g.p0;
    const basalAt = this.bzAtTree(nd, 0.34);
    const cn = groups.crown!.length;
    groups.crown!.forEach((c, j) => {
      const a = (Math.PI * 2 * j) / Math.max(1, cn) - Math.PI / 2;
      this.grow(c, TOP, nrm([Math.cos(a) * 0.62, 1.0, Math.sin(a) * 0.62]), TRUNK_H * 0.72, 4.6, 2.8, 1);
    });
    const bn = groups.basal!.length;
    groups.basal!.forEach((c, j) => {
      const a = (Math.PI * 2 * j) / Math.max(1, bn) + 0.7;
      this.grow(c, basalAt, nrm([Math.cos(a) * 1.25, 0.30, Math.sin(a) * 1.25]), TRUNK_H * 0.17, 2.0, 1.0, 1);
    });
    const rn = groups.root!.length;
    groups.root!.forEach((c, j) => {
      const a = (Math.PI * 2 * j) / Math.max(1, rn) + 2.1;
      this.grow(c, BASE, nrm([Math.cos(a) * 1.5, -0.3, Math.sin(a) * 1.5]), TRUNK_H * 0.42, 3.4, 1.8, 1);
    });
    g.ve = this.vc; g.le = this.lc;
  }

  /**
   * 拆枝：一个界画成一短柄 + N 根次主枝，子级平分到各支上。
   *
   * 次主枝纯粹是几何，没有对应节点 —— 顶点写在本界的 [vs, ve) 区间内，
   * collapse / fanReset / 焦点隐藏都会连带处理，不需要额外分支。
   */
  private growForked(
    nd: TreeNode, A: V3, stem: V3, arms: V3[], jit: number[], L: number, w0: number, w1: number,
  ) {
    const g = this.G(nd);
    const n = arms.length;
    const stemL = L * 0.30;
    this.growSelf(nd, A, stem, stemL, w0, w0 * 0.88, 1);

    const fp = g.p1;
    const col = this.branchColor(nd, 1);
    /* 长短只作用在次主枝自身的几何长度上，子枝与装饰枝一律以未抖动的 armL 为
       基准。跟着缩放的话短的那支会在 OV_LMIN 处早收一层，末梢数、叶数跟着少，
       短支就真的稀了 —— 要的是杈端高低错落，不是一支比一支疏。 */
    const armL = L * 0.76;
    const forks: Fork[] = arms.map((d, i) => {
      // 外凸：弯离柄的方向，两支才是「张开的杈」而不是两根平行棍
      const out = nrm(sub(d, scl(stem, dot(d, stem))));
      return this.writeFork(
        fp, d, armL * jit[i]!, add(scl(out, 0.1), scl(UP, 0.04)), w0 * 0.86, w1, col,
      );
    });
    const f0 = forks[0];
    if (f0) g.labA = bez3(f0.A, f0.B, f0.C, 0.8);

    const kids = this.kidsOf(nd);
    const sid = strId(nd.id);
    const per = Math.ceil(kids.length / n);
    /* 每支次主枝上的可见子枝数和不拆枝的枝一样（ovB(2)）—— 否则一个界拆两支
       就等于把可见分叉数翻倍，两个界并排就不是同一个密度了。 */
    const vis = this.visKids(per, 2);
    kids.forEach((c, j) => {
      const f = forks[j % n]!;
      const k = Math.floor(j / n);
      /* 界的子枝要铺满次主枝全长。只在末段出枝的话冠底缘空掉，整个冠成了
         一把倒着的扫帚 —— 冠的下缘得由挂在次主枝腰上的枝来兜。 */
      const ft = per <= 1 ? 0.7 : 0.42 + 0.56 * (k / Math.max(1, per - 1));
      const base = bez3(f.A, f.B, f.C, ft);
      const bdir = bezTan(f.A, f.B, f.C, ft);
      const [bu, bv] = ortho(bdir);
      const a = (Math.PI * 2 * k) / Math.max(1, per) + nd.sib * 1.31 + 0.7
        + 0.42 * (h01(sid, 1, j, 7) - 0.5);
      const outer = vis.has(k);
      const sp = spreadAt(2, k) * (outer ? 1 : 0.42);
      const perp = add(scl(bu, Math.cos(a)), scl(bv, Math.sin(a)));
      const d2 = nrm(add(add(scl(bdir, Math.cos(sp)), scl(perp, Math.sin(sp))), scl(UP, 0.225)));
      const visK = outer ? 1 : OV_HIDE;
      const cl = armL * 0.72 * (0.86 + 0.28 * (((j * 3) % 4) / 3)) * visK;
      this.grow(c, base, d2, cl, w1 * visK, w1 * 0.6 * visK, 2, outer);
    });
    // 每支次主枝各自补足到 OV_B 根
    forks.forEach((f, i) => {
      this.decoFillOn(nd, f.A, f.B, f.C, armL, w1, vis.size, 1, i + 1);
    });
    g.ve = this.vc; g.le = this.lc;
  }

  /** 写一段不挂在节点上的枝几何（次主枝）。返回控制点，供子级沿枝错落分出。 */
  private writeFork(
    A: V3, dir: V3, L: number, bend: V3, w0: number, w1: number, col: V3,
    segs = FORK_SEGS,
  ): Fork {
    const C = add(A, scl(dir, L));
    const B = add(add(A, scl(dir, L * 0.5)), scl(bend, L));
    const v0 = this.vc;
    for (let i = 0; i < segs; i++) {
      const b = v0 + i * 4;
      this.aST[b * 2] = -1; this.aST[b * 2 + 1] = 0;
      this.aST[(b + 1) * 2] = 1; this.aST[(b + 1) * 2 + 1] = 0;
      this.aST[(b + 2) * 2] = -1; this.aST[(b + 2) * 2 + 1] = 1;
      this.aST[(b + 3) * 2] = 1; this.aST[(b + 3) * 2 + 1] = 1;
      this.idx[this.ic++] = b; this.idx[this.ic++] = b + 1; this.idx[this.ic++] = b + 2;
      this.idx[this.ic++] = b + 2; this.idx[this.ic++] = b + 1; this.idx[this.ic++] = b + 3;
      const t0 = i / segs, t1 = (i + 1) / segs;
      const p = bez3(A, B, C, t0), q = bez3(A, B, C, t1);
      const s0 = w0 + (w1 - w0) * t0, s1 = w0 + (w1 - w0) * t1;
      for (let k = 0; k < 4; k++) {
        const o = (b + k) * 3, o2 = (b + k) * 2;
        this.aP0[o] = p[0]; this.aP0[o + 1] = p[1]; this.aP0[o + 2] = p[2];
        this.aP1[o] = q[0]; this.aP1[o + 1] = q[1]; this.aP1[o + 2] = q[2];
        this.aW[o2] = s0; this.aW[o2 + 1] = s1;
        this.aCol[o] = col[0]; this.aCol[o + 1] = col[1]; this.aCol[o + 2] = col[2];
      }
    }
    this.vc += segs * 4;
    this.aF0.set(this.aP0.subarray(v0 * 3, this.vc * 3), v0 * 3);
    this.aF1.set(this.aP1.subarray(v0 * 3, this.vc * 3), v0 * 3);
    this.aWF.set(this.aW.subarray(v0 * 2, this.vc * 2), v0 * 2);
    return { A, B, C };
  }


  private growSelf(nd: TreeNode, A: V3, dir: V3, L: number, w0: number, w1: number, depth: number): V3 {
    const g = this.G(nd);
    g.vs = this.vc; g.ls = this.lc; g.selfVs = this.vc;
    // 重算几何时清掉上一轮的叶点索引：装饰枝会往里追加，不清会越积越多
    g.leafIdx.length = 0;
    const segs = this.segsOf(nd);
    for (let i = 0; i < segs; i++) {
      const b = this.vc + i * 4;
      this.aST[b * 2] = -1; this.aST[b * 2 + 1] = 0;
      this.aST[(b + 1) * 2] = 1; this.aST[(b + 1) * 2 + 1] = 0;
      this.aST[(b + 2) * 2] = -1; this.aST[(b + 2) * 2 + 1] = 1;
      this.aST[(b + 3) * 2] = 1; this.aST[(b + 3) * 2 + 1] = 1;
      this.idx[this.ic++] = b; this.idx[this.ic++] = b + 1; this.idx[this.ic++] = b + 2;
      this.idx[this.ic++] = b + 2; this.idx[this.ic++] = b + 1; this.idx[this.ic++] = b + 3;
    }
    const col = this.branchColor(nd, depth);
    for (let k = 0; k < segs * 4; k++) {
      const o = (this.vc + k) * 3;
      this.aCol[o] = col[0]; this.aCol[o + 1] = col[1]; this.aCol[o + 2] = col[2];
    }
    this.vc += segs * 4;

    const isTrunk = nd.lvl < 0;
    const isRoot = nd.zone === "root";
    /* 主干必须直立：它起点在原点，axialOut 的 `A[0]||…` 回退分支
       会把它强行推向 +X，导致整棵树冠偏向一侧。 */
    const axialOut: V3 = isTrunk
      ? [0, 0, 0]
      : nrm([A[0] || Math.cos(nd.sib * 1.7) * 0.3, 0, A[2] || Math.sin(nd.sib * 1.7) * 0.3]);
    const droop = isTrunk ? 0
      : isRoot ? -0.03 - depth * 0.006
        : depth <= 2 ? 0.1 : -0.055 - depth * 0.012;
    const bend = add(scl(axialOut, (isRoot ? 0.2 : 0.1) + depth * 0.012), scl(UP, droop));

    const end = this.writeBranch(nd, A, dir, L, bend, w0, w1);
    this.aF0.set(this.aP0.subarray(g.selfVs * 3, this.vc * 3), g.selfVs * 3);
    this.aF1.set(this.aP1.subarray(g.selfVs * 3, this.vc * 3), g.selfVs * 3);
    this.aWF.set(this.aW.subarray(g.selfVs * 2, this.vc * 2), g.selfVs * 2);
    g.tA = g.bA; g.tB = g.bB; g.tC = g.bC;
    g.p0 = A; g.p1 = end; g.dir = dir; g.L = L; g.w0 = w0; g.w1 = w1; g.depth = depth;
    return end;
  }

  /**
   * @param litAll 不做「未收集收饱和度」那一步，拿满色。
   *   展开态用它 —— 总览的灰是小点短枝上的色彩层次，展开后同一个目变成一根大
   *   枝、连叶一起灰掉就是大面积死白。两处尺度不同，规则不通吃（§4.6）。
   */
  private branchColor(nd: TreeNode, depth: number, litAll = false): V3 {
    if (nd.lvl < 0) return [0.38, 0.33, 0.28];
    const v = kvis(nd.kingdom);
    const bright = Math.min(0.42, depth * 0.07);
    let cr = v.c[0] + (0.99 - v.c[0]) * bright;
    let cg = v.c[1] + (0.96 - v.c[1]) * bright;
    let cb = v.c[2] + (0.86 - v.c[2]) * bright;
    /* 「高度即可及性」的色彩梯度。根系越深越隐 —— 它占的空间比树冠小，
       同样清晰就糊成一团絮状物；深度渐隐既避免糊团，也正是语义本身。 */
    if (v.zone !== "crown") {
      const isRoot = v.zone === "root";
      const gy = cr * 0.34 + cg * 0.5 + cb * 0.16;
      const dd = isRoot ? Math.min(1, Math.max(0, (depth - 2) / 4)) : 0;
      const desat = isRoot ? (v.dead ? 0.84 : 0.4) + dd * 0.22 : 0.22;
      const lift = isRoot ? (v.dead ? 0.12 : 0) + dd * 0.16 : 0.06;
      cr += (gy - cr) * desat; cg += (gy - cg) * desat; cb += (gy - cb) * desat;
      cr += (1 - cr) * lift; cg += (1 - cg) * lift; cb += (1 - cb) * lift;
    }
    /* 点亮：界门纲不因收集变灰；目科属种没走过才收一层饱和度。
       拍板 2026-09-03，见 docs/features/物种树.md。 */
    if (!litAll && nd.lvl >= 3 && nd.got === 0) {
      const gy = cr * 0.34 + cg * 0.5 + cb * 0.16;
      cr += (gy - cr) * COLLECT_UNLIT;
      cg += (gy - cg) * COLLECT_UNLIT;
      cb += (gy - cb) * COLLECT_UNLIT;
    }
    return [cr, cg, cb];
  }

  private writeBranch(nd: TreeNode, A: V3, dir: V3, L: number, bend: V3, w0: number, w1: number): V3 {
    const g = this.G(nd);
    const segs = this.segsOf(nd);
    const C = add(A, scl(dir, L));
    const B = add(add(A, scl(dir, L * 0.5)), scl(bend, L));
    g.bA = A; g.bB = B; g.bC = C;
    let v = g.selfVs;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const p = bez3(A, B, C, t0), q = bez3(A, B, C, t1);
      const s0 = w0 + (w1 - w0) * t0, s1 = w0 + (w1 - w0) * t1;
      for (let k = 0; k < 4; k++) {
        const o = (v + k) * 3, o2 = (v + k) * 2;
        this.aP0[o] = p[0]; this.aP0[o + 1] = p[1]; this.aP0[o + 2] = p[2];
        this.aP1[o] = q[0]; this.aP1[o + 1] = q[1]; this.aP1[o + 2] = q[2];
        this.aW[o2] = s0; this.aW[o2 + 1] = s1;
      }
      v += 4;
    }
    return C;
  }

  private bzAtTree(nd: TreeNode, t: number): V3 {
    const g = this.G(nd);
    return bez3(g.tA, g.tB, g.tC, t);
  }
  private bzTanTree(nd: TreeNode, t: number): V3 {
    const g = this.G(nd);
    const u = 1 - t;
    return nrm([
      2 * (u * (g.tB[0] - g.tA[0]) + t * (g.tC[0] - g.tB[0])),
      2 * (u * (g.tB[1] - g.tA[1]) + t * (g.tC[1] - g.tB[1])),
      2 * (u * (g.tB[2] - g.tA[2]) + t * (g.tC[2] - g.tB[2])),
    ]);
  }
  private bzAt(nd: TreeNode, t: number): V3 {
    const g = this.G(nd);
    return bez3(g.bA, g.bB, g.bC, t);
  }
  private bzTan(nd: TreeNode, t: number): V3 {
    const g = this.G(nd);
    const u = 1 - t;
    return nrm([
      2 * (u * (g.bB[0] - g.bA[0]) + t * (g.bC[0] - g.bB[0])),
      2 * (u * (g.bB[1] - g.bA[1]) + t * (g.bC[1] - g.bB[1])),
      2 * (u * (g.bB[2] - g.bA[2]) + t * (g.bC[2] - g.bB[2])),
    ]);
  }

  private grow(
    nd: TreeNode, A: V3, dir: V3, L: number, w0: number, w1: number, depth: number,
    seen = true,
  ) {
    const g = this.G(nd);
    this.growSelf(nd, A, dir, L, w0, w1, depth);

    const kids = this.kidsOf(nd);
    const n = kids.length;
    const isRoot = nd.zone === "root";
    /* 根系是假枝丛，形态本来就和收集无关，照原样长；其余按 ovB / OV_D 写死。 */
    const last = depth >= OV_D || L < lminOf(nd);
    const vis = isRoot ? null : this.visKids(last ? 0 : n, depth + 1);
    const visN = vis ? vis.size : n;
    if (seen) {
      if (isRoot ? visN === 0 : last) {
        this.tipOn(nd, g.tA, g.tB, g.tC, L, w1, 0, depth + 1, nd.ch.filter((c) => c.lvl >= 6));
      } else if (!isRoot) {
        this.decoFillOn(nd, g.tA, g.tB, g.tC, L, w1, visN, depth, 0);
      }
    }
    /* 根系三界（2026-09-08 真数据入库后）：总览不再长真实门纲目 —— 171 个门
       全进缓冲第一屏就爆了。改由 rootBushOn 用写死参数长形态枝，逐枝复刻
       当年 growFiller 的样子（同一 id 种子、同一公式），第一屏零改变；
       真数据只在聚焦视图（fan 态）出现。 */
    if (isRoot) {
      this.rootBushOn(nd, L, w1, depth);
      g.ve = this.vc; g.le = this.lc;
      return;
    }
    if (n === 0) { g.ve = this.vc; g.le = this.lc; return; }

    /* isBasal 是改造前的几何特例（近地矮丛专用），新版已删除。
       这里保留仅为 `?layout=old` 能还原旧形态。 */
    const isBasal = LAYOUT_OLD && nd.zone === "basal";
    /* 主干腰上的中枝：枝长只有大枝的四分之一，跟着大枝一起收窄就散成一把
       须。它要靠大张角和铺满全长的出枝撑成密实的小绒球（参照 v2 的两颗）。 */
    const isMid = !LAYOUT_OLD && nd.zone === "basal";
    /* 趋光一路为正（同 v1）：枝全程上举，方向才趋同。由正转负虽然能把冠
       压圆，但末梢方向会在中途翻一下，线条跟着拧。 */
    const photo = isRoot ? -0.06 : isBasal ? 0.12 - depth * 0.03
      : isMid ? Math.max(0, 0.22 - depth * 0.05)
        : Math.max(0, 0.30 - depth * 0.045);
    const spreadK = isRoot ? 1.6 : isBasal ? 1.45 : 1.0;
    const phase = nd.sib * 1.31 + depth * 0.7;
    const sid = strId(nd.id);

    for (let j = 0; j < n; j++) {
      /* 出枝集中在父枝后段。v1 全部从末端一点分出，自相似才规整；铺满
         全长虽然填得匀，但父枝被切成好几段，长线条就没了。这里留 0.75
         起的一小段错落，既保住长线，也不至于退回「三叉戟挂三个球」。 */
      const t0 = isMid || isRoot ? 0.3 : 0.55;
      const ft = n <= 1 ? (t0 + 0.98) / 2
        : t0 + (0.98 - t0) * (j / (n - 1));
      const base = this.bzAtTree(nd, ft);
      const bdir = this.bzTanTree(nd, ft);
      const [bu, bv] = ortho(bdir);
      /* 均匀分布 + 小扰动。纯黄金角螺旋只在数量多时才均匀；
         每节点 3~5 个子级时螺旋会把它们堆在一侧，逐层放大后整树偏心。 */
      const a = (Math.PI * 2 * j) / n + phase + 0.42 * (h01(sid, depth, j, 7) - 0.5);
      const outer = isBasal || !vis || vis.has(j);
      /* 根系与中枝要撑体积，不跟 v1 那套逐层收窄。 */
      const sp = (isRoot || isBasal || isMid ? 0.98 * (1.34 - 0.62 * ft) : spreadAt(depth, j))
        * spreadK * (outer ? 1 : 0.42);
      const perp = add(scl(bu, Math.cos(a)), scl(bv, Math.sin(a)));
      let d2 = nrm(add(add(scl(bdir, Math.cos(sp)), scl(perp, Math.sin(sp))), scl(UP, photo)));
      /* 根系「压扁」：竖直分量按比例压掉，长度全部转化为水平延展。
         方向一律取向下 —— 根系的张角开到 80°+，光按比例压会留下正的竖直分量，
         那些枝就从土里钻出来了。 */
      if (isRoot) d2 = nrm([d2[0], -Math.abs(d2[1]) * 0.5, d2[2]]);
      // 露在外面的照长，其余塌成一小截（§5：改长度要同比改宽度）
      const visK = outer ? 1 : OV_HIDE;
      const cl = L * 0.72 * (0.86 + 0.28 * (((j * 3) % 4) / 3)) * visK;
      this.grow(
        kids[j]!, base, d2, cl, w1 * visK, w1 * 0.6 * visK, depth + 1, seen && outer,
      );
    }
    g.ve = this.vc; g.le = this.lc;
  }

  /**
   * 根系形态枝（2026-09-08 起取代当年的 filler 假枝丛）。
   *
   * 三界门/纲/目已入骨架，但总览不画它们：171 个门全进缓冲，第一屏直接爆，
   * 违反「总览零改变」拍板。这里用写死参数长形态枝 —— 枝数、抖动、方向、
   * 长度全部逐字复刻旧 growFiller + grow() isRoot 路径，且种子取自同一套
   * 虚拟 id（`0:Bacteria/f3/f1` 这类），所以每界枝形与改造前**逐枝一致**。
   *
   * 枝纯几何：不对应节点、不可点，顶点写在界节点的 [vs, ve) 区间内，
   * 收拢 / 焦点隐藏 / fanReset 都连带处理（与 writeFork 同一套机制）。
   *
   * 起始 breadth 对应旧 ROOT_KINGDOMS 的 fill：细菌 7 / 古菌 5 / 病毒 4。
   */
  private rootBushOn(nd: TreeNode, L: number, w: number, depth: number) {
    const breadth = nd.la === "Bacteria" ? 7 : nd.la === "Archaea" ? 5 : 4;
    this.rootBushGrow(nd, nd.id, nd.lvl, nd.sib, breadth, 3, L, w, depth, null);
  }

  /**
   * rootBushOn 的递归体：depthLeft 就是旧 growFiller 的剩余层数（3→0）。
   *
   * 几何链必须逐枝自持：旧 filler 每个虚拟节点是独立节点，growSelf 各写各的
   * 枝曲线，子枝沿**自己父枝**的曲线取点分出。这里没有节点，改传上一段
   * writeFork 的控制点；首层为 null，取界主干曲线（bzAtTree(nd)）。
   *
   * 逐枝复刻的完整清单（2026-09-08 修复 3，漏一处第一屏指纹就破）：
   * - phase / clump 相位用**本层虚拟节点**的 sib（首层=界.sib，子层=j），
   *   不是恒用界节点的 sib；
   * - 枝弯 bend 复刻旧 growSelf isRoot 路径：axialOut*(0.2+(depth+1)*0.012)
   *   + UP*(-0.03-(depth+1)*0.006)，depth+1 是被模拟的 filler 层的 grow depth；
   * - 末梢叶簇的 sid 基是末梢虚拟节点 id（`${pid}/f${j}`），seed 项与
   *   idxs.length 项都是 0（旧链路 filler3 各有独立空 leafIdx，每次从 0 起）；
   * - 末梢层枝色与叶色都要走 COLLECT_UNLIT（旧 filler3 是 lvl=3、got=0 的
   * 虚拟节点，恒收灰；界节点 lvl=0 不会触发，得手动补）。
   */
  private rootBushGrow(
    nd: TreeNode, pid: string, lvl: number, sib: number, breadth: number, depthLeft: number,
    L: number, w: number, depth: number, fork: Fork | null,
  ) {
    /* 枝数公式逐字照抄旧 growFiller：种子是虚拟 id 的 hash，
       h01 四参版 c=d=0 时与 treeModel 两参版数学等价。 */
    const seed = strId(pid);
    const n = Math.max(2, Math.round(breadth * (0.6 + 0.8 * h01(seed, depthLeft, 0, 0))));
    const baseCol = this.branchColor(nd, depth + 1);
    for (let j = 0; j < n; j++) {
      const col = baseCol.slice() as V3;
      const t0 = 0.3;
      const ft = n <= 1 ? (t0 + 0.98) / 2 : t0 + (0.98 - t0) * (j / (n - 1));
      const base = fork ? bez3(fork.A, fork.B, fork.C, ft) : this.bzAtTree(nd, ft);
      const bdir = fork ? bezTan(fork.A, fork.B, fork.C, ft) : this.bzTanTree(nd, ft);
      const [bu, bv] = ortho(bdir);
      const phase = sib * 1.31 + depth * 0.7;
      const a = (Math.PI * 2 * j) / n + phase + 0.42 * (h01(seed, depth, j, 7) - 0.5);
      /* isRoot 旧公式：photo=-0.06、spreadK=1.6、张角随 ft 逐层放开。 */
      const sp = 0.98 * (1.34 - 0.62 * ft) * 1.6;
      const perp = add(scl(bu, Math.cos(a)), scl(bv, Math.sin(a)));
      let d2 = nrm(add(add(scl(bdir, Math.cos(sp)), scl(perp, Math.sin(sp))), scl(UP, -0.06)));
      /* 根系「压扁」：竖直分量取绝对值再压半，一律朝下。 */
      d2 = nrm([d2[0], -Math.abs(d2[1]) * 0.5, d2[2]]);
      const cl = L * 0.72 * (0.86 + 0.28 * (((j * 3) % 4) / 3));
      /* 枝弯复刻旧 growSelf（isRoot）：水平轴向偏移 + 逐层加深下垂。
         axialOut 回退分支的取角用本枝序号 j —— 旧链路里这是虚拟节点自己的
         sib（= 同层第 j 个），不是首层的界.sib。 */
      const axial = nrm([
        base[0] || Math.cos(j * 1.7) * 0.3, 0,
        base[2] || Math.sin(j * 1.7) * 0.3,
      ]);
      const bend = add(
        scl(axial, 0.2 + (depth + 1) * 0.012),
        scl(UP, -0.03 - (depth + 1) * 0.006),
      );
      /* 一段写枝 + 末端叶簇，段数对齐旧 filler 节点的 SEGS[lvl+1]。 */
      const segs = SEGS[Math.min(SEGS.length - 1, lvl + 2)];
      if (depthLeft - 1 <= 0) {
        /* 旧 filler3：lvl=3、got=0 的虚拟节点 → 枝色恒收一层饱和度。 */
        const gy = col[0] * 0.34 + col[1] * 0.5 + col[2] * 0.16;
        col[0] = col[0] + (gy - col[0]) * COLLECT_UNLIT;
        col[1] = col[1] + (gy - col[1]) * COLLECT_UNLIT;
        col[2] = col[2] + (gy - col[2]) * COLLECT_UNLIT;
      }
      const f = this.writeFork(base, d2, cl, bend, w, w * 0.6, col, segs);
      if (depthLeft - 1 <= 0) {
        /* 旧链路收尾：filler3 的 tipOn(nd=filler3, seed=0)，clump 的 sid 基
           是末梢虚拟 id、相位是 filler3.sib=j、leafIdx 每簇从 0 起。 */
        this.clump(
          nd, bez3(f.A, f.B, f.C, 1), bezTan(f.A, f.B, f.C, 1), cl, 0, 0, this.G(nd).leafIdx,
          { sid: strId(`${pid}/f${j}`), sib: j, unlit: true },
        );
      } else {
        this.rootBushGrow(
          nd, `${pid}/f${j}`, lvl + 1, j, Math.max(2, breadth - 2), depthLeft - 1,
          cl, w * 0.6, depth + 1, f,
        );
      }
    }
  }

  /**
   * 叶：绕枝端聚成球簇。
   *
   * ⚠ 不能沿枝排成一条链再加个小抖动。那样叶只是「梳齿」贴在枝上，叶量再翻
   * 几倍也只让穗更长，冠不会变厚 —— 冠的轮廓得由叶决定，不能由枝决定。
   * v2 原型那段的原话是「种紧贴枝端聚成叶簇，避免枝与点之间出现空白（秃枝）」。
   *
   * 总览这一屏不跟真实数据走：每簇的叶数只由簇的大小决定，与这根枝下面到底
   * 有多少物种无关。真实数量在展开后的层级里才体现。
   */
  private tipOn(
    nd: TreeNode, A: V3, B: V3, C: V3, L: number, _w: number, seed: number, _depth: number,
    species: TreeNode[] = [],
  ) {
    const g = this.G(nd);
    /* 种要一片一片绑到叶点上（点选、高亮要用）。簇的叶数只按面积给，
       可能不够装 —— 不够就多长几片，宁可密一点也不能有种没有叶。 */
    const extra = Math.max(0, species.length - CLUMP_N);
    const from = g.leafIdx.length;
    this.clump(nd, bez3(A, B, C, 1), bezTan(A, B, C, 1), L, extra, seed, g.leafIdx);
    species.forEach((sp, i) => {
      const li = g.leafIdx[from + i];
      if (li !== undefined) this.G(sp).leafIdx = [li];
    });
  }

  /**
   * 补装饰枝：把一根枝的可见分叉数补到 ovB(depth+1) 根。
   *
   * 这是总览与真实条数脱钩的关键一步 —— 有几个门就长几根枝的话，动物茂密、
   * 原生动物光秃，而这一屏只该好看。补出来的枝纯几何：不对应节点、不可点，
   * 顶点写在所属节点的 [vs, ve) 区间内，收拢与焦点隐藏都会连带处理。
   */
  private decoFillOn(
    nd: TreeNode, A: V3, B: V3, C: V3, L: number, w: number, have: number, depth: number,
    seed: number,
  ) {
    const sid = strId(nd.id) + seed * 104729;
    const col = this.branchColor(nd, depth + 1);
    const b = ovB(depth + 1);
    for (let i = have; i < b; i++) {
      /* 装饰枝反而要铺满父枝后 2/3：真骨架只在末段出枝，冠内会剩下一层层
         的空壳。它们细、短、颜色淡，填在里面不会破坏大枝的长线条。 */
      const ft = 0.34 + 0.62 * ((i + 0.5) / b);
      const base = bez3(A, B, C, ft);
      const bdir = bezTan(A, B, C, ft);
      const [u, v2] = ortho(bdir);
      const a = GOLD * (i + 2) + nd.sib * 1.31 + 0.9 * h01(sid, i, 2, 4);
      const sp = (0.86 - depth * 0.085) * (0.86 + 0.28 * h01(sid, i, 6, 8));
      const perp = add(scl(u, Math.cos(a)), scl(v2, Math.sin(a)));
      const up = Math.max(0, 0.30 - depth * 0.045);
      const d = nrm(add(add(scl(bdir, Math.cos(sp)), scl(perp, Math.sin(sp))), scl(UP, up)));
      /* 长度公式必须和真实子枝逐字一致。差一点点就会在 OV_LMIN 那里错开
         收尾层，于是空收集与满收集的叶数不再相等（铁律 §1 的验收标准）。 */
      const dl = L * 0.72 * (0.86 + 0.28 * (((i * 3) % 4) / 3));
      const f = this.writeFork(base, d, dl, scl(UP, -0.05), w, w * 0.6, col, DECO_SEGS);
      // 补出来的枝要一路补到收尾条件，否则真骨架深的地方细、浅的地方秃
      if (depth + 1 >= OV_D || dl < lminOf(nd)) {
        this.tipOn(nd, f.A, f.B, f.C, dl, w * 0.6, i + 1, depth + 1);
      } else {
        this.decoFillOn(nd, f.A, f.B, f.C, dl, w * 0.6, 0, depth + 1, seed * b + i + 1);
      }
    }
  }

  private clump(
    nd: TreeNode, tip: V3, dir: V3, L: number, extra: number, seed: number, idxs: number[],
    ov?: { sid: number; sib: number; unlit?: boolean },
  ) {
    const total = CLUMP_N + extra;
    const sz = L * LEAF_R;
    const v = kvis(nd.kingdom);
    const dim = v.zone === "root" ? (v.dead ? 0.35 : 0.5) : v.zone === "basal" ? 0.82 : 1;
    const gy = v.c[0] * 0.34 + v.c[1] * 0.5 + v.c[2] * 0.16;
    // 各簇要不同种子，否则同一根枝上几簇长得一模一样
    const sid = ov ? ov.sid : strId(nd.id) + seed * 7919 + idxs.length * 104729;
    const csib = ov ? ov.sib : nd.sib;
    const [cu, cv] = ortho(dir);
    for (let i = 0; i < total; i++) {
      /* 环上取点（不是球内）：一簇是三圈叶顺着枝端串起来，圈心留空。填实球心
         得到的是不透光的实心球，簇与簇之间就必然有缝。 */
      const a = GOLD * i + csib + h01(sid, i, 37, 7) * 0.5;
      const rr = L * (CLUMP_R0 + CLUMP_RD * (((i * 7) % 5) / 5));
      const el = CLUMP_EL0 + (i % 3) * CLUMP_ELD;
      const p = add(
        add(tip, scl(dir, L * el)),
        add(scl(cu, Math.cos(a) * rr), scl(cv, Math.sin(a) * rr)),
      );
      /* 地下的簇要整簇留在地下。簇的半径能有末梢枝长的三分之二，贴着地面的那些
         末梢，上半个簇会浮到地平线以上 —— 读作土面上散落的碎点。翻到地下去，
         不是压平成一层饼。 */
      if (v.zone === "root" && p[1] > GROUND_Y) p[1] = 2 * GROUND_Y - p[1];
      const o = this.lc * 3;
      this.lP[o] = p[0]; this.lP[o + 1] = p[1]; this.lP[o + 2] = p[2];
      this.lF[o] = p[0]; this.lF[o + 1] = p[1]; this.lF[o + 2] = p[2];
      let cr = v.c[0] + (1 - v.c[0]) * 0.3;
      let cg = v.c[1] + (1 - v.c[1]) * 0.32;
      let cb = v.c[2] + (0.92 - v.c[2]) * 0.3;
      if (dim < 1) {
        cr += (gy - cr) * (1 - dim); cg += (gy - cg) * (1 - dim); cb += (gy - cb) * (1 - dim);
      }
      if (nd.lvl >= 3 && nd.got === 0 || ov?.unlit) {
        cr += (gy - cr) * COLLECT_UNLIT;
        cg += (gy - cg) * COLLECT_UNLIT;
        cb += (gy - cb) * COLLECT_UNLIT;
      }
      this.lCol[o] = cr; this.lCol[o + 1] = cg; this.lCol[o + 2] = cb;
      this.lSz[this.lc] = sz;
      idxs.push(this.lc);
      this.lc++;
    }
  }

  private measure() {
    let minY = 1e9, maxY = -1e9, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    const upd = (x: number, y: number, z: number) => {
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    };
    for (let i = 0; i < this.NV; i++) upd(this.aP1[i * 3]!, this.aP1[i * 3 + 1]!, this.aP1[i * 3 + 2]!);
    // 包围盒必须统计叶点：叶簇长在枝端之外，只算枝会低估范围、取景必然溢出
    for (let i = 0; i < this.lc; i++) upd(this.lP[i * 3]!, this.lP[i * 3 + 1]!, this.lP[i * 3 + 2]!);
    this.TREE_CY = (minY + maxY) / 2;
    this.TREE_H = Math.max(1, maxY - minY);
    this.bbX0 = x0; this.bbX1 = x1; this.bbZ0 = z0; this.bbZ1 = z1;
    this.bbCX = (x0 + x1) / 2; this.bbCZ = (z0 + z1) / 2;

    // 界标签挂在各自树冠的质心，否则全挤在主干分叉处
    let cx = 0, cz = 0, cn = 0;
    for (const c of this.kidsOf(this.root)) {
      const g = this.G(c);
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (let i = g.ls; i < g.le; i++) {
        sx += this.lP[i * 3]!; sy += this.lP[i * 3 + 1]!; sz += this.lP[i * 3 + 2]!; n++;
      }
      g.centroid = n > 0 ? [sx / n, sy / n, sz / n] : g.p1;
      if (c.zone === "crown") {
        // 三界各一票，不被叶最多的那一蓬把镜头拖走
        cx += g.p1[0]; cz += g.p1[2]; cn++;
      }
    }
    // 取景对准三界主枝端的平均，不对准整棵 AABB / 叶团质心
    this.OV_TGT = [
      cn ? cx / cn : this.bbCX,
      this.TREE_CY + this.TREE_H * 0.06,
      cn ? cz / cn : this.bbCZ,
    ];
  }

  /**
   * 地面：一圈散落的沙粒，交代「这棵树扎在土里」。
   *
   * 三件事一起才看得见（缺一个就读作「地面没了」）：
   *
   * 1. 半径按 TRUNK_H 写死，**不跟树冠的包围盒走**。点数固定，半径一涨面密度就
   *    掉平方 —— 冠每宽一点这层沙就淡一点，冠改到撑满画面时它已经稀没了。
   * 2. 要比根系铺得开。镜头几乎平视，地面被压成一条窄带，正好落在根系那团灰
   *    叶后面；只有露在根系之外的那一圈才读得出是地面。
   * 3. 渐隐留在最外圈。原先 pow(t,2.2) 从圆心就开始褪，能看见的那一圈刚好被褪
   *    掉了。
   */
  private makeGround() {
    const N = this.GND_N;
    this.gP = new Float32Array(N * 3);
    this.gC = new Float32Array(N * 3);
    this.gS = new Float32Array(N);
    const R = TRUNK_H * 1.25;
    for (let i = 0; i < N; i++) {
      /* 中心密、外圈散。均匀面密度（t=√rand）铺出来的是一层均匀的沙雾，读不出
         「面」；树基部要有一块坐得住的土，向外才散成沙粒。 */
      const t = Math.pow(h01(i, 11, 22, 33), 1.15);
      const r = t * R, a = h01(i, 44, 55, 66) * 6.28318, o = i * 3;
      this.gP[o] = this.bbCX + Math.cos(a) * r;
      this.gP[o + 1] = (h01(i, 77, 88, 99) - 0.5) * TRUNK_H * 0.012;
      this.gP[o + 2] = this.bbCZ + Math.sin(a) * r;
      /* 比背景低一档、并且偏土色。原先 0.86 的中性浅灰和 BG 几乎同色，又和根须
         那片灰叶占着同一块画面，两样东西糊成一团 —— 暗一档能从背景里分出来，
         偏暖能从根须里分出来。 */
      const s = Math.max(0, Math.min(1, (t - 0.6) / 0.4));
      const fade = s * s * (3 - 2 * s);
      const v = 0.66 + 0.10 * h01(i, 12, 34, 56);
      this.gC[o] = v * 1.0 + (BG[0] - v * 1.0) * fade;
      this.gC[o + 1] = v * 0.955 + (BG[1] - v * 0.955) * fade;
      this.gC[o + 2] = v * 0.90 + (BG[2] - v * 0.90) * fade;
      // 尺寸不能太小：小于 1px 会被 clamp 后再乘 alpha，直接消失
      this.gS[i] = TRUNK_H * (0.011 + 0.011 * h01(i, 65, 43, 21));
    }
  }

  // ═══════════════════════ GL ═══════════════════════

  private sh(type: number, src: string) {
    const gl = this.gl;
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error("shader: " + gl.getShaderInfoLog(s));
    return s;
  }
  private prog(vs: string, fs: string) {
    const gl = this.gl;
    const p = gl.createProgram()!;
    gl.attachShader(p, this.sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, this.sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error("link: " + gl.getProgramInfoLog(p));
    return p;
  }
  private U(p: WebGLProgram, names: string[]) {
    const o: Record<string, WebGLUniformLocation | null> = {};
    for (const n of names) o[n] = this.gl.getUniformLocation(p, n);
    return o;
  }
  /**
   * TS 5.7 起 Float32Array 带 ArrayBufferLike 泛型参数，
   * 而 WebGL 的 BufferSource 要求 ArrayBuffer —— 直接传会类型不兼容。
   * 这里统一收口，避免每个调用点都写断言。
   */
  private buf(data: Float32Array, dyn = false) {
    const gl = this.gl;
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data as unknown as BufferSource, dyn ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    return b;
  }
  /** 同上，动态上传 */
  private put(b: WebGLBuffer, data: Float32Array) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data as unknown as BufferSource, gl.DYNAMIC_DRAW);
  }
  private attr(loc: number, b: WebGLBuffer, n: number) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
  }

  private initGL() {
    const gl = this.gl;
    this.pB = this.prog(VS_BRANCH, FS_BRANCH);
    this.uB = this.U(this.pB, ["uVP", "uV", "uMorph", "uOnly", "uPx", "uRes", "uFog", "uFogK", "uFogN", "uFogF", "uWK", "uDesat", "uHorizon"]);
    this.pL = this.prog(VS_LEAF, FS_LEAF);
    this.uL = this.U(this.pL, ["uVP", "uV", "uMorph", "uOnly", "uPx", "uFog", "uFogK", "uFogN", "uFogF", "uSzK", "uDesat", "uAlpha", "uDeep", "uHorizon", "uLeaf", "uBudOn", "uBudT", "uBud"]);
    this.pBlur = this.prog(VS_FS, FS_BLUR);
    this.uBlur = this.U(this.pBlur, ["uT", "uDir"]);
    this.pBlit = this.prog(VS_FS, FS_BLIT);
    this.uBlit = this.U(this.pBlit, ["uT", "uAmt", "uBg", "uKeep"]);

    this.vaoB = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoB);
    const bP0 = this.buf(this.aP0), bP1 = this.buf(this.aP1);
    this.bF0 = this.buf(this.aF0, true); this.bF1 = this.buf(this.aF1, true);
    const bST = this.buf(this.aST), bW = this.buf(this.aW);
    this.bWF = this.buf(this.aWF, true);
    const bCol = this.buf(this.aCol);
    this.bFoc = this.buf(this.aFoc, true);
    this.attr(0, bP0, 3); this.attr(1, bP1, 3); this.attr(2, this.bF0, 3); this.attr(3, this.bF1, 3);
    this.attr(4, bST, 2); this.attr(5, bW, 2); this.attr(6, this.bWF, 2);
    this.attr(7, bCol, 3); this.attr(8, this.bFoc, 1);
    this.eb = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.eb);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.idx as unknown as BufferSource, gl.STATIC_DRAW);

    this.vaoL = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoL);
    const blP = this.buf(this.lP);
    this.blF = this.buf(this.lF, true);
    const blC = this.buf(this.lCol), blS = this.buf(this.lSz);
    this.blFoc = this.buf(this.lFoc, true);
    this.attr(0, blP, 3); this.attr(1, this.blF, 3); this.attr(2, blC, 3);
    this.attr(3, blS, 1); this.attr(4, this.blFoc, 1);

    // 展开层高分辨率缓冲
    const sn = MAXEX * EX_SEGS * 4;
    const sST = new Float32Array(sn * 2);
    const sIdx = new Uint32Array(MAXEX * EX_SEGS * 6);
    for (let s = 0; s < MAXEX; s++)
      for (let i = 0; i < EX_SEGS; i++) {
        const b = (s * EX_SEGS + i) * 4, e = (s * EX_SEGS + i) * 6;
        sST[b * 2] = -1; sST[b * 2 + 1] = 0;
        sST[(b + 1) * 2] = 1; sST[(b + 1) * 2 + 1] = 0;
        sST[(b + 2) * 2] = -1; sST[(b + 2) * 2 + 1] = 1;
        sST[(b + 3) * 2] = 1; sST[(b + 3) * 2 + 1] = 1;
        sIdx[e] = b; sIdx[e + 1] = b + 1; sIdx[e + 2] = b + 2;
        sIdx[e + 3] = b + 2; sIdx[e + 4] = b + 1; sIdx[e + 5] = b + 3;
      }
    this.vaoS = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoS);
    this.bsP0 = this.buf(this.sP0, true); this.bsP1 = this.buf(this.sP1, true);
    this.bsF0 = this.buf(this.sF0, true); this.bsF1 = this.buf(this.sF1, true);
    const bsST = this.buf(sST);
    this.bsW = this.buf(this.sW, true); this.bsWF = this.buf(this.sWF, true);
    this.bsCol = this.buf(this.sCol, true);
    const bsFoc = this.buf(new Float32Array(sn).fill(1));
    this.attr(0, this.bsP0, 3); this.attr(1, this.bsP1, 3);
    this.attr(2, this.bsF0, 3); this.attr(3, this.bsF1, 3);
    this.attr(4, bsST, 2); this.attr(5, this.bsW, 2); this.attr(6, this.bsWF, 2);
    this.attr(7, this.bsCol, 3); this.attr(8, bsFoc, 1);
    this.ebS = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebS);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sIdx as unknown as BufferSource, gl.STATIC_DRAW);

    this.vaoG = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoG);
    this.attr(0, this.buf(this.gP), 3);
    this.attr(1, this.buf(this.gP), 3);
    this.attr(2, this.buf(this.gC), 3);
    this.attr(3, this.buf(this.gS), 1);
    this.attr(4, this.buf(new Float32Array(this.GND_N).fill(1)), 1);

    this.vaoQ = gl.createVertexArray()!;
    gl.bindVertexArray(this.vaoQ);
    this.attr(0, this.buf(new Float32Array([-1, -1, 3, -1, -1, 3])), 2);
    gl.bindVertexArray(null);
  }

  private mkTex(w: number, h: number) {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private mkFBO(w: number, h: number) {
    const gl = this.gl;
    if (this.fboA) {
      gl.deleteFramebuffer(this.fboA); gl.deleteFramebuffer(this.fboB);
      gl.deleteTexture(this.texA); gl.deleteTexture(this.texB);
      gl.deleteRenderbuffer(this.rbA);
    }
    this.FW = w; this.FH = h;
    this.texA = this.mkTex(w, h); this.texB = this.mkTex(w, h);
    this.rbA = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.rbA);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    this.fboA = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboA);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texA, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.rbA);
    this.fboB = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texB, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.W = this.cv.clientWidth || this.cv.parentElement?.clientWidth || innerWidth;
    this.H = this.cv.clientHeight || this.cv.parentElement?.clientHeight || innerHeight;
    this.cv.width = Math.max(2, Math.round(this.W * dpr));
    this.cv.height = Math.max(2, Math.round(this.H * dpr));
    this.PX = this.cv.height / (2 * Math.tan(FOV / 2));
    // 1/3 分辨率：既省，也让高斯等效核更大（背景更「化」得开）
    this.mkFBO(Math.max(2, Math.round(this.cv.width / 3)), Math.max(2, Math.round(this.cv.height / 3)));
  }

  private onResize = () => {
    if (this.dead) return;
    this.resize();
    this.SQ = this.calcSQ();
    if (this.focus === this.root) {
      this.camGoal.tgt = this.sqz(this.OV_TGT);
      this.camGoal.dist = this.ovDist();
    } else this.applyFocus(this.focus);
  };

  private halfWRaw() {
    return Math.max(
      this.bbX1 - this.bbCX, this.bbCX - this.bbX0,
      this.bbZ1 - this.bbCZ, this.bbCZ - this.bbZ0,
    ) * 0.92;
  }
  private get halfHRaw() { return this.TREE_H * 0.55; }

  /**
   * 水平压缩。这棵树宽大于高（三主枝 360° 铺开），
   * 手机竖屏时宽度成了取景瓶颈：相机被迫拉远，树只占屏幕中段，上下全空。
   * 解法不是把树改窄（那会牺牲宽屏），而是把 X/Z 压到「宽度刚好不再是瓶颈」，
   * 高度重新接管取景。宽屏 SQ=1 完全不变。真实的树也是密林里瘦高、旷野里宽展。
   */
  private calcSQ() {
    const asp = Math.max(0.4, (this.W || innerWidth) / Math.max(this.H || innerHeight, 1));
    return Math.max(0.45, Math.min(1, (asp * this.halfHRaw) / Math.max(this.halfWRaw(), 1e-3)));
  }
  private sqz(p: V3): V3 { return [p[0] * this.SQ, p[1], p[2] * this.SQ]; }

  private ovDist() {
    const asp = Math.max(0.4, (this.W || innerWidth) / Math.max(this.H || innerHeight, 1));
    return Math.max(this.halfHRaw, (this.halfWRaw() * this.SQ) / asp) / Math.tan(FOV / 2);
  }

  // ═══════════════════════ 展开布局 ═══════════════════════

  private bbInit(P: V3, basis: [V3, V3, V3]) {
    this.fanBB = { r0: 1e9, r1: -1e9, u0: 1e9, u1: -1e9 };
    this.fanBBRef = P; this.fanBBBasis = basis;
  }
  private bbAdd(p: V3) {
    const bb = this.fanBB;
    if (!bb) return;
    const d = sub(p, this.fanBBRef);
    const r = dot(d, this.fanBBBasis[0]), u = dot(d, this.fanBBBasis[1]);
    if (r < bb.r0) bb.r0 = r; if (r > bb.r1) bb.r1 = r;
    if (u < bb.u0) bb.u0 = u; if (u > bb.u1) bb.u1 = u;
  }

  /** 绒毛点：沿枝方向拉长的椭球，中心密外围疏（边缘自然衰减，不是硬球） */
  private fuzzPt(P: V3, r: number, k: number, dir: V3): V3 {
    const h = (v: number) => { const s = Math.sin(v) * 43758.5453; return s - Math.floor(s); };
    const u1 = h(k * 12.9898), u2 = h(k * 78.233), u3 = h(k * 39.4257);
    const ct = u1 * 2 - 1, st = Math.sqrt(Math.max(0, 1 - ct * ct)), ph = u2 * 6.28318;
    const rad = r * Math.pow(u3, 0.62);
    const [a1, a2] = ortho(dir);
    const el = 1.25;
    return [
      P[0] + (a1[0] * st * Math.cos(ph) + a2[0] * st * Math.sin(ph) + dir[0] * ct * el) * rad,
      P[1] + (a1[1] * st * Math.cos(ph) + a2[1] * st * Math.sin(ph) + dir[1] * ct * el) * rad,
      P[2] + (a1[2] * st * Math.cos(ph) + a2[2] * st * Math.sin(ph) + dir[2] * ct * el) * rad,
    ];
  }

  /** 子树收拢：枝塌到一点。show=true 时叶作为这根枝梢的叶簇留下，并进 fanLeaf。 */
  private collapse(nd: TreeNode, P: V3, rad: number, dir: V3, show = false) {
    this.bbAdd(P);
    const g = this.G(nd);
    for (let v = g.vs; v < g.ve; v++) {
      const o = v * 3;
      this.aF0[o] = P[0]; this.aF0[o + 1] = P[1]; this.aF0[o + 2] = P[2];
      this.aF1[o] = P[0]; this.aF1[o + 1] = P[1]; this.aF1[o + 2] = P[2];
      this.aWF[v * 2] = 0; this.aWF[v * 2 + 1] = 0;
    }
    for (let l = g.ls; l < g.le; l++) {
      const p = this.fuzzPt(P, rad, l, dir);
      this.placeFanLeaf(l, p, show);
    }
  }

  private placeFanLeaf(i: number, p: V3, show = true) {
    const o = i * 3;
    this.lF[o] = p[0]; this.lF[o + 1] = p[1]; this.lF[o + 2] = p[2];
    if (show) this.fanLeaf.push(i);
  }

  private fanReset(nd: TreeNode) {
    const g = this.G(nd);
    this.aF0.set(this.aP0.subarray(g.vs * 3, g.ve * 3), g.vs * 3);
    this.aF1.set(this.aP1.subarray(g.vs * 3, g.ve * 3), g.vs * 3);
    this.aWF.set(this.aW.subarray(g.vs * 2, g.ve * 2), g.vs * 2);
    this.lF.set(this.lP.subarray(g.ls * 3, g.le * 3), g.ls * 3);
  }

  /**
   * 展开扇形的张角系数。
   *
   * 扇形是横向铺开的，而手机竖屏 aspect≈0.46 —— 横向成了取景瓶颈：
   * 按横向需求定距，竖向就浪费掉一大半，整支内容只占屏幕 1/3。
   * 竖屏时收窄张角让扇形更竖直，横向需求下降，取景才能拉近。
   * 宽屏返回 1，行为完全不变。
   */
  private spreadK() {
    const asp = Math.max(0.4, this.W / Math.max(this.H, 1));
    return Math.max(0.62, Math.min(1, 0.62 + (asp - 0.45) * 0.62));
  }

  /** 沿视线的深度错开：屏幕角度不变，但前后拉开 → 透视/视差回来 */
  private zStagger(i: number, n: number) {
    if (n <= 1) return 0;
    const t = (i / (n - 1)) * 2 - 1;
    return Math.sin(i * GOLD) * 0.62 + t * t * 0.3 - 0.28;
  }
  private fanAngle(i: number, n: number, sp: number) {
    if (n <= 1) return 0;
    return -sp + (i / (n - 1)) * sp * 2;
  }
  /** 张角越大的子枝从越靠下分出（伞形），中间的从枝梢出 */
  private forkT(a: number, sp: number) {
    return 0.3 + 0.7 * (1 - Math.min(1, Math.abs(a) / Math.max(sp, 1e-4)));
  }

  /**
   * 往展开缓冲推一根枝。tree 态与 fan 态都写，GPU 里插值。
   * blade=true 时末端膨大成纺锤叶（用于「种」）—— 叶用真几何而非点精灵，
   * 因为点精灵屏幕对齐、无法绕柄旋转。
   */
  private pushExpand(
    tA: V3, tB: V3, tC: V3, tw0: number, tw1: number,
    fA: V3, fB: V3, fC: V3, fw0: number, fw1: number,
    col: V3, blade: boolean,
  ) {
    if (this.exCount >= MAXEX) return;
    const slot = this.exCount++;
    const LEAF_T = 0.42;
    const wF = (t: number) => {
      // 非线性收细：末端收尖。线性会让枝像截断的水管
      if (!blade) return fw1 + (fw0 - fw1) * Math.pow(1 - t, 0.72);
      if (t < LEAF_T) return fw0;
      const u = (t - LEAF_T) / (1 - LEAF_T);
      // 叶片轮廓：半宽必须远小于叶长（约 1:4），否则变成棒棒糖
      return fw1 * Math.sin(Math.PI * Math.pow(u, 0.72)) + fw0 * (1 - u);
    };
    let v = slot * EX_SEGS * 4;
    for (let i = 0; i < EX_SEGS; i++) {
      const t0 = i / EX_SEGS, t1 = (i + 1) / EX_SEGS;
      const tp = bez3(tA, tB, tC, t0), tq = bez3(tA, tB, tC, t1);
      const fp = bez3(fA, fB, fC, t0), fq = bez3(fA, fB, fC, t1);
      const a0 = tw0 + (tw1 - tw0) * t0, a1 = tw0 + (tw1 - tw0) * t1;
      const b0 = wF(t0), b1 = wF(t1);
      for (let k = 0; k < 4; k++) {
        const o = (v + k) * 3, o2 = (v + k) * 2;
        this.sP0[o] = tp[0]; this.sP0[o + 1] = tp[1]; this.sP0[o + 2] = tp[2];
        this.sP1[o] = tq[0]; this.sP1[o + 1] = tq[1]; this.sP1[o + 2] = tq[2];
        this.sF0[o] = fp[0]; this.sF0[o + 1] = fp[1]; this.sF0[o + 2] = fp[2];
        this.sF1[o] = fq[0]; this.sF1[o + 1] = fq[1]; this.sF1[o + 2] = fq[2];
        this.sW[o2] = a0; this.sW[o2 + 1] = a1;
        this.sWF[o2] = b0; this.sWF[o2 + 1] = b1;
        this.sCol[o] = col[0]; this.sCol[o + 1] = col[1]; this.sCol[o + 2] = col[2];
      }
      v += 4;
    }
  }

  /** 换茬：柄冻住；子枝从顶芽点长出 / 收回。点进去仍从总览树形展开。 */
  private pushExBranch(g: Geo, A: V3, fB: V3, fC: V3, w0: number, w1: number, col: V3, rel: number) {
    if (this.exMode !== "open" && rel === 0) {
      this.pushExpand(A, fB, fC, w0, w1, A, fB, fC, w0, w1, col, false);
      return;
    }
    const o = this.budOrigin;
    if (this.exMode === "grow" && rel > 0 && o) {
      this.pushExpand(o, o, o, 0, 0, A, fB, fC, w0, w1, col, false);
      return;
    }
    if (this.exMode === "retract" && rel > 0 && o) {
      this.pushExpand(A, fB, fC, w0, w1, o, o, o, 0, 0, col, false);
      return;
    }
    this.pushExpand(g.tA, g.tB, g.tC, g.w0, g.w1, A, fB, fC, w0, w1, col, false);
  }

  private pushExBlade(tp: V3, base: V3, mid: V3, p: V3, w0: number, w1: number, col: V3) {
    const o = this.budOrigin;
    if (this.exMode === "grow" && o) {
      this.pushExpand(o, o, o, 0, 0, base, mid, p, w0, w1, col, true);
      return;
    }
    if (this.exMode === "retract" && o) {
      this.pushExpand(base, mid, p, w0, w1, o, o, o, 0, 0, col, true);
      return;
    }
    this.pushExpand(tp, tp, tp, 0, 0, base, mid, p, w0, w1, col, true);
  }

  /**
   * fan 态的枝端叶丛。**大扇出两案共用的底座。**
   *
   * 为什么不复用总览的叶槽：总览为了把形态写死，只给每节点 `ovB` 个「外沿」
   * 子枝分配叶（`grow` 里的 `seen && outer`），其余子级塌成一小截、不分叶槽。
   * 层级越深越容易落在非外沿，实测纲及以下 `g.le - g.ls` 直接是 0 —— 一片叶
   * 都没有，所以枝必然是裸的。叶缓冲在 growAll 时已定长，事后加不进去。
   *
   * 所以改用展开缓冲现补几何：末段抽几根细枝，每根挂几片纺锤叶（和「种」同一
   * 套 blade）。展开段实测只用到 16~176/1600，余量够。
   *
   * 参照 v2 原型的枝端叶丛（`/proto/clear-tree/v2-roots.html?lv=3`）。它好看
   * 不是布局更好 —— 布局常量两边逐字相同 —— 是它的假数据一路生成到种，每根
   * 末端下面本来就有子树可长。
   */
  private fanFoliage(nd: TreeNode, L: number, rel: number, col: V3) {
    const [RB, UB, FB] = this.focusBasis;
    /* fanK 按这一扇有多少根枝缩密度：62 个门每根都配满叶丛会顶穿 MAXEX，
       而 pushExpand 超了是静默丢弃 —— 表现为最后几根枝凭空秃掉。 */
    const tn = Math.max(2, Math.round(FAN_TWIG[Math.min(rel, FAN_TWIG.length - 1)]! * this.fanK));
    const bn = Math.max(1, Math.round(FAN_BLADE[Math.min(rel, FAN_BLADE.length - 1)]! * this.fanK));
    const sid = strId(nd.id);
    const tips: V3[] = [];
    /* 叶比枝亮一档：枝是结构、叶是体量。照 v2 的 lcol 提亮口径。 */
    const lcol: V3 = [
      col[0] + (0.99 - col[0]) * 0.34,
      col[1] + (0.97 - col[1]) * 0.3,
      col[2] + (0.86 - col[2]) * 0.34,
    ];
    for (let i = 0; i < tn; i++) {
      /* 细枝铺在主枝后半段，别都从末端一点爆开 —— 那会长成一个球
         （总览踩过同一个坑，见结构议题 §5「子级分叉位置」）。 */
      const t = 0.52 + 0.46 * ((i + 0.5) / tn);
      const base = this.bzAt(nd, t);
      const bdir = this.bzTan(nd, t);
      const a = GOLD * i + nd.sib * 1.31 + h01(sid, rel, i, 3) * 0.8;
      const sp = 0.62 + 0.3 * h01(sid, rel, i, 9);
      const perp = add(scl(RB, Math.cos(a)), scl(FB, Math.sin(a) * 0.72));
      const td = nrm(add(add(scl(bdir, Math.cos(sp)), scl(perp, Math.sin(sp))), scl(UB, 0.06)));
      const tl = L * (0.3 + 0.16 * h01(sid, rel, i, 5));
      const tEnd = add(base, scl(td, tl));
      const tMid = add(
        add(base, scl(td, tl * 0.5)),
        scl(add(scl(RB, 0.1 * Math.cos(a)), scl(UB, -0.06)), tl),
      );
      this.pushExBlade(base, base, tMid, tEnd, tl * 0.02, tl * 0.012, col);
      this.bbAdd(tEnd);
      for (let j = 0; j < bn; j++) {
        const bt = 0.55 + 0.45 * ((j + 0.5) / bn);
        const bBase = bez3(base, tMid, tEnd, bt);
        const side = j % 2 ? 1 : -1;
        const ba = side * (0.7 + 0.34 * h01(sid, i, j, 11));
        const bd = nrm(add(add(scl(td, Math.cos(ba)), scl(perp, Math.sin(ba))), scl(FB, 0.12)));
        const pl = tl * (0.42 + 0.2 * h01(sid, i, j, 13));
        const p = add(bBase, scl(bd, pl));
        const mid = add(
          scl(add(bBase, p), 0.5),
          scl(add(scl(RB, 0.13 * side), scl(UB, -0.05)), pl),
        );
        this.pushExBlade(bBase, bBase, mid, p, pl * 0.035, pl * 0.115, lcol);
        this.bbAdd(p);
        tips.push(p);
      }
      /* 细枝身上也当锚点。点叶只挂叶尖的话，界级一个门上千片叶就摊在 4 个点
         上，又是深色实心球；放大散布半径治不了 —— FUZZ 只有 2 个世界单位，
         再大叶就脱枝飘了。多取锚点不吃段数，而且叶贴着枝，正是要的簌簌感。 */
      for (let s = 0; s < 3; s++) tips.push(bez3(base, tMid, tEnd, 0.34 + s * 0.28));
    }
    return tips;
  }

  /**
   * 这一扇摆哪些子级。
   *
   * 改造后：**全摆**，一个不藏。分页降为兜底，只在超出 FAN_CAP 时出现。
   *
   * `off` 是改造前：`FAN_BATCH = 8` 分页，其余藏起来靠枝梢那对芽翻。结构议题
   * 旧版这个方向与「树的隐喻」冲突 —— 落地成一枚白药丸摆在画面正中，
   * 读作翻页控件。现行规则见 docs/features/物种树.md。
   */
  private pickKids(kidsAll: TreeNode[], rel: number) {
    const ordered = orderKids(kidsAll);
    if (!FAN_NEW) {
      return rel === 0
        ? { ...batchKids(kidsAll, this.batchPage), cap: FAN_BATCH }
        : { shown: ordered.slice(0, FAN_BATCH), ordered, pages: 1, page: 0, cap: FAN_BATCH };
    }
    // 兜底：连一屏能读的量都超了，才回到翻页
    const cap = rel === 0 ? FAN_CAP : FAN_BATCH;
    if (ordered.length <= cap) return { shown: ordered, ordered, pages: 1, page: 0, cap };
    const pages = Math.ceil(ordered.length / cap);
    const page = rel === 0 ? Math.min(this.batchPage, pages - 1) : 0;
    return { shown: ordered.slice(page * cap, page * cap + cap), ordered, pages, page, cap };
  }

  /**
   * 淡枝影：不占扇位的子级铺成扇形外围一层低对比的短痕。
   *
   * 参照 19 世纪彩色博物图版的处理 —— 前景那一支画到毫毛，背景林子只留调子。
   * 它们不挂叶、不给标签。
   *
   * **只在 `?fanout=haze` 下有调用点**，是情况 3 的预研零件：那一档「翻页外还
   * 有两百多个属」现在落成画面正中一枚白药丸，正该由这层淡影来说。等 §4.4
   * 情况 3 定了再决定接不接进缺省。
   *
   * 段数很省：一根一段。几十个溢出的子级也只多几十段。
   */
  private fanHaze(
    kids: TreeNode[], nd: TreeNode,
    nl: number, w: number, sp: number, lenK: number, col: V3,
  ) {
    const [RB, UB, FB] = this.focusBasis;
    const hc = towardBg(col, HAZE_MIX);
    const n = kids.length;
    for (let i = 0; i < n; i++) {
      const c = kids[i]!;
      const g2 = this.G(c);
      const sid = strId(c.id);
      /* 铺满整个张角、并往外多张一点：淡影是「后面还有一大片」的余光，
         压在亮枝那几路里就看不出规模了。 */
      const a = this.fanAngle(i, n, sp * 1.32) + (h01(sid, 1, 2, 3) - 0.5) * 0.12;
      const t = 0.42 + 0.5 * h01(sid, 4, 5, 6);
      const base = this.bzAt(nd, t);
      const bdir = this.bzTan(nd, t);
      const pd = nrm(add(scl(bdir, Math.cos(a)), scl(RB, Math.sin(a))));
      const ln = nl * lenK * HAZE_LEN * (0.7 + 0.6 * h01(sid, 7, 8, 9));
      const tip = add(add(base, scl(pd, ln)), scl(FB, (h01(sid, 2, 4, 8) - 0.5) * ZOFF * 0.7));
      const mid = add(scl(add(base, tip), 0.5), scl(UB, -ln * 0.1));
      this.pushExBranch(g2, base, mid, tip, w * 0.5, w * 0.12, hc, 1);
      g2.bA = base; g2.bB = mid; g2.bC = tip; g2.fp = tip;
      /* 淡影得进包围盒。不进的话，只点亮一两个的类群（情况 4 的常态）会按那
         一小簇亮枝定距，镜头推到极近，淡影反被放大成两根出画的巨枝。 */
      this.bbAdd(tip);
    }
  }

  /** 把节点（含子树）写入展开缓冲。 */
  private fanNode(nd: TreeNode, A: V3, dir: V3, L: number, w0: number, w1: number, rel: number) {
    const [RB, UB, FB] = this.focusBasis;
    if (rel > this.fanMaxRel || L <= 0.001) { this.collapse(nd, A, FUZZ, dir, true); return; }
    const g = this.G(nd);
    /* 3D 弯曲。横向分量必须沿离心方向外凸而不是用 cos(phase) ——
       后者会让某些枝的横向弯曲正好归零，变成直棍。 */
    const amp = rel === 0 ? 2.6 : 2.0;
    const dr = dot(dir, RB);
    const sgn = rel === 0 ? (Math.sin(nd.sib * 2.3 + 1.1) >= 0 ? 1 : -1) : dr >= 0 ? 1 : -1;
    const bend = add(
      add(scl(RB, 0.075 * amp * sgn), scl(FB, 0.085 + rel * 0.03)),
      scl(UB, -0.055 - rel * 0.014),
    );
    const fC = add(A, scl(dir, L));
    const fB = add(add(A, scl(dir, L * 0.5)), scl(bend, L));
    const cs = g.selfVs * 3;
    /* 拿满色重算，而不是读 aCol —— 那里存的是总览用的色，已经带了
       COLLECT_UNLIT。叶从枝色提亮，底色灰了叶就跟着灰。 */
    const col: V3 = FAN_UNLIT
      ? [this.aCol[cs]!, this.aCol[cs + 1]!, this.aCol[cs + 2]!]
      : this.branchColor(nd, g.depth, true);
    /* ⚠ 这里曾按「没点亮」把整枝往背景混（a 案）。09-07 撤掉，别再加回来。
       实测冷启动那一屏：鸟纲 42 个目一个都没点亮，整扇就是一片灰白、连标签
       都没有 —— 那不是雄伟，是荒凉。而这正是新用户点进来的第一眼。
       褪色是减法；进度改由橙点、标签、「N 项」这些**加法**表达，它们本来就
       有，而且说得更准：褪色只能说「这些没有」，橙点直接说「这个有 14 项」。
       总览那档 COLLECT_UNLIT 不受影响 —— 见 §4.6 与 nodeColor。 */
    this.pushExBranch(g, A, fB, fC, w0, w1, col, rel);
    g.bA = A; g.bB = fB; g.bC = fC;
    const end = fC;
    g.fp = end;
    g.fbase = A;
    if (rel === 0) this.budOrigin = end;
    // 柄进取景。原先故意不进，扇形贴在上半屏、下面空一截。
    this.bbAdd(A);
    this.bbAdd(end);

    /* 展开态只画这一层。每个子级一根枝 + 梢上叶丛，不再把科/属递归铺进
       这一根的体积里 —— 鲈形目那种大目会在枝头挤成一团实心深蓝（09-08）。
       下级进焦点之后才展开。rel===0 是柄，rel>=1 就是当页那些子级。 */
    if (FAN_NEW && rel >= 1) {
      this.fanFoliage(nd, L, rel, col);
      return;
    }

    const speciesAll = orderKids(nd.ch.filter((c) => c.lvl >= 6));
    const nonSpecies = this.kidsOf(nd);
    // A partial taxonomy can put species and higher ranks on the same fan.
    const kidsAll = this.ev.cameras && nonSpecies.length && speciesAll.length ? nd.ch : nonSpecies;
    const speciesBat = rel === 0
      ? batchKids(speciesAll, this.batchPage)
      : { shown: speciesAll.slice(0, FAN_BATCH), ordered: speciesAll, pages: 1, page: 0 };
    const species = speciesBat.shown;

    // ── 焦点自身有「种」：做成一根长主枝 + 两侧互生短叶柄 ──
    if (speciesAll.length > 0 && kidsAll.length === 0) {
      const n = species.length;
      if (rel === 0) {
        this.batchPages = speciesBat.pages;
        this.batchTotal = speciesAll.length;
        this.batchPer = FAN_BATCH;
        const v = kvis(nd.kingdom);
        const lcol: V3 = [
          v.c[0] + (0.99 - v.c[0]) * 0.3,
          v.c[1] + (0.97 - v.c[1]) * 0.26,
          v.c[2] + (0.86 - v.c[2]) * 0.3,
        ];
        for (let i = 0; i < n; i++) {
          const lf = species[i]!;
          const lg = this.G(lf);
          const li = lg.leafIdx[0];
          const t = n <= 1 ? 0.62 : 0.17 + 0.8 * (i / (n - 1));
          const base = this.bzAt(nd, t), bdir = this.bzTan(nd, t);
          const side = i % 2 ? 1 : -1;
          const a = side * (0.72 + 0.3 * (((i * 5) % 3) / 2));
          const inPlane = nrm(add(scl(RB, Math.sin(a)), scl(bdir, Math.cos(a))));
          const pd = nrm(add(inPlane, scl(FB, 0.16 * Math.sin(i * 1.9))));
          const petiole = L * (0.155 + 0.055 * (((i * 7) % 4) / 3));
          const p = add(base, scl(pd, petiole));
          const lb = add(add(scl(RB, 0.14 * side), scl(FB, 0.05)), scl(UB, -0.06));
          const mid = add(scl(add(base, p), 0.5), scl(lb, petiole));
          const tp: V3 = li != null
            ? [this.lP[li * 3]!, this.lP[li * 3 + 1]!, this.lP[li * 3 + 2]!]
            : g.p1;
          this.pushExBlade(tp, base, mid, p, petiole * 0.03, petiole * 0.105, lcol);
          if (li != null) this.placeFanLeaf(li, p);
          lg.fp = p; lg.fbase = base;
          this.bbAdd(p); this.bbAdd(base);
        }
        this.bbAdd(end);
        return;
      }
      // 非焦点：种紧贴枝端聚成叶簇，避免枝与点之间出现「秃枝」
      const nl = FAN_LEN[Math.min(rel + 1, MAXREL)]! * 0.17;
      const spAdj = FAN_SPREAD[Math.min(rel + 1, MAXREL)]!;
      for (let i = 0; i < n; i++) {
        const lf = species[i]!;
        const lg = this.G(lf);
        const li = lg.leafIdx[0];
        if (li == null) continue;
        if (rel + 1 > this.fanMaxRel || nl <= 0.001) {
          const p = this.fuzzPt(end, FUZZ, li, dir);
          this.placeFanLeaf(li, p);
          lg.fp = p; continue;
        }
        const a = this.fanAngle(i, n, spAdj);
        const ring = n > 7 ? i % 2 : 0;
        const t = 0.8 + 0.2 * (((i * 3) % 4) / 3);
        const base = this.bzAt(nd, t), bdir = this.bzTan(nd, t);
        const pd = nrm(add(add(scl(bdir, Math.cos(a)), scl(RB, Math.sin(a))), scl(UB, 0.05)));
        const p = add(
          add(base, scl(pd, nl * (ring ? 1.0 : 0.6))),
          scl(FB, this.zStagger(i, n) * nl * 0.42),
        );
        this.placeFanLeaf(li, p);
        lg.fp = p; lg.fbase = base; this.bbAdd(p);
      }
      /* 种很少的枝也要补叶丛。属下往往只收了一个种 —— 只摆那一片纺锤叶，枝身
         就是光的。情况 3（菊科 61 个属全点亮）整屏都是这种枝，走的是这条
         species 分支而不是上面的 fanFoliage 分支，得单独补。 */
      if (FAN_NEW && n < 3) this.fanFoliage(nd, L, rel, col);
      const shownSp = new Set(species);
      for (const lf of speciesAll) {
        if (!shownSp.has(lf)) this.collapse(lf, end, FUZZ, dir, true);
      }
      return;
    }

    // ── 装饰叶：跟着本枝末端走（它们没有对应节点，不需要标签）──
    /* 走到这里 kidsAll 为空就是真末端（有种的情况上面已经 return）。
       补一丛细枝带叶。有叶槽的把点叶摊到叶丛上 —— 原先全塞进
       fuzzPt(end, FUZZ*2.2) 一个球里，读作深色实心一坨，不是枝叶。 */
    if (FAN_NEW && kidsAll.length === 0) {
      const tips = this.fanFoliage(nd, L, rel, col);
      /* 散布半径跟着「每个锚点分到多少叶」走。界级一个门能摊上千片，全塞进
         固定小半径就又回到深色实心球 —— 那正是要治的病象。开立方是因为叶填
         的是体积。 */
      const per = g.leafIdx.length / Math.max(1, tips.length);
      const fr = FUZZ * Math.min(1.3, 0.42 + Math.cbrt(per) * 0.16);
      for (let k = 0; k < g.leafIdx.length; k++) {
        const li = g.leafIdx[k]!;
        const anchor = tips.length > 0 ? tips[k % tips.length]! : end;
        const p = this.fuzzPt(anchor, fr, li, dir);
        this.placeFanLeaf(li, p);
        this.bbAdd(p);
      }
      return;
    }
    if (g.leafIdx.length > 0 && kidsAll.length === 0) {
      for (const li of g.leafIdx) {
        const p = this.fuzzPt(end, FUZZ * (rel === 0 ? 2.2 : 1), li, dir);
        this.placeFanLeaf(li, p);
        this.bbAdd(p);
      }
      return;
    }

    const kidBat = this.pickKids(kidsAll, rel);
    const shownKids = kidBat.shown;
    const n = shownKids.length;
    if (rel === 0) {
      this.batchPages = kidBat.pages;
      this.batchTotal = kidBat.ordered.length;
      this.batchPer = kidBat.cap;
      /* 这一扇的枝数定叶丛密度与预览深度。放在 rel===0 定、深层沿用：一屏的
         段数预算是整扇共享的，按每层各自算会在门那种 62 路扇出上超支。 */
      // 深度已按扇宽压过（fanMaxRel），密度不必再压那么狠
      this.fanK = n <= 14 ? 1 : n <= 30 ? 0.85 : 0.7;
      /* 展开态不再预览下级（见 fanNode rel>=1 早退）。fanMaxRel=1 让子枝收到
         近 0，梢上是叶丛而不是平切的水管。 */
      if (FAN_NEW) this.fanMaxRel = 1;
    }
    const nl = FAN_LEN[Math.min(rel + 1, MAXREL)]!;
    // 竖屏收窄张角（见 spreadK），并让子级枝更长 —— 补回收窄损失的铺开感
    const sk = this.spreadK();
    const spRaw = FAN_SPREAD[Math.min(rel + 1, MAXREL)]! * sk;
    /* 枝少就收窄张角。竖屏取景对「宽而扁」的扇是故意允许两侧出画的（见
       applyFocus 里的 aspect < 0.72 那支），而只有两三根子级的枝（雀形目下
       就 2 个科）按满张角摆就是个大 V 字，正好撞上那条规则、两头齐齐出画。
       收窄成 Y 字既像树，也让包围盒竖起来。 */
    const sp = spRaw * (FAN_NEW && n <= 3 ? 0.55 : 1);
    const lenK = 1 + (1 - sk) * 0.55;
    /* 一根都没摆出来：改造后只有「这个类群在骨架里真的没有子级」才会到这。
       haze 档下仍要把溢出的那些铺成淡影，否则只剩一根光柄。 */
    if (n === 0) {
      if (FAN_MODE === "haze" && kidBat.ordered.length > 0) {
        this.fanHaze(kidBat.ordered, nd, nl, w1, spRaw, lenK, col);
      }
      return;
    }

    for (let j = 0; j < n; j++) {
      const c = shownKids[j]!;
      if (rel + 1 > this.fanMaxRel || nl <= 0.001) { this.collapse(c, end, FUZZ, dir, true); continue; }
      let d2: V3, ln: number, base: V3;
      if (rel === 0) {
        /* 直接子级：屏幕上仍是扇形均分（保证标签不重叠、可读），
           但沿视线方向前后错开。必须先定平面方向再加深度 ——
           若把 FB 混进方向再归一化，扇形会被压窄。 */
        const a = this.fanAngle(j, n, sp) + Math.sin(j * 4.7 + nd.sib) * 0.055;
        const t = this.forkT(a, sp);
        base = this.bzAt(nd, t);
        const bdir = this.bzTan(nd, t);
        const pd = nrm(add(scl(bdir, Math.cos(a)), scl(RB, Math.sin(a))));
        const jitter = 0.86 + 0.28 * h01(strId(c.id), 3, 5, 7);
        const tv = add(scl(pd, nl * jitter * lenK), scl(FB, this.zStagger(j, n) * ZOFF));
        ln = len3(tv); d2 = scl(tv, 1 / ln);
      } else {
        // 更深层：真正的 3D 径向散开（绕父枝旋转），恢复体积
        const s2 = sp * (0.68 + 0.44 * (((j * 5) % 4) / 3));
        const t = n <= 1 ? 1 : 0.46 + (0.54 * (j + 1)) / n;
        base = this.bzAt(nd, t);
        const bdir = this.bzTan(nd, t);
        const [u, v] = ortho(bdir);
        const gg = GOLD * j + rel * 1.7 + nd.sib * 0.9;
        const perp = add(scl(u, Math.cos(gg)), scl(v, Math.sin(gg)));
        d2 = nrm(add(add(scl(bdir, Math.cos(s2)), scl(perp, Math.sin(s2))), scl(FB, 0.08)));
        ln = nl * (0.76 + 0.36 * (((j * 3) % 4) / 3)) * lenK;
      }
      /* 末端收尖：子级已到最深一层时枝梢要收到近 0，
         否则每根枝都像被平切的水管。 */
      const isTip = rel + 1 >= this.fanMaxRel;
      this.fanNode(c, base, d2, ln, w1, w1 * (isTip ? 0.1 : 0.48), rel + 1);
    }
    /* 真实子级只有一两个时，本枝自己也要补叶丛。
       收集出来的东西是「链」不是「树」：雀形目下就 1 个科、科下 1 个属、属下
       1 个种，一路递归也只得到一根光杆。 */
    if (FAN_NEW && rel >= 1 && n < 3) this.fanFoliage(nd, L, rel, col);
    const shownSet = new Set(shownKids);
    const hazeAll: TreeNode[] = [];
    for (const c of kidBat.ordered) {
      if (shownSet.has(c)) continue;
      if (FAN_MODE === "haze") { hazeAll.push(c); continue; }
      /* 焦点这一茬之外：藏。更深一层预览的溢出仍收成那根枝梢的叶簇。 */
      if (rel > 0) this.collapse(c, end, FUZZ, dir, true);
    }
    // 淡影用未收窄的张角：它要读作「外围还有一大片」，缩到亮枝那几路里就没了规模
    if (hazeAll.length > 0) this.fanHaze(hazeAll, nd, nl, w1, spRaw, lenK, col);
  }

  private camDir(yaw: number, pitch: number): V3 {
    const cp = Math.cos(pitch);
    return nrm([Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp]);
  }
  private camBasis(yaw: number, pitch: number): [V3, V3, V3] {
    const FB = this.camDir(yaw, pitch);
    const R = nrm([FB[2], 0, -FB[0]]);
    const Uu = nrm([
      FB[1] * R[2] - FB[2] * R[1],
      FB[2] * R[0] - FB[0] * R[2],
      FB[0] * R[1] - FB[1] * R[0],
    ]);
    return [R, Uu, FB];
  }

  private setFocusFlags(nd: TreeNode) {
    const gl = this.gl;
    this.aFoc.fill(nd === this.root ? 1 : 0);
    this.lFoc.fill(nd === this.root ? 1 : 0);
    if (nd !== this.root) {
      const g = this.G(nd);
      /* 焦点子树的枝改由高分辨率缓冲绘制，在大树缓冲里必须彻底隐藏（-1），
         否则会和展开后的枝重影。祖先链留在背景层虚化：它们不参与 morph，
         若标成清晰层会在原地留下一根乱入的粗棍。「来路」由扇心下方那截柄表达。 */
      this.aFoc.fill(-1, g.vs, g.ve);
      /* 子树叶默认全藏。展开态只露出 fanNode 明确放到扇形上的那些；
         否则没上场的几十根子树会被 collapse 堆成梢上那一坨灰点。 */
      this.lFoc.fill(-1, g.ls, g.le);
      for (const i of this.fanLeaf) {
        if (i >= 0 && i < this.lFoc.length) this.lFoc[i] = 1;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bFoc);
    gl.bufferData(gl.ARRAY_BUFFER, this.aFoc, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.blFoc);
    gl.bufferData(gl.ARRAY_BUFFER, this.lFoc, gl.DYNAMIC_DRAW);
  }

  private applyFocus(nd: TreeNode, keepView = false, exMode: "open" | "retract" | "grow" = "open") {
    const saved = !keepView ? this.ev.cameras?.get(nd.id) : undefined;
    this.focus = nd;
    this.exCount = 0;
    // 上一次焦点若是宽扇（压过深度），别让它带到这次窄扇上
    this.fanMaxRel = MAXREL;
    this.budOrigin = null;
    this.fanLeaf = [];
    this.exMode = keepView ? exMode : "open";
    if (!keepView) {
      this.batchAnim = "idle";
      this.bloom = 1;
      this.bloomClock = 1;
    }
    if (nd.id !== this.batchFocusId) {
      this.batchPage = saved?.page ?? 0;
      this.batchFocusId = nd.id;
    }
    if (nd === this.root) {
      this.batchPages = 1;
      this.fanReset(this.root);
      this.morphGoal = 0; this.blurGoal = 0;
      this.camGoal.tgt = this.sqz(this.OV_TGT);
      this.camGoal.dist = this.ovDist();
      this.camGoal.pitch = 0.11; this.cam.spin = 0.055;
      if (saved) this.restoreCamera(saved);
      this.setFocusFlags(this.root);
      this.upload();
      return;
    }
    /* 换茬必须停在同一支上：镜头、morph、扇形坐标系都不动。
       若按当前 cam 重算 basis，枝会跟着微晃的镜头整扇跳一下。 */
    if (!keepView) {
      this.camGoal.pitch = 0.06;
      this.focusBasis = saved?.basis ?? this.camBasis(this.camGoal.yaw, 0.06);
    }
    const [RB, UB] = this.focusBasis;
    const g = this.G(nd);
    const P = g.p1;
    /* 柄 = 承载所有子级的母枝。必须足够长，子枝才能沿它错落分出；
       太短的话所有子枝挤在一点，成了张开的五指而不是树。 */
    const atLeafParent = nd.ch.length > 0 && nd.ch.every((c) => c.lvl >= 6);
    const stalk = FAN_LEN[1]! * (atLeafParent ? 1.95 : 1.15);
    const A = sub(P, scl(UB, stalk));
    this.fanReset(nd);
    this.bbInit(P, this.focusBasis);
    this.fanNode(
      nd, A, UB, stalk,
      stalk * (atLeafParent ? 0.013 : 0.021),
      stalk * (atLeafParent ? 0.004 : 0.01), 0,
    );
    this.morphGoal = 1; this.blurGoal = 1;
    if (keepView) {
      this.morph = 1;
      this.phase = "idle";
      this.cam.spin = 0;
      this.setFocusFlags(nd);
      this.upload();
      return;
    }

    /* 自适应取景：展开层数随阶元变化（门有 4 层、属只有 1 层），尺寸差数倍。
       按实际包围盒定距，才能每层都恰好填满画面。
       展开态不受水平压缩 —— 它是「凑近看一支」，再压只会让扇形变窄变空。 */
    const bb = this.fanBB!;
    const aspect = Math.max(0.35, this.W / Math.max(this.H, 1));
    const halfR = Math.max(1, (bb.r1 - bb.r0) / 2) * 1.18;
    const halfU = Math.max(1, (bb.u1 - bb.u0) / 2) * 1.22;
    const widthNeed = halfR / aspect;
    /* 竖屏宽扇：若完全按宽度定距，内容只剩上半屏一小撮。
       允许两侧略微出画，换竖向把扇形落到画面中部。 */
    const need = aspect < 0.72
      ? Math.max(halfU, Math.min(widthNeed, halfU * 1.4))
      : Math.max(halfU, widthNeed);
    this.camGoal.dist = Math.max(S * 0.55, need / Math.tan(FOV / 2));
    const uMid = (bb.u0 + bb.u1) / 2;
    const uSpan = Math.max(1, bb.u1 - bb.u0);
    /* 相机看向比包围盒中心略低的点，内容就落在画面偏上 —— 给下面的焦点大标题
       留位。原先给到 0.16 太多：上方只剩一线、下方空掉一大截。 */
    this.camGoal.tgt = add(
      add(P, scl(RB, (bb.r0 + bb.r1) / 2)),
      scl(UB, uMid - uSpan * FAN_LIFT),
    );
    this.cam.spin = 0;
    if (saved) this.restoreCamera(saved);
    this.setFocusFlags(nd);
    this.upload();
    if (import.meta.env.DEV) {
      console.info(
        /* 展开段快见底就是在静默丢枝（pushExpand 满了直接 return），
           叶槽池为 0 则说明这一级只能靠 fanFoliage 现补几何叶。两个都要看。 */
        `[tree] 展开 ${nd.id} fanout=${FAN_MODE}`
        + ` · 子级 ${this.kidsOf(nd).length} 摆 ${this.pickKids(this.kidsOf(nd), 0).shown.length}`
        + ` · 段 ${this.exCount}/${MAXEX} · 预览 ${this.fanMaxRel} 层 · 密度 ${this.fanK}`
        + ` · 叶槽池 ${g.le - g.ls} 摆出 ${this.fanLeaf.length}`,
      );
    }
  }

  private restoreCamera(saved:AtlasCamera) {
    this.camGoal.yaw=saved.yaw;
    this.camGoal.pitch=saved.pitch;
    this.cam.spin=saved.spin;
    if (saved.width===this.W && saved.height===this.H) this.camGoal.dist=saved.dist;
  }

  private turnBatch(delta: number) {
    if (this.batchAnim !== "idle" || this.phase !== "idle") return;
    const next = this.batchPage + delta;
    if (next < 0 || next >= this.batchPages) return;
    this.ev.onDrag?.();
    if (this.ev.reduce) {
      this.batchPage=next;
      this.applyFocus(this.focus,true);
      return;
    }
    this.pendingPage = next;
    this.batchAnim = "out";
    this.bloomClock = 0;
    this.bloom = 0;
    this.applyFocus(this.focus, true, "retract");
  }

  private upload() {
    this.put(this.bF0, this.aF0);
    this.put(this.bF1, this.aF1);
    this.put(this.bWF, this.aWF);
    this.put(this.blF, this.lF);
    this.put(this.bsP0, this.sP0);
    this.put(this.bsP1, this.sP1);
    this.put(this.bsF0, this.sF0);
    this.put(this.bsF1, this.sF1);
    this.put(this.bsW, this.sW);
    this.put(this.bsWF, this.sWF);
    this.put(this.bsCol, this.sCol);
  }

  // ═══════════════════════ 输入 ═══════════════════════

  private bindInput() {
    const cv = this.cv;
    let startX=0, startY=0;
    cv.addEventListener("pointerdown", (e) => {
      startX=e.clientX;startY=e.clientY;
      this.cam.drag = true; this.cam.px = e.clientX; this.cam.py = e.clientY;
      this.cam.moved = false;
      try { cv.setPointerCapture(e.pointerId); } catch { /* 某些浏览器会拒绝 */ }
    });
    cv.addEventListener("pointermove", (e) => {
      if (!this.cam.drag) return;
      const dx = e.clientX - this.cam.px, dy = e.clientY - this.cam.py;
      this.cam.px = e.clientX; this.cam.py = e.clientY;
      if (!this.cam.moved && Math.hypot(e.clientX-startX,e.clientY-startY)>4) {
        this.cam.moved = true;
        this.ev.onDrag?.();
      }
      this.camGoal.yaw -= dx * 0.005;
      this.camGoal.pitch = Math.max(-0.42, Math.min(0.95, this.camGoal.pitch + dy * 0.004));
      this.cam.spin = 0;
    });
    cv.addEventListener("pointerup", (e) => {
      if (!this.cam.drag) return;
      this.cam.drag = false;
      if (!this.cam.moved && this.ev.cameras && this.settled) {
        const rect=cv.getBoundingClientRect();
        let best=12, node:TreeNode|undefined;
        for(const hit of this.hits) for(const [x,y] of hit.points){
          const distance=Math.hypot(e.clientX-rect.left-x,e.clientY-rect.top-y);
          if(distance<best){best=distance;node=hit.node}
        }
        if(node){ this.ev.onPick(node,!!node.ch.length); return; }
      }
      if (!this.cam.moved) this.ev.onBlank();
    });
    cv.addEventListener("pointercancel", () => { this.cam.drag = false; });
    cv.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.camGoal.dist = Math.max(
        S * 0.75,
        Math.min(this.TREE_H * 2.2, this.camGoal.dist * (1 + Math.sign(e.deltaY) * 0.1)),
      );
    }, { passive: false });
  }

  // ═══════════════════════ 标签 ═══════════════════════

  private mkPageBtn(slot: "next" | "prev") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tree3d-page " + slot;
    b.style.visibility = "hidden";
    const next = slot === "next";
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.turnBatch(next ? 1 : -1);
    });
    return b;
  }

  private buildLabels() {
    this.ftitle = document.createElement("div");
    this.ftitle.className = "tree3d-ftitle";
    const row = document.createElement("div");
    row.className = "tree3d-ftitle-row";
    this.prevBtn = this.mkPageBtn("prev");
    this.budBtn = this.mkPageBtn("next");
    this.ftitleName = document.createElement("b");
    this.ftitleMeta = document.createElement("span");
    row.append(this.prevBtn, this.ftitleName, this.budBtn);
    this.ftitle.append(row, this.ftitleMeta);
    this.labelHost.appendChild(this.ftitle);
    for (let i = 0; i < this.POOLN; i++) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "tree3d-nb"; b.style.display = "none";
      b.innerHTML = '<span class="pill"></span><span class="sub"></span><i class="dot"></i>';
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.batchAnim !== "idle") return;
        const n = (b as HTMLButtonElement & { _n?: TreeNode })._n;
        if (!n) return;
        if (n.got && this.ev.onTrace && ev.target===b.children[1]) {
          this.ev.onTrace(n);return;
        }
        this.ev.onPick(n, this.kidsOf(n).length > 0 || n.ch.length > 0);
      });
      this.labelHost.appendChild(b);
      this.lab.push(b);
    }
  }

  private project(p: V3, VP: Float32Array): [number, number] | null {
    const x = VP[0]! * p[0] + VP[4]! * p[1] + VP[8]! * p[2] + VP[12]!;
    const y = VP[1]! * p[0] + VP[5]! * p[1] + VP[9]! * p[2] + VP[13]!;
    const w = VP[3]! * p[0] + VP[7]! * p[1] + VP[11]! * p[2] + VP[15]!;
    if (w <= 0.001) return null;
    return [(x / w * 0.5 + 0.5) * this.W, (0.5 - (y / w) * 0.5) * this.H];
  }

  private updateLabels(VP: Float32Array) {
    this.hits.length=0;
    const isLeafParent = this.focus.ch.length > 0 && this.focus.ch.every((c) => c.lvl >= 6);
    const rawKids = this.ev.cameras ? this.focus.ch : this.focus === this.root
      ? this.kidsOf(this.focus)
      : isLeafParent
        ? this.focus.ch.filter((c) => c.lvl >= 6)
        : this.kidsOf(this.focus);
    /* 必须和几何走同一个挑法（pickKids），否则标签摆的是第 8 个子级、枝摆的是
       另一批，标签就挂到别人的枝上去了。 */
    const shownKids = this.focus === this.root
      ? rawKids
      : isLeafParent ? batchKids(rawKids, this.batchPage).shown : this.pickKids(rawKids, 0).shown;
    /* ⚠ 这里曾按「点亮」筛掉未收集子级的标签（几十个空目人人一个 pill 读不
       了）。09-07 一并撤掉：既然展开态不按收集褪色，点亮就不再是取舍依据，
       未收集的目一样是能点进去的真实类群，藏了标签反而没法往下走。冷启动那
       屏因此从零标签变成几个目名可读可点。挤不挤得下交给标签避让去判。 */
    const kids = shownKids;
    let op: number;
    if (this.focus === this.root) op = 1;
    else if (this.batchAnim === "out") op = Math.max(0, 1 - this.bloom / 0.5);
    else if (this.batchAnim === "in") op = Math.max(0, (this.bloom - 0.42) / 0.58);
    else op = Math.max(0, (this.morph - 0.5) / 0.5);
    const items: { el: HTMLButtonElement; nd: TreeNode; s: [number, number] }[] = [];
    const N = Math.min(this.POOLN, kids.length);

    for (let i = 0; i < this.POOLN; i++) {
      const el = this.lab[i]!;
      const nd = kids[i];
      // filler 节点没有名字，不给标签（它们只表达规模，不可点）
      if (!nd || i >= N || nd.src === "filler") {
        if (el.style.display !== "none") el.style.display = "none";
        continue;
      }
      const g = this.G(nd);
      const isLeaf = nd.lvl >= 6;
      let tp: V3 = isLeaf
        ? (g.leafIdx[0] != null
          ? [this.lP[g.leafIdx[0]! * 3]!, this.lP[g.leafIdx[0]! * 3 + 1]!, this.lP[g.leafIdx[0]! * 3 + 2]!]
          : g.p1)
        : g.p1;
      if (this.focus === this.root) tp = g.labA ?? g.centroid ?? tp;
      const fp = g.fp ?? tp;
      const bud = this.budOrigin;
      let k = this.morph;
      let from = tp;
      if (this.batchAnim === "out" && bud) {
        from = fp; k = this.bloom;
      }
      if (this.batchAnim === "in" && bud) {
        from = bud; k = this.bloom;
      }
      const to = this.batchAnim === "out" && bud ? bud : fp;
      const p: V3 = [
        from[0] + (to[0] - from[0]) * k,
        from[1] + (to[1] - from[1]) * k,
        from[2] + (to[2] - from[2]) * k,
      ];
      const s = this.project(p, VP);
      if(this.ev.cameras){
        el.toggleAttribute("data-selected",nd===this.selected);
        el.style.setProperty("--leaf",lineage(nd).swatch);
        const points:[number,number][]=[];
        if(s) points.push([s[0],s[1]]);
        if(this.focus!==this.root && g.fbase && g.fp){
          for(let j=1;j<=14;j++){
            const q=isLeaf ? add(g.fbase,scl(sub(g.fp,g.fbase),j/15)) : this.bzAt(nd,j/15);
            const pt=this.project(q,VP);
            if(pt) points.push(pt);
          }
        }
        this.hits.push({node:nd,points});
      }
      if (!s || (nd!==this.selected && (s[0] < -160 || s[0] > this.W + 160 || s[1] < -80 || s[1] > this.H + 80))) {
        if (el.style.display !== "none") el.style.display = "none";
        continue;
      }
      // 标签外移，露出枝端那个节点（否则 pill 会把它完全盖住）
      if (this.morph > 0.5 || this.batchAnim === "in") {
        let dx: number, dy: number;
        if (g.fbase) {
          const b = this.project(g.fbase, VP);
          dx = b ? s[0] - b[0] : s[0] - this.W / 2;
          dy = b ? s[1] - b[1] : 0;
        } else {
          dx = s[0] - this.W / 2; dy = s[1] - this.H * 0.56;
        }
        const dl = Math.hypot(dx, dy) || 1;
        const off = isLeaf ? 30 : 20;
        s[0] += (dx / dl) * off; s[1] += (dy / dl) * off;
      }
      items.push({ el, nd, s });
    }
    /* 先摆焦点标题行（含翻批按钮），再摆类群标签。
       标题行是翻批入口，找不到就等于那批子级永远看不到（"必须全留"），
       所以它优先占位、由类群标签去避它。 */
    if (!LAB_OLD) { this.tailLabels(VP); this.layLabels(items, op); return; }

    /* ── 标签取舍（label decluttering）──
       旧实现是「碰撞就 y+=54 往下顶」，结果 16 个子级就叠成一竖列、
       脱离自己的枝，还盖住整棵树：标签需要 N×54px 竖向空间，
       而枝丛只占屏幕中间约 250px，差 3.5 倍，必然溢出。

       改成地图的做法：位置不动，放不下就降级为一个小圆点。
       每个标记永远贴在自己的枝上，点圆点能出概要卡（卡里有全名），
       信息没有丢失，只是从常显变成按需。 */
    /* ── 标签取舍（label decluttering）──
       旧实现是「碰撞就 y+=54 往下顶」，结果 16 个子级就叠成一竖列、
       脱离自己的枝，还盖住整棵树：标签需要 N×54px 竖向空间，
       而枝丛只占屏幕中间约 250px，差 3.5 倍，必然溢出。

       改成地图的做法：位置不动，放不下就降级为一个小圆点。
       每个标记永远贴在自己的枝上，点圆点能出概要卡（卡里有全名）。

       界是例外，走「推开」而不是「降级」—— 它们只有 8 个（推得开），
       而且总览时是唯一的路标，降成圆点就没法认路了。
       混合策略的依据就是这个：数量少且必须常显的推开，数量多的降级。 */
    const isK = (n: TreeNode) => n.lvl === 0;
    const pri = (it: { nd: TreeNode; s: [number, number] }) =>
      (isK(it.nd) ? -1e6 : 0) +
      (it.nd.got > 0 ? 0 : 1000) +
      Math.abs(it.s[0] - this.W / 2) / this.W +
      Math.abs(it.s[1] - this.H * 0.5) / this.H;
    items.sort((a, b) => pri(a) - pri(b));
    const placed: [number, number][] = [];
    const hitAt = (x: number, y: number) => {
      for (const pl of placed)
        if (Math.abs(pl[0] - x) < 132 && Math.abs(pl[1] - y) < 46) return pl[1];
      return null;
    };
    /* pill 是居中对齐的，半宽约 70px；贴边时会被画面切掉半个词。
       溢出的一律降级为圆点 —— 半个词比没有词更糟，它看起来就是坏了。 */
    const EDGE = 74;
    const fits = (x: number, y: number) =>
      x > EDGE && x < this.W - EDGE && y > 44 && y < this.H - 44;
    for (const it of items) {
      const { el, nd } = it;
      const s = it.s;
      let full = true;
      if (isK(nd)) {
        // 界永不降级，改用「夹回画面 + 交替上下推」保证可读
        s[0] = Math.max(EDGE, Math.min(this.W - EDGE, s[0]));
        s[1] = Math.max(46, Math.min(this.H - 46, s[1]));
        for (let q = 0; q < 10; q++) {
          const at = hitAt(s[0], s[1]);
          if (at == null) break;
          s[1] = at + (q % 2 ? -50 : 50) * (1 + Math.floor(q / 2) * 0.1);
        }
        placed.push([s[0], s[1]]);
      } else {
        full = fits(s[0], s[1]) && hitAt(s[0], s[1]) == null;
        if (full) placed.push([s[0], s[1]]);
      }
      el.style.display = "flex";
      (el as HTMLButtonElement & { _n?: TreeNode })._n = nd;
      el.style.left = s[0].toFixed(1) + "px";
      el.style.top = s[1].toFixed(1) + "px";
      el.style.opacity = String(op);
      const term = nd.ch.length === 0;
      const cls = "tree3d-nb" + (full ? "" : " mini")
        + (nd.lvl >= 6 ? " leaf" : term ? " term" : "")
        + (nd.got > 0 ? " has" : "");
      if (el.className !== cls) el.className = cls;
      el.style.setProperty("--kc", kingdomHex(nd.kingdom));
      if (!full) continue;
      const pill = el.children[0] as HTMLElement, sub = el.children[1] as HTMLElement;
      const name = labelOf(nd);
      if (pill.textContent !== name) pill.textContent = name;
      /* 副标只写「有多少收集」。
         不要写阶元名 —— 中文名本身已带阶元后缀（动物界／脊索动物门／鸟纲／
         雀形目），旁边再标一个「界」「门」是纯冗余。
         没有收集时留空，让画面安静。 */
      const s2 = nd.got > 0 ? t("tree3d.gotCount", { count: nd.got }) : nd.lvl >= 6 ? nd.la : "";
      if (sub.textContent !== s2) sub.textContent = s2;
    }
    this.tailLabels(VP);
  }

  /**
   * 标签排布：**全部带字，撞了纵向叠瓦错开，错不开就重叠。**
   *
   * 09-07 拍板换掉「碰撞就降成圆点」。旧规则的三个毛病：
   *
   * 1. **降级等于不可达。** 几十个一模一样的圆点之间没有任何视觉线索，用户想找
   *    某个属只能盲点。实测改造前一屏 8 根枝只给得出 1~2 个带字（`.shot/labels.mjs`
   *    能复跑），其余全是点 —— 名义上"点圆点能出概要卡"，实际找不到该点哪个。
   * 2. **碰撞盒写死 132×46,不看实际字宽。** 「鸟纲」实宽约 55px 却按 132 占位；
   *    竖屏减掉左右边距只剩约 242px 可用，于是一行放不下两个。
   * 3. **每帧重算谁留下 → 闪。** 镜头一直在微晃，谁降级谁不降级来回翻（§4.6 记的
   *    "圆点忽隐忽现"就是它）。全都留，就没有可闪的东西。
   *
   * 只纵向挪：枝是横向排开的，横向挪一定挪到别人的枝上去。
   */
  private layLabels(
    items: { el: HTMLButtonElement; nd: TreeNode; s: [number, number] }[],
    op: number,
  ) {
    /* 先写字再量宽 —— 宽度取决于文字，而文字现在人人都有。
       offsetWidth 会触发 reflow，所以按文字缓存，只在名字变了才重量。 */
    for (const it of items) {
      const { el, nd } = it;
      el.style.display = "flex";
      (el as HTMLButtonElement & { _n?: TreeNode })._n = nd;
      const term = nd.ch.length === 0;
      const cls = "tree3d-nb"
        + (nd.lvl >= 6 ? " leaf" : term ? " term" : "")
        + (nd.got > 0 ? " has" : "");
      if (el.className !== cls) el.className = cls;
      el.style.setProperty("--kc", kingdomHex(nd.kingdom));
      const pill = el.children[0] as HTMLElement, sub = el.children[1] as HTMLElement;
      const name = labelOf(nd);
      if (pill.textContent !== name) pill.textContent = name;
      const s2 = this.ev.cameras ? (nd.got ? String(nd.got) : "") :
        nd.got > 0 ? t("tree3d.gotCount", { count: nd.got }) : nd.lvl >= 6 ? nd.la : "";
      if(this.ev.cameras && nd.got) sub.title=t("tree3d.statGot",{count:nd.got});
      if (sub.textContent !== s2) sub.textContent = s2;
    }
    const wOf = (el: HTMLButtonElement, key: string) => {
      const e = el as HTMLButtonElement & { _wk?: string; _w?: number };
      if (e._wk !== key || !e._w) { e._wk = key; e._w = el.offsetWidth || 70; }
      return e._w;
    };

    /* 摆放顺序 = 当页排序，前面的先占原位、也叠在上层（拍板 09-07）。
       不按「已收集优先」之类的权重排 —— 全都带字之后谁占原位没那么要紧，
       而按页序走是可预测的：同一页每次进来长得一样。 */
    const placed: { x: number; y: number; w: number; h?: number }[] = [...this.budSlots];
    /* h = 这个占位的纵向禁区半高。类群标签之间用 LAB_STEP（叠瓦步长），
       焦点标题行给得更厚 —— 被压住就是翻批入口没了。 */
    const hit = (x: number, y: number, w: number) =>
      placed.some((p) =>
        Math.abs(p.y - y) < (p.h ?? LAB_STEP) && Math.abs(p.x - x) < (p.w + w) / 2 + 8);
    const n = items.length;
    for (let i = 0; i < n; i++) {
      const it = items[i]!;
      const w = wOf(it.el, labelOf(it.nd) + (it.nd.got > 0 ? "+" + it.nd.got : ""));
      // 按实际半宽夹回画面。旧规则是贴边就降级，短名字明明放得下也被拒
      const hw = w / 2 + 6;
      const x = Math.max(hw, Math.min(this.W - hw, it.s[0]));
      const top=this.ev.cameras ? 96 : 30;
      const bottom=this.H-(this.ev.cameras ? (this.selected || this.batchPages>1 ? 123 : 75) : 30);
      const y0 = Math.max(top, Math.min(bottom, it.s[1]));
      let y = y0;
      for (const d of this.ev.cameras ? ATLAS_OFFS : LAB_OFFS) {
        const yd = Math.max(top, Math.min(bottom, y0 + d));
        if (!hit(x, yd, w)) { y = yd; break; }
      }
      placed.push({ x, y, w });
      it.el.style.left = x.toFixed(1) + "px";
      it.el.style.top = y.toFixed(1) + "px";
      it.el.style.opacity = String(op);
      // 页序靠前的压在上层，点击也就先落到它身上（拍板 09-07）
      it.el.style.zIndex = String(this.POOLN - i);
    }
  }

  private tailLabels(VP: Float32Array) {
    this.budSlots.length = 0;
    this.pinPage(this.budBtn, false, "");
    this.pinPage(this.prevBtn, false, "");
    if(this.ev.cameras){
      const pages=this.focus!==this.root && this.batchPages>1 && !this.selected && this.settled;
      this.ftitle.hidden=!pages;
      if(pages){
        this.ftitle.style.opacity="1";
        this.ftitleMeta.textContent=(this.batchPage+1)+" / "+this.batchPages;
        this.pinPage(this.budBtn,this.batchPage<this.batchPages-1,t("tree3d.budNext",{count:Math.max(0,this.batchTotal-(this.batchPage+1)*this.batchPer)}));
        this.pinPage(this.prevBtn,this.batchPage>0,t("tree3d.budPrev",{count:this.batchPage*this.batchPer}));
      }
      return;
    }

    // 焦点自身标题：钉在柄的下端。概要卡开着时让位（卡里已有同样的名字）
    if (this.focus !== this.root && this.morph > 0.3 && !this.cardOpen) {
      const g = this.G(this.focus);
      const s = this.project(g.bA, VP);
      if (s) {
        const x = Math.max(78, Math.min(this.W - 78, s[0]));
        const y = Math.max(52, Math.min(this.H - 64, s[1] + 16));
        this.ftitle.style.left = x + "px";
        this.ftitle.style.top = y + "px";
        this.ftitle.style.opacity = String(Math.max(0, (this.morph - 0.3) / 0.7) * 0.95);
        this.ftitleName.textContent = labelOf(this.focus);
        const rank = formatRank(RANKS[this.focus.lvl] ?? "");
        this.ftitleMeta.textContent = this.batchPages > 1
          ? t("tree3d.focusMetaPage", {
            la: this.focus.la,
            rank,
            cur: this.batchPage + 1,
            total: this.batchPages,
          })
          : t("tree3d.focusMeta", { la: this.focus.la, rank });
        const vis = this.batchAnim === "in" ? this.bloom : this.morph;
        if (this.batchPages > 1 && vis > 0.5 && this.batchAnim !== "out") {
          const seen = (this.batchPage + 1) * this.batchPer;
          const rest = Math.max(0, this.batchTotal - seen);
          const before = this.batchPage * this.batchPer;
          this.pinPage(this.budBtn, this.batchPage < this.batchPages - 1,
            t("tree3d.budNext", { count: rest }));
          this.pinPage(this.prevBtn, this.batchPage > 0,
            t("tree3d.budPrev", { count: before }));
        }
        const rowW = Math.min(368, this.W - 16);
        this.budSlots.push({ x, y, w: rowW, h: 48 });
      }
    } else this.ftitle.style.opacity = "0";
  }

  private pinPage(el: HTMLButtonElement, show: boolean, text: string) {
    if (!show) {
      el.style.visibility = "hidden";
      el.style.pointerEvents = "none";
      return;
    }
    el.style.visibility = "visible";
    el.style.pointerEvents = "auto";
    if (el.textContent !== text) el.textContent = text;
  }

  // ═══════════════════════ 渲染 ═══════════════════════

  private drawScene(
    VP: Float32Array, V: Float32Array, only: number,
    fogN: number, fogF: number, fogK: number, szK: number, wk: number,
    desat: number, lalpha: number, ldeep: number, horizon: number, leafShape: number,
  ) {
    const gl = this.gl;
    const hz = horizon || 0;
    gl.useProgram(this.pB);
    gl.uniformMatrix4fv(this.uB.uVP!, false, VP);
    gl.uniformMatrix4fv(this.uB.uV!, false, V);
    gl.uniform1f(this.uB.uMorph!, this.morph);
    gl.uniform1f(this.uB.uOnly!, only);
    gl.uniform1f(this.uB.uPx!, this.PX);
    gl.uniform2f(this.uB.uRes!, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform3fv(this.uB.uFog!, BG);
    gl.uniform1f(this.uB.uFogK!, fogK);
    gl.uniform1f(this.uB.uFogN!, fogN);
    gl.uniform1f(this.uB.uFogF!, fogF);
    gl.uniform1f(this.uB.uWK!, wk);
    gl.uniform1f(this.uB.uDesat!, desat);
    gl.uniform1f(this.uB.uHorizon!, hz);
    gl.bindVertexArray(this.vaoB);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.eb);
    gl.drawElements(gl.TRIANGLES, this.NI, gl.UNSIGNED_INT, 0);

    if (this.exCount > 0) {
      const gm = this.batchAnim === "idle" ? this.morph : this.bloom;
      gl.uniform1f(this.uB.uMorph!, gm);
      gl.bindVertexArray(this.vaoS);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ebS);
      gl.drawElements(gl.TRIANGLES, this.exCount * EX_SEGS * 6, gl.UNSIGNED_INT, 0);
      gl.uniform1f(this.uB.uMorph!, this.morph);
    }

    gl.useProgram(this.pL);
    gl.uniformMatrix4fv(this.uL.uVP!, false, VP);
    gl.uniformMatrix4fv(this.uL.uV!, false, V);
    gl.uniform1f(this.uL.uMorph!, this.morph);
    gl.uniform1f(this.uL.uOnly!, only);
    gl.uniform1f(this.uL.uPx!, this.PX);
    const budOn = only > 0.5 && this.batchAnim !== "idle" && this.budOrigin ? 1 : 0;
    gl.uniform1f(this.uL.uBudOn!, budOn);
    gl.uniform1f(this.uL.uBudT!, this.batchAnim === "out" ? 1 - this.bloom : this.bloom);
    const bo = this.budOrigin ?? [0, 0, 0];
    gl.uniform3f(this.uL.uBud!, bo[0], bo[1], bo[2]);
    gl.uniform3fv(this.uL.uFog!, BG);
    gl.uniform1f(this.uL.uFogK!, fogK);
    gl.uniform1f(this.uL.uFogN!, fogN);
    gl.uniform1f(this.uL.uFogF!, fogF);
    gl.uniform1f(this.uL.uSzK!, szK);
    gl.uniform1f(this.uL.uDesat!, desat);
    gl.uniform1f(this.uL.uAlpha!, lalpha);
    gl.uniform1f(this.uL.uDeep!, ldeep || 0);
    gl.uniform1f(this.uL.uHorizon!, hz);
    /* 叶形只用于展开态。全树态必须用圆点：圆点能聚成雾状树冠、更饱满；
       屏幕对齐的叶片一旦被放大，就成了一堆「飘在枝外、连不到枝上」的小横线。 */
    gl.uniform1f(this.uL.uLeaf!, leafShape || 0);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.vaoL);
    gl.drawArrays(gl.POINTS, 0, this.lc);
    if (hz > 0 && only > 0.5) {
      gl.uniform1f(this.uL.uBudOn!, 0);
      gl.uniform1f(this.uL.uSzK!, 1.0);
      gl.uniform1f(this.uL.uAlpha!, 0.62);
      gl.uniform1f(this.uL.uDeep!, 0);
      gl.uniform1f(this.uL.uHorizon!, 0);
      gl.uniform1f(this.uL.uLeaf!, 0);
      gl.bindVertexArray(this.vaoG);
      gl.drawArrays(gl.POINTS, 0, this.GND_N);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }

  private blitFS(p: WebGLProgram, setup: () => void) {
    const gl = this.gl;
    gl.useProgram(p); setup();
    gl.bindVertexArray(this.vaoQ);
    gl.disable(gl.DEPTH_TEST);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  private frame = (now: number) => {
    if (this.dead) return;
    const gl = this.gl;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;

    if (this.cv.clientWidth !== this.W || this.cv.clientHeight !== this.H) this.onResize();

    if (this.phase === "out") {
      this.morph -= dt / 0.26;
      if (this.morph <= 0) {
        this.morph = 0;
        this.applyFocus(this.pending ?? this.root);
        this.pending = null; this.phase = "in";
      }
    } else if (this.batchAnim === "out" || this.batchAnim === "in") {
      const dur = this.batchAnim === "out" ? 0.28 : 0.52;
      this.bloomClock = Math.min(1, this.bloomClock + dt / dur);
      this.bloom = 1 - (1 - this.bloomClock) ** 3;
      if (this.bloomClock >= 1) {
        if (this.batchAnim === "out") {
          this.batchPage = this.pendingPage;
          this.batchAnim = "in";
          this.bloomClock = 0;
          this.bloom = 0;
          this.applyFocus(this.focus, true, "grow");
        } else {
          this.batchAnim = "idle";
          this.bloom = 1;
          this.bloomClock = 1;
        }
      }
    } else if (this.phase === "in") {
      if (this.morphGoal > 0) {
        this.morph = Math.min(1, this.morph + dt / 0.62);
        if (this.morph >= 1) this.phase = "idle";
      } else {
        this.morph = Math.max(0, this.morph - dt / 0.4);
        if (this.morph <= 0) this.phase = "idle";
      }
    }
    this.blurAmt += (this.blurGoal - this.blurAmt) * Math.min(1, dt * 4.5);

    if (this.cam.spin && !this.ev.reduce && !this.selected) this.camGoal.yaw += this.cam.spin * dt;
    const k = Math.min(1, dt * 4.2);
    this.cam.yaw += (this.camGoal.yaw - this.cam.yaw) * k;
    this.cam.pitch += (this.camGoal.pitch - this.cam.pitch) * k;
    this.cam.dist += (this.camGoal.dist - this.cam.dist) * k;
    for (let i = 0; i < 3; i++) this.cam.tgt[i] += (this.camGoal.tgt[i]! - this.cam.tgt[i]!) * k;

    /* 展开态的呼吸式视差摆动。立体感一半来自运动视差 ——
       静止的透视图看着仍像平面图。幅度小到不影响点击。 */
    this.swayK += ((this.focus !== this.root && !this.cam.drag ? 1 : 0) - this.swayK) * Math.min(1, dt * 1.6);
    if (!this.ev.reduce) this.swayT += dt;
    const swY = Math.sin(this.swayT * 0.314) * 0.052 * this.swayK;
    const swP = Math.sin(this.swayT * 0.221 + 1.1) * 0.026 * this.swayK;

    const asp = Math.max(0.2, this.cv.width / this.cv.height);
    const eye = add(this.cam.tgt, scl(this.camDir(this.cam.yaw + swY, this.cam.pitch + swP), this.cam.dist));
    const V = lookAt(eye, this.cam.tgt, [0, 1, 0]);
    const P = persp(FOV, asp, Math.max(0.6, this.cam.dist * 0.012), this.cam.dist * 4.5 + this.TREE_H * 3);
    /* 水平压缩只用于总览态。总览要「装下整棵树」所以受视口比例约束；
       展开是「凑近看一支」，取景本来就按包围盒自适应，再压只会让扇形变空。 */
    const sq = this.SQ + (1 - this.SQ) * this.morph;
    const M = new Float32Array([sq, 0, 0, 0, 0, 1, 0, 0, 0, 0, sq, 0, 0, 0, 0, 1]);
    const VP = m4mul(m4mul(P, V), M);

    const fogN = this.cam.dist * 0.55, fogF = this.cam.dist * 2.6 + this.TREE_H * 0.8;
    const anyBg = this.focus !== this.root || this.blurAmt > 0.02;

    if (anyBg) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboA);
      gl.viewport(0, 0, this.FW, this.FH);
      gl.clearColor(BG[0], BG[1], BG[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      // 背景层：枝略粗（虚化后才不消失）+ 强去饱和 + 重雾 → 隐约的树影
      this.drawScene(VP, V, 0, this.cam.dist * 0.16, fogF * 1.05, 0.95, 0.62, 1.15, 0.9, 0.3, 0, 0, 0);
      // 2 趟递增半径高斯：在 1/3 分辨率上等效很大的核，但仍留住枝的形状
      for (let r = 0; r < 2; r++) {
        const rad = 1.35 + r * 2.4;
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboB); gl.viewport(0, 0, this.FW, this.FH);
        this.blitFS(this.pBlur, () => {
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texA);
          gl.uniform1i(this.uBlur.uT!, 0); gl.uniform2f(this.uBlur.uDir!, rad / this.FW, 0);
        });
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboA); gl.viewport(0, 0, this.FW, this.FH);
        this.blitFS(this.pBlur, () => {
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texB);
          gl.uniform1i(this.uBlur.uT!, 0); gl.uniform2f(this.uBlur.uDir!, 0, rad / this.FH);
        });
      }
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.cv.width, this.cv.height);
    if (this.poster) gl.clearColor(0, 0, 0, 0);
    else gl.clearColor(BG[0], BG[1], BG[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (anyBg) {
      /* uKeep：背景层保留多少可见度。0.22 = 隐隐约约看得见别的树枝，
         再高的话贴近镜头的粗枝会糊成一大块深色，抢掉焦点。 */
      this.blitFS(this.pBlit, () => {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texA);
        gl.uniform1i(this.uBlit.uT!, 0); gl.uniform1f(this.uBlit.uAmt!, 1);
        gl.uniform1f(this.uBlit.uKeep!, 0.22); gl.uniform3fv(this.uBlit.uBg!, BG);
      });
    }
    gl.enable(gl.DEPTH_TEST);
    const ov = this.focus === this.root;
    // 展开态用近景雾：近处枝叶清晰、稍远即退淡 → 厚度感／立体分层
    const fN = ov ? fogN : this.cam.dist * 0.7;
    const fF = ov ? fogF : this.cam.dist * 1.62;
    const hz = ov ? this.TREE_H * 0.055 : 0;
    this.drawScene(
      VP, V, 1, fN, fF, ov ? 0.68 : 0.3, ov ? 0.88 : 1.75, 1.0, 0.0,
      ov ? 0.85 : 0.9, ov ? 0 : 0.35, hz, ov ? 0 : 1,
    );

    this.updateLabels(VP);
    if (!this.poster && !this.paused) this.raf = requestAnimationFrame(this.frame);
  };
}
