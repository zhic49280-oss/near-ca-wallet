import { emitStateTopic } from './state-core-topics.mjs';

export const NATIVE_BALANCE_KEYS = ['near', 'sol', 'eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc', 'prl', 'btc'];

export function createEmptyNativeBalances() {
  return {
    near: null,
    sol: null,
    eth: null,
    base: null,
    arb: null,
    bsc: null,
    op: null,
    pol: null,
    avax: null,
    hype: null,
    hood: null,
    arc: null,
    prl: null,
    btc: null
  };
}

export function syncWalletCompatBalances(wallet) {
  if (!wallet || typeof wallet !== 'object') return wallet;
  const nb = wallet.nativeBalances || createEmptyNativeBalances();
  wallet.nativeBalances = nb;
  wallet.nearBalance = typeof nb.near === 'number' && Number.isFinite(nb.near) ? nb.near : null;
  wallet.balance = typeof nb.prl === 'number' && Number.isFinite(nb.prl) ? nb.prl : null;
  wallet.multiBalances = {
    sol: nb.sol,
    eth: nb.eth,
    base: nb.base,
    arb: nb.arb,
    bsc: nb.bsc,
    bnb: nb.bsc,
    op: nb.op,
    pol: nb.pol,
    avax: nb.avax,
    hype: nb.hype,
    hood: nb.hood,
    arc: nb.arc
  };
  return wallet;
}

export function normalizeErc20Map(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object') return out;
  for (const [k, v] of Object.entries(rawMap)) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
      const sep = k.indexOf('_');
      if (sep > 0) {
        const chainKey = k.slice(0, sep).toLowerCase();
        const contract = k.slice(sep + 1).toLowerCase();
        if (!out[chainKey] || typeof out[chainKey] !== 'object') out[chainKey] = {};
        out[chainKey][contract] = v;
      }
    } else if (v && typeof v === 'object') {
      const chainKey = k.toLowerCase();
      if (!out[chainKey] || typeof out[chainKey] !== 'object') out[chainKey] = {};
      for (const [contract, bal] of Object.entries(v)) {
        if (typeof bal === 'number' && Number.isFinite(bal)) {
          const cLower = contract.toLowerCase();
          out[chainKey][cLower] = bal;
          out[`${chainKey}_${cLower}`] = bal;
        }
      }
    }
  }
  return out;
}

export function setWalletErc20Balance(wallet, chainKey, contractAddress, amount) {
  if (!wallet || !chainKey || !contractAddress) return;
  if (!wallet.erc20Balances || typeof wallet.erc20Balances !== 'object') {
    wallet.erc20Balances = {};
  }
  const cKey = String(chainKey).toLowerCase();
  const addrLower = String(contractAddress).toLowerCase();
  const val = typeof amount === 'number' && Number.isFinite(amount) ? amount : null;
  if (val === null) return;
  wallet.erc20Balances[`${cKey}_${addrLower}`] = val;
  if (!wallet.erc20Balances[cKey] || typeof wallet.erc20Balances[cKey] !== 'object') {
    wallet.erc20Balances[cKey] = {};
  }
  wallet.erc20Balances[cKey][addrLower] = val;
  emitStateTopic('balances');
}

export function getWalletErc20Balance(wallet, chainKey, contractAddress) {
  if (!wallet || !wallet.erc20Balances || !chainKey || !contractAddress) return null;
  const cKey = String(chainKey).toLowerCase();
  const addrLower = String(contractAddress).toLowerCase();
  const flatVal = wallet.erc20Balances[`${cKey}_${addrLower}`];
  if (typeof flatVal === 'number' && Number.isFinite(flatVal)) return flatVal;
  const nested = wallet.erc20Balances[cKey];
  if (nested && typeof nested[addrLower] === 'number' && Number.isFinite(nested[addrLower])) {
    return nested[addrLower];
  }
  return null;
}
