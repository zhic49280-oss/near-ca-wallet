/**
 * i18n 渲染分发（UI 层唯一实现）：语言归一化、`<html lang>`、`data-i18n*` 扫描规则、动态视图重绘清单。
 *
 * 分工（旧分片 state/020 只保留 state 赋值、语言持久化与广播）：
 * - 纯函数：normalizeLang / resolveHtmlLang / resolveI18nDict / lookupI18nText / planI18nWrite(s)
 * - 薄执行器：collectI18nEntries（DOM 遍历，产出描述符）/ applyI18nToDocument（按计划写回）
 * - 分发：I18N_DYNAMIC_VIEWS + I18N_VIEW_CHANNELS 决定切语言后必须重绘的动态视图与顺序
 *
 * 浏览器侧由 framework-ui 在模块求值时发布 `__NEARCA_I18N_APPLY__`（旧分片同步取用），
 * Node 旧单测直接 require 本文件。
 */

export const I18N_LANG_TOPIC = 'lang';

// 运行期统计：证明每次语言切换确实走了本模块的 DOM 执行器（旧分片不再自带扫描实现）。
const stats = { domPasses: 0, lastLang: null, lastWritten: 0 };

/** 只读快照（测试/诊断用，不提供写入入口）。 */
export function getI18nApplyStats() {
  return { ...stats };
}

/**
 * 三类 `data-i18n*` 属性 → 写回目标。顺序即扫描顺序（先文本，再 title，再 placeholder）。
 * `kind: 'text'` 写 textContent，`kind: 'attribute'` 写同名 DOM 属性。
 */
export const I18N_ATTRIBUTE_TARGETS = Object.freeze([
  Object.freeze({ attribute: 'data-i18n', kind: 'text', target: 'textContent' }),
  Object.freeze({ attribute: 'data-i18n-title', kind: 'attribute', target: 'title' }),
  Object.freeze({ attribute: 'data-i18n-placeholder', kind: 'attribute', target: 'placeholder' })
]);

/**
 * 切语言后必须重绘的动态视图（按通道分组，顺序即执行顺序，与旧 applyLanguage 时序一致）：
 * - `preact-lang-topic`：全部 `useLang()` / `useI18n()` 订阅者——资产列表、代币选择、代币详情、
 *   交易历史、联系人、收款、发送、限价单、兑换报价/活动单、合约盘口/持仓/市场、赚币、挖矿、
 *   DApp、钱包管理、Toast 与交易弹窗，均由 `nexus:state-updated` 的 `lang` 主题驱动。
 *   注意：当前 bundle 顶层把 `NearCAFramework` 覆盖成命名导出集合，而 `main.jsx` 未导出
 *   `notifyFrameworkState`（本卡禁止清单内），所以该主题今日没有在线接收者；Preact 视图实际由
 *   `legacy-render-all` 的 `renderAll()` → `setPanelProps` 驱动。通道保留，主入口导出后即自动生效。
 * - `legacy-render-all`：旧层 `renderAll()`（Header/Hero/各 Tab 视图与所有已打开弹窗），
 *   由 240-lifecycle 通过 `onLanguageChange(...)` 注册为语言监听器。
 */
export const I18N_DYNAMIC_VIEWS = Object.freeze([
  Object.freeze({ id: 'preact-lang-topic', channel: 'topic' }),
  Object.freeze({ id: 'legacy-render-all', channel: 'listener' })
]);

/** 通道表：视图清单只提通道名，具体分发动作固定在这里，循环里不出现硬编码字符串。 */
export const I18N_VIEW_CHANNELS = Object.freeze({
  topic: (ctx, lang) => ctx.emitTopic(I18N_LANG_TOPIC),
  listener: (ctx, lang) => ctx.publishListeners(lang)
});

/** `'en-US' | 'EN' | '' | null` → `'en' | 'zh'`（非 en 前缀一律中文，与旧实现一致）。 */
export function normalizeLang(lang) {
  return String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
}

/** `<html lang>` 的取值：英文 `en`，其余 `zh-CN`。 */
export function resolveHtmlLang(lang) {
  return normalizeLang(lang) === 'en' ? 'en' : 'zh-CN';
}

/** 取当前语言字典；整份字典缺失时退回 zh（不按 key 回退，缺 key 由调用方保留原文）。 */
export function resolveI18nDict(i18nDict, lang) {
  if (!i18nDict || typeof i18nDict !== 'object') return {};
  return i18nDict[normalizeLang(lang)] || i18nDict.zh || {};
}

/** 单 key 查词；返回 `null` 表示该语言确实没有这条词条（调用方不得写回、不得回退错语言）。 */
export function lookupI18nText(dict, key) {
  if (!dict || !key) return null;
  if (!Object.prototype.hasOwnProperty.call(dict, key)) return null;
  return dict[key];
}

function hasChildElements(el) {
  if (typeof el.childElementCount === 'number') return el.childElementCount > 0;
  return Boolean(el.children && el.children.length > 0);
}

function hasAttr(el, name) {
  return typeof el.hasAttribute === 'function' ? el.hasAttribute(name) : false;
}

/**
 * 单条扫描描述符 → 写回计划（纯函数，不碰 DOM）。
 * 规则与旧 applyLanguage 逐条对齐：
 * - `data-i18n-dynamic="1"` 的文本节点由旧层自己维护，跳过；
 * - 文本节点含子元素且没有 `data-i18n-html` 时跳过，避免吃掉子节点；
 * - 当前语言缺该 key → 保留原文（不回退到另一种语言）；
 * - 文案已经一致 → 不写（零 CLS / 零无谓 DOM 变更）。
 */
export function planI18nWrite(entry, dict) {
  if (!entry) return { write: false, reason: 'empty' };
  if (entry.dynamic) return { write: false, reason: 'dynamic' };
  if (entry.kind === 'text' && entry.hasChildElements && !entry.htmlOptIn) {
    return { write: false, reason: 'children' };
  }
  const text = lookupI18nText(dict, entry.key);
  if (text === null) return { write: false, reason: 'missing-key' };
  if (text === entry.current) return { write: false, reason: 'unchanged' };
  return {
    write: true,
    reason: 'translate',
    node: entry.node,
    kind: entry.kind,
    target: entry.target,
    key: entry.key,
    text
  };
}

/** 批量计划：返回 `{ writes, skipped }`，`writes` 保留扫描顺序。 */
export function planI18nWrites(entries, dict) {
  const writes = [];
  let skipped = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const plan = planI18nWrite(entry, dict);
    if (plan.write) writes.push(plan);
    else skipped++;
  }
  return { writes, skipped };
}

/** DOM 遍历（薄执行器）：按属性清单查节点，产出可测的描述符。 */
export function collectI18nEntries(doc, targets = I18N_ATTRIBUTE_TARGETS) {
  const entries = [];
  if (!doc || typeof doc.querySelectorAll !== 'function') return entries;
  for (const spec of targets) {
    const nodes = doc.querySelectorAll(`[${spec.attribute}]`);
    if (!nodes || typeof nodes.forEach !== 'function') continue;
    nodes.forEach((el) => {
      if (!el || typeof el.getAttribute !== 'function') return;
      const key = el.getAttribute(spec.attribute);
      if (!key) return;
      const isText = spec.kind === 'text';
      entries.push({
        node: el,
        key,
        kind: spec.kind,
        target: spec.target,
        current: isText ? el.textContent : el.getAttribute(spec.target),
        dynamic: isText && el.getAttribute('data-i18n-dynamic') === '1',
        hasChildElements: isText ? hasChildElements(el) : false,
        htmlOptIn: isText && hasAttr(el, 'data-i18n-html')
      });
    });
  }
  return entries;
}

/** 按计划写回：文本写 textContent，其余写同名属性。 */
export function applyI18nWrites(writes) {
  let written = 0;
  for (const write of Array.isArray(writes) ? writes : []) {
    if (write.kind === 'text') {
      if (write.node.textContent !== write.text) write.node.textContent = write.text;
    } else if (typeof write.node.getAttribute === 'function' && write.node.getAttribute(write.target) !== write.text) {
      write.node.setAttribute(write.target, write.text);
    }
    written++;
  }
  return written;
}

/** 扫描 + 写回：返回统计（扫描条数 / 写入条数 / 跳过条数）。 */
export function applyI18nToDocument(doc, dict, targets = I18N_ATTRIBUTE_TARGETS) {
  const entries = collectI18nEntries(doc, targets);
  const plan = planI18nWrites(entries, dict);
  return Object.freeze({
    scanned: entries.length,
    written: applyI18nWrites(plan.writes),
    skipped: plan.skipped
  });
}

/**
 * 语言切换的 DOM 部分：先更新 `<html lang>`，再按当前语言字典扫描写回。
 * `doc` 为 null（Node 无 DOM）时只返回归一的语言与应有的 html lang，零副作用。
 */
export function applyI18nLanguage(doc, lang, i18nDict, targets = I18N_ATTRIBUTE_TARGETS) {
  const normalized = normalizeLang(lang);
  const htmlLang = resolveHtmlLang(normalized);
  stats.domPasses += 1;
  stats.lastLang = normalized;
  if (!doc || typeof doc.querySelectorAll !== 'function') {
    stats.lastWritten = 0;
    return Object.freeze({ lang: normalized, htmlLang, scanned: 0, written: 0, skipped: 0 });
  }
  if (doc.documentElement) doc.documentElement.lang = htmlLang;
  const result = applyI18nToDocument(doc, resolveI18nDict(i18nDict, normalized), targets);
  stats.lastWritten = result.written;
  return Object.freeze({ lang: normalized, htmlLang, ...result });
}

/**
 * 动态视图分发：逐项执行清单（用于测试注入，默认取 I18N_DYNAMIC_VIEWS）。
 * 通道名未知时直接抛错，避免清单写错后静默少重绘一个视图。
 */
export function dispatchLanguageRefresh(lang, ctx = {}, views = I18N_DYNAMIC_VIEWS) {
  const normalized = normalizeLang(lang);
  const refreshed = [];
  for (const view of views) {
    const run = I18N_VIEW_CHANNELS[view.channel];
    if (typeof run !== 'function') throw new Error(`I18N_VIEW_CHANNEL_UNKNOWN:${view.channel}`);
    run(ctx, normalized);
    refreshed.push(view.id);
  }
  return Object.freeze({ lang: normalized, refreshed: Object.freeze(refreshed) });
}

/** 语言监听器注册：同一函数重复注册只保留一份（切多次语言不会叠加监听）。 */
export function subscribeLanguageListener(list, fn) {
  if (!Array.isArray(list) || typeof fn !== 'function') return false;
  if (list.includes(fn)) return false;
  list.push(fn);
  return true;
}

/** 语言监听器分发：按注册顺序调用，单个监听器抛错不影响其余监听器。 */
export function publishLanguageListeners(list, lang) {
  if (!Array.isArray(list) || list.length === 0) return 0;
  let called = 0;
  for (const fn of list.slice()) {
    if (typeof fn !== 'function') continue;
    try {
      fn(lang);
      called++;
    } catch (err) {
      console.warn('[i18n] language listener failed:', (err && err.message) || err);
    }
  }
  return called;
}

const i18nApply = Object.freeze({
  I18N_LANG_TOPIC,
  I18N_ATTRIBUTE_TARGETS,
  I18N_DYNAMIC_VIEWS,
  I18N_VIEW_CHANNELS,
  normalizeLang,
  resolveHtmlLang,
  resolveI18nDict,
  lookupI18nText,
  getI18nApplyStats,
  planI18nWrite,
  planI18nWrites,
  collectI18nEntries,
  applyI18nWrites,
  applyI18nToDocument,
  applyI18nLanguage,
  dispatchLanguageRefresh,
  subscribeLanguageListener,
  publishLanguageListeners
});

// 旧分片（src/parts，经典脚本）没有 import，只能同步取全局桥；
// 键名不用 NearCA* 前缀，避免和框架命名空间（bundle 顶层会覆盖 NearCAFramework）打架。
if (typeof globalThis !== 'undefined') {
  globalThis.__NEARCA_I18N_APPLY__ = i18nApply;
}

export default i18nApply;
