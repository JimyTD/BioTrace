import { zh, zhFlavor, type MessageKey, type ThemedMessageKey } from "./zh.js";
import { clearVoice, daylightVoice } from "./voices/index.js";

const catalogs = {
  zh,
} as const;

export type Locale = keyof typeof catalogs;
export type { MessageKey, ThemedMessageKey };

export const defaultLocale: Locale = "zh";

/**
 * 包装用词（voice）：同一功能的不同叙事说法，由 Web 皮肤选定。
 * 覆盖表只写与基础文案不同的 key；当前仅 zh，加语言时按语言分表。
 * 服务端不调 setMessageVoice，恒为 default。
 *
 * 两张表在 voices/ 下，一个皮肤一张，由 THEME_META 指过来：
 * · clear    —— 随行影集：沿用改造前的老文案（请过目 / 正在显影… / 收下）
 * · daylight —— 日光图版：拆封与图版语汇（启封 / 启封中… / 入册 / 入册中… / 定名图版）
 * 没表的皮肤走基础表；将来再加皮肤就再加一张表（不是改这个联合类型以外的地方）。
 */
export type VoiceId = "default" | "clear" | "daylight";

/** 可文案区 key 全集（= zhFlavor 的键）：运行时守卫用。只有可文案区 key 才允许走 voice 覆盖，固定区一律走基础表。 */
const themedKeys: ReadonlySet<ThemedMessageKey> = new Set<string>(Object.keys(zhFlavor)) as ReadonlySet<ThemedMessageKey>;

const voices: Record<VoiceId, Partial<Record<ThemedMessageKey, string>>> = {
  default: {},
  clear: clearVoice,
  daylight: daylightVoice,
};

export const VOICE_IDS = Object.keys(voices) as VoiceId[];

export const defaultVoice: VoiceId = "default";

let activeVoice: VoiceId = defaultVoice;

export function isVoiceId(value: string | null | undefined): value is VoiceId {
  return typeof value === "string" && value in voices;
}

export function setMessageVoice(id: VoiceId = defaultVoice): void {
  activeVoice = isVoiceId(id) ? id : defaultVoice;
}

export function getMessageVoice(): VoiceId {
  return activeVoice;
}

type Vars = Record<string, string | number>;

export function t(key: MessageKey, vars?: Vars, locale: Locale = defaultLocale): string {
  const table = catalogs[locale] ?? catalogs.zh;
  // 运行时闸：只有可文案区 key 才允许走 voice 覆盖，固定区一律走基础表。
  const spoken = locale === "zh" && themedKeys.has(key as ThemedMessageKey) ? voices[activeVoice][key as ThemedMessageKey] : undefined;
  let text: string = spoken ?? table[key] ?? catalogs.zh[key] ?? String(key);
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function hasMessage(key: string): key is MessageKey {
  return key in catalogs.zh;
}

/** 识图、名录和树共用阶元名称。分类节点的学名不走此函数。 */
export function formatRank(rank: string | null | undefined, locale: Locale = defaultLocale): string {
  if (!rank || !rank.trim()) return t("common.unknown", undefined, locale);
  const raw = rank.trim();
  const key = raw.toLowerCase().replace(/[\s_-]+/g, "");
  // 名录把植物的组与动物的派都记作 section，以限定词区分。
  if (key === "sectionbotany") return t("rank.section", undefined, locale);
  if (key === "subsectionbotany") return t("rank.subsection", undefined, locale);
  const msgKey = `rank.${key}`;
  if (hasMessage(msgKey)) return t(msgKey, undefined, locale);
  if (raw === "部") return t("rank.division", undefined, locale);
  if (/^\p{Script=Han}+$/u.test(raw)) return raw;
  return t("common.unknown", undefined, locale);
}

export const locales = Object.keys(catalogs) as Locale[];
