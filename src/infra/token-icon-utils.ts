// Infra 层 · 图标基础工具：HTML 转义 / 图标 URL 消毒 / 本地兜底圆形图标 / 动态图标缓存。
// 唯一实现：原 src/parts/token-registry/{000-core-icon-data,010-icon-map-resolvers}.part.js 的纯函数部分。
// 纯函数：不发网络请求，动态图标只做 localStorage 读写与内存登记。
//
// 类型口径：入参一律 unknown（旧调用方传字符串/对象都有），出参收窄成 string；
// 浏览器/Node 双端的 Buffer、localStorage、atob 只在运行期探测，不做编译期前提。
import { TOKEN_ICON_MAP } from './token-icon-map.ts';
import { LOCAL_TOKEN_ICON_MAP } from './token-icon-local-map.ts';

/** Node 侧 base64 编解码（浏览器/无 Node 环境为 undefined；tsconfig 未引入 @types/node）。 */
declare const Buffer:
  | { from(data: string, encoding?: string): { toString(encoding?: string): string } }
  | undefined;

export function escapeHtml(str: unknown): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 图标 URL 消毒：只放行 https / 仓库内 assets 图 / 安全的 data:image；其余返回空串。 */
export function sanitizeImageUrl(url: unknown): string {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (/^https?:\/\/(?:[^/]*\.)?mitte\.gg(?:[/:?#]|$)/i.test(clean)) return '';
  if (/^https?:\/\/[^\s"'<>]+$/i.test(clean)) return clean;
  if (/^(?:\.\/)?assets\/icons\/[A-Za-z0-9._-]+\.(?:svg|png|webp|jpg|jpeg|avif)(?:\?v=[A-Za-z0-9._-]+)?$/i.test(clean) && !clean.includes('..')) {
    return clean;
  }

  if (/^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(clean)) {
    const compact = clean.replace(/\s+/g, '');
    if (compact.includes('R0lGODlhAQABAIAAAAAAAP')) return '';
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=_-]+$/i.test(compact)) {
      if (/^data:image\/svg\+xml;base64,/i.test(compact)) {
        try {
          const b64 = compact.slice(compact.indexOf(',') + 1);
          const decoded = typeof atob === 'function'
            ? atob(b64)
            : (typeof Buffer !== 'undefined' ? Buffer.from(b64, 'base64').toString('utf8') : '');
          if (/<script|\bon\w+\s*=|javascript:|<iframe|<object|<foreignObject/i.test(decoded)) return '';
        } catch (_) {
          return '';
        }
      }
      return compact;
    }
    return '';
  }

  if (/^data:image\/svg\+xml[;,]/i.test(clean)) {
    let decoded = clean;
    try {
      decoded = decodeURIComponent(clean);
    } catch (_) {}
    const xssRe = /<script|\bon\w+\s*=|javascript:|<iframe|<object|<foreignObject/i;
    if (xssRe.test(clean) || xssRe.test(decoded)) return '';
    const commaIdx = clean.indexOf(',');
    if (commaIdx < 0) return '';
    const body = clean.slice(commaIdx + 1).trim();
    if (!body) return '';
    if (/[<>"'#\r\n]/.test(body)) {
      const safeBody = body
        .replace(/[\r\n]+/g, ' ')
        .replace(/"/g, '%22')
        .replace(/'/g, '%27')
        .replace(/</g, '%3C')
        .replace(/>/g, '%3E')
        .replace(/#/g, '%23');
      return `data:image/svg+xml;utf8,${safeBody}`;
    }
    return `data:image/svg+xml;utf8,${body}`;
  }

  return '';
}

// ======================== 动态图标（localStorage 缓存） ========================

export const DYNAMIC_ICON_STORAGE_KEY = 'near_ca_dynamic_icons_v1';
/** 动态图标（按符号）内存表；键为大写符号。 */
export const DYNAMIC_ICON_BY_SYMBOL: Record<string, string> = Object.create(null);
/** 动态图标（按合约）内存表；键为小写合约地址。 */
export const DYNAMIC_ICON_BY_CONTRACT: Record<string, string> = Object.create(null);

function hydrateDynamicTokenIconsFromStorage(): void {
  try {
    if (typeof localStorage === 'undefined' || !localStorage || typeof localStorage.getItem !== 'function') return;
    const raw = localStorage.getItem(DYNAMIC_ICON_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as
      | null
      | { bySymbol?: Record<string, unknown>; byContract?: Record<string, unknown> };
    if (parsed && typeof parsed.bySymbol === 'object') {
      for (const [sym, url] of Object.entries(parsed.bySymbol || {})) {
        const cleanSym = String(sym || '').trim().replace(/^\$/, '').toUpperCase();
        const safe = sanitizeImageUrl(url);
        if (cleanSym && safe && safe.length <= 32768) {
          DYNAMIC_ICON_BY_SYMBOL[cleanSym] = safe;
        }
      }
    }
    if (parsed && typeof parsed.byContract === 'object') {
      for (const [cid, url] of Object.entries(parsed.byContract || {})) {
        const cleanCid = String(cid || '').trim().toLowerCase();
        const safe = sanitizeImageUrl(url);
        if (cleanCid && safe && safe.length <= 32768) {
          DYNAMIC_ICON_BY_CONTRACT[cleanCid] = safe;
        }
      }
    }
  } catch (_) {}
}

function persistDynamicTokenIconsToStorage(): void {
  try {
    if (typeof localStorage === 'undefined' || !localStorage || typeof localStorage.setItem !== 'function') return;
    const localMap = LOCAL_TOKEN_ICON_MAP;
    /** 最多持久化 120 条、单条 ≤32KB；prioritizeUnbundled 时先收未打包（远端/动态）图标。 */
    const pickCapped = (src: Record<string, string>, prioritizeUnbundled = false): Record<string, string> => {
      const out: Record<string, string> = {};
      let count = 0;
      const entries = Object.entries(src);
      if (prioritizeUnbundled) {
        for (const [k, v] of entries) {
          if (count >= 120) break;
          if (TOKEN_ICON_MAP[k] || (localMap && localMap[k])) continue;
          if (typeof v === 'string' && v.length <= 32768) {
            out[k] = v;
            count += 1;
          }
        }
      }
      for (const [k, v] of entries) {
        if (count >= 120) break;
        if (out[k] !== undefined) continue;
        if (prioritizeUnbundled && typeof TOKEN_ICON_MAP[k] === 'string' && TOKEN_ICON_MAP[k].startsWith('data:image/')) continue;
        if (typeof v === 'string' && v.length <= 32768) {
          out[k] = v;
          count += 1;
        }
      }
      return out;
    };
    localStorage.setItem(DYNAMIC_ICON_STORAGE_KEY, JSON.stringify({
      bySymbol: pickCapped(DYNAMIC_ICON_BY_SYMBOL, true),
      byContract: pickCapped(DYNAMIC_ICON_BY_CONTRACT, false)
    }));
  } catch (_) {}
}

hydrateDynamicTokenIconsFromStorage();

/**
 * 登记动态图标（上游 ft_metadata / 行情接口取回）。
 * 静态表已有内联 data URI 时以静态为准（不覆盖）；有变更才写 localStorage。
 */
export function registerDynamicTokenIcons(symbolMap: unknown = {}, contractMap: unknown = {}): void {
  let changed = false;
  if (symbolMap && typeof symbolMap === 'object') {
    for (const [sym, url] of Object.entries(symbolMap as Record<string, unknown>)) {
      const cleanSym = String(sym || '').trim().replace(/^\$/, '').toUpperCase();
      const staticUrl = TOKEN_ICON_MAP[cleanSym];
      if (typeof staticUrl === 'string' && staticUrl.startsWith('data:image/')) continue;
      const safe = sanitizeImageUrl(url);
      if (cleanSym && safe && DYNAMIC_ICON_BY_SYMBOL[cleanSym] !== safe) {
        DYNAMIC_ICON_BY_SYMBOL[cleanSym] = safe;
        changed = true;
      }
    }
  }
  if (contractMap && typeof contractMap === 'object') {
    for (const [cid, url] of Object.entries(contractMap as Record<string, unknown>)) {
      const cleanCid = String(cid || '').trim().toLowerCase();
      const safe = sanitizeImageUrl(url);
      if (cleanCid && safe && DYNAMIC_ICON_BY_CONTRACT[cleanCid] !== safe) {
        DYNAMIC_ICON_BY_CONTRACT[cleanCid] = safe;
        changed = true;
      }
    }
  }
  if (changed) {
    persistDynamicTokenIconsToStorage();
  }
}

// ======================== 本地兜底圆形图标（内联 SVG → data URI） ========================

function encodeUtf8Base64(str: string): string {
  try {
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      return Buffer.from(str, 'utf8').toString('base64');
    }
  } catch (_) {}
  try {
    if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }
  } catch (_) {}
  if (typeof btoa === 'function') {
    return btoa(unescape(encodeURIComponent(str)));
  }
  return '';
}

function makeCircleIconDataUri(bg: string, contentHtml: string, ringColor?: string): string {
  const ring = ringColor ? `<circle cx="16" cy="16" r="15" stroke="${ringColor}" stroke-width="1.5" fill="none"/>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><circle cx="16" cy="16" r="16" fill="${bg}"/>${ring}${contentHtml}</svg>`;
  const b64 = encodeUtf8Base64(svg);
  return b64 ? `data:image/svg+xml;base64,${b64}` : '';
}

/** 本地兜底图标规格：[背景色, 图形 HTML, 可选描边色]。 */
const LOCAL_ICON_SPECS: Record<string, readonly string[]> = {
  near: ['#00EC97', '<path d="M21.4 9.2l-3.8 5.6c-.3.4.3.9.7.6l3.6-3v7.2c0 .2-.3.3-.4.1L12 8.2a2 2 0 00-1.6-.6H10a2 2 0 00-2 2v12.8a2 2 0 002 2c.7 0 1.4-.4 1.8-1l3.8-5.6c.3-.4-.3-.9-.7-.6l-3.6 3V13c0-.2.3-.3.4-.1l9.5 11.5c.4.5 1 .8 1.6.8h.4a2 2 0 002-2V10.4a2 2 0 00-2-2c-.7 0-1.4.4-1.8.8z" fill="#000"/>'],
  eth: ['#627EEA', '<path d="M16 5.5L9.5 16l6.5 3.9 6.5-3.9L16 5.5zm0 16.4l-6.5-3.9L16 26.5l6.5-8.5-6.5 3.9z" fill="#FFF"/>'],
  weth: ['#1E293B', '<path d="M16 5.5L9.5 16l6.5 3.9 6.5-3.9L16 5.5zm0 16.4l-6.5-3.9L16 26.5l6.5-8.5-6.5 3.9z" fill="#A5B4FC"/>', '#627EEA'],
  btc: ['#F7931A', '<text x="16" y="22.5" text-anchor="middle" fill="#FFF" font-size="18" font-weight="800" font-family="system-ui,sans-serif">₿</text>'],
  wbtc: ['#282828', '<text x="16" y="22.5" text-anchor="middle" fill="#F09242" font-size="18" font-weight="800" font-family="system-ui,sans-serif">₿</text>', '#F09242'],
  sol: ['#141726', '<path d="M9.5 20.5h13l-2 2h-13l2-2zm0-11h13l-2 2h-13l2-2zm11 5.5h-13l2 2h13l-2-2z" fill="#14F195"/>'],
  bnb: ['#F3BA2F', '<path d="M16 7.5l3.5 3.5-3.5 3.5-3.5-3.5L16 7.5zm-6.4 8.5L12 13.6l2.4 2.4L12 18.4 9.6 16zm12.8 0L20 13.6 17.6 16l2.4 2.4L22.4 16zM16 17.5l3.5 3.5-3.5 3.5-3.5-3.5 3.5-3.5z" fill="#FFF"/>'],
  base: ['#0052FF', '<circle cx="16" cy="16" r="8.5" fill="#FFF"/><rect x="7" y="14.5" width="9.5" height="3" fill="#0052FF"/>'],
  arb: ['#213147', '<path d="M16 6l8.4 5v10L16 26l-8.4-5V11L16 6z" stroke="#12AAFF" stroke-width="2.2"/><path d="M12.6 20.8L16 11.2l3.4 9.6" stroke="#FFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'],
  op: ['#FF0420', '<text x="16" y="20.5" text-anchor="middle" fill="#FFF" font-size="12.5" font-weight="900" font-family="system-ui,sans-serif">OP</text>'],
  pol: ['#8247E5', '<path d="M20.4 12.4L16 10l-4.4 2.4v4.8L16 19.6l4.4-2.4v-4.8z" stroke="#FFF" stroke-width="2.4" stroke-linejoin="round"/>'],
  trx: ['#EB0029', '<path d="M9 9.5l14.4 2.5-6.6 11.6L9 9.5z" stroke="#FFF" stroke-width="2" stroke-linejoin="round"/>'],
  sui: ['#4DA2FF', '<path d="M16 6.8c-3.4 4.8-5.4 8-5.4 11.4a5.4 5.4 0 0010.8 0c0-3.4-2-6.6-5.4-11.4z" fill="#FFF"/>'],
  ton: ['#0098EA', '<path d="M9 10.5h14l-7 12.2-7-12.2z" stroke="#FFF" stroke-width="2.2" stroke-linejoin="round"/>'],
  apt: ['#111827', '<path d="M8 12h16M10 16h12M12 20h8" stroke="#FFF" stroke-width="2.2" stroke-linecap="round"/>'],
  doge: ['#C2A633', '<text x="16" y="21.5" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">Ð</text>'],
  xrp: ['#23292F', '<path d="M9 9.5l7 6.8 7-6.8M9 22.5l7-6.8 7 6.8" stroke="#FFF" stroke-width="2.4" stroke-linecap="round"/>'],
  avax: ['#E84142', '<path d="M16 8l7.6 14.4H8.4L16 8z" fill="#FFF"/>'],
  hype: ['#072723', '<path d="M11.4 10.6c-3 0-5.2 2.4-5.2 5.4s2.2 5.4 5.2 5.4c2.2 0 3.6-1.4 4.6-2.8.8 1.2 1.8 2.2 3.6 2.2 2.4 0 4.2-2 4.2-4.8s-1.8-4.8-4.2-4.8c-1.8 0-2.8 1-3.6 2.2-1-1.4-2.4-2.8-4.6-2.8z" fill="#97FCE4"/>', '#97FCE4'],
  whype: ['#0E1F1D', '<path d="M11.4 10.6c-3 0-5.2 2.4-5.2 5.4s2.2 5.4 5.2 5.4c2.2 0 3.6-1.4 4.6-2.8.8 1.2 1.8 2.2 3.6 2.2 2.4 0 4.2-2 4.2-4.8s-1.8-4.8-4.2-4.8c-1.8 0-2.8 1-3.6 2.2-1-1.4-2.4-2.8-4.6-2.8z" fill="#5EEAD4"/>', '#14B8A6'],
  arc: ['#F8FAFC', '<g transform="translate(6, 5) scale(0.68)"><path fill="#0F172A" d="M1 30c.243-7.345 1.489-14.199 3.57-19.53C7.206 3.72 11.023 0 15.314 0c4.292 0 8.109 3.719 10.745 10.472 1.371 3.512 2.38 7.685 2.978 12.225.054.405.1.817.146 1.229.015.025.024.049.02.068 0 0 .352 2.194.427 6.007h-.04c-.52-.428-6.666-5.256-16.854-3.858a63.94 63.94 0 0 1 .639-5.009l.044-.243c3.995-.12 7.493.343 10.175.952-.01-.064-.018-.13-.03-.193-.55-3.432-1.364-6.575-2.413-9.26-1.714-4.392-3.952-7.12-5.838-7.12-1.885 0-4.123 2.728-5.837 7.12a37.113 37.113 0 0 0-1.132 3.389 50.654 50.654 0 0 0-1.196 5.355c-.474 2.786-.769 5.773-.877 8.868H1V30Z"/></g>', '#CBD5E1'],
  hood: ['#00C805', '<path d="M10 22.4c5.6-2 9.2-6.6 11.4-13.2-4.8 1.8-8.8 5-11.4 10.4v2.8z" fill="#041304"/>'],
  pons: ['#10B981', '<text x="16" y="20.5" text-anchor="middle" fill="#FFF" font-size="10.5" font-weight="800" font-family="system-ui,sans-serif">PONS</text>'],
  gnosis: ['#04795B', '<circle cx="16" cy="16" r="7.5" stroke="#FFF" stroke-width="2"/><circle cx="13" cy="15" r="1.4" fill="#FFF"/><circle cx="19" cy="15" r="1.4" fill="#FFF"/>'],
  qtc: ['#0A0A0A', '<circle cx="15" cy="15" r="7.5" stroke="#F97316" stroke-width="2.6"/><path d="M20.2 20l4.2 4.2" stroke="#F97316" stroke-width="2.6" stroke-linecap="round"/>', '#F97316'],
  usdc: ['#2775CA', '<text x="16" y="22" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">$</text>'],
  usdt: ['#26A17B', '<text x="16" y="22" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">₮</text>'],
  usdbc: ['#2775CA', '<text x="16" y="21.5" text-anchor="middle" fill="#FFF" font-size="15" font-weight="800" font-family="system-ui,sans-serif">$</text>', '#93C5FD'],
  eurc: ['#1D6FD8', '<text x="16" y="22" text-anchor="middle" fill="#FFF" font-size="16" font-weight="800" font-family="system-ui,sans-serif">€</text>'],
  dai: ['#F5AC37', '<path d="M11 10.5h5.5a5.5 5.5 0 010 11H11v-11zm-2 4h14M9 17.5h14" stroke="#FFF" stroke-width="2" stroke-linecap="round"/>'],
  link: ['#2A5ADA', '<path d="M16 7.5L23.5 11.8v8.4L16 24.5l-7.5-4.3v-8.4L16 7.5z" stroke="#FFF" stroke-width="2.4" stroke-linejoin="round"/>'],
  jup: ['#131B2E', '<circle cx="16" cy="16" r="6" fill="#22C55E"/><path d="M8.5 19.5c4.5-2 10.5-4 15-7" stroke="#A7F3D0" stroke-width="2" stroke-linecap="round"/>'],
  rhea: ['#0B1F1A', '<path d="M11 22V10h5.5a3.8 3.8 0 010 7.6H11m5.5 0L21 22" stroke="#10B981" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>', '#10B981'],
  purr: ['#0F172A', '<text x="16" y="20" text-anchor="middle" fill="#97FCE4" font-size="9.5" font-weight="800" font-family="system-ui,sans-serif">PURR</text>', '#97FCE4']
};

/** 本地图标别名：包装币/变体 → 已有本地规格键（找不到别名时按原键回落到空串）。 */
const LOCAL_ICON_ALIASES: Record<string, string> = {
  wnear: 'near',
  wsol: 'sol',
  wbnb: 'bnb',
  cirbtc: 'btc',
  wusdc: 'usdc',
  xyusdc: 'usdc',
  gno: 'gnosis'
};

/** 本地图标缓存（键 = 小写规格键，值 = data URI）。 */
let _localIconCache: Record<string, string> | undefined;

/** 取本地圆形兜底图标（内联 SVG → base64 data URI）；未知键用通用深灰占位。 */
export function makeLocalIcon(key: unknown): string {
  _localIconCache = _localIconCache || {};
  const k = String(key || '').toLowerCase();
  if (_localIconCache[k]) return _localIconCache[k];
  const s = LOCAL_ICON_SPECS[k] || ['#334155', `<text x="16" y="20" text-anchor="middle" fill="#FFF" font-size="11" font-weight="800" font-family="system-ui,sans-serif">${k.slice(0, 4).toUpperCase()}</text>`];
  const uri = makeCircleIconDataUri(s[0], s[1], s[2]);
  _localIconCache[k] = uri;
  return uri;
}

/** 已有本地规格的符号才给 URL；没有规格返回空串（不伪造图标）。 */
export function getLocalFallbackIconUrl(symOrKey: unknown): string {
  const raw = String(symOrKey || '').trim().toLowerCase();
  if (!raw) return '';
  const canonical = LOCAL_ICON_ALIASES[raw] || raw;
  return LOCAL_ICON_SPECS[canonical] ? makeLocalIcon(canonical) : '';
}

/** 14px 链角标（链色圆底 + 图形 HTML）。 */
export function makeChainBadgeSvg(bg: string, fg: string, glyphHtml: string): string {
  return `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="8" fill="${bg}"/>${glyphHtml}</svg>`;
}

// ======================== 合约/符号归一 ========================

/** 永续/现货符号归一：去 `DEX:` 前缀、去 USDC/PERP 后缀、展开 1000/1000000 倍币前缀。 */
export function normalizePerpBaseSymbol(symUpper: unknown): string {
  let clean = String(symUpper || '').trim().toUpperCase().replace(/^\$/, '');
  if (!clean) return '';
  if (clean.includes(':')) clean = clean.split(':').slice(1).join(':');
  clean = clean.replace(/-(USDC|PERP|USD)$/, '');
  if (clean === 'PEARL') return 'PRL';
  if (/^1000000[A-Z0-9]{2,}$/.test(clean)) return clean.slice(7);
  if (/^1000[A-Z0-9]{2,}$/.test(clean)) return clean.slice(4);
  if (/^K[A-Z0-9]{3,}$/.test(clean)) return clean.slice(1);
  return clean;
}
