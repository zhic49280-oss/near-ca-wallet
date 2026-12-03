// 真实行为测试：core-helpers 拆分后的四个落点。
// - 纯函数：src/domain/shared/format.mjs
// - DOM：src/app/store/dom.mjs
// - Toast：src/app/store/toast.mjs
// - 框架桥：src/app/store/core-host.mjs
// 直接调用真实模块 + 真实 Chains 错误清洗实现（经 bundle 发布的 contracts 表面），不做任何源码文本断言。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  escapeHtml, formatBal, formatTokenPrice, formatUsd, isValidHttpsUrl, shortenAddr
} from '../../src/domain/shared/format.mjs';
import {
  getContracts, getInfra, getState, loadScriptOnce, resetCoreHostState, setCoreHostPorts, t, toUserFriendlyError
} from '../../src/app/store/core-host.mjs';
import { resetToastState, showToast } from '../../src/app/store/toast.mjs';
import {
  dismissConfirmDialog, resetDomState, resetFormFields, showConfirmDialogAsync
} from '../../src/app/store/dom.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
// 与旧分片同一解析基准：拼接产物 src/<name>.js 所在目录。
const requireCJS = createRequire(path.join(ROOT, 'src', 'ui-controller.js'));

const BUNDLE = requireCJS('./app-bundle.js'); // 唯一产物：导出 state / contracts / infra 表面
const REAL_STATE = BUNDLE.state;

function installState(lang) {
  REAL_STATE.lang = lang;
  return REAL_STATE;
}

let savedDocument;

beforeEach(() => {
  resetCoreHostState();
  setCoreHostPorts({ contracts: BUNDLE.contracts, infra: BUNDLE.infra, state: BUNDLE.state });
  resetToastState();
  resetDomState();
  installState('zh');
  savedDocument = Object.prototype.hasOwnProperty.call(globalThis, 'document') ? globalThis.document : undefined;
});

afterEach(() => {
  if (savedDocument === undefined) delete globalThis.document;
  else globalThis.document = savedDocument;
  delete globalThis.confirm;
  setCoreHostPorts(null);
  resetCoreHostState();
  resetToastState();
  resetDomState();
});

describe('格式化已知答案（domain/shared/format.mjs）', () => {
  it('formatBal：空值 -> --，0 -> 0，极小值科学计数，按 maxDec 截断', () => {
    expect(formatBal(null)).toBe('--');
    expect(formatBal(undefined)).toBe('--');
    expect(formatBal('not-a-number')).toBe('--');
    expect(formatBal(0)).toBe('0');
    expect(formatBal(0.0000001)).toBe('1.00e-7');
    expect(formatBal('1.23456789')).toBe('1.234568');
    expect(formatBal('1.23456789', 2)).toBe('1.23');
  });

  it('formatUsd：两位小数 + 千分位，非法值 -> --', () => {
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd('0')).toBe('$0.00');
    expect(formatUsd('abc')).toBe('--');
    expect(formatUsd(undefined)).toBe('--');
  });

  it('formatTokenPrice：按量级切换精度，非正数 -> --', () => {
    expect(formatTokenPrice(0)).toBe('--');
    expect(formatTokenPrice(-1)).toBe('--');
    expect(formatTokenPrice(2.5)).toBe('$2.50');
    expect(formatTokenPrice(0.123456)).toBe('$0.1235');
    expect(formatTokenPrice(0.00012345)).toBe('$0.000123');
    expect(formatTokenPrice(0.00000123)).toBe('$0.00000123');
  });

  it('escapeHtml：五个 HTML 特殊字符全部转义', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('shortenAddr：空值 -> --，过短原样返回，否则 head...tail', () => {
    expect(shortenAddr('')).toBe('--');
    expect(shortenAddr(null)).toBe('--');
    expect(shortenAddr('abc')).toBe('abc');
    expect(shortenAddr('0x1234567890abcdef', 6, 4)).toBe('0x1234...cdef');
  });

  it('isValidHttpsUrl：只接受 https 绝对地址', () => {
    expect(isValidHttpsUrl('https://example.com/a')).toBe(true);
    expect(isValidHttpsUrl('http://example.com')).toBe(false);
    expect(isValidHttpsUrl('example.com')).toBe(false);
    expect(isValidHttpsUrl('')).toBe(false);
    expect(isValidHttpsUrl(null)).toBe(false);
  });
});

describe('框架桥与 i18n（真实 bundle 表面 + Chains 错误清洗）', () => {
  it('getState / getContracts / getInfra 读取 bundle 发布的同一份实例', () => {
    expect(getState()).toBe(REAL_STATE);
    expect(getContracts()).toBe(BUNDLE.contracts);
    expect(getInfra()).toBe(BUNDLE.infra);
  });

  it('t 读取当前 State 语言的动态实现', () => {
    expect(t('中文', 'English')).toBe('中文');
    installState('en');
    expect(t('中文', 'English')).toBe('English');
  });

  it('toUserFriendlyError：HTTP 403 -> 服务不可用（zh/en 双语）', () => {
    const err = new Error('HTTP 403 Forbidden');
    expect(toUserFriendlyError(err, '操作失败', 'Operation failed')).toBe('服务暂时不可用，请稍后重试');
    installState('en');
    expect(toUserFriendlyError(err, '操作失败', 'Operation failed')).toBe('Service temporarily unavailable. Please try again later.');
  });

  it('toUserFriendlyError：JSON 解析错误 -> 调用方兜底文案', () => {
    const err = new SyntaxError('Unexpected token < in JSON at position 0');
    expect(toUserFriendlyError(err, '操作失败', 'Operation failed')).toBe('操作失败');
    installState('en');
    expect(toUserFriendlyError(err, '操作失败', 'Operation failed')).toBe('Operation failed');
  });

  it('toUserFriendlyError：WebAuthn/生物识别未通过 -> 取消验证文案', () => {
    const err = new Error('The operation either timed out or was not allowed.');
    err.name = 'NotAllowedError';
    expect(toUserFriendlyError(err, '操作失败', 'Operation failed')).toBe('已取消验证或操作');
    installState('en');
    expect(toUserFriendlyError(err, '操作失败', 'Operation failed')).toBe('Verification or action cancelled');
  });
});

describe('DOM 双清与确认弹窗（app/store/dom.mjs）', () => {
  it('resetFormFields：清空 input 值、取消 checkbox，并回写 State 默认值', () => {
    const els = {
      'inp-a': { type: 'text', value: 'stale' },
      'chk-a': { type: 'checkbox', checked: true }
    };
    globalThis.document = { getElementById: (id) => els[id] || null };
    const target = { amount: '9', coin: 'ETH' };
    resetFormFields(['inp-a', 'chk-a', 'missing'], target, { amount: '', coin: '' });
    expect(els['inp-a'].value).toBe('');
    expect(els['chk-a'].checked).toBe(false);
    expect(target).toEqual({ amount: '', coin: '' });
  });

  it('loadScriptOnce：无 DOM 宿主时返回 false，而不是假成功', async () => {
    resetCoreHostState();
    await expect(loadScriptOnce('probe.js')).resolves.toBe(false);
    const loader = BUNDLE.infra.createLazyScriptLoader({ getDocument: () => null });
    await expect(loader.load('probe.js')).resolves.toBe(false);
  });

  it('showToast：无 DOM、无框架时静默返回，不抛错', () => {
    expect(() => showToast('hello', 'error')).not.toThrow();
  });

  it('showConfirmDialogAsync：无 DOM 时走 Node confirm 回退（true/false 透传）', async () => {
    globalThis.confirm = () => true;
    await expect(showConfirmDialogAsync('确认？')).resolves.toBe(true);
    globalThis.confirm = () => false;
    await expect(showConfirmDialogAsync('确认？')).resolves.toBe(false);
    expect(dismissConfirmDialog()).toBe(false);
  });
});

describe('000-core 表面层仍把 toUserFriendlyError 挂到真实 State 上', () => {
  it('State.toUserFriendlyError 经表面层转发调用真实实现（已知答案）', () => {
    const st = REAL_STATE;
    expect(typeof st.toUserFriendlyError).toBe('function');
    st.lang = 'zh';
    expect(st.toUserFriendlyError(new Error('HTTP 403 Forbidden'), 'z', 'e'))
      .toBe('服务暂时不可用，请稍后重试');
    st.lang = 'en';
    expect(st.toUserFriendlyError(new Error('HTTP 403 Forbidden'), 'z', 'e'))
      .toBe('Service temporarily unavailable. Please try again later.');
  });
});
