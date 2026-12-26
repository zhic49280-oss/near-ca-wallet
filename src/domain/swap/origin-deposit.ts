// Domain 层 · Swap 源链充值转出计划：判定该用哪条链的哪种转出（纯函数）。
// 真实构建/签名/广播由上层注入的 Chains 端口执行（NEAR/EVM/Solana/Pearl/Bitcoin transfer.mjs），
// 这里只决定“哪条路径 + 需要哪些参数”，并在不支持时给出稳定错误码。

import { SOL_NATIVE_MINT } from './execution.ts';

type TrFn = (zh: string, en: string) => string;

/** 源链代币（本模块只读这些字段）。 */
export interface OriginDepositTokenLike {
  blockchain?: string;
  contractAddress?: string;
  symbol?: string;
  decimals?: number;
  [field: string]: unknown;
}

/** 源链转出计划（按 kind 取字段；不支持时带稳定 code）。 */
export interface OriginDepositPlan {
  kind: string;
  code?: string;
  chain: string;
  tokenContract?: string;
  tokenSymbol?: string;
  decimals?: number;
}

/** 转出端口可用性判定结果。 */
export interface OriginDepositDispatchPlan {
  kind: string;
  chain: string;
  available: boolean;
  code: string | null;
  reason: string | null;
}

const EVM_LIKE_CHAINS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];

/** 是否原生 SOL（无合约地址 / wrapped SOL mint / 符号 SOL）。 */
export function isNativeSolToken(token: OriginDepositTokenLike | null | undefined): boolean {
  if (!token) return false;
  const contract = String(token.contractAddress || '');
  if (!contract) return true;
  if (contract === SOL_NATIVE_MINT) return true;
  return String(token.symbol || '').toUpperCase() === 'SOL';
}

/**
 * 源链转出计划。
 * 返回 { kind, chain, tokenContract, tokenSymbol, nativeAmountField, ... }：
 * - near_native: NEAR 原生（amountNear）；1Click/Intents 入金执行时会先包成 wNEAR 再 ft_transfer。
 * - near_nep141: NEAR NEP-141（tokenContract/decimals/amount）
 * - sol_native / sol_spl
 * - prl / btc（UTXO，feeDeductMode=extra）
 * - evm（原生或 ERC-20）
 * - unsupported（带 code，上层抛错，绝不伪造成功）
 */
export function planOriginDeposit({ fromToken = null, evmChainKeys = EVM_LIKE_CHAINS }: { fromToken?: OriginDepositTokenLike | null; evmChainKeys?: string[] } = {}): OriginDepositPlan {
  if (!fromToken) return { kind: 'unsupported', code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED', chain: '' };
  const bc = String(fromToken.blockchain || '').toLowerCase();
  const tokenContract = fromToken.contractAddress || '';
  const tokenSymbol = fromToken.symbol || '';
  if (bc === 'near' && tokenSymbol === 'NEAR') {
    return { kind: 'near_native', chain: bc, tokenContract: '', tokenSymbol, decimals: 24 };
  }
  if (bc === 'near' && tokenContract) {
    return { kind: 'near_nep141', chain: bc, tokenContract, tokenSymbol, decimals: fromToken.decimals };
  }
  if (bc === 'sol') {
    return isNativeSolToken(fromToken)
      ? { kind: 'sol_native', chain: bc, tokenContract: '', tokenSymbol, decimals: 9 }
      : { kind: 'sol_spl', chain: bc, tokenContract, tokenSymbol, decimals: fromToken.decimals || 6 };
  }
  if (bc === 'prl') return { kind: 'prl', chain: bc, tokenContract: '', tokenSymbol, decimals: fromToken.decimals || 8 };
  if (bc === 'btc') return { kind: 'btc', chain: bc, tokenContract: '', tokenSymbol, decimals: fromToken.decimals || 8 };
  const keys = Array.isArray(evmChainKeys) ? evmChainKeys : EVM_LIKE_CHAINS;
  if (keys.includes(bc)) return { kind: 'evm', chain: bc, tokenContract, tokenSymbol, decimals: fromToken.decimals };
  return { kind: 'unsupported', code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED', chain: bc, tokenContract, tokenSymbol };
}

/** 不支持的源链转出文案（与旧层一致）。 */
export function describeUnsupportedOriginDeposit({ chain }: { chain?: string } = {}, t?: TrFn | null): string {
  const tr = typeof t === 'function' ? t : (zh: string) => zh;
  const bc = String(chain || '').toUpperCase();
  return tr(
    `暂不支持从 ${bc} 自动发送源链交易`,
    `Auto origin deposit from ${bc} is unavailable`
  );
}

const DISPATCHABLE_KINDS = ['near_native', 'near_nep141', 'sol_native', 'sol_spl', 'evm', 'prl', 'btc'];

/**
 * 转出端口可用性判定（发网络前的最后一道闸）：kind 有了，还要确认对应的 Chains 端口真的接通。
 * 输入：{ kind, chain, hasRunner, evmChainKeys, hasNearNep141Transfer }
 * 输出：{ kind, chain, available, code, reason }
 * - unknown_kind：planOriginDeposit 给的 kind 不认识；
 * - runner_missing：旧层没有对应 runner（hasRunner=false，未传则视为未知、不拦截）；
 * - near_nep141_runner_missing / evm_chain_unsupported：该链的端口未注册；
 * 不可用时调用方必须抛 describeUnsupportedOriginDeposit，绝不放行假执行。
 */
export function planOriginDepositDispatch({
  kind = '',
  chain = '',
  hasRunner = null,
  evmChainKeys = EVM_LIKE_CHAINS,
  hasNearNep141Transfer = null
}: {
  kind?: string;
  chain?: string;
  hasRunner?: boolean | null;
  evmChainKeys?: string[];
  hasNearNep141Transfer?: boolean | null;
} = {}): OriginDepositDispatchPlan {
  const key = String(kind || '');
  const bc = String(chain || '').toLowerCase();
  if (!DISPATCHABLE_KINDS.includes(key)) {
    return { kind: key, chain: bc, available: false, code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED', reason: 'unknown_kind' };
  }
  if (hasRunner === false) {
    return { kind: key, chain: bc, available: false, code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED', reason: 'runner_missing' };
  }
  if (key === 'near_nep141' && hasNearNep141Transfer === false) {
    return { kind: key, chain: bc, available: false, code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED', reason: 'near_nep141_runner_missing' };
  }
  if (key === 'evm') {
    const keys = (Array.isArray(evmChainKeys) ? evmChainKeys : EVM_LIKE_CHAINS).map((item) => String(item || '').toLowerCase());
    if (!keys.includes(bc)) {
      return { kind: key, chain: bc, available: false, code: 'SWAP_ORIGIN_DEPOSIT_UNSUPPORTED', reason: 'evm_chain_unsupported' };
    }
  }
  return { kind: key, chain: bc, available: true, code: null, reason: null };
}
