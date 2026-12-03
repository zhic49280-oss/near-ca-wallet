// Domain 层 · 限价单错误映射（唯一文案表）。
//
// 旧经典脚本 src/limit-orders.js 里的每条 throw 都是「先 t(zh, en) 拼好文案再抛」；迁移后
// 链适配层只给稳定 code + 参数，中英文案与占位符替换在本模块完成，保证界面文案逐字不变。
// 依赖规则：不依赖 UI / Chains / Infra；translate(zh, en) 由调用方注入。
import { LimitExecuteError } from './dcl.ts';

/** 一条文案模板：`[中文, English]`。 */
export type LimitErrorCopy = readonly [string, string];

/** 占位符参数表（数值请由链层先格式化成字符串）。 */
export type LimitErrorParams = Record<string, unknown>;

/** 语言选择函数（缺省回退中文，与旧层 `t(zh, en)` 一致）。 */
export type LimitErrorTranslate = (zh: string, en: string) => string;

/** 带稳定 code 与占位符参数的限价单错误（对外承诺的错误形状）。 */
export interface LimitErrorWithCode extends Error {
  code: string;
  params: LimitErrorParams;
}

/**
 * code -> [zh, en]。占位符写 `{name}`，由 formatLimitError 用参数替换。
 * 数值格式化（toFixed 等）留在产生数据的链层，本层只做文案模板。
 */
export const LIMIT_ERROR_CATALOG: Readonly<Record<string, LimitErrorCopy>> = Object.freeze({
  INVALID_TARGET_PRICE: ['请输入有效的目标兑换价格', 'Enter a valid target price'],
  TOKEN_POOL_MISMATCH: ['代币与所选 DCL 池不匹配', 'Token does not match selected DCL pool'],
  COUNTER_TOKEN_POOL_MISMATCH: ['买入代币与所选 DCL 池不匹配', 'Counter token does not match DCL pool'],
  WALLET_REQUIRED: ['钱包对象不可用', 'Wallet is required'],
  WRAP_AMOUNT_INVALID: ['封装数量必须大于 0', 'Wrap amount must be positive'],
  NEAR_WRAP_INSUFFICIENT: [
    'NEAR 余额不足以封装 (需保留 {reserve} NEAR 作 Gas，当前可用: {available})',
    'Insufficient NEAR to wrap (reserve {reserve} NEAR for gas, available: {available})'
  ],
  INVALID_LIMIT_PARAMS: ['限价单参数无效', 'Invalid limit order parameters'],
  NO_LIMIT_POOL: ['该币对暂未开通限价池', 'No limit order pool for this pair'],
  SELL_BALANCE_INSUFFICIENT: [
    '{symbol} 余额不足 (当前可用: {available})',
    'Insufficient {symbol} balance (available: {available})'
  ],
  MISSING_NEAR_CREDENTIALS: ['缺少 NEAR 签名凭据', 'Missing NEAR signing credentials'],
  NEAR_BALANCE_INSUFFICIENT: [
    'NEAR 余额不足 (需 {required} NEAR 作{usageZh}，当前: {available})',
    'Insufficient NEAR (need {required} NEAR for {usageEn}, available: {available})'
  ],
  PARTIAL_LEG_FAILED: [
    '第 1 档已上链 ({txHash}...)，第 {leg} 档失败: {error}',
    'Leg 1 placed ({txHash}...), leg {leg} failed: {error}'
  ],
  NEAR_GAS_INSUFFICIENT: ['NEAR Gas 余额不足', 'Insufficient NEAR for gas'],
  SOL_DISTINCT_TOKENS: ['请选择不同的 Solana 代币', 'Select distinct Solana tokens'],
  LIMIT_AMOUNT_INVALID: ['限价单数量必须大于 0', 'Limit order amounts must be positive'],
  SOL_BELOW_MIN_USD: ['低于 Solana 限价单最低限额 (${minUsd})', 'Below Solana limit order minimum (${minUsd})'],
  SOL_ADDRESS_UNAVAILABLE: ['Solana 地址不可用', 'Solana address unavailable'],
  SOL_NATIVE_INSUFFICIENT: [
    'SOL 余额不足 (需保留 {reserve} SOL 作可退租金与 Gas，当前可用: {available})',
    'Insufficient SOL (need {reserve} SOL for refundable rent + gas, available: {available})'
  ],
  SOL_RENT_INSUFFICIENT: [
    'SOL 余额不足 (需 {reserve} SOL 作可退账户租金与 Gas，当前: {available})',
    'Insufficient SOL (need {reserve} SOL for refundable rent + gas, available: {available})'
  ],
  SOL_UPSTREAM_UNAVAILABLE: ['Solana 限价单上游接口已升级，暂不可用', 'Solana limit order upstream API unavailable'],
  CANCEL_PARAMS_INVALID: ['撤单参数无效', 'Invalid cancel parameters'],
  SOL_GAS_INSUFFICIENT: ['SOL Gas 余额不足', 'Insufficient SOL for gas'],
  SOL_CONFIRM_TIMEOUT: ['Solana 限价单交易确认超时 (tx: {tx})', 'Solana limit order confirmation timed out (tx: {tx})'],
  SOL_TX_FAILED: ['Solana 限价单链上执行失败 (tx: {tx})', 'Solana limit order transaction failed (tx: {tx})'],
  SOL_TX_UNCONFIRMED: ['Solana 限价单交易未确认 (tx: {tx})', 'Solana limit order transaction unconfirmed (tx: {tx})'],
  EVM_CHAIN_UNSUPPORTED: ['该链暂不支持限价单: {chain}', 'Limit orders not supported on {chain}'],
  EVM_NATIVE_APPROVE: [
    '原生 {native} 无法直接挂单，请先封装为 {wrapped}',
    'Native {native} cannot be used directly; wrap to {wrapped} first'
  ],
  EVM_OWNER_UNAVAILABLE: ['EVM 地址或 NEAR MPC 凭据不可用', 'EVM address or NEAR MPC credentials unavailable'],
  EVM_WRAP_UNSUPPORTED: ['该链暂不支持封装: {chain}', 'Wrapping unsupported on {chain}'],
  EVM_ALLOWANCE_QUERY_FAILED: ['授权额度查询失败', 'Failed to query allowance'],
  COW_UNSUPPORTED: ['该网络暂不支持 CoW 限价单 ({chain})', 'CoW limit orders unavailable on {chain}'],
  COW_NATIVE_SELL: [
    'CoW 限价单不支持原生 {native} 卖出，请先封装或选用 {wrapped}',
    'Native {native} cannot be sold directly in CoW limit orders; use {wrapped}'
  ],
  COW_DISTINCT_BUY: ['请选择不同的买入代币', 'Select a distinct buy token'],
  COW_BELOW_MIN_USD: ['低于 {name} 最低挂单额 (${minUsd})', 'Below {name} minimum order size (${minUsd})'],
  COW_APPROVAL_REQUIRED: ['请先授权 {symbol} 后再提交限价单', 'Approve {symbol} before placing limit order'],
  COW_SERVICE_BUSY: [
    '{chainLabel} 限价单服务当前繁忙或暂不可用，请稍后重试',
    '{chainLabel} limit order service is currently busy or unavailable. Please try again later.'
  ],
  COW_RATE_LIMITED: ['限价单服务请求过于频繁，请稍后重试', 'Limit order service is busy. Please try again shortly.'],
  COW_SUBMIT_FAILED: ['限价单提交失败，请稍后重试', 'Limit order submission failed. Please try again.'],
  COW_CANCEL_FAILED: ['撤单失败，请稍后重试', 'Cancel failed. Please try again.'],
  EVM_NETWORK_UNSUPPORTED: ['不支持的网络: {chain}', 'Unsupported network: {chain}'],
  COW_INVALID_ORDER_UID: ['无效订单 UID', 'Invalid order UID']
});

const PLACEHOLDER_RE = /\{([A-Za-z0-9_]+)\}/g;

function fill(template: string, params: LimitErrorParams): string {
  return String(template).replace(PLACEHOLDER_RE, (match: string, name: string) => (
    params && params[name] !== undefined && params[name] !== null ? String(params[name]) : match
  ));
}

/**
 * 渲染限价单文案。
 * @param code LIMIT_ERROR_CATALOG 的键
 * @param params 占位符参数（数值请由链层先格式化）
 * @param translate 语言选择函数
 */
export function formatLimitError(
  code: string,
  params: LimitErrorParams = {},
  translate: LimitErrorTranslate = (zh) => zh
): string {
  const entry = LIMIT_ERROR_CATALOG[code];
  if (!entry) throw new LimitExecuteError('LIMIT_ERROR_UNKNOWN', `Unknown limit error code: ${code}`, { code });
  const zh = fill(entry[0], params);
  const en = fill(entry[1], params);
  return typeof translate === 'function' ? translate(zh, en) : zh;
}

/** createLimitError 的可选参数（注入语言选择函数）。 */
export interface CreateLimitErrorOptions {
  translate?: LimitErrorTranslate;
}

/**
 * 构造带稳定 code 的 Error（message 与旧层 t(zh, en) 完全一致）。
 */
export function createLimitError(
  code: string,
  params: LimitErrorParams = {},
  { translate }: CreateLimitErrorOptions = {}
): LimitErrorWithCode {
  const err = new Error(formatLimitError(code, params, translate)) as LimitErrorWithCode;
  err.code = code;
  err.params = params || {};
  return err;
}
