// Infra 层 · 链元信息（名称 / 主题色 / 14px 角标 SVG / 别名归一）唯一实现。
// 原 src/parts/token-registry/020-chain-meta-render.part.js 的链元信息部分。
//
// 类型口径：CHAIN_META 的键 = 归一后的链键；徽标 SVG 与 logo URL 都是纯字符串。
// prl 无 fallbackLogoUrl（旧行为：回落到通用占位），故该字段可选，不得补默认值。
import { escapeHtml, makeLocalIcon, makeChainBadgeSvg } from './token-icon-utils.ts';
import { QTC_OFFICIAL_ICON_URL } from './token-icon-map.ts';

/** 单条链元信息（网络徽标 / 主题色 / 角标 SVG）。 */
export interface ChainMetaEntry {
  key: string;
  name: string;
  shortName: string;
  color: string;
  textColor: string;
  logoUrl: string;
  /** 本地圆形兜底图标；缺省时由调用方回落到通用占位。 */
  fallbackLogoUrl?: string;
  /** 14px 链角标（内联 SVG 字符串）。 */
  badgeSvg: string;
}

// ======================== 链别名与 TrustWallet slug ========================

export const TRUSTWALLET_CHAIN_SLUGS: Record<string, string> = {
  eth: 'ethereum',
  ethereum: 'ethereum',
  bsc: 'smartchain',
  smartchain: 'smartchain',
  base: 'base',
  arb: 'arbitrum',
  arbitrum: 'arbitrum',
  sol: 'solana',
  solana: 'solana',
  op: 'optimism',
  optimism: 'optimism',
  pol: 'polygon',
  polygon: 'polygon'
};

export const CHAIN_ALIAS_MAP: Record<string, string> = {
  near: 'near',
  eth: 'eth',
  ethereum: 'eth',
  sol: 'sol',
  solana: 'sol',
  base: 'base',
  arb: 'arb',
  arbitrum: 'arb',
  bsc: 'bsc',
  bnb: 'bsc',
  smartchain: 'bsc',
  btc: 'btc',
  bitcoin: 'btc',
  tron: 'tron',
  trx: 'tron',
  hype: 'hype',
  hyperevm: 'hype',
  hypercore: 'hype',
  hood: 'hood',
  robinhood: 'hood',
  arc: 'arc',
  arcnetwork: 'arc',
  'arc network': 'arc',
  prl: 'prl',
  pearl: 'prl',
  qtc: 'qtc',
  quantus: 'qtc',
  op: 'op',
  optimism: 'op',
  pol: 'pol',
  polygon: 'pol',
  matic: 'pol',
  sui: 'sui',
  ton: 'ton',
  aptos: 'apt',
  apt: 'apt',
  doge: 'doge',
  xrp: 'xrp',
  avax: 'avax',
  gnosis: 'gnosis'
};

// ======================== 链徽标与网络元信息 ========================

export const CHAIN_META: Record<string, ChainMetaEntry> = {
  near: {
    key: 'near',
    name: 'NEAR Protocol',
    shortName: 'NEAR',
    color: '#00EC97',
    textColor: '#000000',
    logoUrl: makeLocalIcon('near'),
    fallbackLogoUrl: makeLocalIcon('near'),
    badgeSvg: makeChainBadgeSvg(
      '#00EC97',
      '#000',
      '<path d="M10.7 4.6L8.8 7.4c-.15.2.15.45.35.3l1.8-1.5v3.6c0 .1-.15.15-.2.05L6 4.1A1 1 0 005.2 3.8H5a1 1 0 00-1 1v6.4a1 1 0 001 1c.35 0 .7-.2.9-.5l1.9-2.8c.15-.2-.15-.45-.35-.3l-1.8 1.5V6.5c0-.1.15-.15.2-.05L10.6 12.2c.2.25.5.4.8.4h.2a1 1 0 001-1V5.2a1 1 0 00-1-1c-.35 0-.7.2-.9.4z" fill="#000"/>'
    )
  },
  eth: {
    key: 'eth',
    name: 'Ethereum',
    shortName: 'ETH',
    color: '#627EEA',
    textColor: '#FFFFFF',
    logoUrl: makeLocalIcon('eth'),
    fallbackLogoUrl: makeLocalIcon('eth'),
    badgeSvg: makeChainBadgeSvg(
      '#627EEA',
      '#FFF',
      '<path d="M8 2.4L4.7 8l3.3 2 3.3-2L8 2.4zm0 8.5L4.7 8.9 8 13.6l3.3-4.7-3.3 2z" fill="#FFF"/>'
    )
  },
  sol: {
    key: 'sol',
    name: 'Solana',
    shortName: 'SOL',
    color: '#9945FF',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/SOL.png',
    fallbackLogoUrl: makeLocalIcon('sol'),
    badgeSvg: makeChainBadgeSvg(
      '#141726',
      '#FFF',
      '<path d="M4.6 10.2h6.6l-.9 1H3.7l.9-1zm0-5.4h6.6l-.9 1H3.7l.9-1zm5.7 2.7H3.7l.9 1h6.6l-.9-1z" fill="#14F195"/>'
    )
  },
  base: {
    key: 'base',
    name: 'Base',
    shortName: 'BASE',
    color: '#0052FF',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/BASE.png',
    fallbackLogoUrl: makeLocalIcon('base'),
    badgeSvg: makeChainBadgeSvg(
      '#0052FF',
      '#FFF',
      '<circle cx="8" cy="8" r="4.3" fill="#FFF"/><rect x="3.5" y="7.2" width="4.8" height="1.6" fill="#0052FF"/>'
    )
  },
  arb: {
    key: 'arb',
    name: 'Arbitrum',
    shortName: 'ARB',
    color: '#12AAFF',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/ARB.png',
    fallbackLogoUrl: makeLocalIcon('arb'),
    badgeSvg: makeChainBadgeSvg(
      '#213147',
      '#FFF',
      '<path d="M8 3l4.2 2.5v5L8 13l-4.2-2.5v-5L8 3z" stroke="#12AAFF" stroke-width="1.3"/><path d="M6.4 10.4L8 5.6l1.6 4.8" stroke="#FFF" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>'
    )
  },
  bsc: {
    key: 'bsc',
    name: 'BNB Smart Chain',
    shortName: 'BSC',
    color: '#F3BA2F',
    textColor: '#000000',
    logoUrl: 'assets/icons/BNB.png',
    fallbackLogoUrl: makeLocalIcon('bnb'),
    badgeSvg: makeChainBadgeSvg(
      '#F3BA2F',
      '#FFF',
      '<path d="M8 3.6l1.8 1.8L8 7.2 6.2 5.4 8 3.6zm-3.2 4.4l1.2-1.2L7.2 8 6 9.2 4.8 8zm6.4 0L10 6.8 8.8 8 10 9.2 11.2 8zM8 8.8l1.8 1.8L8 12.4l-1.8-1.8L8 8.8z" fill="#FFF"/>'
    )
  },
  btc: {
    key: 'btc',
    name: 'Bitcoin',
    shortName: 'BTC',
    color: '#F7931A',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/BTC.png',
    fallbackLogoUrl: makeLocalIcon('btc'),
    badgeSvg: makeChainBadgeSvg(
      '#F7931A',
      '#FFF',
      '<text x="8" y="11.2" text-anchor="middle" fill="#FFF" font-size="9.5" font-weight="800" font-family="system-ui,sans-serif">₿</text>'
    )
  },
  tron: {
    key: 'tron',
    name: 'TRON',
    shortName: 'TRX',
    color: '#EB0029',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/TRX.png',
    fallbackLogoUrl: makeLocalIcon('trx'),
    badgeSvg: makeChainBadgeSvg(
      '#EB0029',
      '#FFF',
      '<path d="M4.5 4.6l7.2 1.3-3.3 5.9-3.9-7.2z" stroke="#FFF" stroke-width="1.2" stroke-linejoin="round"/>'
    )
  },
  hype: {
    key: 'hype',
    name: 'HyperEVM',
    shortName: 'HYPE',
    color: '#97FCE4',
    textColor: '#072723',
    logoUrl: 'assets/icons/HYPE.jpg',
    fallbackLogoUrl: makeLocalIcon('hype'),
    badgeSvg: makeChainBadgeSvg(
      '#072723',
      '#97FCE4',
      '<path d="M5.7 5.3c-1.5 0-2.6 1.2-2.6 2.7s1.1 2.7 2.6 2.7c1.1 0 1.8-.7 2.3-1.4.4.6.9 1.1 1.8 1.1 1.2 0 2.1-1 2.1-2.4s-.9-2.4-2.1-2.4c-.9 0-1.4.5-1.8 1.1-.5-.7-1.2-1.4-2.3-1.4z" fill="#97FCE4"/>'
    )
  },
  hood: {
    key: 'hood',
    name: 'Robinhood Chain',
    shortName: 'HOOD',
    color: '#00C805',
    textColor: '#000000',
    logoUrl: 'assets/icons/HOOD.webp',
    fallbackLogoUrl: makeLocalIcon('hood'),
    badgeSvg: makeChainBadgeSvg(
      '#00C805',
      '#041304',
      '<path d="M5 11.2c2.8-1 4.6-3.3 5.7-6.6-2.4.9-4.4 2.5-5.7 5.2v1.4z" fill="#041304"/>'
    )
  },
  arc: {
    key: 'arc',
    name: 'Arc Network',
    shortName: 'ARC',
    color: '#F8FAFC',
    textColor: '#0F172A',
    logoUrl: 'assets/icons/ARC.svg',
    fallbackLogoUrl: makeLocalIcon('arc'),
    badgeSvg: makeChainBadgeSvg(
      '#F8FAFC',
      '#0F172A',
      '<g transform="translate(2.5, 2) scale(0.38)"><path fill="#0F172A" d="M1 30c.243-7.345 1.489-14.199 3.57-19.53C7.206 3.72 11.023 0 15.314 0c4.292 0 8.109 3.719 10.745 10.472 1.371 3.512 2.38 7.685 2.978 12.225.054.405.1.817.146 1.229.015.025.024.049.02.068 0 0 .352 2.194.427 6.007h-.04c-.52-.428-6.666-5.256-16.854-3.858a63.94 63.94 0 0 1 .639-5.009l.044-.243c3.995-.12 7.493.343 10.175.952-.01-.064-.018-.13-.03-.193-.55-3.432-1.364-6.575-2.413-9.26-1.714-4.392-3.952-7.12-5.838-7.12-1.885 0-4.123 2.728-5.837 7.12a37.113 37.113 0 0 0-1.132 3.389 50.654 50.654 0 0 0-1.196 5.355c-.474 2.786-.769 5.773-.877 8.868H1V30Z"/></g>'
    )
  },
  prl: {
    key: 'prl',
    name: 'Pearl Network',
    shortName: 'PRL',
    color: '#38BDF8',
    textColor: '#0B0F19',
    logoUrl: '',
    badgeSvg: makeChainBadgeSvg(
      '#0F172A',
      '#E0F2FE',
      '<circle cx="8" cy="8" r="4.5" fill="#E0F2FE"/><circle cx="6.6" cy="6.6" r="1.4" fill="#FFFFFF"/>'
    )
  },
  op: {
    key: 'op',
    name: 'Optimism',
    shortName: 'OP',
    color: '#FF0420',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/OP.png',
    fallbackLogoUrl: makeLocalIcon('op'),
    badgeSvg: makeChainBadgeSvg(
      '#FF0420',
      '#FFF',
      '<text x="8" y="10.4" text-anchor="middle" fill="#FFF" font-size="6.5" font-weight="900" font-family="system-ui,sans-serif">OP</text>'
    )
  },
  pol: {
    key: 'pol',
    name: 'Polygon',
    shortName: 'POL',
    color: '#8247E5',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/POL.png',
    fallbackLogoUrl: makeLocalIcon('pol'),
    badgeSvg: makeChainBadgeSvg(
      '#8247E5',
      '#FFF',
      '<path d="M10.2 6.2L8 5 5.8 6.2v2.4L8 9.8l2.2-1.2V6.2z" stroke="#FFF" stroke-width="1.3"/>'
    )
  },
  sui: {
    key: 'sui',
    name: 'Sui',
    shortName: 'SUI',
    color: '#4DA2FF',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/SUI.png',
    fallbackLogoUrl: makeLocalIcon('sui'),
    badgeSvg: makeChainBadgeSvg(
      '#4DA2FF',
      '#FFF',
      '<path d="M8 3.4C6.3 5.8 5.3 7.4 5.3 9.1a2.7 2.7 0 005.4 0c0-1.7-1-3.3-2.7-5.7z" fill="#FFF"/>'
    )
  },
  ton: {
    key: 'ton',
    name: 'TON',
    shortName: 'TON',
    color: '#0098EA',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/TON.png',
    fallbackLogoUrl: makeLocalIcon('ton'),
    badgeSvg: makeChainBadgeSvg(
      '#0098EA',
      '#FFF',
      '<path d="M4.5 5.2h7L8 11.4 4.5 5.2z" stroke="#FFF" stroke-width="1.2" stroke-linejoin="round"/>'
    )
  },
  apt: {
    key: 'apt',
    name: 'Aptos',
    shortName: 'APT',
    color: '#111827',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/APT.png',
    fallbackLogoUrl: makeLocalIcon('apt'),
    badgeSvg: makeChainBadgeSvg(
      '#111827',
      '#FFF',
      '<path d="M4 6h8M5 8h6M6 10h4" stroke="#FFF" stroke-width="1.2" stroke-linecap="round"/>'
    )
  },
  doge: {
    key: 'doge',
    name: 'Dogecoin',
    shortName: 'DOGE',
    color: '#C2A633',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/DOGE.png',
    fallbackLogoUrl: makeLocalIcon('doge'),
    badgeSvg: makeChainBadgeSvg(
      '#C2A633',
      '#FFF',
      '<text x="8" y="10.8" text-anchor="middle" fill="#FFF" font-size="8.5" font-weight="800" font-family="system-ui,sans-serif">Ð</text>'
    )
  },
  xrp: {
    key: 'xrp',
    name: 'XRP Ledger',
    shortName: 'XRP',
    color: '#23292F',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/XRP.png',
    fallbackLogoUrl: makeLocalIcon('xrp'),
    badgeSvg: makeChainBadgeSvg(
      '#23292F',
      '#FFF',
      '<path d="M4.5 4.8L8 8.2l3.5-3.4M4.5 11.2L8 7.8l3.5 3.4" stroke="#FFF" stroke-width="1.3" stroke-linecap="round"/>'
    )
  },
  avax: {
    key: 'avax',
    name: 'Avalanche',
    shortName: 'AVAX',
    color: '#E84142',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/AVAX.png',
    fallbackLogoUrl: makeLocalIcon('avax'),
    badgeSvg: makeChainBadgeSvg(
      '#E84142',
      '#FFF',
      '<path d="M8 4l3.8 7.2H4.2L8 4z" fill="#FFF"/>'
    )
  },
  gnosis: {
    key: 'gnosis',
    name: 'Gnosis Chain',
    shortName: 'GNO',
    color: '#04795B',
    textColor: '#FFFFFF',
    logoUrl: 'assets/icons/GNO.png',
    fallbackLogoUrl: makeLocalIcon('gnosis'),
    badgeSvg: makeChainBadgeSvg(
      '#04795B',
      '#FFF',
      '<circle cx="8" cy="8" r="4" stroke="#FFF" stroke-width="1.3"/><circle cx="6.5" cy="7.5" r="0.8" fill="#FFF"/><circle cx="9.5" cy="7.5" r="0.8" fill="#FFF"/>'
    )
  },
  qtc: {
    key: 'qtc',
    name: 'Quantus Network',
    shortName: 'QTC',
    color: '#F97316',
    textColor: '#FFFFFF',
    logoUrl: QTC_OFFICIAL_ICON_URL,
    fallbackLogoUrl: makeLocalIcon('qtc'),
    badgeSvg: makeChainBadgeSvg(
      '#0A0A0A',
      '#F97316',
      '<circle cx="8" cy="7.8" r="4.2" stroke="#F97316" stroke-width="1.8"/><path d="M10.2 10l2.2 2.2" stroke="#F97316" stroke-width="1.8" stroke-linecap="round"/>'
    )
  }
};

/**
 * 链键 → 链元信息（大小写/别名归一）。
 * 未知链返回通用占位（key='unknown' 的兜底由 label 决定），不得抛错——旧行为。
 */
export function getChainMeta(chainKey?: unknown): ChainMetaEntry {
  const raw = String(chainKey || '').trim().toLowerCase();
  const canonical = CHAIN_ALIAS_MAP[raw] || raw;
  if (CHAIN_META[canonical]) {
    return CHAIN_META[canonical];
  }
  const label = (canonical || 'NET').toUpperCase().slice(0, 4);
  return {
    key: canonical || 'unknown',
    name: label,
    shortName: label,
    color: '#334155',
    textColor: '#FFFFFF',
    logoUrl: '',
    badgeSvg: makeChainBadgeSvg(
      '#334155',
      '#FFF',
      `<text x="8" y="10.2" text-anchor="middle" fill="#FFF" font-size="5.5" font-weight="800" font-family="system-ui,sans-serif">${escapeHtml(label.slice(0, 3))}</text>`
    )
  };
}

/** 首页/选择器展示的受支持链顺序（与迁移前一致，不得重排）。 */
export function getSupportedChains(): ChainMetaEntry[] {
  return ['near', 'eth', 'sol', 'base', 'arb', 'bsc', 'btc', 'tron', 'hype', 'hood', 'arc', 'prl', 'qtc']
    .map(k => CHAIN_META[k]);
}
