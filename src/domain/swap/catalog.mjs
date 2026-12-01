// Domain 层 · Swap 币种目录与链兼容判定（纯函数）。
// 依赖规则：不得依赖 UI / Chains / Infra；EVM 链清单由参数注入（默认取执行层同一份常量，禁止第二份清单）。
// 目录只做去重与顺序保持，不伪造价格：price 缺失时原样保留 null，由 UI 显示 `--`。

import { SWAP_EVM_CHAIN_KEYS, SOL_NATIVE_MINT } from './execution.mjs';

const EVM_NATIVE_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ARC_NATIVE_USDC = '0x3600000000000000000000000000000000000000';

/** 目录里的 PRL（NEAR NEP-141）记录：价格由调用方注入真实行情，缺失保持 null。 */
export function createPrlCatalogToken(price = null) {
  return {
    symbol: 'PRL',
    name: 'Pearl Network (NEAR NEP-141)',
    blockchain: 'near',
    assetId: '1cs_v1:near:nep141:prl.omft.near',
    contractAddress: 'prl.omft.near',
    decimals: 8,
    networkName: 'NEAR Protocol (NEP-141)',
    price
  };
}

function catalogChainKey(token) {
  const bc = String(token.blockchain || '').toLowerCase();
  const sym = String(token.symbol || '').toUpperCase();
  const contract = String(token.contractAddress || '').trim().toLowerCase();
  return contract ? `${bc}_${sym}_${contract}` : `${bc}_${sym}_native`;
}

/**
 * 可换币种目录：核心跨链币 → PRL → 各链 DEX 币 → 动态 SOL 币 → 1Click 实时目录。
 * 去重键：assetId（小写）+ 链/符号/合约；先到先得，保持调用方给出的优先级。
 */
export function buildSwapTokenCatalog({
  coreTokens = [],
  dexTokens = [],
  dynamicTokens = [],
  liveTokens = [],
  prlToken = null
} = {}) {
  const list = [];
  const seenIds = new Set();
  const seenChainContract = new Set();
  const addToken = (raw) => {
    if (!raw || !raw.assetId) return;
    const idKey = String(raw.assetId).toLowerCase();
    if (seenIds.has(idKey)) return;
    const chainKey = catalogChainKey(raw);
    if (seenChainContract.has(chainKey)) return;
    seenIds.add(idKey);
    seenChainContract.add(chainKey);
    list.push(raw);
  };
  for (const item of coreTokens || []) addToken(item);
  addToken(prlToken);
  for (const item of dexTokens || []) addToken(item);
  for (const item of dynamicTokens || []) addToken(item);
  for (const item of liveTokens || []) addToken(item);
  return list;
}

/** 按 assetId 查找目录币种；找不到时回落到指定下标的默认币种（无则 null）。 */
export function findSwapCatalogToken(catalog, assetId, fallbackIdx = 0) {
  const list = Array.isArray(catalog) ? catalog : [];
  const target = String(assetId === undefined || assetId === null ? '' : assetId).toLowerCase();
  const found = list.find((x) => String(x.assetId).toLowerCase() === target);
  return found || list[fallbackIdx] || null;
}

/** 同链且有合约地址才走链上 DEX（原生币/跨链不走）。 */
export function isSameChainContractSwap(fromToken, toToken, evmChainKeys = SWAP_EVM_CHAIN_KEYS) {
  if (!fromToken || !toToken) return false;
  const fromBc = String(fromToken.blockchain || '').toLowerCase();
  const toBc = String(toToken.blockchain || '').toLowerCase();
  if (fromBc !== toBc) return false;
  if (fromBc === 'near' || fromBc === 'sol' || (evmChainKeys || []).includes(fromBc)) {
    return Boolean(fromToken.contractAddress && toToken.contractAddress);
  }
  return false;
}

/** 原生币判定：无合约地址 / 链原生 / 包装原生 / 各链原生哨兵地址。 */
export function isSwapTokenNative(tok) {
  if (!tok) return false;
  const c = String(tok.contractAddress || '').toLowerCase();
  const sym = String(tok.symbol || '').toUpperCase();
  return !tok.contractAddress ||
    tok.blockchain === 'prl' ||
    tok.blockchain === 'btc' ||
    tok.contractAddress === SOL_NATIVE_MINT ||
    c === EVM_NATIVE_SENTINEL ||
    (c === 'wrap.near' && sym === 'NEAR') ||
    (tok.blockchain === 'arc' && c === ARC_NATIVE_USDC);
}

/** PRL 相关路由需要 NEAR Hub 中转，单独判定。 */
export function isPrlSwapToken(tok) {
  return Boolean(tok && String(tok.symbol || '').toUpperCase() === 'PRL');
}

/** 是否支持从该链发起闪兑（NEAR/PRL/SOL/BTC 原生支持，其余必须是已注册 EVM 链）。 */
export function isSwapOriginSupported(token, evmChainKeys = SWAP_EVM_CHAIN_KEYS) {
  if (!token) return false;
  const bc = String(token.blockchain || '').toLowerCase();
  if (bc === 'near' || bc === 'prl' || bc === 'sol' || bc === 'btc') return true;
  return (evmChainKeys || []).includes(bc);
}
