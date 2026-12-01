// Domain 层 · Send 资产/余额/Gas 计划（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；ERC20 余额查询由调用方注入。

const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
const EVM_NATIVE_PLACEHOLDER = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ARC_NATIVE_USDC = '0x3600000000000000000000000000000000000000';

export const SEND_LIVE_GAS_TTL_MS = 15_000;

function lower(value) {
  return String(value || '').toLowerCase();
}

export function isNativeSendAsset(asset) {
  if (!asset) return false;
  if (asset.kind === 'native' || asset.isNative === true) return true;
  const contract = String(asset.contractAddress || '');
  const blockchain = lower(asset.blockchain);
  return !contract ||
    blockchain === 'prl' ||
    blockchain === 'btc' ||
    contract === WRAPPED_SOL ||
    lower(contract) === EVM_NATIVE_PLACEHOLDER ||
    contract === 'wrap.near' ||
    (blockchain === 'arc' && lower(contract) === ARC_NATIVE_USDC);
}

/** Arc native USDC 的 Gas 单位是 18 位，但代币本身 6 位；沿用旧行为。 */
export function resolveSendDecimals(asset, fallback = 8) {
  if (asset && isNativeSendAsset(asset) && lower(asset.blockchain) === 'arc') return 18;
  return asset && asset.decimals !== undefined && asset.decimals !== null ? asset.decimals : fallback;
}

/**
 * 按资产类型取钱包可用余额。
 * getErc20Balance(wallet, blockchain, contractAddress) 由调用方注入（旧 state 方法）。
 */
export function resolveWalletNativeBalanceForToken(
  wallet,
  blockchain,
  symbol,
  contractAddress = null,
  getErc20Balance = null
) {
  if (!wallet) return null;
  const bc = lower(blockchain);
  const sym = String(symbol || '').toUpperCase();
  const contract = contractAddress === undefined || contractAddress === null ? '' : String(contractAddress);
  const native = wallet.nativeBalances || {};
  const isNativeContract = !contract ||
    contract === WRAPPED_SOL ||
    lower(contract) === EVM_NATIVE_PLACEHOLDER ||
    contract === 'wrap.near' ||
    (bc === 'arc' && lower(contract) === ARC_NATIVE_USDC);

  if (bc === 'near' && contract === 'wrap.near' && sym !== 'NEAR') {
    const wrapped = wallet.nearNep141Balances && wallet.nearNep141Balances[contract];
    return wrapped && typeof wrapped.formatted === 'number' && Number.isFinite(wrapped.formatted) ? wrapped.formatted : null;
  }
  if (bc === 'near' && sym === 'NEAR' && isNativeContract) return native.near;
  if (bc === 'near' && contract && (!isNativeContract || contract === 'wrap.near')) {
    const nep = wallet.nearNep141Balances && wallet.nearNep141Balances[contract];
    return nep && typeof nep.formatted === 'number' && Number.isFinite(nep.formatted) ? nep.formatted : null;
  }
  if (bc === 'sol' && (sym === 'SOL' || isNativeContract)) return native.sol;
  if (bc === 'prl' && sym === 'PRL') return native.prl;
  if (bc === 'btc' && sym === 'BTC') return native.btc;
  if (isNativeContract && ['eth', 'base', 'arb', 'op', 'pol', 'bsc', 'hype', 'hood', 'avax', 'arc'].includes(bc)) {
    return native[bc];
  }
  if (bc === 'sol' && contract && wallet.splBalances) {
    const value = wallet.splBalances[contract];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  if (contract && ['eth', 'base', 'arb', 'op', 'pol', 'bsc', 'hype', 'hood', 'avax', 'arc'].includes(bc) && typeof getErc20Balance === 'function') {
    return getErc20Balance(wallet, bc, contract);
  }
  return null;
}

/** Max 扫单标记记录（纯数据，供旧层写回 state.send）。 */
export function buildSendMaxSweepRecord({ asset = null, amountStr = '', active = true } = {}) {
  const text = String(amountStr === undefined || amountStr === null ? '' : amountStr).trim();
  const on = Boolean(active && asset && text && text !== '0');
  return {
    _isMaxSweep: on,
    _maxSweepKey: on ? String(asset.key || '') : '',
    _maxSweepAmount: on ? text : ''
  };
}

/** Max sweep 只在“同一资产 + 同一金额”时保持，避免切换币种后残留。 */
export function isSendMaxSweepActive(sendState, asset, amountStr) {
  if (!sendState || !sendState._isMaxSweep || !asset) return false;
  return String(sendState._maxSweepKey || '') === String(asset.key || '') &&
    String(sendState._maxSweepAmount || '').trim() === String(amountStr || '').trim();
}

/**
 * 解析 Send 的 Gas 计划：优先使用 TTL 内的 live gas，再回落链默认 buffer。
 * walletKey/liveGasCache 由调用方传入，保持函数纯。
 */
export function resolveSendGasPlan({
  asset,
  walletKey = 'none',
  liveGasCache = null,
  buffers = {},
  now = Date.now(),
  ttlMs = SEND_LIVE_GAS_TTL_MS
} = {}) {
  if (!asset || !isNativeSendAsset(asset)) {
    return { isNative: false, gasBuffer: null, exactFeeBaseUnits: null, liveGas: null };
  }
  const chain = lower(asset.blockchain);
  const cacheKey = `${walletKey || 'none'}:${chain}:transfer`;
  const cached = liveGasCache;
  const isFresh = Boolean(
    cached &&
    cached.key === cacheKey &&
    (Number(now) - Number(cached.ts || 0)) < Number(ttlMs) &&
    cached.data
  );
  const liveGas = isFresh ? cached.data : null;

  let gasBuffer = null;
  let exactFeeBaseUnits = null;
  if (liveGas && Number.isFinite(Number(liveGas.gasReserve)) && Number(liveGas.gasReserve) >= 0) {
    gasBuffer = Number(liveGas.gasReserve);
    exactFeeBaseUnits = liveGas.exactFeeBaseUnits || null;
  } else if (chain === 'sol') {
    gasBuffer = 0.000005;
    exactFeeBaseUnits = '5000';
  } else {
    gasBuffer = Number(buffers[chain] || 0);
  }
  return { isNative: true, gasBuffer, exactFeeBaseUnits, liveGas };
}

/** 源链条目选择：显式 assetId → 显式链 → 有余额的第一条 → 第一条。 */
export function selectSendSourceEntry(entries, { symbolKey = '', preferredAssetId = '', preferredChainKey = '' } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const sym = String(symbolKey || '').toUpperCase();
  const matching = list.filter((e) => String(e.symbolKey || '').toUpperCase() === sym);
  const assetId = String(preferredAssetId || '').toLowerCase();
  const chainKey = String(preferredChainKey || '').toLowerCase();
  let chosen = assetId ? matching.find((e) => String(e.assetId || '').toLowerCase() === assetId) : null;
  if (!chosen && chainKey) chosen = matching.find((e) => String(e.blockchain || '').toLowerCase() === chainKey);
  if (!chosen) chosen = matching.find((e) => typeof e.balance === 'number' && e.balance > 0) || matching[0] || null;
  return { matching, chosen: chosen || null };
}

/** 资产下拉币种顺序：默认可见币种在前，其余按出现顺序去重。 */
export function buildSendSymbolOptions(entries, { defaultVisibleSymbols = [] } = {}) {
  const list = Array.isArray(entries) ? entries : [];
  const seen = new Set();
  const out = [];
  for (const sym of Array.isArray(defaultVisibleSymbols) ? defaultVisibleSymbols : []) {
    if (list.some((e) => e.symbolKey === sym)) { seen.add(sym); out.push(sym); }
  }
  for (const e of list) {
    if (!seen.has(e.symbolKey)) { seen.add(e.symbolKey); out.push(e.symbolKey); }
  }
  return out;
}
