// Domain 层 · Send 表单输入校验与规范化（纯函数，零网络、零 DOM）。
// 依赖规则：不 import UI / Chains / Infra；地址识别与逐链校验由调用方（crypto 引擎）注入，
// 这里只负责策略判定与稳定错误码，文案由 UI 用 t(zh, en) 生成。
//
// 类型口径：金额沿用迁移前形状（number / 十进制字符串；最小单位整数字符串），
// 只做编译期收窄，不改判定顺序、参数顺序与返回值键。

import { plainDecimalFromNumber, trimPlainDecimalZeros } from '../amounts/fee-plan.ts';
import type { Translate } from './errors.ts';
import type { SendAssetLike } from './preflight.ts';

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

/** 金额校验失败：稳定 code + 原始输入（normalized 不存在）。 */
export interface SendAmountFailure {
  ok: false;
  code: string;
  text: string;
  value: number;
  decimals: number;
  fractionDigits?: number;
}

/** 金额校验成功：附带去除多余零的十进制串（避免科学计数法进入链上参数）。 */
export interface SendAmountSuccess {
  ok: true;
  code: '';
  text: string;
  value: number;
  normalized: string;
  decimals: number;
  fractionDigits: number;
}

export type SendAmountResult = SendAmountSuccess | SendAmountFailure;

/** 金额规范化选项（decimals 为链上精度，越界会被 clamp 到 0..24）。 */
export interface SendAmountOptions {
  decimals?: number | string | null;
}

/** 地址校验失败（RECIPIENT_EMPTY / UNRECOGNIZED / INVALID）。 */
export interface SendRecipientFailure {
  ok: false;
  code: string;
  address: string;
  network: string;
  detail?: string;
}

/** 地址校验通过（detail 恒为空串）。 */
export interface SendRecipientOk {
  ok: true;
  code: '';
  address: string;
  network: string;
  detail: string;
}

export type SendRecipientResult = SendRecipientOk | SendRecipientFailure;

/** 地址网络识别端口（crypto.detectAddressNetwork，返回 'evm' / 'sol' / 'near' …）。 */
export type SendDetectNetwork = (address: string) => string;
/** 逐链地址校验端口（checksum / 长度 / 前缀）。 */
export type SendValidateAddress = (
  network: string,
  address: string
) => boolean | { valid?: boolean; error?: string } | null | undefined;

/** 地址校验视图（识别网络 + 逐链校验 + 已本地化错误文案）。 */
export interface SendRecipientCheck {
  network: string;
  valid: boolean;
  error: string;
  code: string;
}

/** 同链/跨链判定结果（targetChain 为目标链 key）。 */
export interface SendRouteClassification {
  sourceChain: string;
  network: string;
  targetChain: string;
  isEvmOrigin: boolean;
  isSameChain: boolean;
}

function clampDecimals(decimals: number | string | null | undefined): number {
  const n = Number(decimals);
  if (!Number.isFinite(n)) return 8;
  return Math.max(0, Math.min(24, Math.floor(n)));
}

export function countFractionDigits(text: string | number | null | undefined): number {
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
export function normalizeSendAmount(raw: unknown, { decimals = 8 }: SendAmountOptions = {}): SendAmountResult {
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

/** 收款地址校验入参。 */
export interface ValidateSendRecipientArgs {
  address?: string | null;
  detectNetwork?: SendDetectNetwork | null;
  validateAddress?: SendValidateAddress | null;
}

/**
 * 收款地址校验：识别网络 → 逐链校验（checksum/长度/前缀）。
 * detectNetwork / validateAddress 由旧层从 crypto 引擎注入；缺失校验函数时按历史行为放行。
 */
export function validateSendRecipient({
  address,
  detectNetwork = null,
  validateAddress = null
}: ValidateSendRecipientArgs = {}): SendRecipientResult {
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

/** 收款地址校验视图入参（t 用于本地化错误文案）。 */
export interface CheckSendRecipientArgs extends ValidateSendRecipientArgs {
  t?: Translate;
}

/**
 * 收款地址校验的展示视图（识别网络 + 逐链校验 + 已本地化错误文案）。
 * 错误码 → 文案是本层唯一口径，旧层不再写第二份 switch。
 */
export function checkSendRecipientAddress({
  address = '',
  detectNetwork = null,
  validateAddress = null,
  t = (zh) => zh
}: CheckSendRecipientArgs = {}): SendRecipientCheck {
  const tr: Translate = typeof t === 'function' ? t : (zh) => zh;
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

/** 同链/跨链判定入参。 */
export interface ClassifySendRouteArgs {
  asset?: SendAssetLike | null;
  network?: string | null;
  evmChainKeys?: string[];
  targetEvmChain?: string;
}

/**
 * 同链/跨链判定：源资产链、目标网络、EVM 目标链三者关系。
 * targetEvmChain 只对 EVM 网络生效，非 EVM 网络忽略。
 */
export function classifySendRoute({
  asset,
  network,
  evmChainKeys = [],
  targetEvmChain = 'eth'
}: ClassifySendRouteArgs = {}): SendRouteClassification {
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
export function canBroadcastCrossChainOrigin({
  asset,
  evmChainKeys = []
}: { asset?: SendAssetLike | null; evmChainKeys?: string[] } = {}): boolean {
  const chain = String((asset && asset.blockchain) || '').toLowerCase();
  if (!chain) return false;
  if (chain === 'near' || chain === 'sol' || chain === 'prl' || chain === 'btc') return true;
  const keys = Array.isArray(evmChainKeys) ? evmChainKeys.map((k) => String(k).toLowerCase()) : [];
  return keys.includes(chain) && chain !== 'arc' && chain !== 'hype';
}
