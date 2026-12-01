// Domain 层 · Send 跨链报价的缓存与请求计划（纯函数；网络调用留在旧层）。
// 依赖规则：不 import UI / Chains / Infra；精度换算与退款地址由调用方注入。

export const SEND_CROSS_QUOTE_TTL_MS = 15_000;
export const SEND_CROSS_QUOTE_DEBOUNCE_MS = 350;
export const SEND_CROSS_QUOTE_SLIPPAGE_BPS = 100;
export const SEND_CROSS_APP_FEE_BPS_FALLBACK = 25;

export function buildSendCrossQuoteKey({ walletId = '', originAssetId = '', destinationAssetId = '', amountRaw = '', recipient = '' } = {}) {
  return [walletId, originAssetId, destinationAssetId, amountRaw, recipient]
    .map((p) => String(p === undefined || p === null ? '' : p))
    .join('|');
}

export function isSendCrossQuoteFresh({ cached = null, key = '', now = Date.now(), ttlMs = SEND_CROSS_QUOTE_TTL_MS } = {}) {
  if (!cached || !key || cached.key !== key || !cached.quote) return false;
  return (Number(now) - Number(cached.ts || 0)) < Number(ttlMs);
}

export function resolveSendCrossAppFeeBps(appFeeConfig = null) {
  const raw = appFeeConfig && Number(appFeeConfig.SEND_CROSS_CHAIN_BPS);
  return Number.isFinite(raw) && raw >= 0 ? raw : SEND_CROSS_APP_FEE_BPS_FALLBACK;
}

/**
 * 组装 1Click 报价请求（dry / 真实各一次，参数完全相同，只有 dry 不同）。
 * 金额为 0 或精度换算失败时返回 null —— 调用方必须跳过请求，绝不发空金额。
 */
export function planSendCrossQuoteRequest({
  walletId = '',
  asset = null,
  destAsset = null,
  rawAmountStr = '',
  recipient = '',
  refundTo = '',
  decimals = 8,
  appFeeBps = SEND_CROSS_APP_FEE_BPS_FALLBACK,
  dry = true,
  intents = null,
  resolveOneClickId = null
} = {}) {
  if (!asset || !destAsset || !recipient) return null;
  const originAssetId = typeof resolveOneClickId === 'function'
    ? (resolveOneClickId(asset, asset.blockchain) || asset.assetId)
    : asset.assetId;
  if (!originAssetId || !destAsset.assetId) return null;
  const toBaseUnits = intents && typeof intents.toBaseUnits === 'function' ? intents.toBaseUnits : null;
  const amountRaw = toBaseUnits
    ? toBaseUnits(String(rawAmountStr || ''), decimals)
    : String(rawAmountStr || '');
  if (!amountRaw || String(amountRaw) === '0') return null;
  const request = {
    originAsset: originAssetId,
    destinationAsset: destAsset.assetId,
    amountRaw: String(amountRaw),
    slippageBps: SEND_CROSS_QUOTE_SLIPPAGE_BPS,
    recipient,
    refundTo: refundTo || '',
    depositType: 'ORIGIN_CHAIN',
    recipientType: 'DESTINATION_CHAIN',
    appFeeBps,
    dry: Boolean(dry)
  };
  return {
    key: buildSendCrossQuoteKey({
      walletId: String(walletId || ''),
      originAssetId,
      destinationAssetId: destAsset.assetId,
      amountRaw: String(amountRaw),
      recipient
    }),
    originAssetId,
    amountRaw: String(amountRaw),
    request
  };
}
