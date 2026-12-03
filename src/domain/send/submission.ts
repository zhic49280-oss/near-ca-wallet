// Domain 层 · Send 提交前校验编排（纯函数、零网络、零 DOM）。
// 依赖规则：不 import UI / Chains / Infra；地址识别、逐链校验、目标资产解析由调用方注入。
// 顺序红线：收款地址（含多收款人去重）→ 金额精度 → 余额/Gas 预留 → 跨链能力，
// 任一步失败都只返回稳定 code + 参数，调用方在任何 fetch/签名之前直接拒绝。
//
// 类型口径：金额沿用迁移前的形状（人类可读单位 number / 十进制字符串），
// 只做编译期收窄；input.mjs 的判定实现通过 `as unknown as` 按真实契约收窄（默认参数不改运行时）。

import {
  SEND_INPUT_ERRORS,
  normalizeSendAmount,
  validateSendRecipient,
  classifySendRoute,
  canBroadcastCrossChainOrigin
} from './input.mjs';
import { evaluateSendPreflight } from './preflight.ts';
import { hasBlockingMultiStageSend } from './execute.ts';
import type { AmountLike, DecimalsInput } from '../amounts/fee-plan.ts';
import type { SendAssetLike, SendPreflightParams, SendPreflightResult } from './preflight.ts';
import type { MultiStageOrderLike } from './execute.ts';

export const SEND_SUBMISSION_ERRORS = Object.freeze({
  RECIPIENT_MULTIPLE: 'SEND_RECIPIENT_MULTIPLE',
  MULTI_STAGE_BLOCKED: 'SEND_MULTI_STAGE_BLOCKED',
  CROSS_ORIGIN_UNSUPPORTED: 'SEND_CROSS_ORIGIN_UNSUPPORTED',
  CROSS_TOKEN_UNSUPPORTED: 'SEND_CROSS_TOKEN_UNSUPPORTED',
  CROSS_DEST_UNSUPPORTED: 'SEND_CROSS_DEST_UNSUPPORTED'
});

/** 多收款人粘贴分隔符：逗号/分号/空白（中英文标点都接受）。 */
const RECIPIENT_SEPARATORS = /[\s,;，；]+/;

/** 地址识别端口（crypto 引擎注入）。 */
export type SendDetectNetwork = (address: string) => string;

/** 逐链地址校验端口（crypto 引擎注入）。 */
export type SendValidateAddress = (
  network: string,
  address: string
) => boolean | { valid?: boolean; error?: string } | null;

/** 跨链目标资产解析端口。 */
export type SendResolveDestAsset = (args: {
  symbol?: string | null;
  network: string;
  assetId?: string | null;
  targetChain: string;
}) => SendAssetLike | null;

/** 多段闪兑后续段判定端口。 */
export type SendHasPendingFollowUp = (order: MultiStageOrderLike) => boolean;

/** 多收款人解析结果（保留顺序 + 去重计数）。 */
export interface SendRecipientListPlan {
  ok: boolean;
  unique: string[];
  duplicates: number;
  inputCount: number;
}

/** 金额规范化结果（input.mjs#normalizeSendAmount 的返回形状）。 */
export interface SendAmountNormalization {
  ok: boolean;
  code: string;
  text: string;
  value: number;
  decimals: number;
  normalized?: string;
  fractionDigits?: number;
}

/** 收款地址校验结果（input.mjs#validateSendRecipient 的返回形状）。 */
export interface SendRecipientValidation {
  ok: boolean;
  code: string;
  address: string;
  network: string;
  detail?: string;
}

/** 同链/跨链判定（input.mjs#classifySendRoute 的返回形状）。 */
export interface SendRoutePlan {
  sourceChain: string;
  network: string;
  targetChain: string;
  isEvmOrigin: boolean;
  isSameChain: boolean;
}

/** 提交计划的金额段（value 供数值比较，normalized/text 供链上参数与展示）。 */
export interface SendSubmissionAmount {
  value: number;
  normalized: string | undefined;
  text: string | undefined;
}

/** 校验通过：可直接进入签名前流程。 */
export interface SendSubmissionOk {
  ok: true;
  code: '';
  recipient: string;
  network: string;
  duplicates: number;
  amount: SendSubmissionAmount;
  route: SendRoutePlan;
  destAsset: SendAssetLike | null;
  preflight: SendPreflightResult;
}

/** 校验失败：稳定 code + 参数（调用方直接拒绝，不发网络请求）。 */
export interface SendSubmissionFailure {
  ok: false;
  code: string;
  params: Record<string, unknown>;
  network?: string;
  route?: SendRoutePlan;
  preflight?: SendPreflightResult;
}

export type SendSubmissionPlan = SendSubmissionOk | SendSubmissionFailure;

/** planSendSubmission 入参（全部可选，缺省值与原实现一致）。 */
export interface SendSubmissionParams {
  asset?: SendAssetLike | null;
  recipient?: string;
  rawAmount?: string | number | null;
  detectNetwork?: SendDetectNetwork | null;
  validateAddress?: SendValidateAddress | null;
  evmChainKeys?: string[];
  targetEvmChain?: string;
  balance?: AmountLike;
  isNative?: boolean;
  gasBuffer?: AmountLike;
  nativeGasReserve?: AmountLike;
  nativeBalance?: AmountLike;
  deferStaleGasCheck?: boolean;
  decimals?: DecimalsInput;
  pendingOrder?: MultiStageOrderLike | null;
  walletId?: string;
  hasPendingFollowUp?: SendHasPendingFollowUp | null;
  oneClickSupported?: boolean;
  resolveDestAsset?: SendResolveDestAsset | null;
  solRentExemptMin?: number;
}

/**
 * .mjs 边界收窄：`input.mjs` 的 `param = null` 默认值会让 TS 把入参推成 `null`，
 * 这里按真实契约重新声明一次（只做编译期收窄，不改运行时）。
 */
const normalizeAmount = normalizeSendAmount as unknown as (
  raw: string | number | null | undefined,
  opts: { decimals?: DecimalsInput }
) => SendAmountNormalization;
const validateRecipient = validateSendRecipient as unknown as (args: {
  address: string;
  detectNetwork: SendDetectNetwork | null;
  validateAddress: SendValidateAddress | null;
}) => SendRecipientValidation;
const classifyRoute = classifySendRoute as unknown as (args: {
  asset: SendAssetLike | null;
  network: string;
  evmChainKeys: string[];
  targetEvmChain: string;
}) => SendRoutePlan;
const canBroadcastOrigin = canBroadcastCrossChainOrigin as unknown as (args: {
  asset: SendAssetLike | null;
  evmChainKeys: string[];
}) => boolean;

/**
 * EVM 地址与 .near 账户大小写不敏感；Solana base58 / BTC / PRL 大小写敏感，必须原样比较。
 * 只对确认可安全归一化的形态做小写，其他一律精确匹配，避免把两个不同地址去重成一个。
 */
function recipientDedupeKey(address: string | null | undefined): string {
  const text = String(address || '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(text) || /\.near$/i.test(text)) return text.toLowerCase();
  return text;
}

/**
 * 解析“一次粘贴多个收款人”的输入：保留顺序、去重、给出重复次数。
 * 真实界面仍只发送给一个收款人；去重后多于一个时由 planSendSubmission 显式拒绝。
 */
export function normalizeSendRecipientList(
  input: string | readonly unknown[] | null | undefined
): SendRecipientListPlan {
  const raw = Array.isArray(input) ? input.map((x) => String(x === undefined || x === null ? '' : x)).join(',') : String(input === undefined || input === null ? '' : input);
  const parts = raw.split(RECIPIENT_SEPARATORS).map((x) => x.trim()).filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  let duplicates = 0;
  for (const part of parts) {
    const key = recipientDedupeKey(part);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    unique.push(part);
  }
  return { ok: unique.length > 0, unique, duplicates, inputCount: parts.length };
}

/**
 * 提交前的完整本地校验计划。
 *
 * 返回值：
 * - ok=false：`{ code, params }`，调用方按稳定 code 生成文案并直接 return（不得发网络请求）；
 * - ok=true：`{ recipient, network, amount, route, destAsset, preflight }`。
 *
 * ports：
 * - detectNetwork(address) / validateAddress(network, address)：crypto 引擎注入；
 * - resolveDestAsset({ symbol, network, assetId, targetChain })：跨链目标资产解析；
 * - oneClickSupported(asset, chain)：该源链/代币能否走 1Click；
 * - hasPendingFollowUp(order)：多段闪兑后续段判定。
 */
export function planSendSubmission({
  asset = null,
  recipient = '',
  rawAmount = '',
  detectNetwork = null,
  validateAddress = null,
  evmChainKeys = [],
  targetEvmChain = 'eth',
  balance = null,
  isNative = false,
  gasBuffer = null,
  nativeGasReserve = 0,
  nativeBalance = null,
  deferStaleGasCheck = false,
  decimals = 8,
  pendingOrder = null,
  walletId = '',
  hasPendingFollowUp = null,
  oneClickSupported = true,
  resolveDestAsset = null,
  solRentExemptMin
}: SendSubmissionParams = {}): SendSubmissionPlan {
  if (!asset) return { ok: false, code: SEND_INPUT_ERRORS.AMOUNT_INVALID, params: {} };

  const list = normalizeSendRecipientList(recipient);
  if (!list.ok) return { ok: false, code: SEND_INPUT_ERRORS.RECIPIENT_EMPTY, params: {} };
  if (list.unique.length > 1) {
    return {
      ok: false,
      code: SEND_SUBMISSION_ERRORS.RECIPIENT_MULTIPLE,
      params: { count: list.unique.length, duplicates: list.duplicates }
    };
  }
  const to = list.unique[0];

  const rec = validateRecipient({ address: to, detectNetwork, validateAddress });
  if (!rec.ok) {
    return {
      ok: false,
      code: rec.code,
      params: { detail: rec.detail || '', network: rec.network || '', duplicates: list.duplicates },
      network: rec.network || ''
    };
  }

  const amount = normalizeAmount(rawAmount, { decimals });
  if (!amount.ok) {
    return {
      ok: false,
      code: amount.code,
      params: { decimals: amount.decimals, fractionDigits: amount.fractionDigits },
      network: rec.network
    };
  }

  const preflightArgs: SendPreflightParams = {
    asset,
    amount: amount.value,
    balance,
    isNative,
    gasBuffer,
    nativeGasReserve,
    nativeBalance,
    deferStaleGasCheck
  };
  if (solRentExemptMin !== undefined) preflightArgs.solRentExemptMin = solRentExemptMin;
  const preflight = evaluateSendPreflight(preflightArgs);
  if (!preflight.ok) {
    return { ok: false, code: preflight.code, params: preflight.params, preflight, network: rec.network };
  }

  const route = classifyRoute({ asset, network: rec.network, evmChainKeys, targetEvmChain });
  let destAsset: SendAssetLike | null = null;
  if (!route.isSameChain) {
    if (hasBlockingMultiStageSend({ order: pendingOrder, walletId, hasPendingFollowUp })) {
      return { ok: false, code: SEND_SUBMISSION_ERRORS.MULTI_STAGE_BLOCKED, params: {}, route, network: rec.network };
    }
    if (!canBroadcastOrigin({ asset, evmChainKeys }) || !oneClickSupported) {
      return { ok: false, code: SEND_SUBMISSION_ERRORS.CROSS_ORIGIN_UNSUPPORTED, params: {}, route, network: rec.network };
    }
    destAsset = typeof resolveDestAsset === 'function'
      ? resolveDestAsset({ symbol: asset.symbol, network: rec.network, assetId: asset.assetId, targetChain: route.targetChain })
      : null;
    if (!destAsset) {
      return { ok: false, code: SEND_SUBMISSION_ERRORS.CROSS_DEST_UNSUPPORTED, params: {}, route, network: rec.network };
    }
  }

  return {
    ok: true,
    code: '',
    recipient: to,
    network: rec.network,
    duplicates: list.duplicates,
    amount: { value: amount.value, normalized: amount.normalized, text: amount.normalized },
    route,
    destAsset,
    preflight
  };
}
