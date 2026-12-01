// Domain 层 · Send 表单输入校验与规范化（纯函数，零网络、零 DOM）。
// 依赖规则：不 import UI / Chains / Infra；地址识别与逐链校验由调用方（crypto 引擎）注入，
// 这里只负责策略判定与稳定错误码，文案由 UI 用 t(zh, en) 生成。

import { plainDecimalFromNumber, trimPlainDecimalZeros } from '../amounts/fee-plan.mjs';

export const SEND_INPUT_ERRORS = Object.freeze({
  RECIPIENT_EMPTY: 'SEND_RECIPIENT_EMPTY',
  RECIPIENT_UNRECOGNIZED: 'SEND_RECIPIENT_UNRECOGNIZED',
  RECIPIENT_INVALID: 'SEND_RECIPIENT_INVALID',
  AMOUNT_EMPTY: 'SEND_AMOUNT_EMPTY',
  AMOUNT_INVALID: 'SEND_AMOUNT_INVALID',
  AMOUNT_NON_POSITIVE: 'SEND_AMOUNT_NON_POSITIVE',
  AMOUNT_TOO_PRECISE: 'SEND_AMOUNT_TOO_PRECISE'
});

const PLAIN_DECIMAL = /^\d+(?:\.\d+)?$/;

function clampDecimals(decimals) {
  const n = Number(decimals);
  if (!Number.isFinite(n)) return 8;
  return Math.max(0, Math.min(24, Math.floor(n)));
}

export function countFractionDigits(text) {
  const s = String(text || '');
  const dot = s.indexOf('.');
  if (dot < 0) return 0;
  return s.length - dot - 1;
}

/**
 * 金额解析与规范化。
 * - 空 / 非数字 / 非正数 / 小数位超过该币精度 都返回稳定错误码；
 * - 合法时同时给出 Number 与去除多余零的十进制字符串（避免 1e-7 之类科学计数法进入链上参数）。
 */
export function normalizeSendAmount(raw, { decimals = 8 } = {}) {
  const text = String(raw === undefined || raw === null ? '' : raw).trim();
  const dec = clampDecimals(decimals);
  if (!text) return { ok: false, code: SEND_INPUT_ERRORS.AMOUNT_EMPTY, text: '', value: 0, decimals: dec };
  const value = Number(text);
  if (!Number.isFinite(value)) {
    return { ok: false, code: SEND_INPUT_ERRORS.AMOUNT_INVALID, text, value: 0, decimals: dec };
  }
  if (value <= 0) {
    return { ok: false, code: SEND_INPUT_ERRORS.AMOUNT_NON_POSITIVE, text, value, decimals: dec };
  }
  const plain = PLAIN_DECIMAL.test(text);
  const fractionDigits = plain ? countFractionDigits(text) : 0;
  if (plain && fractionDigits > dec) {
    return {
      ok: false,
      code: SEND_INPUT_ERRORS.AMOUNT_TOO_PRECISE,
      text,
      value,
      decimals: dec,
      fractionDigits
    };
  }
  const normalized = plain ? trimPlainDecimalZeros(text) : trimPlainDecimalZeros(plainDecimalFromNumber(value));
  return { ok: true, code: '', text, value, normalized, decimals: dec, fractionDigits };
}

/**
 * 收款地址校验：识别网络 → 逐链校验（checksum/长度/前缀）。
 * detectNetwork / validateAddress 由旧层从 crypto 引擎注入；缺失校验函数时按历史行为放行。
 */
export function validateSendRecipient({ address, detectNetwork = null, validateAddress = null } = {}) {
  const addr = String(address === undefined || address === null ? '' : address).trim();
  if (!addr) return { ok: false, code: SEND_INPUT_ERRORS.RECIPIENT_EMPTY, address: '', network: '' };
  const network = typeof detectNetwork === 'function' ? String(detectNetwork(addr) || '').toLowerCase() : '';
  if (!network) {
    return { ok: false, code: SEND_INPUT_ERRORS.RECIPIENT_UNRECOGNIZED, address: addr, network: '' };
  }
  if (typeof validateAddress !== 'function') {
    return { ok: true, code: '', address: addr, network, detail: '' };
  }
  const res = validateAddress(network, addr);
  const valid = res && typeof res === 'object' ? Boolean(res.valid) : res !== false;
  if (!valid) {
    return {
      ok: false,
      code: SEND_INPUT_ERRORS.RECIPIENT_INVALID,
      address: addr,
      network,
      detail: (res && typeof res === 'object' && res.error) || ''
    };
  }
  return { ok: true, code: '', address: addr, network, detail: '' };
}

/**
 * 收款地址校验的展示视图（识别网络 + 逐链校验 + 已本地化错误文案）。
 * 错误码 → 文案是本层唯一口径，旧层不再写第二份 switch。
 */
export function checkSendRecipientAddress({ address = '', detectNetwork = null, validateAddress = null, t = (zh) => zh } = {}) {
  const tr = typeof t === 'function' ? t : (zh) => zh;
  const res = validateSendRecipient({ address, detectNetwork, validateAddress });
  const network = String(res.network || '');
  if (res.ok) return { network, valid: true, error: '', code: '' };
  if (res.code === SEND_INPUT_ERRORS.RECIPIENT_INVALID) {
    return {
      network,
      valid: false,
      code: res.code,
      error: res.detail || tr('地址校验和无效，请仔细核对大小写或字符', 'Address checksum invalid, please verify')
    };
  }
  return {
    network,
    valid: false,
    code: res.code,
    error: tr('无法识别地址格式，请核对', 'Unrecognized address format')
  };
}

/**
 * 同链/跨链判定：源资产链、目标网络、EVM 目标链三者关系。
 * targetEvmChain 只对 EVM 网络生效，非 EVM 网络忽略。
 */
export function classifySendRoute({ asset, network, evmChainKeys = [], targetEvmChain = 'eth' } = {}) {
  const sourceChain = String((asset && asset.blockchain) || '').toLowerCase();
  const net = String(network || '').toLowerCase();
  const keys = Array.isArray(evmChainKeys) ? evmChainKeys.map((k) => String(k).toLowerCase()) : [];
  const isEvmOrigin = keys.includes(sourceChain);
  const preferred = String(targetEvmChain || '').toLowerCase();
  const resolvedTarget = net === 'evm'
    ? (keys.includes(preferred) ? preferred : (isEvmOrigin ? sourceChain : 'eth'))
    : net;
  const isSameChain = Boolean(
    (sourceChain === 'near' && net === 'near') ||
    (sourceChain === 'sol' && net === 'sol') ||
    (isEvmOrigin && net === 'evm' && sourceChain === resolvedTarget) ||
    (sourceChain === 'prl' && net === 'prl') ||
    (sourceChain === 'btc' && net === 'btc')
  );
  return {
    sourceChain,
    network: net,
    targetChain: isSameChain ? sourceChain : resolvedTarget,
    isEvmOrigin,
    isSameChain
  };
}

/** 源链是否具备“真正广播转出”的能力（跨链直转前提之一）。 */
export function canBroadcastCrossChainOrigin({ asset, evmChainKeys = [] } = {}) {
  const chain = String((asset && asset.blockchain) || '').toLowerCase();
  if (!chain) return false;
  if (chain === 'near' || chain === 'sol' || chain === 'prl' || chain === 'btc') return true;
  const keys = Array.isArray(evmChainKeys) ? evmChainKeys.map((k) => String(k).toLowerCase()) : [];
  return keys.includes(chain) && chain !== 'arc' && chain !== 'hype';
}
