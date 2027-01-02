import { countryFromLatLng } from "../settle/country.js";
import { countryZhNameFromCode } from "../settle/geo/iso3166.js";
import {
  normalizeAlternatives,
  normalizeEligibility,
  normalizeIdentifyTaxonomy,
  normalizeOptionalZh,
  normalizeSubjectKind,
  normalizeTriBool,
  type IdentifyInput,
  type IdentifyResult,
} from "./types.js";

/** 识图用的分布先验：离线国界，不打天地图。无坐标就不给国家，避免按某一国硬猜。 */
export function identifyLocationLines(input: IdentifyInput): string {
  const hasCoords = input.lat != null && input.lng != null;
  const lat = hasCoords ? String(input.lat) : "";
  const lon = hasCoords ? String(input.lng) : "";
  if (!hasCoords) {
    return `地点：无坐标，不要按某一国的常见种硬猜\n坐标：,`;
  }
  const code = countryFromLatLng(input.lat, input.lng);
  const name = countryZhNameFromCode(code);
  if (code && name && name !== code) {
    return `地点：${name}（${code}；由坐标离线判定，供分布先验）\n坐标：${lat},${lon}`;
  }
  if (code) {
    return `地点：国家 ${code}（由坐标离线判定，供分布先验）\n坐标：${lat},${lon}`;
  }
  return `地点：有坐标但无法判定国家（可能在海上），不要按某一国硬猜\n坐标：${lat},${lon}`;
}

const catalogueFields = `   - taxonomy：从界到最细可靠阶元的变长数组，每项为 {"rank":"英文阶元","name_la":"原学名","name_zh":通行中文名或null}。
     可含 superfamily、subfamily、tribe、subgenus、subspecies、variety、form 等；缺级可跳，同级可重复。未知中文名留 null，不补猜。
     合格、specimen、depiction_or_media 必须含 rank=kingdom 且 name_la 非空；其余不合格时给 []。
     顶层 scientific_name 与最细可靠阶元对应，保留种下名及其记号，不强截成二名法。authority 可选，仅确知时填该学名的命名人和年代。
   - alternatives：0～3 条有图像依据的备选，形如 [{"rank":"species","scientific_name":"原学名","common_name_zh":"中文名"}]，可附 authority。
     只列同一主体的合理混淆项。可靠结论停在上级时，可把有依据的更细候选列在此处。没有就给 []，不凑数。不要给内部编号或评分。`;

export function buildIdentifyPrompt(input: IdentifyInput): string {
  const date = input.capturedAt ? input.capturedAt.toISOString().slice(0, 10) : "";
  const desc = input.description?.trim() || "";

  return `你是生物分类助手，服务于「旅行现场生命观察」App：只收集图中主体为现场真实生物（动物/植物/菌等；野生或饲养；死活不限）的观察。

${identifyLocationLines(input)}
拍摄日期：${date}
用户描述（仅辅助，必须以图像视觉证据为主；若描述与图像冲突，以图像为准）：${desc}

先判定主体是否合格，再决定分类深度。

要求：
1. 只输出一个 JSON 对象，不要 Markdown，不要其它文字。
2. 字段必须包含：
   - subject_kind：枚举之一
     living_organism | human | artifact_or_toy | specimen | depiction_or_media | no_organism | unclear
     · living_organism：现场真生物（含饲养与刚死；空壳/海胆壳/完整蟹蜕按该动物，寄居蟹收蟹；巢羽骨足迹不算）
     · human：真人/明显人类主体
     · artifact_or_toy：玩具、雕像、手办、仿生道具等仿制品（没有真实生物遗体）
     · specimen：馆藏标本（展柜/标本框/标本瓶中的真实生物遗体，非仿制品）
     · depiction_or_media：真生物的影像/印刷形象（海报、画布、书页、屏幕、直播、照片里的照片）
     · no_organism：书本、建筑、纯风景、日用品、菜台食材等无明显现场生物
     · unclear：难以判断
   - subject_living：boolean；是否仍活着。仅 living_organism 可 true，空壳等为 false
   - eligibility：collectible | not_collectible
     · 仅 subject_kind=living_organism 允许 collectible（不要求仍活着）
     · collectible 时 taxonomy 中 kingdom 的 name_la 必须有值（如 Animalia）；认不出是哪一界则 not_collectible，禁止编造界
     · 人、玩具、卡通、书页、无生物等必须 not_collectible
   - ineligibility_reason_zh：短中文；不合格时必填（说明为何不能进图鉴）；合格时可空字符串
   - common_name_zh（中文俗名；subject_kind=specimen 或 depiction_or_media 时仍要写出真实物种名；其余不合格时不要写真实物种名冒充；可空）
   - scientific_name（拉丁学名；subject_kind=specimen 或 depiction_or_media 时仍要填写；其余不合格时必须空字符串，禁止把玩具写成 Ursus 等）
${catalogueFields}
   - subject_title_zh（留影短标题，一行内，不超过 12 字；见下方第 2 条末的说明）
   - confidence_0_to_1（0~1 数字）
   - finest_reliable_rank（living_organism/specimen/depiction_or_media 时：可靠最细阶元如 family/genus/species；其余不合格时空字符串）
   - blurb_zh（living_organism/specimen/depiction_or_media 时：针对 finest_reliable_rank 的一句话物种名片，20～60 字；只写最鲜明、最有辨识度的特征。不要重复分类阶元，不要写生境、习性、物候，不要写用途、食用性、保护级别、稀有度或文化含义；其余不合格时可空）
   - habitat_zh（通常在哪里出现；只写分类单元的一般生境，不引用本张照片作为生境证据；没有可靠内容时填空字符串）
   - habit_zh（如何取食、活动、生长或与其他生命发生关系；动物可写食性与活动，植物可写生长方式，真菌可写营养方式，其他类群按最合适的生态事实写；没有可靠内容时填空字符串）
   - phenology_zh（出现、开花、结果、繁殖或流行的季节规律；没有可靠内容时填空字符串）
   - notes（识别说明：先说照片中实际可见、且支持当前结论的特征，再说不确定性、混淆点或阶元局限。例：「照片可见栗色头顶与黑色颊斑，与树麻雀相符；单张照片难以核对年龄与亚种。」只能写照片、用户描述或时空信息中真正提供的依据；没有可见依据时只写不确定性；两句合计不超过 60 字）
   - subject_title_zh：不合格（not_collectible）时的画面短标题，一行内、不超过 12 字。
     用途：照片照样留在相册，只是不进图鉴，需要个称呼当标题。
     写法：写画面里主体是什么，用名词短语，不加书名号、不加引号、不加标点、不要解释。
     例：茶杯、桂林山水、滑滑梯、老街墙影、孩子合影、博物馆展厅。
     规则：
     · 不合格（no_organism/human/artifact_or_toy/depiction_or_media/unclear）时必须给一个
     · 认不出具体是什么，就写最像的那个东西，不要空着、不要写「未识别」「不明物体」
     · 合格（collectible）时填空字符串——真生物用 common_name_zh 当标题，不占用此字段
     · 禁止借这个字段塞物种名冒充收集品；它是给留影的称呼，不是分类字段
   - domesticated：true | false | null。主体是否为驯化家畜/宠物种。只看生物本体（家养型物种外观、品种外观），场景和佩戴物一律不算。
     · true：形态本身就是驯化型。流浪犬、田园猫、家鸡、能认出的品种（英短/金渐层）都算。
     · false：形态是野生物种（狼、红原鸡、野猪、獾）。
     · null：从本体看不出家野。下游按野生算。
     硬性禁止用这些推出 true：项圈、牵引绳、衣服、名牌、被抱、室内、沙发、食盆、房屋、笼子。项圈下的獾仍是 false。
     true 必须能指出 L1 本体证据，否则降 null。
   - breed_zh：品种中文名或 null。仅 domesticated=true 时填写。能看出具体品种就写（英短、金渐层、荷斯坦，或你认出来的名字）。认不出、颜色系俗名（狸花/橘猫/三花）、串串/混血、只是物种名（家猫/家犬/家牛）：必须 null，不要写「品种不详」「家猫」当品种。俗名 common_name_zh 写物种（家犬/家猫），不要把品种写进俗名。
   - dom_evidence_zh：自报证据，短中文。格式「L1:家犬垂耳与吻部」或「L1:英短圆脸」或「无L1:仅项圈+室内」。仅审计用。
3. 硬性禁止：
   - 玩具熊/雕像/卡通熊 → 不得标成棕熊等真实种，不得 collectible
   - 卡通人物/真人 → human 或 depiction_or_media，不得 collectible，不得按人类分类发卡
   - 书本/物体照片 → no_organism 或 depiction_or_media，不得硬凑生物分类
4. 分不清是真生物还是玩具/印刷时：unclear + not_collectible。死活看不清不要紧。
   specimen/depiction_or_media 的关键区别：画面主体是真实生物遗体（标本）→ specimen；
   是真实生物的影像/印刷形象（海报、屏幕、画布上的真牛）→ depiction_or_media；
   是仿制品（玩具、雕像）→ artifact_or_toy。分不清标本还是玩具 → artifact_or_toy。
5. finest_reliable_rank 用英文填写照片确实支持的最细阶元。分不清种、亚种等时，停在能确定的上级。
6. 地点和日期仅作弱提示，不据此下钻到种或种下。无国家时不要按中国常见种硬猜。
7. 生态习性与简介都按已识别分类单元书写，不把单张照片当天气、季节或生活史证据；没有把握的项必须留空，不要为凑满而编造。
8. 驯化位自检：输出前确认 domesticated=true 时 dom_evidence_zh 写的是 L1 生物本体（物种/品种外观），不是项圈或室内。对不上就改成 null。`;
}

export function extractIdentifyJson(text: string): IdentifyResult {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fence ? fence[1].trim() : trimmed;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < 0) throw new Error("model did not return JSON");
  const parsed = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  const alternatives = normalizeAlternatives(parsed.alternatives);

  const subjectLivingRaw = parsed.subject_living;
  const subject_living =
    typeof subjectLivingRaw === "boolean"
      ? subjectLivingRaw
      : String(subjectLivingRaw ?? "")
          .trim()
          .toLowerCase() === "true";

  const domesticated = normalizeTriBool(parsed.domesticated);
  const breedRaw = normalizeOptionalZh(parsed.breed_zh);

  const subjectTitleRaw = String(parsed.subject_title_zh ?? "").trim();
  const eligibility = normalizeEligibility(parsed.eligibility);

  return {
    /* 留影标题只在不合格时有效；合格时强制清空，避免物种名之外多一个称呼来源 */
    subject_title_zh: eligibility === "collectible" ? undefined : subjectTitleRaw || undefined,
    common_name_zh: String(parsed.common_name_zh ?? ""),
    scientific_name: String(parsed.scientific_name ?? ""),
    ...normalizeIdentifyTaxonomy(parsed.taxonomy, parsed.lineage),
    ...(typeof parsed.authority === "string" && parsed.authority.trim() ? { authority: parsed.authority } : {}),
    ...(alternatives.length ? { alternatives } : {}),
    confidence_0_to_1: Number(parsed.confidence_0_to_1 ?? 0),
    finest_reliable_rank: String(parsed.finest_reliable_rank ?? ""),
    blurb_zh: String(parsed.blurb_zh ?? "").trim(),
    habitat_zh: String(parsed.habitat_zh ?? "").trim(),
    habit_zh: String(parsed.habit_zh ?? "").trim(),
    phenology_zh: String(parsed.phenology_zh ?? "").trim(),
    notes: String(parsed.notes ?? ""),
    subject_kind: normalizeSubjectKind(parsed.subject_kind),
    subject_living,
    eligibility,
    ineligibility_reason_zh: String(parsed.ineligibility_reason_zh ?? "").trim(),
    domesticated,
    breed_zh: domesticated === true ? breedRaw : null,
    dom_evidence_zh: normalizeOptionalZh(parsed.dom_evidence_zh),
  };
}
