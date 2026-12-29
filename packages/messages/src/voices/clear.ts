import type { ThemedMessageKey } from "../zh.js";

/**
 * 随行影集（默认皮肤）：沿用改造前的老文案。
 *
 * 常规版把这些说法从基础表收走后（基础表现在说「识别结果 / 看看是什么 / 揭晓中… / 收进图鉴」），
 * 随行影集把它们当作自己的说法留着。四条里只有 opening 是真动过的：老文案「请稍候…」是全表唯一一个
 * 客套式加载态（其余都是「动作 + 中…」），而开包的第二拍在代码里就叫「显影」，故改「正在显影…」。
 *
 * settle.title 不覆盖：老文案「鉴定证书」里的「鉴定」随 f7ea283「剥离专家人格、鉴定改识别」作废，
 * 去掉之后剩下的「证书」没有别的词能配（两次试写都在造词），故随行影集也用基础表的「识别结果」——
 * 仪式感由本表的 open / opening / claim 与 lede 承担。
 *
 * settle.claiming 不覆盖：随行影集的老文案本来就是「收下 / 收录中…」这一对，基础表照旧。
 *
 * collection.lede 是新写的一条（不是老文案）：图鉴页开场句，按《文案撰写规范》创作类第 10 条
 * 「创作类要发散，不是说明」——不描述这一页有什么，说你和这些收藏的关系；无句号（2026-09-15 用户定）。
 */
export const clearVoice: Partial<Record<ThemedMessageKey, string>> = {
  "settle.lede": "这次旅途遇见的生命，现在有名字了",
  "settle.open": "请过目",
  "settle.opening": "正在显影…",
  "settle.claim": "收下",
  "collection.lede": "有的是老朋友，有的是新相识",
};
