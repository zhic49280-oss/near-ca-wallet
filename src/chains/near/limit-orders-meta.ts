import { NEAR_USDC_ASSET_ID, NEAR_USDT_ASSET_ID, NEAR_WRAP_ASSET_ID, QTC_NEAR_ASSET_ID } from '../../shared/assets.ts';
// Chains 层 · NEAR Ref/Rhea DCL V2 限价单常量与本地单位换算。

import { DCL_CONTRACT_ID } from '../../shared/assets.ts';
export { DCL_CONTRACT_ID };
export const DCL_STORAGE_DEPOSIT_NEAR = 0.5;
export const DCL_STORAGE_DEPOSIT_YOCTO = '500000000000000000000000';
export const DCL_GAS_RESERVE_NEAR = 0.05;

export const NEAR_DCL_LIMIT_POOLS = Object.freeze({
  'otoken.rhealab.near|token.rhealab.near': ['otoken.rhealab.near|token.rhealab.near|10000'],
  'token.rhealab.near|xtoken.rhealab.near': ['token.rhealab.near|xtoken.rhealab.near|400'],
  'lst.rhealab.near|token.rhealab.near': ['lst.rhealab.near|token.rhealab.near|2000'],
  'token.rhealab.near|wrap.near': [
    'token.rhealab.near|wrap.near|2000',
    'token.rhealab.near|wrap.near|100',
    'token.rhealab.near|wrap.near|10000'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near|100'
  ],
  'token.rhealab.near|usdt.tether-token.near': [
    'token.rhealab.near|usdt.tether-token.near|400',
    'token.rhealab.near|usdt.tether-token.near|100'
  ],
  'otoken.rhealab.near|wrap.near': ['otoken.rhealab.near|wrap.near|100'],
  'lst.rhealab.near|wrap.near': ['lst.rhealab.near|wrap.near|100'],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near|2000',
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near|400',
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near|100'
  ],
  'usdt.tether-token.near|wrap.near': [
    'usdt.tether-token.near|wrap.near|2000',
    'usdt.tether-token.near|wrap.near|400',
    'usdt.tether-token.near|wrap.near|100'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|usdt.tether-token.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|usdt.tether-token.near|400'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near|2000'
  ],
  'qtc.omft.near|wrap.near': ['qtc.omft.near|wrap.near|10000'],
  'qtc.omft.near|token.rhealab.near': ['qtc.omft.near|token.rhealab.near|2000']
});

export const NEAR_LIMIT_TOKEN_META = Object.freeze({
  'wrap.near': { symbol: 'wNEAR', name: 'Wrapped NEAR', decimals: 24, assetId: 'limit:near:wrap.near' },
  'token.rhealab.near': { symbol: 'RHEA', name: 'Rhea', decimals: 18, assetId: 'nep141:token.rhealab.near' },
  'otoken.rhealab.near': { symbol: 'oRHEA', name: 'oRHEA', decimals: 18, assetId: 'nep141:otoken.rhealab.near' },
  'xtoken.rhealab.near': { symbol: 'xRHEA', name: 'xRHEA', decimals: 18, assetId: 'nep141:xtoken.rhealab.near' },
  'lst.rhealab.near': { symbol: 'rNEAR', name: 'rNEAR', decimals: 24, assetId: 'nep141:lst.rhealab.near' },
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': {
    symbol: 'USDC',
    name: 'USD Coin (NEAR)',
    decimals: 6,
    assetId: NEAR_USDC_ASSET_ID
  },
  'usdt.tether-token.near': {
    symbol: 'USDT',
    name: 'Tether USD (NEAR)',
    decimals: 6,
    assetId: NEAR_USDT_ASSET_ID
  },
  'qtc.omft.near': {
    symbol: 'QTC',
    name: 'Quantus (NEAR)',
    decimals: 12,
    assetId: QTC_NEAR_ASSET_ID
  }
});

export function normalizeNearContract(id: unknown): string {
  const s = String(id || '').trim();
  if (!s) return '';
  if (s.toLowerCase() === 'near' || s === NEAR_WRAP_ASSET_ID || s === 'limit:near:wrap.near') return 'wrap.near';
  if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
  if (s.startsWith('nep141:')) return s.slice('nep141:'.length);
  return s;
}

export function localToBaseUnits(amountInput: unknown, decimals: unknown): string {
  const dec = Number(decimals) || 0;
  const str = String(amountInput || '').trim();
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) return '0';
  let norm = str;
  if (/^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(norm)) {
    const [mantissa, expStr] = norm.toLowerCase().split('e');
    const exp = parseInt(expStr, 10);
    const [mWhole, mFrac = ''] = mantissa.replace(/^[+-]/, '').split('.');
    const digits = mWhole + mFrac;
    const pos = mWhole.length + exp;
    if (pos <= 0) norm = '0.' + '0'.repeat(-pos) + digits;
    else if (pos >= digits.length) norm = digits + '0'.repeat(pos - digits.length);
    else norm = digits.slice(0, pos) + '.' + digits.slice(pos);
  }
  const [wholeRaw, fracRaw = ''] = norm.split('.');
  const whole = (wholeRaw || '0').replace(/\D/g, '') || '0';
  const frac = fracRaw.replace(/\D/g, '').slice(0, dec).padEnd(dec, '0');
  return (whole + frac).replace(/^0+/, '') || '0';
}

export function localFromBaseUnits(baseStr: unknown, decimals: unknown): string {
  const dec = Number(decimals) || 0;
  const raw = String(baseStr || '0').trim();
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
  if (dec === 0) return raw.replace(/^0+/, '') || '0';
  const padded = raw.padStart(dec + 1, '0');
  const idx = padded.length - dec;
  const whole = padded.slice(0, idx).replace(/^0+/, '') || '0';
  const frac = padded.slice(idx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}
