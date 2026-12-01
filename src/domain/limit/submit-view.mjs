// Domain 层 · 限价单「提交按钮读面」编排：把取到的钱包/代币/授权事实喂给本地闸门，
// 再把 code 翻成中英文案。原来的 60 行 if/else 取数 + 20 行 switch 文案都产自旧分片 150。
//
// 端口（ports）：
// - supportsEvm: boolean —— 该链是否走 CoW/EVM 分支
// - toBaseUnits(amountText, decimals) => string
// - tokenBalance(wallet, token) => number|null —— 可卖余额（NEAR 含 wrap 口径）
// - tokenPrice(token) => number|null
// - chainBalance(wallet, chainKey) => number|null —— 原生 Gas 余额
// - resolvePoolId(sellContract, buyContract) => string
// - evmConfig: object|null —— 该链 CoW 配置（minUsd/wrappedSymbol/gasReserve）
// - isEvmNativeSentinel(addr) => boolean
// - solNativeMint: string
// - limits: { dclStorageDeposit, dclGasReserve, solMinUsd, solGasReserve }
// - formatBal(value, maxDec) => string
import { evaluateLimitSubmitState } from './eligibility.mjs';
import { describeLimitSubmitCode } from './form-model.mjs';

/**
 * @returns {{ disabled:boolean, action:'submit'|'approve'|'retry_allowance', text:{zh:string,en:string} }}
 */
export function buildLimitSubmitView({
  chain = 'near',
  wallet = null,
  sellToken = null,
  buyToken = null,
  amountIn = '',
  targetRate = '',
  submitting = false,
  dclStorageRegistered = null,
  solUnavailable = false,
  evmAllowanceRaw = null,
  evmAllowanceFailed = false,
  ports = {}
} = {}) {
  const p = ports || {};
  const chainKey = String(chain || 'near').toLowerCase();
  const hasSell = Boolean(sellToken);
  const hasBuy = Boolean(buyToken);

  let evmSellBaseRaw = null;
  if (p.supportsEvm && hasSell && typeof p.toBaseUnits === 'function') {
    try { evmSellBaseRaw = p.toBaseUnits(String(amountIn || '0').trim(), sellToken.decimals); } catch (_) { /* 非法数量按缺失 */ }
  }
  const wnearEntry = wallet && wallet.nearNep141Balances && wallet.nearNep141Balances['wrap.near'];
  const resolved = evaluateLimitSubmitState({
    chain: chainKey,
    submitting: Boolean(submitting),
    hasWallet: Boolean(wallet),
    hasSellToken: hasSell,
    hasBuyToken: hasBuy,
    amountIn,
    targetRate,
    sellBalance: wallet && hasSell && typeof p.tokenBalance === 'function' ? p.tokenBalance(wallet, sellToken) : null,
    sellPrice: hasSell && typeof p.tokenPrice === 'function' ? p.tokenPrice(sellToken) : null,
    sellSymbol: hasSell ? sellToken.symbol : '',
    sellContract: hasSell ? sellToken.contractAddress : '',
    nearChainBalance: wallet && typeof p.chainBalance === 'function' ? p.chainBalance(wallet, 'near') : null,
    nearWrappedBalance: Number((wnearEntry && typeof wnearEntry === 'object') ? (wnearEntry.formatted ?? 0) : (wnearEntry || 0)),
    dclStorageRegistered,
    nearPoolAvailable: !(hasSell && hasBuy) || Boolean(typeof p.resolvePoolId === 'function' && p.resolvePoolId(sellToken.contractAddress, buyToken.contractAddress)),
    solUnavailable: Boolean(solUnavailable),
    evmAllowanceRaw,
    evmAllowanceFailed: Boolean(evmAllowanceFailed),
    evmSellBaseRaw,
    nativeGasBalance: wallet && typeof p.chainBalance === 'function' ? p.chainBalance(wallet, chainKey) : null,
    supportsEvm: Boolean(p.supportsEvm),
    evmConfig: p.evmConfig || null,
    sellIsNative: Boolean(hasSell && (chainKey === 'sol'
      ? sellToken.contractAddress === p.solNativeMint
      : typeof p.isEvmNativeSentinel === 'function' && p.isEvmNativeSentinel(sellToken.contractAddress))),
    limits: p.limits || {}
  });
  return describeLimitSubmitCode({
    code: resolved.code,
    params: resolved.params || {},
    symbol: hasSell ? sellToken.symbol : '',
    chain: chainKey,
    formatBal: typeof p.formatBal === 'function' ? p.formatBal : undefined
  });
}
