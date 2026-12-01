// Infra 层 · 代币多维索引（assetId / 链+assetId / 链+合约 / 符号）与静态目录价格回填。
// 唯一实现：原 src/parts/token-registry/040-dex-tokens-indexes.part.js 的索引与访问器部分。
import { getChainMeta } from './token-chains.mjs';
import { sanitizeImageUrl } from './token-icon-utils.mjs';
import { TOKEN_ICON_MAP } from './token-icon-map.mjs';
import { UNIFIED_CORE_TOKENS } from './token-catalog-core.mjs';
import { DEX_CHAIN_TOKENS } from './token-catalog-dex.mjs';

let _liveDefuseTokens = [];
const _byAssetId = new Map();
const _byChainAssetId = new Map();
const _byChainContract = new Map();
const _bySymbol = new Map();

function _indexToken(tok) {
  if (!tok || !tok.assetId) return;
  const chain = getChainMeta(tok.blockchain || '').key;
  const aid = String(tok.assetId).trim().toLowerCase();
  const contract = tok.contractAddress ? String(tok.contractAddress).trim().toLowerCase() : '';
  const sym = tok.symbol ? String(tok.symbol).trim().toLowerCase() : '';
  if (!_byAssetId.has(aid)) _byAssetId.set(aid, tok);
  if (chain) {
    const caKey = `${chain}|${aid}`;
    if (!_byChainAssetId.has(caKey)) _byChainAssetId.set(caKey, tok);
    if (contract) {
      const ccKey = `${chain}|${contract}`;
      if (!_byChainContract.has(ccKey)) _byChainContract.set(ccKey, tok);
    }
  }
  if (sym && !_bySymbol.has(sym)) _bySymbol.set(sym, tok);
}

export function rebuildTokenIndexes() {
  _byAssetId.clear();
  _byChainAssetId.clear();
  _byChainContract.clear();
  _bySymbol.clear();
  for (const t of _liveDefuseTokens) _indexToken(t);
  for (const t of UNIFIED_CORE_TOKENS) _indexToken(t);
  for (const list of Object.values(DEX_CHAIN_TOKENS)) {
    if (Array.isArray(list)) {
      for (const t of list) _indexToken(t);
    }
  }
}

const _CANON_PRICE_SYM_MAP = {
  WNEAR: 'NEAR',
  WETH: 'ETH',
  WBTC: 'BTC',
  BTCB: 'BTC',
  CBBTC: 'BTC',
  CIRBTC: 'BTC',
  WSOL: 'SOL',
  WBNB: 'BNB',
  WHYPE: 'HYPE',
  USDBC: 'USDC',
  WUSDC: 'USDC',
  WMATIC: 'POL',
  MATIC: 'POL',
  WAVAX: 'AVAX'
};

export function syncPricesToStaticCatalogs(liveList) {
  if (!Array.isArray(liveList) || liveList.length === 0) return;
  const byAsset = new Map();
  const byChainContract = new Map();
  const byExactSym = new Map();
  const byCanonSym = new Map();

  for (const item of liveList) {
    if (!item || typeof item !== 'object') continue;
    const aid = String(item.assetId || '').trim().toLowerCase();
    const chainKey = getChainMeta(item.blockchain || '').key;
    const contract = String(item.contractAddress || '').trim().toLowerCase();
    const sym = String(item.symbol || '').trim().toUpperCase().replace(/^\$/, '');
    const hasPrice = typeof item.price === 'number' && Number.isFinite(item.price) && item.price > 0;
    if (aid && !byAsset.has(aid)) byAsset.set(aid, item);
    if (chainKey && contract && !byChainContract.has(`${chainKey}|${contract}`)) {
      byChainContract.set(`${chainKey}|${contract}`, item);
    }
    if (hasPrice && sym) {
      if (!byExactSym.has(sym)) byExactSym.set(sym, item);
      const canon = _CANON_PRICE_SYM_MAP[sym] || sym;
      if (!byCanonSym.has(canon)) byCanonSym.set(canon, item);
    }
  }

  const applyToToken = (tok) => {
    if (!tok || typeof tok !== 'object') return;
    const aid = String(tok.assetId || '').trim().toLowerCase();
    const chainKey = getChainMeta(tok.blockchain || '').key;
    const contract = String(tok.contractAddress || '').trim().toLowerCase();
    const sym = String(tok.symbol || '').trim().toUpperCase().replace(/^\$/, '');
    const canon = _CANON_PRICE_SYM_MAP[sym] || sym;
    const exactMatch = (aid && byAsset.get(aid))
      || (chainKey && contract && byChainContract.get(`${chainKey}|${contract}`))
      || null;
    const symMatch = (sym && byExactSym.get(sym)) || (canon && byCanonSym.get(canon)) || null;
    const match = (exactMatch && typeof exactMatch.price === 'number' && exactMatch.price > 0)
      ? exactMatch
      : (symMatch || exactMatch);
    if (!match) return;
    if (typeof match.price === 'number' && Number.isFinite(match.price) && match.price > 0) {
      tok.price = match.price;
      if (match.priceUpdatedAt) tok.priceUpdatedAt = match.priceUpdatedAt;
    }
    if (!tok.logoURI && match.logoURI) {
      const safeLogo = sanitizeImageUrl(match.logoURI);
      const isMappedRemote = Boolean(sym && TOKEN_ICON_MAP[sym] && /^https?:\/\//i.test(TOKEN_ICON_MAP[sym]));
      const isGeneratedSvg = Boolean(
        safeLogo &&
        safeLogo.startsWith('data:image/svg+xml') &&
        (isMappedRemote || safeLogo.includes('dmlld0JveD0iMCAwIDMyIDMyIg') || safeLogo.includes('viewBox="0 0 32 32"'))
      );
      if (safeLogo && !isGeneratedSvg) tok.logoURI = safeLogo;
    }
  };

  for (const t of UNIFIED_CORE_TOKENS) applyToToken(t);
  for (const list of Object.values(DEX_CHAIN_TOKENS)) {
    if (Array.isArray(list)) {
      for (const t of list) applyToToken(t);
    }
  }
}

export function setLiveDefuseTokens(list) {
  _liveDefuseTokens = Array.isArray(list) ? list.filter(t => t && t.assetId) : [];
  syncPricesToStaticCatalogs(_liveDefuseTokens);
  rebuildTokenIndexes();
}

export function getAllCoreTokens() {
  return UNIFIED_CORE_TOKENS.map(t => ({ ...t }));
}

export function getDexTokensForChain(chainKey = 'sol') {
  const meta = getChainMeta(chainKey);
  const list = DEX_CHAIN_TOKENS[meta.key] || DEX_CHAIN_TOKENS[String(chainKey || '').toLowerCase()] || [];
  return list.map(t => ({ ...t }));
}

export function findTokenByAssetId(assetId, blockchainOrExtraTokens = [], maybeExtraTokens = []) {
  const id = String(assetId || '').trim();
  if (!id) return null;
  if (!_byAssetId.size) rebuildTokenIndexes();
  const blockchain = typeof blockchainOrExtraTokens === 'string'
    ? getChainMeta(blockchainOrExtraTokens).key
    : '';
  const extraTokens = Array.isArray(blockchainOrExtraTokens)
    ? blockchainOrExtraTokens
    : (Array.isArray(maybeExtraTokens) ? maybeExtraTokens : []);
  const lower = id.toLowerCase();
  if (extraTokens.length) {
    if (blockchain) {
      const exactExtra = extraTokens.find(
        t => t && String(t.assetId || '').toLowerCase() === lower && getChainMeta(t.blockchain || '').key === blockchain
      );
      if (exactExtra) return exactExtra;
    }
    const foundExtra = extraTokens.find(t => t && String(t.assetId || '').toLowerCase() === lower);
    if (foundExtra) return foundExtra;
  }
  if (blockchain) {
    const byChainAid = _byChainAssetId.get(`${blockchain}|${lower}`);
    if (byChainAid) return byChainAid;
    const byChainContract = _byChainContract.get(`${blockchain}|${lower}`);
    if (byChainContract) return byChainContract;
  }
  return _byAssetId.get(lower) || null;
}
