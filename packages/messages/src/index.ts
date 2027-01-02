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

/** 将 API 的 finest_reliable_rank（family/genus…）格式化为界面用语。 */
export function formatRank(rank: string | null | undefined, locale: Locale = defaultLocale): string {
  if (!rank || !rank.trim()) return t("common.unknown", undefined, locale);
  const raw = rank.trim();
  const key = raw.toLowerCase().replace(/[\s_-]+/g, "");

  const aliases: Record<string, MessageKey> = {
    kingdom: "rank.kingdom",
    phylum: "rank.phylum",
    class: "rank.class",
    order: "rank.order",
    family: "rank.family",
    genus: "rank.genus",
    species: "rank.species",
    subspecies: "rank.subspecies",
    superfamily: "rank.superfamily",
    subfamily: "rank.subfamily",
    tribe: "rank.tribe",
    infraorder: "rank.infraorder",
    suborder: "rank.suborder",
    superclass: "rank.superclass",
    subclass: "rank.subclass",
    division: "rank.division",
    domain: "rank.domain",
    // 中文直出
    界: "rank.kingdom",
    门: "rank.phylum",
    纲: "rank.class",
    目: "rank.order",
    科: "rank.family",
    属: "rank.genus",
    种: "rank.species",
    亚种: "rank.subspecies",
    总科: "rank.superfamily",
    亚科: "rank.subfamily",
    族: "rank.tribe",
    下目: "rank.infraorder",
    亚目: "rank.suborder",
    总纲: "rank.superclass",
    亚纲: "rank.subclass",
    部: "rank.division",
    域: "rank.domain",
  };

  const msgKey = aliases[key] ?? aliases[raw];
  if (msgKey) return t(msgKey, undefined, locale);
  return raw;
}

export const locales = Object.keys(catalogs) as Locale[];
