/**
 * i18n 渲染分发（src/app/i18n/apply.mjs）真实行为测试。
 *
 * 覆盖：语言归一化 / `<html lang>` / 三类 data-i18n* 扫描规则 / 缺 key 保留原文 /
 * 动态视图清单逐项分发 / 语言监听器去重与错误隔离。
 * DOM 执行器用「只实现被调用 DOM API 的元素对象」验证适配契约；真实 DOM 行为在
 * test/95-i18n-apply-e2e.test.js（真实 Chrome）里复验。
 */
import { describe, expect, it, vi } from 'vitest';
import * as i18n from '../../src/app/i18n/apply.mjs';

function fakeEl(attrs = {}, opts = {}) {
  const store = { ...attrs };
  const el = {
    textContent: Object.prototype.hasOwnProperty.call(opts, 'text') ? opts.text : '',
    childElementCount: opts.childElementCount,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(store, name) ? store[name] : null;
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(store, name);
    },
    setAttribute(name, value) {
      store[name] = String(value);
    },
    _attrs: store
  };
  return el;
}

function fakeDoc(nodesByAttr) {
  return {
    documentElement: { lang: '' },
    querySelectorAll(selector) {
      const attr = selector.slice(1, -1);
      return nodesByAttr[attr] || [];
    }
  };
}

const DICT = Object.freeze({
  zh: Object.freeze({ 'nav.home': '首页', 'swap.amount': '数量', 'common.contacts': '联系人' }),
  en: Object.freeze({ 'nav.home': 'Home', 'swap.amount': 'Amount', 'common.contacts': 'Contacts' })
});

describe('语言归一化与字典解析', () => {
  it('normalizeLang 只认 en 前缀，其余一律 zh', () => {
    expect(i18n.normalizeLang('en')).toBe('en');
    expect(i18n.normalizeLang('EN-US')).toBe('en');
    expect(i18n.normalizeLang('en_GB')).toBe('en');
    expect(i18n.normalizeLang('zh')).toBe('zh');
    expect(i18n.normalizeLang('zh-CN')).toBe('zh');
    expect(i18n.normalizeLang('fr')).toBe('zh');
    expect(i18n.normalizeLang('')).toBe('zh');
    expect(i18n.normalizeLang(null)).toBe('zh');
    expect(i18n.normalizeLang(undefined)).toBe('zh');
  });

  it('resolveHtmlLang 英文 en，其余 zh-CN', () => {
    expect(i18n.resolveHtmlLang('en')).toBe('en');
    expect(i18n.resolveHtmlLang('en-GB')).toBe('en');
    expect(i18n.resolveHtmlLang('zh')).toBe('zh-CN');
    expect(i18n.resolveHtmlLang(undefined)).toBe('zh-CN');
  });

  it('resolveI18nDict 取当前语言字典，整份缺失退回 zh，空字典给 {}', () => {
    expect(i18n.resolveI18nDict(DICT, 'en')).toBe(DICT.en);
    expect(i18n.resolveI18nDict(DICT, 'zh')).toBe(DICT.zh);
    expect(i18n.resolveI18nDict({ zh: DICT.zh }, 'en')).toBe(DICT.zh);
    expect(i18n.resolveI18nDict(null, 'en')).toEqual({});
  });

  it('lookupI18nText 缺 key 返回 null（不得按 key 回退到另一语言）', () => {
    expect(i18n.lookupI18nText(DICT.en, 'nav.home')).toBe('Home');
    expect(i18n.lookupI18nText(DICT.en, 'missing.key')).toBeNull();
    expect(i18n.lookupI18nText({ zh: DICT.zh }, 'nav.home')).toBeNull();
    expect(i18n.lookupI18nText(DICT.en, '')).toBeNull();
    expect(i18n.lookupI18nText(DICT.en, 'toString')).toBeNull();
  });
});

describe('扫描描述符 → 写回计划（纯函数）', () => {
  const base = { node: fakeEl(), key: 'nav.home', kind: 'text', target: 'textContent', current: '首页' };

  it('缺 key 保留原文', () => {
    const plan = i18n.planI18nWrite({ ...base, key: 'missing.key' }, DICT.en);
    expect(plan).toEqual({ write: false, reason: 'missing-key' });
  });

  it('data-i18n-dynamic="1" 的文本节点不动', () => {
    const plan = i18n.planI18nWrite({ ...base, dynamic: true }, DICT.en);
    expect(plan).toEqual({ write: false, reason: 'dynamic' });
  });

  it('含子元素且未声明 data-i18n-html 时不动，声明后才替换', () => {
    expect(i18n.planI18nWrite({ ...base, hasChildElements: true, htmlOptIn: false }, DICT.en).reason)
      .toBe('children');
    const optIn = i18n.planI18nWrite({ ...base, hasChildElements: true, htmlOptIn: true }, DICT.en);
    expect(optIn.write).toBe(true);
    expect(optIn.text).toBe('Home');
  });

  it('文案已一致时不写（零 CLS）', () => {
    expect(i18n.planI18nWrite({ ...base, current: 'Home' }, DICT.en)).toEqual({ write: false, reason: 'unchanged' });
  });

  it('需要替换时给出 kind/target/next 文案，且不触碰 DOM', () => {
    const node = fakeEl();
    const plan = i18n.planI18nWrite({ ...base, node }, DICT.en);
    expect(plan.write).toBe(true);
    expect(plan.kind).toBe('text');
    expect(plan.target).toBe('textContent');
    expect(plan.text).toBe('Home');
    expect(node.textContent).toBe('');
  });

  it('planI18nWrites 保持扫描顺序并统计跳过数', () => {
    const entries = [
      { ...base, key: 'nav.home' },
      { ...base, key: 'missing.key' },
      { ...base, key: 'swap.amount', current: 'Amount' },
      { ...base, key: 'common.contacts', current: '联系人' }
    ];
    const plan = i18n.planI18nWrites(entries, DICT.en);
    expect(plan.writes.map((w) => w.key)).toEqual(['nav.home', 'common.contacts']);
    expect(plan.skipped).toBe(2);
  });
});

describe('DOM 适配契约：三类 data-i18n* 属性', () => {
  function makeDoc() {
    const textEl = fakeEl({ 'data-i18n': 'nav.home' }, { text: '首页' });
    const missingEl = fakeEl({ 'data-i18n': 'missing.key' }, { text: 'KEEP_ME' });
    const dynamicEl = fakeEl({ 'data-i18n': 'nav.home', 'data-i18n-dynamic': '1' }, { text: '动态' });
    const childEl = fakeEl({ 'data-i18n': 'nav.home' }, { text: '首', childElementCount: 1 });
    const htmlEl = fakeEl({ 'data-i18n': 'nav.home', 'data-i18n-html': '' }, { text: '<b>首</b>', childElementCount: 1 });
    const titleEl = fakeEl({ 'data-i18n-title': 'common.contacts' });
    const phEl = fakeEl({ 'data-i18n-placeholder': 'swap.amount' }, { text: '' });
    const doc = fakeDoc({
      'data-i18n': [textEl, missingEl, dynamicEl, childEl, htmlEl, fakeEl({ 'data-i18n': '' }, { text: '空key' })],
      'data-i18n-title': [titleEl],
      'data-i18n-placeholder': [phEl]
    });
    return { doc, textEl, missingEl, dynamicEl, childEl, htmlEl, titleEl, phEl };
  }

  it('collectI18nEntries 按属性清单扫描并标出 dynamic/子元素/opt-in', () => {
    const { doc } = makeDoc();
    const entries = i18n.collectI18nEntries(doc);
    expect(entries.map((e) => `${e.kind}:${e.key}`)).toEqual([
      'text:nav.home',
      'text:missing.key',
      'text:nav.home',
      'text:nav.home',
      'text:nav.home',
      'attribute:common.contacts',
      'attribute:swap.amount'
    ]);
    expect(entries[2].dynamic).toBe(true);
    expect(entries[3].hasChildElements).toBe(true);
    expect(entries[3].htmlOptIn).toBe(false);
    expect(entries[4].htmlOptIn).toBe(true);
    expect(entries[5].target).toBe('title');
    expect(entries[6].target).toBe('placeholder');
  });

  it('applyI18nToDocument 写文本/title/placeholder，跳过缺 key、dynamic、含子元素', () => {
    const f = makeDoc();
    const stats = i18n.applyI18nToDocument(f.doc, DICT.en);
    expect(f.textEl.textContent).toBe('Home');
    expect(f.htmlEl.textContent).toBe('Home');
    expect(f.titleEl._attrs.title).toBe('Contacts');
    expect(f.phEl._attrs.placeholder).toBe('Amount');
    expect(f.missingEl.textContent).toBe('KEEP_ME');
    expect(f.dynamicEl.textContent).toBe('动态');
    expect(f.childEl.textContent).toBe('首');
    expect(stats.scanned).toBe(7);
    expect(stats.written).toBe(4);
    expect(stats.skipped).toBe(3);
  });

  it('重复执行同一语言不产生任何写入（幂等）', () => {
    const f = makeDoc();
    i18n.applyI18nToDocument(f.doc, DICT.en);
    const second = i18n.applyI18nToDocument(f.doc, DICT.en);
    expect(second.written).toBe(0);
  });

  it('applyI18nLanguage 切换 <html lang> 并用对应语言字典', () => {
    const f = makeDoc();
    expect(i18n.applyI18nLanguage(f.doc, 'en-US', DICT).htmlLang).toBe('en');
    expect(f.doc.documentElement.lang).toBe('en');
    expect(f.textEl.textContent).toBe('Home');
    expect(i18n.applyI18nLanguage(f.doc, 'zh', DICT).htmlLang).toBe('zh-CN');
    expect(f.doc.documentElement.lang).toBe('zh-CN');
    expect(f.textEl.textContent).toBe('首页');
  });

  it('无 DOM（Node 无 document）时零副作用并返回应有 html lang', () => {
    const result = i18n.applyI18nLanguage(null, 'en', DICT);
    expect(result).toEqual({ lang: 'en', htmlLang: 'en', scanned: 0, written: 0, skipped: 0 });
  });
});

describe('动态视图清单与分发', () => {
  it('清单是 2 个动态视图通道且不可变', () => {
    expect(i18n.I18N_DYNAMIC_VIEWS).toHaveLength(2);
    expect(i18n.I18N_DYNAMIC_VIEWS.map((v) => v.id)).toEqual(['preact-lang-topic', 'legacy-render-all']);
    expect(i18n.I18N_DYNAMIC_VIEWS.map((v) => v.channel)).toEqual(['topic', 'listener']);
    expect(Object.isFrozen(i18n.I18N_DYNAMIC_VIEWS)).toBe(true);
    expect(i18n.I18N_DYNAMIC_VIEWS.every((v) => Object.isFrozen(v))).toBe(true);
  });

  it('dispatchLanguageRefresh 逐项触发清单中的每个通道（spy 计数）', () => {
    const emitTopic = vi.fn();
    const publishListeners = vi.fn();
    const result = i18n.dispatchLanguageRefresh('en-US', { emitTopic, publishListeners });
    expect(emitTopic.mock.calls).toEqual([['lang']]);
    expect(publishListeners.mock.calls).toEqual([['en']]);
    expect(result).toEqual({ lang: 'en', refreshed: ['preact-lang-topic', 'legacy-render-all'] });
    expect(result.refreshed).toHaveLength(i18n.I18N_DYNAMIC_VIEWS.length);
  });

  it('每个通道每条视图都分发一次：视图数翻倍调用数翻倍', () => {
    const emitTopic = vi.fn();
    const publishListeners = vi.fn();
    const doubled = [...i18n.I18N_DYNAMIC_VIEWS, ...i18n.I18N_DYNAMIC_VIEWS];
    i18n.dispatchLanguageRefresh('zh', { emitTopic, publishListeners }, doubled);
    expect(emitTopic).toHaveBeenCalledTimes(2);
    expect(publishListeners).toHaveBeenCalledTimes(2);
  });

  it('通道名未知直接抛错，不静默少重绘', () => {
    expect(() => i18n.dispatchLanguageRefresh('en', { emitTopic() {}, publishListeners() {} }, [
      { id: 'typo', channel: 'legazy' }
    ])).toThrow('I18N_VIEW_CHANNEL_UNKNOWN:legazy');
  });

  it('属性清单是 3 类 data-i18n*，属性名与写回目标固定', () => {
    expect(i18n.I18N_ATTRIBUTE_TARGETS).toHaveLength(3);
    expect(i18n.I18N_ATTRIBUTE_TARGETS.map((t) => t.attribute)).toEqual([
      'data-i18n', 'data-i18n-title', 'data-i18n-placeholder'
    ]);
    expect(i18n.I18N_ATTRIBUTE_TARGETS.map((t) => `${t.kind}:${t.target}`)).toEqual([
      'text:textContent', 'attribute:title', 'attribute:placeholder'
    ]);
  });
});

describe('语言监听器', () => {
  it('同一函数重复注册只保留一份（切两次语言不叠加监听）', () => {
    const list = [];
    const fn = vi.fn();
    expect(i18n.subscribeLanguageListener(list, fn)).toBe(true);
    expect(i18n.subscribeLanguageListener(list, fn)).toBe(false);
    expect(list).toHaveLength(1);
    i18n.publishLanguageListeners(list, 'en');
    i18n.publishLanguageListeners(list, 'zh');
    expect(fn.mock.calls).toEqual([['en'], ['zh']]);
  });

  it('单个监听器抛错不影响其余监听器，计数只算成功调用', () => {
    const ok1 = vi.fn();
    const bad = vi.fn(() => { throw new Error('render failed'); });
    const ok2 = vi.fn();
    const list = [ok1, bad, ok2];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(i18n.publishLanguageListeners(list, 'en')).toBe(2);
    expect(ok1).toHaveBeenCalledWith('en');
    expect(ok2).toHaveBeenCalledWith('en');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('分发期间新注册的监听器不在本轮执行（快照语义）', () => {
    const list = [];
    const late = vi.fn();
    const first = vi.fn(() => list.push(late));
    list.push(first);
    expect(i18n.publishLanguageListeners(list, 'en')).toBe(1);
    expect(late).not.toHaveBeenCalled();
    i18n.publishLanguageListeners(list, 'en');
    expect(late).toHaveBeenCalledWith('en');
  });

  it('非数组 / 非函数参数返回 false / 0，不抛错', () => {
    expect(i18n.subscribeLanguageListener(null, () => {})).toBe(false);
    expect(i18n.subscribeLanguageListener([], 'nope')).toBe(false);
    expect(i18n.publishLanguageListeners(null, 'en')).toBe(0);
    expect(i18n.publishLanguageListeners([], 'en')).toBe(0);
  });
});
