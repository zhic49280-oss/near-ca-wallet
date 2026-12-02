// 真实行为测试：000-core 助手函数 ESM 化（src/app/legacy/modules/core-helpers.mjs）。
// 直接调用真实模块 + 真实 Chains 错误清洗实现（src/chains/shared/errors.mjs 经 chain-contracts 运行时），
// 不做任何源码文本断言。覆盖：格式化已知答案、i18n、HTTP/JSON/WebAuthn 错误文案、DOM 双清、
// Node 确认弹窗回退，以及拼接产物里旧分片转发链（42 个消费方依赖的同一批符号）仍然可用。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CORE_HELPERS_API,
  bindCoreHelpersHost,
  resetCoreHelpersState,
  formatBal,
  formatUsd,
  formatTokenPrice,
  escapeHtml,
  shortenAddr,
  isValidHttpsUrl,
  getState,
  getContracts,
  t,
  toUserFriendlyError,
  resetFormFields,
  loadScriptOnce,
  showToast,
  showConfirmDialogAsync,
  dismissConfirmDialog
} from '../../src/app/legacy/modules/core-helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
// 与旧分片同一解析基准：拼接产物 src/<name>.js 所在目录。
const requireCJS = createRequire(path.join(ROOT, 'src', 'ui-controller.js'));

requireCJS('./infra.js');
requireCJS('./chain-contracts.js');
// 真实 State：000-core 会把 toUserFriendlyError 挂到这个对象上（与浏览器/旧测试同一对象）。
const REAL_STATE = requireCJS('./state.js');

function installState(lang) {
  REAL_STATE.lang = lang;
  return REAL_STATE;
}

let toastTimerGuard = null;
beforeEach(() => {
  resetCoreHelpersState();
  installState('zh');
  bindCoreHelpersHost({
    safeRequire: requireCJS,
    getInfra: () => globalThis.NearCAInfra || requireCJS('./infra.js')
  });
});

afterEach(() => {
  if (toastTimerGuard) {
    clearTimeout(toastTimerGuard);
    toastTimerGuard = null;
  }
  delete globalThis.confirm;
  resetCoreHelpersState();
});

describe('格式化已知答案', () => {
  it('发布桥暴露消费方依赖的符号契约', () => {
    for (const key of ['getState', 'getContracts', 't', 'formatBal', 'formatUsd', 'formatTokenPrice',
      'showToast', 'escapeHtml', 'shortenAddr', 'resetFormFields', 'toUserFriendlyError',
      'showConfirmDialogAsync', 'dismissConfirmDialog', 'ensureQrcodeLoaded', 'loadScriptOnce']) {
      expect(typeof CORE_HELPERS_API[key]).toBe('function');
    }
  });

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

describe('i18n 与错误文案（真实 Chains 清洗实现，已知答案）', () => {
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

describe('宿主端口与 DOM 双清', () => {
  it('getState / getContracts 走注入宿主与真实全局桥', () => {
    expect(getState()).toBe(REAL_STATE);
    expect(getContracts()).toBe(globalThis.NearCAContracts);
    expect(typeof CORE_HELPERS_API.formatBal).toBe('function');
  });

  it('resetFormFields：清空 input 值、取消 checkbox，并回写 State 默认值', () => {
    const els = {
      'inp-a': { type: 'text', value: 'stale' },
      'chk-a': { type: 'checkbox', checked: true }
    };
    bindCoreHelpersHost({
      safeRequire: requireCJS,
      getInfra: () => globalThis.NearCAInfra,
      $: (id) => els[id] || null
    });
    const target = { amount: '9', coin: 'ETH' };
    resetFormFields(['inp-a', 'chk-a', 'missing'], target, { amount: '', coin: '' });
    expect(els['inp-a'].value).toBe('');
    expect(els['chk-a'].checked).toBe(false);
    expect(target).toEqual({ amount: '', coin: '' });
  });

  it('loadScriptOnce：无懒加载引擎（无 DOM 端口）时返回 false，而不是假成功', async () => {
    bindCoreHelpersHost({ safeRequire: requireCJS, getInfra: () => null });
    await expect(loadScriptOnce('probe.js')).resolves.toBe(false);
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

describe('拼接产物薄桥：旧分片转发链仍生效（42 个消费方依赖的同一批符号）', () => {
  it('require(src/ui-controller.js) 后 NearCACoreHelpers 全局桥已发布且可真实计算', () => {
    requireCJS(path.join(ROOT, 'src', 'ui-controller.js'));
    const bridge = globalThis.NearCACoreHelpers;
    expect(bridge).toBeTruthy();
    expect(typeof bridge.formatBal).toBe('function');
    expect(bridge.formatBal('1.23456789')).toBe('1.234568');
    expect(bridge.escapeHtml('<b>')).toBe('&lt;b&gt;');
  });

  it('000-core 挂到 State 的 toUserFriendlyError 经转发调用真实实现（已知答案）', () => {
    const ui = requireCJS(path.join(ROOT, 'src', 'ui-controller.js'));
    expect(typeof ui).toBe('object');
    // 000-core 求值时应把转发版 toUserFriendlyError 挂到真实 State 上。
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
