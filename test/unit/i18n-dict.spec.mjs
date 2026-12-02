// i18n 词典迁移（src/parts/state/010-i18n-dict.part.js → src/app/i18n/dict.mjs）的真实行为测试。
//
// 关键点：旧分片不再内置任何词条，只通过 globalThis.NearCAI18n（由 app bundle 发布）惰性读取，
// 因此「迁移没有改文案」必须由外部基准（迁移前逐字快照）来证明，而不是自己和自己比。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { readSurfaceSource } from './surface-source.mjs';
import { fileURLToPath } from 'node:url';

import {
  I18N_DICT,
  I18N_PAIRS,
  I18N_BRIDGE,
  I18N_BRIDGE_KEY,
  t,
  setI18nLang,
  getI18nLang,
  normalizeI18nLang,
  createTranslator
} from '../../src/app/i18n/dict.mjs';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASELINE = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'test/fixtures/i18n-dict-baseline.json'), 'utf8'));

function sortedKeys(obj) {
  return Object.keys(obj).sort();
}

describe('i18n 词典与迁移前逐字快照的奇偶校验', () => {
  it('key 数量与迁移前一致（zh / en 各 327 条，无新增无删除）', () => {
    expect(BASELINE.keys).toBe(327);
    expect(Object.keys(I18N_DICT.zh)).toHaveLength(BASELINE.keys);
    expect(Object.keys(I18N_DICT.en)).toHaveLength(BASELINE.keys);
    expect(I18N_PAIRS).toHaveLength(BASELINE.keys);
  });

  it('zh / en 的 key 集合双向完全相等（排序后逐项比对）', () => {
    const zh = sortedKeys(I18N_DICT.zh);
    const en = sortedKeys(I18N_DICT.en);
    expect(zh).toEqual(en);
    expect(zh).toEqual(sortedKeys(BASELINE.zh));
    expect(en).toEqual(sortedKeys(BASELINE.en));
  });

  it('每条文案按 key 逐字相等（真实对象比对：顺序 + 文本 + 无多余 key）', () => {
    // JSON.stringify 对普通对象按插入顺序输出，因此这一条同时锁定 key 顺序、文案与 key 数量。
    expect(JSON.stringify(I18N_DICT.zh)).toBe(JSON.stringify(BASELINE.zh));
    expect(JSON.stringify(I18N_DICT.en)).toBe(JSON.stringify(BASELINE.en));
    for (const key of Object.keys(BASELINE.zh)) {
      expect(I18N_DICT.zh[key]).toBe(BASELINE.zh[key]);
      expect(I18N_DICT.en[key]).toBe(BASELINE.en[key]);
    }
  });

  it('词典是冻结的单例（旧分片拿到的是同一份，不会出现第二份可写副本）', () => {
    expect(Object.isFrozen(I18N_DICT)).toBe(true);
    expect(Object.isFrozen(I18N_DICT.zh)).toBe(true);
    expect(Object.isFrozen(I18N_DICT.en)).toBe(true);
    expect(I18N_BRIDGE.dict).toBe(I18N_DICT);
    expect(I18N_BRIDGE_KEY).toBe('NearCAI18n');
  });
});

describe('t(zh, en) 语言选择与占位符', () => {
  it('zh / en 两种语言下返回值正确', () => {
    expect(setI18nLang('zh')).toBe('zh');
    expect(t('中文', 'English')).toBe('中文');
    expect(getI18nLang()).toBe('zh');

    expect(setI18nLang('en')).toBe('en');
    expect(t('中文', 'English')).toBe('English');
    expect(getI18nLang()).toBe('en');

    // 归一化口径与迁移前 applyLanguage 一致：以 en 开头算英文，其余（含空/AU/en-US）按此规则
    expect(normalizeI18nLang('EN')).toBe('en');
    expect(normalizeI18nLang('en-US')).toBe('en');
    expect(normalizeI18nLang('zh-CN')).toBe('zh');
    expect(normalizeI18nLang('')).toBe('zh');
    expect(normalizeI18nLang(null)).toBe('zh');
    setI18nLang('zh');
  });

  it('createTranslator 用注入的语言源，不读模块状态', () => {
    let lang = 'en';
    const tr = createTranslator(() => lang);
    expect(tr('可用', 'Available')).toBe('Available');
    lang = 'zh';
    expect(tr('可用', 'Available')).toBe('可用');
    // 模块级语言没有被注入式翻译器改动
    setI18nLang('zh');
    expect(t('a', 'b')).toBe('a');
  });

  it('不做任何占位符/格式化替换：含 % 的词条原样返回', () => {
    expect(I18N_DICT.zh['swap.detailsDefaultSummary']).toBe('滑点 1%');
    expect(t(I18N_DICT.zh['swap.detailsDefaultSummary'], I18N_DICT.en['swap.detailsDefaultSummary'])).toBe('滑点 1%');
    setI18nLang('en');
    expect(t(I18N_DICT.zh['swap.detailsDefaultSummary'], I18N_DICT.en['swap.detailsDefaultSummary'])).toBe('Slippage 1%');
    setI18nLang('zh');
    // 动态数值由调用方拼接（迁移前语义），词典只提供静态片段
    expect(t('可用: ', 'Available: ') + '1.23 NEAR').toBe('可用: 1.23 NEAR');
  });
});

describe('旧分片（真实 src/state.js）通过桥读到同一份词典', () => {
  const st = require('../../src/app-bundle.js').state;

  it('NearCAState.i18nDict 的 key 集合与新 ESM 双向完全相等', () => {
    expect(sortedKeys(st.i18nDict.zh)).toEqual(sortedKeys(I18N_DICT.zh));
    expect(sortedKeys(st.i18nDict.en)).toEqual(sortedKeys(I18N_DICT.en));
    expect(Object.keys(st.i18nDict.zh)).toHaveLength(BASELINE.keys);
  });

  it('逐条文案与 ESM（以及迁移前快照）逐字相等，且是宿主桥的同一个对象引用', () => {
    // 浏览器里 state 与 dict.mjs 是同一实例；Node 双实例下分别断言「state 读的是宿主桥同一对象」
    // 与「文案与 ESM 逐字相等」，不放松任何文案断言。
    expect(st.i18nDict.zh).toBe(globalThis[I18N_BRIDGE_KEY].dict.zh);
    expect(st.i18nDict.en).toBe(globalThis[I18N_BRIDGE_KEY].dict.en);
    expect(sortedKeys(st.i18nDict.zh)).toEqual(sortedKeys(I18N_DICT.zh));
    expect(JSON.stringify(st.i18nDict.zh)).toBe(JSON.stringify(I18N_DICT.zh));
    expect(JSON.stringify(st.i18nDict.en)).toBe(JSON.stringify(I18N_DICT.en));
    for (const key of Object.keys(BASELINE.zh)) {
      expect(st.i18nDict.zh[key]).toBe(BASELINE.zh[key]);
      expect(st.i18nDict.en[key]).toBe(BASELINE.en[key]);
    }
  });

  it('切换语言后旧分片的读取路径（i18nDict[lang][key]）与 t() 同步生效', () => {
    st.setLanguage('en');
    expect(st.lang).toBe('en');
    expect(st.currentLang).toBe('en');
    expect(st.i18nDict[st.lang]['nav.wallet']).toBe('Assets');
    expect(st.t('资产', 'Assets')).toBe('Assets');

    st.setLanguage('zh');
    expect(st.lang).toBe('zh');
    expect(st.i18nDict[st.lang]['nav.wallet']).toBe('资产');
    expect(st.t('资产', 'Assets')).toBe('资产');
  });

  it('宿主全局桥与旧分片读到的是同一份（浏览器路径的形状）', () => {
    // 形状断言（键 + 类型）不依赖实例身份；Node 下产物与 vitest import 是两份 ESM 实例。
    expect(typeof globalThis[I18N_BRIDGE_KEY].t).toBe('function');
    expect(Object.keys(globalThis[I18N_BRIDGE_KEY].dict)).toEqual(Object.keys(I18N_BRIDGE.dict));
    expect(globalThis[I18N_BRIDGE_KEY].dict.zh).toBe(st.i18nDict.zh);
  });
});

describe('缺桥时 fail-closed（不内置词典、不静默返回中文）', () => {
  function loadPartsInSandbox(extraSandbox) {
    // F4：state 三片已并入 src/app/legacy/surface/state.mjs，去掉生成的 import/export 后逐字执行。
    const combined = readSurfaceSource('state');
    const store = new Map();
    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k)
      },
      ...extraSandbox
    };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    vm.runInNewContext(combined, sandbox);
    return sandbox;
  }

  it('没有 NearCAI18n 也没有 require 时，读取词典抛可读错误', () => {
    const sandbox = loadPartsInSandbox({});
    expect(sandbox.NearCAState).toBeTruthy();
    expect(() => sandbox.NearCAState.i18nDict.zh).toThrowError(/NearCAI18n bridge unavailable/);
    // 错误必须指路到唯一来源，而不是悄悄返回中文
    expect(() => sandbox.NearCAState.i18nDict.zh).toThrowError(/src\/app\/i18n\/dict\.mjs/);
    // applyLanguage 已委托 app/i18n/apply（唯一实现）：无 DOM 时只切语言与广播，不读词典、
    // 也不伪造任何中文兜底文案；词典读取本身仍 fail-closed（上面两条断言）。
    expect(() => sandbox.NearCAState.applyLanguage('en')).not.toThrow();
    expect(() => sandbox.NearCAState.i18nDict.zh).toThrowError(/NearCAI18n bridge unavailable/);
  });

  it('宿主桥存在但形状不完整（缺 t 或缺 dict）同样拒绝装配', () => {
    for (const broken of [{}, { dict: {} }, { t: () => '' }, { dict: {}, t: 'x' }]) {
      const sandbox = loadPartsInSandbox({ NearCAI18n: broken });
      expect(() => sandbox.NearCAState.i18nDict.en).toThrowError(/NearCAI18n bridge unavailable/);
    }
  });

  it('注入完整桥后旧分片立刻可用（惰性解析，不缓存失败）', () => {
    const sandbox = loadPartsInSandbox({ NearCAI18n: I18N_BRIDGE });
    expect(sandbox.NearCAState.i18nDict.zh).toBe(I18N_DICT.zh);
    expect(sandbox.NearCAState.i18nDict.en['nav.wallet']).toBe('Assets');
  });
});

describe('data-i18n 扫描依赖的词条没有在迁移中丢失', () => {
  it('index.html 与 src/app 里出现的每个 data-i18n* key 都能在 zh / en 里查到', () => {
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(jsx|js|mjs)$/.test(entry.name)) files.push(full);
      }
    };
    walk(path.join(ROOT_DIR, 'src/app'));
    files.push(path.join(ROOT_DIR, 'index.html'));

    const used = new Set();
    const re = /data-i18n(?:-placeholder|-html|-title)?=["']([A-Za-z0-9_.]+)["']/g;
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(re)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(250);
    for (const key of used) {
      expect(I18N_DICT.zh[key], `zh 缺少 ${key}`).toBeTypeOf('string');
      expect(I18N_DICT.en[key], `en 缺少 ${key}`).toBeTypeOf('string');
    }
  });
});
