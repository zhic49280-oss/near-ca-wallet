// Infra 层 · 代币多维索引（assetId / 链+assetId / 链+合约 / 符号）与静态目录价格回填。
// 唯一实现：原 src/parts/token-registry/040-dex-tokens-indexes.part.js 的索引与访问器部分。
//
// 类型口径：索引键与回填规则与迁移前逐字一致；token 形状用 StaticCatalogToken / LiveToken 两个
// 结构化类型表达，回填是原地写（旧消费者持有的引用立即可见），因此字段保持可写。
import { getChainMeta } from './token-chains.ts';
import { sanitizeImageUrl } from './token-icon-utils.ts';
import { TOKEN_ICON_MAP } from './token-icon-map.ts';
import { UNIFIED_CORE_TOKENS } from './token-catalog-core.ts';
import type { CoreToken } from './token-catalog-core.ts';
import { DEX_CHAIN_TOKENS } from './token-catalog-dex.ts';
import type { DexChainToken } from './token-catalog-dex.ts';

/** 静态目录里可回填的代币（核心表 / DEX 表共用形状）。 */
type StaticCatalogToken = CoreToken | DexChainToken;

/** 运行期 Defuse/1Click 代币记录（字段由上游归一，可能缺省）。 */
interface LiveToken {
  assetId?: string;
  blockchain?: string;
  contractAddress?: string;
  symbol?: string;
  price?: number | null;
  priceUpdatedAt?: string | null;
  logoURI?: string;
}

/** 可被索引 / 回填的代币形状。 */
type TokenLike = StaticCatalogToken | LiveToken;

let _liveDefuseTokens: LiveToken[] = [];
const _byAssetId = new Map<string, TokenLike>();
const _byChainAssetId = new Map<string, TokenLike>();
const _byChainContract = new Map<string, TokenLike>();
const _bySymbol = new Map<string, TokenLike>();

function _indexToken(tok: TokenLike): void {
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

/** 重建全部索引（先清空再按「运行期 Defuse → 核心表 → DEX 表」顺序索引，先出现的赢）。 */
export function rebuildTokenIndexes(): void {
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

/** 包装币符号 → 主币符号（价格按主币回填）。 */
const _CANON_PRICE_SYM_MAP: Record<string, string> = {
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

/**
 * 把运行期价格/图标回填到静态目录（核心表 + DEX 表）。
 * 匹配优先级：assetId → 链+合约 → 精确符号 → 归一符号；只写有限正价格，图标只补空字段。
 */
export function syncPricesToStaticCatalogs(liveList: unknown): void {
  if (!Array.isArray(liveList) || liveList.length === 0) return;
  const byAsset = new Map<string, LiveToken>();
  const byChainContract = new Map<string, LiveToken>();
  const byExactSym = new Map<string, LiveToken>();
  const byCanonSym = new Map<string, LiveToken>();

  for (const raw of liveList as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as LiveToken;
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

  const applyToToken = (tok: StaticCatalogToken): void => {
    if (!tok || typeof tok !== 'object') return;
    const aid = String(tok.assetId || '').trim().toLowerCase();
    const chainKey = getChainMeta(tok.blockchain || '').key;
    const contract = String(tok.contractAddress || '').trim().toLowerCase();
    const sym = String(tok.symbol || '').trim().toUpperCase().replace(/^\$/, '');
    const canon = _CANON_PRICE_SYM_MAP[sym] || sym;
    const exactMatch: LiveToken | null = (aid ? byAsset.get(aid) : undefined)
      || (chainKey && contract ? byChainContract.get(`${chainKey}|${contract}`) : undefined)
      || null;
    const symMatch: LiveToken | null = (sym ? byExactSym.get(sym) : undefined)
      || (canon ? byCanonSym.get(canon) : undefined)
      || null;
    const match: LiveToken | null = (exactMatch && typeof exactMatch.price === 'number' && exactMatch.price > 0)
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

/** 写入运行期 Defuse 代币列表：回填静态目录价格 + 重建索引（旧引用原地可见）。 */
export function setLiveDefuseTokens(list: unknown): void {
  _liveDefuseTokens = Array.isArray(list)
    ? (list as unknown[]).filter(
        (t): t is LiveToken => Boolean(t) && typeof t === 'object' && Boolean((t as LiveToken).assetId)
      )
    : [];
  syncPricesToStaticCatalogs(_liveDefuseTokens);
  rebuildTokenIndexes();
}

/** 核心代币表副本（浅拷贝，避免调用方改到静态表；价格回填仍以静态表为准）。 */
export function getAllCoreTokens(): CoreToken[] {
  return UNIFIED_CORE_TOKENS.map(t => ({ ...t }));
}

/** 某条链的 DEX 代币副本；链键先归一（别名/大小写），未知名返回空数组。 */
export function getDexTokensForChain(chainKey: unknown = 'sol'): DexChainToken[] {
  const meta = getChainMeta(chainKey);
  const list = DEX_CHAIN_TOKENS[meta.key] || DEX_CHAIN_TOKENS[String(chainKey || '').toLowerCase()] || [];
  return list.map(t => ({ ...t }));
}

/**
 * 按 assetId 查代币（可带链约束与额外候选列表）。
 * 匹配顺序：额外列表（链+assetId → assetId）→ 索引（链+assetId → 链+合约）→ 全局 assetId。
 */
export function findTokenByAssetId(
  assetId: unknown,
  blockchainOrExtraTokens: unknown = [],
  maybeExtraTokens: unknown = []
): TokenLike | null {
  const id = String(assetId || '').trim();
  if (!id) return null;
  if (!_byAssetId.size) rebuildTokenIndexes();
  const blockchain = typeof blockchainOrExtraTokens === 'string'
    ? getChainMeta(blockchainOrExtraTokens).key
    : '';
  const extraTokens: unknown[] = Array.isArray(blockchainOrExtraTokens)
    ? (blockchainOrExtraTokens as unknown[])
    : (Array.isArray(maybeExtraTokens) ? (maybeExtraTokens as unknown[]) : []);
  const lower = id.toLowerCase();
  if (extraTokens.length) {
    const readToken = (t: unknown): LiveToken | null => (t && typeof t === 'object' ? (t as LiveToken) : null);
    if (blockchain) {
      const exactExtra = extraTokens.find((t) => {
        const tok = readToken(t);
        return Boolean(tok
          && String(tok.assetId || '').toLowerCase() === lower
          && getChainMeta(tok.blockchain || '').key === blockchain);
      });
      if (exactExtra) return readToken(exactExtra);
    }
    const foundExtra = extraTokens.find((t) => {
      const tok = readToken(t);
      return Boolean(tok && String(tok.assetId || '').toLowerCase() === lower);
    });
    if (foundExtra) return readToken(foundExtra);
  }
  if (blockchain) {
    const byChainAid = _byChainAssetId.get(`${blockchain}|${lower}`);
    if (byChainAid) return byChainAid;
    const byChainContract = _byChainContract.get(`${blockchain}|${lower}`);
    if (byChainContract) return byChainContract;
  }
  return _byAssetId.get(lower) || null;
}
