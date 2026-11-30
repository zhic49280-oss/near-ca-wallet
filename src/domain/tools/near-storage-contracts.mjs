/**
 * Static NEAR storage-scan constants (data only, no behaviour).
 * Kept apart from near-storage.mjs so the planning module stays small and readable.
 */

export const DEFAULT_NEAR_STORAGE_SCAN_CONTRACTS = Object.freeze([
  'wrap.near',
  'token.rhealab.near',
  'xtoken.rhealab.near',
  'otoken.rhealab.near',
  'lst.rhealab.near',
  'prl.omft.near',
  'qtc.omft.near',
  'usdt.tether-token.near',
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
  'eth.omft.near',
  'sol.omft.near',
  'btc.omft.near',
  'meta-pool.near',
  'linear-protocol.near',
  'v2-nearx.stader-labs.near'
]);

/** Known symbol/decimals for contracts that the public token registry may not carry. */
export const KNOWN_NEAR_STORAGE_META = Object.freeze({
  'wrap.near': { symbol: 'wNEAR', decimals: 24 },
  'token.rhealab.near': { symbol: 'RHEA', decimals: 18 },
  'xtoken.rhealab.near': { symbol: 'xRHEA', decimals: 18 },
  'otoken.rhealab.near': { symbol: 'oRHEA', decimals: 18 },
  'lst.rhealab.near': { symbol: 'rNEAR', decimals: 24 },
  'prl.omft.near': { symbol: 'PRL', decimals: 8 },
  'qtc.omft.near': { symbol: 'QTC', decimals: 12 },
  'usdt.tether-token.near': { symbol: 'USDT', decimals: 6 },
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': { symbol: 'USDC', decimals: 6 },
  'eth.omft.near': { symbol: 'ETH', decimals: 18 },
  'sol.omft.near': { symbol: 'SOL', decimals: 9 },
  'btc.omft.near': { symbol: 'BTC', decimals: 8 },
  'meta-pool.near': { symbol: 'stNEAR', decimals: 24 },
  'linear-protocol.near': { symbol: 'LiNEAR', decimals: 24 },
  'v2-nearx.stader-labs.near': { symbol: 'NearX', decimals: 24 }
});
