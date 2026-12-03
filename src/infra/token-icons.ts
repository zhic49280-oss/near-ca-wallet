// Infra 层 · 图标解析与渲染（回退顺序 / 珍珠 SVG / 链角标合成）唯一实现。
// 原 src/parts/token-registry/020-chain-meta-render.part.js 的解析与渲染部分。
// 纯函数：只产出 URL 与 HTML 字符串，不碰 DOM、不发网络请求。
//
// 类型口径：入参 unknown（旧调用方传字符串/半结构化对象都有），出参给确定形状；
// 回退顺序、URL 拼接与 3 级 fallback 语义与迁移前逐字一致，不得调整。
import {
  sanitizeImageUrl,
  escapeHtml,
  getLocalFallbackIconUrl,
  normalizePerpBaseSymbol,
  DYNAMIC_ICON_BY_SYMBOL,
  DYNAMIC_ICON_BY_CONTRACT
} from './token-icon-utils.ts';
import { TOKEN_ICON_MAP } from './token-icon-map.ts';
import { LOCAL_TOKEN_ICON_MAP } from './token-icon-local-map.ts';
import { getChainMeta, TRUSTWALLET_CHAIN_SLUGS } from './token-chains.ts';
import { eip55ChecksumAddress } from './crypto/index.mjs';

/** 图标解析入参（都允许缺省：调用方常只拿得到符号或只有合约）。 */
export interface TokenIconResolveInput {
  symbol?: unknown;
  blockchain?: unknown;
  logoURI?: unknown;
  contractAddress?: unknown;
}

/** 图标解析结果：主图 + 两级兜底 + 是否需要珍珠网络专用 SVG。 */
export interface TokenIconResolveResult {
  primaryUrl: string;
  fallbackUrl: string;
  secondFallbackUrl: string;
  isPearlSvg: boolean;
}

/** 渲染入参：既接受代币对象，也接受裸符号字符串。 */
export interface TokenIconRenderInput extends TokenIconResolveInput {
  chain?: unknown;
  iconUrl?: unknown;
}

// ======================== Iridescent Pearl SVG & Token SVG Fallbacks ========================

let _svgUid = 0;

export function getPearlIconSvg(size: number = 36): string {
    const uid = ++_svgUid;
    const s = Number(size) || 36;
    return `<svg width="${s}" height="${s}" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="rounded-full flex-shrink-0">
      <defs>
        <radialGradient id="prlShell_${uid}" cx="35%" cy="28%" r="72%" fx="30%" fy="24%">
          <stop offset="0%" stop-color="#FFFFFF"/>
          <stop offset="32%" stop-color="#E0F7FA"/>
          <stop offset="65%" stop-color="#C7D2FE"/>
          <stop offset="88%" stop-color="#67E8F9"/>
          <stop offset="100%" stop-color="#0E7490"/>
        </radialGradient>
        <linearGradient id="prlRim_${uid}" x1="0" y1="0" x2="36" y2="36" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#A5F3FC" stop-opacity="0.9"/>
          <stop offset="50%" stop-color="#E9D5FF" stop-opacity="0.7"/>
          <stop offset="100%" stop-color="#22D3EE" stop-opacity="0.9"/>
        </linearGradient>
      </defs>
      <circle cx="18" cy="18" r="17.2" fill="url(#prlShell_${uid})" stroke="url(#prlRim_${uid})" stroke-width="1.5"/>
      <ellipse cx="12.5" cy="10.8" rx="5.2" ry="2.7" transform="rotate(-24 12.5 10.8)" fill="#FFFFFF" fill-opacity="0.72"/>
      <circle cx="9.2" cy="14.5" r="1.3" fill="#FFFFFF" fill-opacity="0.65"/>
      <path d="M13.6 10.8C10.5 10.8 8.4 13.1 8.4 16C8.4 18.9 10.5 21.2 13.6 21.2V10.8Z" fill="#0F172A" fill-opacity="0.88"/>
      <path fill-rule="evenodd" clip-rule="evenodd" d="M15.4 10.8H20.6C24 10.8 26.2 12.9 26.2 16C26.2 19.1 24 21.2 20.6 21.2H18.4V24.6H20.6V26.2H13.6V24.6H15.4V10.8ZM18.4 12.8V19.2H20.4C22.3 19.2 23.4 18 23.4 16C23.4 14 22.3 12.8 20.4 12.8H18.4Z" fill="#0F172A" fill-opacity="0.88"/>
    </svg>`;
  }

export function getFallbackTokenIconSvg(symbol: unknown, blockchain: unknown = '', size: number = 36): string {
  const cleanBase = normalizePerpBaseSymbol(symbol) || String(symbol || '?').trim().toUpperCase().replace(/^\$/, '');
  const sym = cleanBase;
  const s = Number(size) || 36;
  if (sym === 'PRL') return getPearlIconSvg(s);
  const meta = getChainMeta(blockchain);
  /** 符号 → 品牌底色（迁移前逐字一致）。 */
  const bgMap: Record<string, string> = {
    USDT: '#26A17B',
    USDC: '#2775CA',
    BTC: '#F7931A',
    CBBTC: '#0052FF',
    ETH: '#627EEA',
    WETH: '#627EEA',
    SOL: '#141726',
    NEAR: '#00EC97',
    WNEAR: '#00EC97',
    BNB: '#F3BA2F',
    DAI: '#F5AC37',
    TRX: '#EB0029',
    ARB: '#12AAFF',
    HYPE: '#072723',
    PONS: '#10B981',
    USDG: '#16A34A',
    USDE: '#1E293B'
  };
  const bg = bgMap[sym] || meta.color || '#334155';
  const textColor = (sym === 'NEAR' || sym === 'WNEAR' || sym === 'BNB')
    ? '#000000'
    : (sym === 'HYPE' ? '#97FCE4' : '#FFFFFF');
  const letters = cleanBase.slice(0, 4) || '?';
  const label = escapeHtml(letters);
  const fontSize = label.length >= 4 ? 8.5 : (label.length === 3 ? 10 : 12);
  return `<svg width="${s}" height="${s}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" class="rounded-full flex-shrink-0"><circle cx="16" cy="16" r="16" fill="${bg}"/><text x="16" y="19.5" text-anchor="middle" fill="${textColor}" font-size="${fontSize}" font-weight="800" font-family="system-ui,-apple-system,sans-serif">${label}</text></svg>`;
}

function formatContractForTrustWallet(twChain: string, contractAddress: unknown): string {
  const addr = String(contractAddress || '').trim();
  if (!addr) return '';
  if (twChain === 'solana') return addr;
  if (/^0x[0-9a-fA-F]{40}$/.test(addr)) {
    if (typeof eip55ChecksumAddress === 'function') {
      try {
        return eip55ChecksumAddress(addr);
      } catch (_) {}
    }
    return addr;
  }
  return '';
}

/**
 * 代币图标三级回退解析：静态内联图 → 本地打包图 → 显式 logoURI → 链/合约推导。
 * 返回 primaryUrl / fallbackUrl / secondFallbackUrl（渲染层写进 <img data-fb/data-fb2>）。
 */
export function resolveTokenIcon({ symbol, blockchain, logoURI, contractAddress }: TokenIconResolveInput = {}): TokenIconResolveResult {
  const rawTrim = String(symbol || '').trim().replace(/^\$/, '');
  const colonIdx = rawTrim.indexOf(':');
  const dexPrefix = colonIdx > 0 ? rawTrim.slice(0, colonIdx).toLowerCase() : '';
  const symUpper = rawTrim.toUpperCase();
  const symClean = symUpper;
  const symBase = normalizePerpBaseSymbol(symClean);
  const symLower = (symBase || symClean).toLowerCase();
  const contractLower = String(contractAddress || '').trim().toLowerCase();
  const chainKey = getChainMeta(blockchain).key;

  if (symClean === 'PRL' || symBase === 'PRL') {
    return { primaryUrl: '', fallbackUrl: '', secondFallbackUrl: '', isPearlSvg: true };
  }

  const explicitUrl = sanitizeImageUrl(logoURI);
  const exactMappedUrl = TOKEN_ICON_MAP[symUpper]
    || TOKEN_ICON_MAP[symClean]
    || (contractLower ? DYNAMIC_ICON_BY_CONTRACT[contractLower] : '')
    || DYNAMIC_ICON_BY_SYMBOL[symUpper]
    || DYNAMIC_ICON_BY_SYMBOL[symClean]
    || '';
  const hasExactInline = Boolean(exactMappedUrl && exactMappedUrl.startsWith('data:image/'));
  const localMap = LOCAL_TOKEN_ICON_MAP;
  const dexSymKey = dexPrefix && symBase ? `${dexPrefix.toUpperCase()}:${symBase}` : '';
  const localBundledUrl = localMap
    ? (
      localMap[symUpper]
      || localMap[symClean]
      || (dexSymKey ? localMap[dexSymKey] : '')
      || (!hasExactInline && symBase ? (localMap[symBase] || localMap[`${symBase}X`]) : '')
      || (!hasExactInline ? (localMap[`${symClean}X`] || '') : '')
      || ''
    )
    : '';
  const mappedUrl = exactMappedUrl
    || (symBase && symBase !== symClean ? (TOKEN_ICON_MAP[symBase] || TOKEN_ICON_MAP[`${symBase}X`] || DYNAMIC_ICON_BY_SYMBOL[symBase] || '') : '')
    || (!symBase || symBase === symClean ? (TOKEN_ICON_MAP[`${symClean}X`] || '') : '')
    || '';

  const localFallback = getLocalFallbackIconUrl(symClean)
    || getLocalFallbackIconUrl(symUpper)
    || (symBase && symBase !== symClean ? getLocalFallbackIconUrl(symBase) : '');
  const isStaleGeneratedSvg = Boolean(
    explicitUrl &&
    explicitUrl.startsWith('data:image/svg+xml') &&
    (localBundledUrl || (mappedUrl && /^https?:\/\//i.test(mappedUrl))) &&
    (explicitUrl === localFallback || explicitUrl.includes('dmlld0JveD0iMCAwIDMyIDMyIg') || explicitUrl.includes('viewBox="0 0 32 32"'))
  );
  const hasPreferredBundled = Boolean(
    localBundledUrl && (!explicitUrl || isStaleGeneratedSvg || explicitUrl === mappedUrl)
  );
  const preferredOrder = hasPreferredBundled
    ? [localBundledUrl, mappedUrl, explicitUrl]
    : (isStaleGeneratedSvg ? [mappedUrl, explicitUrl] : [explicitUrl, localBundledUrl, mappedUrl]);

  const unique: string[] = [];
  for (const u of preferredOrder) {
    if (u && !unique.includes(u)) unique.push(u);
  }

  if (unique.length < 3) {
    let contractTwUrl = '';
    const twChain = TRUSTWALLET_CHAIN_SLUGS[chainKey] || TRUSTWALLET_CHAIN_SLUGS[String(blockchain || '').toLowerCase()];
    if (twChain && contractAddress) {
      const formattedAddr = formatContractForTrustWallet(twChain, contractAddress);
      if (formattedAddr) {
        contractTwUrl = `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${twChain}/assets/${formattedAddr}/logo.png`;
      }
    }
    const hlDexUrl = (dexPrefix && symBase)
      ? `https://app.hyperliquid.xyz/coins/${dexPrefix}:${symBase}.svg`
      : '';
    const hlXyzUrl = (dexPrefix && dexPrefix !== 'xyz' && symBase)
      ? `https://app.hyperliquid.xyz/coins/xyz:${symBase}.svg`
      : '';
    const hlBareUrl = (!dexPrefix && chainKey === 'hype' && symBase)
      ? `https://app.hyperliquid.xyz/coins/${symBase}.svg`
      : '';
    const parqetUrl = (dexPrefix && symBase && /^[A-Z0-9.-]+$/.test(symBase))
      ? `https://assets.parqet.com/logos/symbol/${symBase}?format=png`
      : '';
    const ccIconsUrl = (!dexPrefix && symLower && /^[a-z0-9]+$/.test(symLower))
      ? `https://cdn.jsdelivr.net/gh/spothq/cryptocurrency-icons@master/128/color/${symLower}.png`
      : '';
    for (const u of [contractTwUrl, hlDexUrl, hlXyzUrl, hlBareUrl, parqetUrl, ccIconsUrl, localFallback]) {
      if (u && !unique.includes(u)) unique.push(u);
    }
  }

  const primaryUrl = unique[0] || '';
  const fallbackUrl = unique[1] || '';
  const secondFallbackUrl = unique[2] || '';

  return {
    primaryUrl,
    fallbackUrl,
    secondFallbackUrl,
    isPearlSvg: false
  };
}

export function renderTokenIconWithBadge(token: TokenIconRenderInput | string = {}, size: number = 36, showChainBadge: boolean = true): string {
  const opts: TokenIconRenderInput = typeof token === 'string' ? { symbol: token } : (token || {});
  const symbol = opts.symbol || '?';
  const blockchain = opts.blockchain || opts.chain || '';
  const s = Number(size) || 36;
  const { primaryUrl, fallbackUrl, secondFallbackUrl, isPearlSvg } = resolveTokenIcon({
    symbol,
    blockchain,
    logoURI: opts.logoURI || opts.iconUrl || '',
    contractAddress: opts.contractAddress || ''
  });

  const fallbackSvg = getFallbackTokenIconSvg(symbol, blockchain, s);
  let iconInner;
  if (isPearlSvg) {
    iconInner = getPearlIconSvg(s);
  } else if (primaryUrl) {
    const safeAlt = escapeHtml(String(symbol).toUpperCase());
    const safeFb = escapeHtml(fallbackUrl);
    const safeFb2 = escapeHtml(secondFallbackUrl || '');
    const hiddenFallbackSvg = fallbackSvg.replace('<svg ', '<svg style="display:none" ');
    iconInner = `<img src="${escapeHtml(primaryUrl)}" alt="${safeAlt}" data-fb="${safeFb}" data-fb2="${safeFb2}" width="${s}" height="${s}" decoding="async" loading="lazy" style="width:${s}px;height:${s}px" class="rounded-full object-cover flex-shrink-0 bg-white/[0.06] token-img-fb" />${hiddenFallbackSvg}`;
  } else {
    iconInner = fallbackSvg;
  }

  const meta = blockchain ? getChainMeta(blockchain) : null;
  const badgeHtml = (showChainBadge && meta && meta.key !== 'unknown')
    ? `<span title="${escapeHtml(meta.name)}" class="absolute -bottom-0.5 -right-0.5 w-[14px] h-[14px] rounded-full overflow-hidden ring-2 ring-[#0B0F19] bg-[#0B0F19] flex items-center justify-center shadow-sm">${meta.badgeSvg}</span>`
    : '';

  return `<span class="relative inline-flex items-center justify-center flex-shrink-0" style="width:${s}px;height:${s}px"><span class="w-full h-full rounded-full overflow-hidden inline-flex items-center justify-center">${iconInner}</span>${badgeHtml}</span>`;
}
