// Infra 层 · EVM/NEAR 桥接目录（原 src/parts/near-intents/060-bridges.part.js 的端点、资产映射与参数归一唯一实现）。
// 只放纯数据 + 纯函数：不发请求、不做国际化、不碰 UI。
// 端点与资产映射由 Relay / LI.FI / 1Click 的公开接口约定决定，链上 id 与合约地址写死在这里，旧分片只引用不复制。

/** Relay 报价端点（POST）。 */
export const RELAY_API_URL = 'https://api.relay.link/quote';
/** LI.FI 报价端点（GET，路径拼接 /quote）。 */
export const LIFI_API_URL = 'https://li.quest/v1';
/** Arc 上的 USDC（桥接目标币）。 */
export const ARC_USDC_CONTRACT = '0x3600000000000000000000000000000000000000';
/** Base USDC 在 1Click / Intents 侧的资产 ID。 */
export const BASE_USDC_1CLICK_ID = 'nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near';
/** Base USDC 的 EVM 合约地址。 */
export const BASE_USDC_EVM = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

/** Arc 桥（Relay/LI.FI）支持的 EVM 链 → chainId。旧分片 080 直接按链查表取 id。 */
export const ARC_BRIDGE_EVM_CHAINS = Object.freeze({
  eth: 1,
  base: 8453,
  arb: 42161,
  bsc: 56,
  arc: 5042
});

/** 可用桥列表：provider id → 端点与请求方式。旧分片的报价函数按 id 取端点，不再各自写字面量。 */
export const BRIDGE_PROVIDERS = Object.freeze({
  relay: Object.freeze({ id: 'relay', label: 'Relay', quoteUrl: RELAY_API_URL, method: 'POST' }),
  lifi: Object.freeze({ id: 'lifi', label: 'LI.FI', quoteUrl: LIFI_API_URL, method: 'GET' })
});

/** 同一资产在“EVM 域 ↔ 1Click/Intents 域”的映射表（桥接两端币种必须成对出现）。 */
export const BRIDGE_ASSETS = Object.freeze({
  'base:usdc': Object.freeze({ chain: 'base', symbol: 'USDC', evm: BASE_USDC_EVM, intents: BASE_USDC_1CLICK_ID, decimals: 6 }),
  'arc:usdc': Object.freeze({ chain: 'arc', symbol: 'USDC', evm: ARC_USDC_CONTRACT, intents: null, decimals: 6 })
});

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** EVM 地址是否有效（桥接两端只接受 0x 20 字节地址）。 */
export function isValidBridgeEvmAddress(value) {
  return EVM_ADDRESS_RE.test(String(value || ''));
}

/** 可用桥 provider id 列表（供旧分片按顺序尝试）。 */
export function listBridgeProviders() {
  return Object.keys(BRIDGE_PROVIDERS);
}

/**
 * 桥接两端地址归一：优先用自己的地址，缺失的一端回落到另一端。
 * 两端都无效时返回 `{ ok: false, reason: 'INVALID_ADDRESS' }`，文案由调用方决定。
 */
export function normalizeBridgeAddresses({ user, recipient } = {}) {
  const validUser = isValidBridgeEvmAddress(user) ? String(user) : '';
  const validRecipient = isValidBridgeEvmAddress(recipient) ? String(recipient) : validUser;
  const from = validUser || validRecipient;
  const to = validRecipient || validUser;
  if (!from) return { ok: false, reason: 'INVALID_ADDRESS', from: null, to: null };
  return { ok: true, from, to };
}

/**
 * Relay 报价请求体归一（EXACT_INPUT；slippageTolerance 只在合法正数时带上）。
 * 地址无效时返回 `{ ok: false, reason: 'INVALID_ADDRESS' }`。
 */
export function buildRelayQuoteRequest({
  user,
  recipient,
  originChainId,
  destinationChainId,
  originCurrency,
  destinationCurrency,
  amount,
  slippageBps = 100
} = {}) {
  const addresses = normalizeBridgeAddresses({ user, recipient });
  if (!addresses.ok) return { ok: false, reason: addresses.reason, provider: BRIDGE_PROVIDERS.relay };
  const body = {
    user: addresses.from,
    recipient: addresses.to,
    originChainId: Number(originChainId),
    destinationChainId: Number(destinationChainId),
    originCurrency,
    destinationCurrency,
    amount: String(amount),
    tradeType: 'EXACT_INPUT'
  };
  if (Number.isFinite(Number(slippageBps)) && Number(slippageBps) > 0) {
    body.slippageTolerance = String(Math.round(Number(slippageBps)));
  }
  return { ok: true, provider: BRIDGE_PROVIDERS.relay, url: BRIDGE_PROVIDERS.relay.quoteUrl, body };
}

/** LI.FI 报价 URL 归一（slippage 用 4 位小数比例）。地址无效时返回 `{ ok: false, reason: 'INVALID_ADDRESS' }`。 */
export function buildLifiQuoteRequest({
  fromChain,
  toChain,
  fromToken,
  toToken,
  fromAmount,
  fromAddress,
  toAddress,
  slippageBps = 100
} = {}) {
  const addresses = normalizeBridgeAddresses({ user: fromAddress, recipient: toAddress });
  if (!addresses.ok) return { ok: false, reason: addresses.reason, provider: BRIDGE_PROVIDERS.lifi };
  const slip = ((Number(slippageBps) || 100) / 10000).toFixed(4);
  const url = `${BRIDGE_PROVIDERS.lifi.quoteUrl}/quote?fromChain=${encodeURIComponent(fromChain)}`
    + `&toChain=${encodeURIComponent(toChain)}`
    + `&fromToken=${encodeURIComponent(fromToken)}`
    + `&toToken=${encodeURIComponent(toToken)}`
    + `&fromAmount=${encodeURIComponent(fromAmount)}`
    + `&fromAddress=${encodeURIComponent(addresses.from)}`
    + `&toAddress=${encodeURIComponent(addresses.to)}`
    + `&slippage=${slip}`;
  return { ok: true, provider: BRIDGE_PROVIDERS.lifi, url };
}

function httpFailure(provider, resp, label) {
  const data = (resp && resp.data) || {};
  return { ok: false, error: data.message || `${label} HTTP ${(resp && resp.status) || 'ERR'}` };
}

/** Relay 报价响应归一：输出金额必须是正整数最小单位，否则按 HTTP 失败处理。 */
export function parseRelayQuoteResponse(resp) {
  const data = (resp && resp.data) || {};
  const details = data.details || {};
  const outObj = details.currencyOut;
  const inObj = details.currencyIn;
  const outAmount = outObj && outObj.amount !== undefined && outObj.amount !== null ? String(outObj.amount) : '';
  if (!resp || !resp.ok || !outObj || !/^\d+$/.test(outAmount) || BigInt(outAmount) <= 0n) {
    return httpFailure(BRIDGE_PROVIDERS.relay, resp, 'Relay');
  }
  return {
    ok: true,
    provider: 'Relay',
    amountOut: outAmount,
    amountOutFormatted: outObj.amountFormatted ? String(outObj.amountFormatted) : null,
    amountInUsd: inObj && inObj.amountUsd ? String(inObj.amountUsd) : null,
    amountOutUsd: outObj.amountUsd ? String(outObj.amountUsd) : null,
    steps: Array.isArray(data.steps) ? data.steps : [],
    details: data.details
  };
}

/** LI.FI 报价响应归一：estimate.toAmount 必须是正整数最小单位，否则按 HTTP 失败处理。 */
export function parseLifiQuoteResponse(resp) {
  const data = (resp && resp.data) || {};
  const est = data.estimate;
  const toAmount = est && est.toAmount !== undefined && est.toAmount !== null ? String(est.toAmount) : '';
  if (!resp || !resp.ok || !est || !/^\d+$/.test(toAmount) || BigInt(toAmount) <= 0n) {
    return httpFailure(BRIDGE_PROVIDERS.lifi, resp, 'LI.FI');
  }
  return {
    ok: true,
    provider: 'LI.FI',
    amountOut: toAmount,
    amountInUsd: est.fromAmountUSD ? String(est.fromAmountUSD) : null,
    amountOutUsd: est.toAmountUSD ? String(est.toAmountUSD) : null,
    transactionRequest: data.transactionRequest || null,
    estimate: est
  };
}
