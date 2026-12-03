// i18n 词典迁移（src/parts/state/010-i18n-dict.part.js → src/app/i18n/dict.mjs）的真实行为测试。
//
// 关键点：直接通过 ESM 导入校验词典唯一来源（dict.mjs）与 state-surface.mjs 读到的同一份词典，
// 并由外部基准（迁移前逐字快照）证明迁移没有改文案。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  I18N_DICT,
  I18N_PAIRS,
  I18N_BRIDGE,
  t,
  setI18nLang,
  getI18nLang,
  normalizeI18nLang,
  createTranslator
} from '../../src/app/i18n/dict.mjs';
import {
  resolveI18nDict,
  lookupI18nText,
  planI18nWrite
} from '../../src/app/i18n/apply.mjs';
import '../../src/app/store/state-core.mjs';
import { state as esmState } from '../../src/app/store/state-surface.mjs';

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

  it('词典是冻结的单例（state 与 ESM 拿到的是同一份，不会出现第二份可写副本）', () => {
    expect(Object.isFrozen(I18N_DICT)).toBe(true);
    expect(Object.isFrozen(I18N_DICT.zh)).toBe(true);
    expect(Object.isFrozen(I18N_DICT.en)).toBe(true);
    expect(I18N_BRIDGE.dict).toBe(I18N_DICT);
    expect(typeof I18N_BRIDGE.t).toBe('function');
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

describe('state-surface ESM 读到同一份词典', () => {
  it('state.i18nDict 的 key 集合与新 ESM 双向完全相等', () => {
    expect(sortedKeys(esmState.i18nDict.zh)).toEqual(sortedKeys(I18N_DICT.zh));
    expect(sortedKeys(esmState.i18nDict.en)).toEqual(sortedKeys(I18N_DICT.en));
    expect(Object.keys(esmState.i18nDict.zh)).toHaveLength(BASELINE.keys);
  });

  it('逐条文案与 ESM（以及迁移前快照）逐字相等，且是同一对象引用', () => {
    expect(esmState.i18nDict.zh).toBe(I18N_DICT.zh);
    expect(esmState.i18nDict.en).toBe(I18N_DICT.en);
    expect(sortedKeys(esmState.i18nDict.zh)).toEqual(sortedKeys(I18N_DICT.zh));
    expect(JSON.stringify(esmState.i18nDict.zh)).toBe(JSON.stringify(I18N_DICT.zh));
    expect(JSON.stringify(esmState.i18nDict.en)).toBe(JSON.stringify(I18N_DICT.en));
    for (const key of Object.keys(BASELINE.zh)) {
      expect(esmState.i18nDict.zh[key]).toBe(BASELINE.zh[key]);
      expect(esmState.i18nDict.en[key]).toBe(BASELINE.en[key]);
    }
  });

  it('切换语言后 state 的读取路径（i18nDict[lang][key]）与 t() 同步生效', () => {
    esmState.setLanguage('en');
    expect(esmState.lang).toBe('en');
    expect(esmState.currentLang).toBe('en');
    expect(esmState.i18nDict[esmState.lang]['nav.wallet']).toBe('Assets');
    expect(esmState.t('资产', 'Assets')).toBe('Assets');

    esmState.setLanguage('zh');
    expect(esmState.lang).toBe('zh');
    expect(esmState.i18nDict[esmState.lang]['nav.wallet']).toBe('资产');
    expect(esmState.t('资产', 'Assets')).toBe('资产');
  });

  it('ESM 桥对象与 state 读到的是同一份冻结词典', () => {
    expect(typeof I18N_BRIDGE.t).toBe('function');
    expect(Object.keys(I18N_BRIDGE.dict)).toEqual(['zh', 'en']);
    expect(I18N_BRIDGE.dict.zh).toBe(esmState.i18nDict.zh);
    expect(I18N_BRIDGE.dict.en).toBe(esmState.i18nDict.en);
  });
});

describe('缺词条时 fail-closed（不静默返回错误语言）', () => {
  it('字典缺失或 key 不存在时返回空/null，不回退到中文文案', () => {
    expect(resolveI18nDict(null, 'en')).toEqual({});
    expect(lookupI18nText(I18N_DICT.en, 'nonexistent.key')).toBeNull();
    expect(planI18nWrite({
      node: {},
      key: 'nonexistent.key',
      kind: 'text',
      target: 'textContent',
      current: '原文',
      dynamic: false,
      hasChildElements: false,
      htmlOptIn: false
    }, I18N_DICT.en)).toEqual({ write: false, reason: 'missing-key' });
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
