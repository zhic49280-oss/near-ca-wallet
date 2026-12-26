import { LIQUID_STAKING_EXIT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Chains 层 · 多链质押执行端口与回退执行器（NEAR / Solana / EVM / Arc / HyperEVM）。
// 持有钱包余额读取与签名调用组装，不依赖 Domain / UI。
//
// 类型口径（迁移自 staking-exec.mjs，执行分支与金额/单位换算零变化）：
// - `StakingWallet` / `StakePool` 描述钱包缓存与质押池的真实只读字段；
// - `StakingExecutionPorts` 是 Domain 注入的完整能力面（RPC、签名、DEX、EVM 库）；
// - `StakePlan` 是「原生还是 wrapped 全额」的本地决策结果，不参与链上请求。

import { say } from './errors.ts';
import type { NearTranslate } from './transfer.ts';

/** NEP-141 余额缓存条目（formatted 为人类可读数量，raw 为最小单位）。 */
export interface StakingTokenBalance {
  raw?: unknown;
  formatted?: number;
  [field: string]: unknown;
}

/** 钱包记录（质押执行读取多链余额与签名凭据）。 */
export interface StakingWallet {
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  nearPublicKey?: string | null;
  nearPrivateKey?: string | null;
  nearBalance?: number | null;
  solAddress?: string | null;
  solPrivateSeedHex?: string | null;
  evmPrivateKey?: string | null;
  nearNep141Balances?: Record<string, StakingTokenBalance | number> | null;
  nep141Balances?: Record<string, StakingTokenBalance | number> | null;
  splBalances?: Record<string, number | null | undefined> | null;
  erc20Balances?: Record<string, unknown> | null;
  nativeBalances?: Record<string, number | null | undefined> | null;
  [field: string]: unknown;
}

/** 质押池定义（pool-registry 的只读子集；未使用的字段原样忽略）。 */
export interface StakePool {
  id: string;
  chain: string;
  chainLabel?: string;
  inSymbol: string;
  outSymbol: string;
  decimals?: number;
  contract?: string;
  tokenContract?: string;
  inputMint?: string;
  mintOut?: string;
  lockerAddress?: string;
  isTokenStake?: boolean;
  useNativeOrPrecompile?: boolean;
  isNativeWrapSupply?: boolean;
  isBurrowSupply?: boolean;
  isErc4626?: boolean;
  isAaveV3?: boolean;
  isKyberSwapStake?: boolean;
  isJupiterDao?: boolean;
  [field: string]: unknown;
}

/** 资金来源计划：`effectiveIsNative` 决定走原生币还是 wrapped 全额。 */
export interface StakePlan {
  effectiveIsNative: boolean;
  effectiveTokenBal: number;
}

/** 读取钱包某链原生余额端口。 */
export type StakingResolveChainBalance = (wallet: StakingWallet, chain: string) => number;

/** ethers Interface 契约（只用到 encodeFunctionData）。 */
export interface EthersInterfaceLike {
  encodeFunctionData(name: string, values: unknown[]): string;
}

/** ethers 库最小契约（只在注入边界使用，模块内不 import ethers）。 */
export interface EthersLike {
  Interface: new (abis: string[]) => EthersInterfaceLike;
}

/** NEAR 质押调用端口（供 Domain 编排及 Chains 质押会话复用）。 */
export interface NearCallPorts {
  readChainBalance(chain: string): number;
  readWrappedBalance(contract: string): number;
  readWrappedRaw(contract: string): Promise<bigint | null>;
  ensureStorage(params: { tokenContract: string; depositYocto: string }): Promise<unknown>;
  nearCall(call: Record<string, unknown>): Promise<string>;
  fromBaseUnits(raw: string, decimals: number): string | number;
}

/** `createNearCallPorts` 入参。 */
export interface NearCallPortsParams {
  wallet?: StakingWallet | null;
  accountId?: string;
  resolveChainBalance?: StakingResolveChainBalance;
  viewContractCall?: (contract: string, method: string, args: Record<string, unknown>) => Promise<unknown>;
  signFunctionCall?: (params: Record<string, unknown>) => Promise<string>;
  ensureStorage?: (wallet: StakingWallet, accountId: string, tokenContract: string, depositYocto: string) => Promise<unknown>;
  fromBaseUnits?: (raw: string, decimals: number) => string | number;
}

/** Domain `executeEarnStake` 所需完整端口。 */
export interface EarnExecutionPorts extends NearCallPorts {
  t?: NearTranslate;
  explorerBase?: string;
  findPool?: (poolId: string) => StakePool | null | undefined;
  readTokenBalance(pool: StakePool): number;
  validateBalance(args: { chain: string; tokenSymbol: string; amount: unknown; isNative: boolean; tokenBalance?: unknown }): void;
  ensureSigningKeys(): Promise<unknown>;
}

/** `createEarnExecutionPorts` 入参。 */
export interface EarnExecutionPortsParams extends NearCallPortsParams {
  t?: NearTranslate;
  explorerBase?: string;
  findPool?: (poolId: string) => StakePool | null | undefined;
  validateBalance?: (args: { chain: string; tokenSymbol: string; amount: unknown; isNative: boolean; tokenBalance?: unknown }) => void;
  ensureSigningKeys?: (wallet: StakingWallet) => Promise<unknown>;
}

/** 多链质押执行时 Domain 注入的完整能力面。 */
export interface StakingExecutionPorts {
  t: NearTranslate;
  explorerBase: string;
  zeroAddress: string;
  nativeEvmSentinel: string;
  wsolMint: string;
  defaultGasBuffers: Record<string, number>;
  findPool(poolId: string): StakePool | null | undefined;
  resolveChainBalance: StakingResolveChainBalance;
  validateBalance(args: { wallet: StakingWallet; chain: string; tokenSymbol: string; amount: unknown; isNative: boolean; tokenBalance?: unknown }): void;
  ensureSigningKeys(wallet: StakingWallet): Promise<unknown>;
  toBaseUnits(amount: unknown, decimals: number): string;
  fromBaseUnits(raw: string, decimals: number): string | number;
  viewContractCall(contract: string, method: string, args: Record<string, unknown>): Promise<unknown>;
  signFunctionCall(params: Record<string, unknown>): Promise<string>;
  ensureStorage(wallet: StakingWallet, accountId: string, tokenContract: string, depositYocto: string): Promise<unknown>;
  requireNearStakeChains(name: string): {
    executeNearStakeSession(args: {
      pool: StakePool;
      amount: number | string;
      lockDays: number;
      ports: NearCallPorts & { translate?: NearTranslate };
    }): Promise<string>;
  };
  requireSolanaChains(name: string): {
    buildJupiterDaoLockInstructions(args: Record<string, unknown>): Promise<{ instructions: unknown[] }>;
  };
  callSolanaRpc: (...args: unknown[]) => Promise<unknown>;
  buildAndBroadcastSolanaInstructions(args: {
    wallet: StakingWallet;
    instructions: unknown[];
  }): Promise<{ txHash?: string } & Record<string, unknown>>;
  quoteSolanaJupiterSwap(args: Record<string, unknown>): Promise<unknown>;
  executeSolanaJupiterSwap(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  getEthersLib(): EthersLike | null;
  resolveWalletEvmSender(wallet: StakingWallet, ethersLib: EthersLike): string;
  quoteEvmDexSwap(args: Record<string, unknown>): Promise<
    { ok?: boolean; error?: string; routeSource?: unknown; routeData?: unknown } & Record<string, unknown>
  >;
  executeEvmDexSwap(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  sendEvmContractCall(args: Record<string, unknown>): Promise<{ txHash?: string } & Record<string, unknown>>;
  waitForEvmTxConfirmation(chain: string, txHash: string, timeoutMs: number): Promise<unknown>;
}

/** `executeLegacyMultiChainStaking` 入参。 */
export interface LegacyMultiChainStakingParams {
  wallet?: StakingWallet | null;
  poolId?: string;
  amount?: number | string;
  lockDays?: number;
  slippageBps?: number;
  referral?: string;
  tokenBalance?: number | null;
  ports?: StakingExecutionPorts;
}

/** 质押执行结果（各链分支共有的字段，其余回执字段原样透传）。 */
export interface StakeExecutionResult {
  poolId?: string;
  inSymbol?: string;
  outSymbol?: string;
  amount: number;
  txHash?: string;
  explorerUrl?: string;
  [field: string]: unknown;
}

/** 读取钱包在指定质押池的输入代币可用余额。 */
export function resolveWalletPoolTokenBalance(
  wallet: StakingWallet | null | undefined,
  pool: StakePool | null | undefined,
  resolveChainBalance: StakingResolveChainBalance
): number {
  if (!wallet || !pool) return 0;
  if (pool.useNativeOrPrecompile || !pool.isTokenStake) {
    return resolveChainBalance(wallet, pool.chain);
  }
  if (pool.chain === 'near' && pool.tokenContract) {
    const nepMap = wallet.nearNep141Balances || wallet.nep141Balances || {};
    const entry = nepMap[pool.tokenContract];
    if (entry && typeof entry === 'object' && typeof entry.formatted === 'number' && Number.isFinite(entry.formatted)) return entry.formatted;
    if (typeof entry === 'number' && Number.isFinite(entry)) return entry;
    return 0;
  }
  if (pool.chain === 'sol' && (pool.inputMint || pool.tokenContract)) {
    const mintKey = (pool.tokenContract || pool.inputMint) as string;
    const v = wallet.splBalances ? wallet.splBalances[mintKey] : null;
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  }
  if (pool.tokenContract && wallet.erc20Balances) {
    const cKey = String(pool.chain).toLowerCase();
    const addrLower = String(pool.tokenContract).toLowerCase();
    const map = wallet.erc20Balances;
    const flat = map[`${cKey}_${addrLower}`];
    if (typeof flat === 'number' && Number.isFinite(flat)) return flat;
    const nestedMap = map[cKey];
    const nested = nestedMap && typeof nestedMap === 'object'
      ? (nestedMap as Record<string, unknown>)[addrLower]
      : undefined;
    if (typeof nested === 'number' && Number.isFinite(nested)) return nested;
  }
  return 0;
}

/** 读取 NEP-141 缓存条目（裸数字条目没有 formatted/raw 字段，按旧层语义视为空）。 */
function readNearTokenEntry(
  map: Record<string, StakingTokenBalance | number> | null | undefined,
  contract: string
): StakingTokenBalance | null {
  const entry = map ? map[contract] : undefined;
  return entry && typeof entry === 'object' ? entry : null;
}

/** 构造 NEAR 质押调用端口（供 Domain 编排及 Chains 质押会话复用）。 */
export function createNearCallPorts({
  wallet,
  accountId,
  resolveChainBalance,
  viewContractCall,
  signFunctionCall,
  ensureStorage,
  fromBaseUnits
}: NearCallPortsParams = {}): NearCallPorts {
  const w = wallet as StakingWallet;
  const readBalance = resolveChainBalance as StakingResolveChainBalance;
  const view = viewContractCall as (contract: string, method: string, args: Record<string, unknown>) => Promise<unknown>;
  const sign = signFunctionCall as (params: Record<string, unknown>) => Promise<string>;
  const storage = ensureStorage as (wallet: StakingWallet, accountId: string, tokenContract: string, depositYocto: string) => Promise<unknown>;
  const fromRaw = fromBaseUnits as (raw: string, decimals: number) => string | number;
  const acct = accountId as string;
  return {
    readChainBalance: (chain) => readBalance(w, chain),
    readWrappedBalance: (contract) => Number(readNearTokenEntry(w?.nearNep141Balances, contract)?.formatted || 0),
    readWrappedRaw: async (contract) => {
      const cached = contract ? readNearTokenEntry(w?.nearNep141Balances, contract)?.raw : null;
      if (cached) return BigInt(String(cached));
      const viewed = await view(contract, 'ft_balance_of', { account_id: acct }).catch(() => null);
      return viewed !== null && viewed !== undefined && /^\d+$/.test(String(viewed).trim())
        ? BigInt(String(viewed).trim())
        : null;
    },
    ensureStorage: ({ tokenContract, depositYocto }) => storage(w, acct, tokenContract, depositYocto),
    nearCall: (call) => sign({
      accountId: acct,
      publicKeyStr: w.nearPublicKey,
      privateKeyStr: w.nearPrivateKey,
      ...call
    }),
    fromBaseUnits: fromRaw
  };
}

/** 构造 Domain `executeEarnStake` 所需完整端口。 */
export function createEarnExecutionPorts({
  wallet,
  t,
  explorerBase,
  findPool,
  resolveChainBalance,
  validateBalance,
  ensureSigningKeys,
  viewContractCall,
  signFunctionCall,
  ensureStorage,
  fromBaseUnits
}: EarnExecutionPortsParams = {}): EarnExecutionPorts {
  const w = wallet as StakingWallet;
  const accountId = w ? (w.nearNamedAccount || w.nearAddress) : '';
  const validate = validateBalance as (args: { wallet: StakingWallet; chain: string; tokenSymbol: string; amount: unknown; isNative: boolean; tokenBalance?: unknown }) => void;
  const ensureKeys = ensureSigningKeys as (wallet: StakingWallet) => Promise<unknown>;
  return {
    ...createNearCallPorts({
      wallet,
      accountId: accountId as string,
      resolveChainBalance,
      viewContractCall,
      signFunctionCall,
      ensureStorage,
      fromBaseUnits
    }),
    t,
    explorerBase,
    findPool,
    readTokenBalance: (pool) => resolveWalletPoolTokenBalance(w, pool, resolveChainBalance as StakingResolveChainBalance),
    validateBalance: ({ chain, tokenSymbol, amount, isNative, tokenBalance }) => validate({
      wallet: w, chain, tokenSymbol, amount, isNative, tokenBalance
    }),
    ensureSigningKeys: () => ensureKeys(w)
  };
}

function stakeResult(explorerBase: string, pool: StakePool, amount: number | string, txHash: string): StakeExecutionResult {
  return {
    txHash,
    explorerUrl: `${explorerBase}${txHash}`,
    poolId: pool.id,
    inSymbol: pool.inSymbol,
    outSymbol: pool.outSymbol,
    amount: Number(amount)
  };
}

function resolveEffectiveSource(
  wallet: StakingWallet,
  pool: StakePool,
  amount: number | string,
  resolvedTokenBal: number
): StakePlan {
  let effectiveIsNative = !pool.isTokenStake || Boolean(pool.useNativeOrPrecompile);
  let effectiveTokenBal = resolvedTokenBal;
  if ((pool.isBurrowSupply || pool.isAaveV3) && pool.isNativeWrapSupply) {
    const addrLower = String(pool.tokenContract || '').toLowerCase();
    let wrappedBal: number;
    if (pool.isBurrowSupply) {
      const entry = wallet.nearNep141Balances?.[pool.tokenContract as string];
      wrappedBal = Number((entry && typeof entry === 'object' ? entry.formatted : undefined) || 0);
    } else {
      const map = wallet.erc20Balances;
      const flat = map ? map[`${pool.chain}_${addrLower}`] : undefined;
      const nestedMap = map ? map[pool.chain] : undefined;
      const nested = nestedMap && typeof nestedMap === 'object'
        ? (nestedMap as Record<string, unknown>)[addrLower]
        : undefined;
      wrappedBal = Number(flat ?? nested ?? 0);
    }
    if (wrappedBal >= Number(amount)) {
      effectiveIsNative = false;
      effectiveTokenBal = wrappedBal;
    } else if (wrappedBal > 0) {
      const nativeAvail = Number(wallet.nativeBalances?.[pool.chain] ?? (pool.chain === 'near' ? wallet.nearBalance : 0) ?? 0);
      if (wrappedBal + nativeAvail >= Number(amount)) {
        effectiveIsNative = false;
        effectiveTokenBal = wrappedBal + nativeAvail;
      } else {
        effectiveIsNative = true;
      }
    } else {
      effectiveIsNative = true;
    }
  }
  return { effectiveIsNative, effectiveTokenBal };
}

/** 多链质押执行（NEAR 回退 + Solana Jupiter DAO/LST + EVM KyberSwap/ERC-4626/Aave V3/Lido）。 */
export async function executeLegacyMultiChainStaking({
  wallet,
  poolId,
  amount,
  lockDays = 181,
  slippageBps = LIQUID_STAKING_EXIT_SLIPPAGE_BPS,
  referral,
  tokenBalance = null,
  ports
}: LegacyMultiChainStakingParams = {}): Promise<StakeExecutionResult> {
  const {
    t,
    explorerBase,
    zeroAddress,
    nativeEvmSentinel,
    wsolMint,
    defaultGasBuffers,
    findPool,
    resolveChainBalance,
    validateBalance,
    ensureSigningKeys,
    toBaseUnits,
    fromBaseUnits,
    viewContractCall,
    signFunctionCall,
    ensureStorage,
    requireNearStakeChains,
    requireSolanaChains,
    callSolanaRpc,
    buildAndBroadcastSolanaInstructions,
    quoteSolanaJupiterSwap,
    executeSolanaJupiterSwap,
    getEthersLib,
    resolveWalletEvmSender,
    quoteEvmDexSwap,
    executeEvmDexSwap,
    sendEvmContractCall,
    waitForEvmTxConfirmation
  } = ports as StakingExecutionPorts;

  if (!wallet) throw new Error(say(t, '钱包对象不可用', 'Wallet is required'));
  const pool = findPool(poolId as string);
  if (!pool) throw new Error(say(t, `不支持的质押池: ${poolId}`, `Unsupported staking pool: ${poolId}`));

  const resolvedTokenBal = tokenBalance !== null && tokenBalance !== undefined
    ? tokenBalance
    : resolveWalletPoolTokenBalance(wallet, pool, resolveChainBalance);
  const { effectiveIsNative, effectiveTokenBal } = resolveEffectiveSource(wallet, pool, amount as number, resolvedTokenBal);

  validateBalance({
    wallet,
    chain: pool.chain,
    tokenSymbol: pool.inSymbol,
    amount,
    isNative: effectiveIsNative,
    tokenBalance: effectiveIsNative ? null : effectiveTokenBal
  });

  await ensureSigningKeys(wallet);

  if (pool.chain === 'near') {
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(say(t, 'NEAR 私钥不可用', 'NEAR private key unavailable'));
    }
    const txHash = await requireNearStakeChains('executeNearStakeSession').executeNearStakeSession({
      pool,
      amount: amount as number,
      lockDays,
      ports: {
        ...createNearCallPorts({
          wallet, accountId, resolveChainBalance, viewContractCall, signFunctionCall, ensureStorage, fromBaseUnits
        }),
        translate: t
      }
    });
    return stakeResult(explorerBase, pool, amount as number, txHash);
  }

  const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);

  if (pool.chain === 'sol') {
    if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
      throw new Error(say(t, 'Solana 账户地址不可用', 'Solana address unavailable'));
    }
    if (pool.isTokenStake) {
      const solGas = resolveChainBalance(wallet, 'sol');
      if (solGas < defaultGasBuffers.sol) {
        throw new Error(say(t, `SOL 余额不足以支付交易费 (当前: ${solGas.toFixed(4)} SOL)`, `Insufficient SOL for gas (Available: ${solGas.toFixed(4)} SOL)`));
      }
    }
    if (pool.isJupiterDao) {
      const plan = await requireSolanaChains('buildJupiterDaoLockInstructions').buildJupiterDaoLockInstructions({
        owner: wallet.solAddress,
        voterProgramId: pool.contract || undefined,
        lockerAddress: pool.lockerAddress || undefined,
        jupMint: pool.tokenContract || pool.inputMint || undefined,
        amountRaw: toBaseUnits(amount, pool.decimals || 6),
        runRpc: callSolanaRpc
      });
      const res = await buildAndBroadcastSolanaInstructions({ wallet, instructions: plan.instructions });
      if (!res || !res.txHash) {
        const err = new Error(say(t, 'Solana 交易未返回签名，未确认成功', 'Solana transaction returned no signature')) as Error & { code?: string };
        err.code = 'SOLANA_TX_HASH_MISSING';
        throw err;
      }
      return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
    }
    const inMint = pool.inputMint || pool.tokenContract || wsolMint;
    const quote = await quoteSolanaJupiterSwap({
      inputMint: inMint,
      outputMint: pool.mintOut,
      amountRaw: toBaseUnits(amount, pool.decimals || 9),
      slippageBps,
      platformFeeBps: 0
    });
    const res = await executeSolanaJupiterSwap({
      wallet,
      quoteResponse: quote,
      wrapAndUnwrapSol: !pool.isTokenStake,
      tokenBalance: pool.isTokenStake ? resolvedTokenBal : null
    });
    return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
  }

  if (!wallet.evmPrivateKey && !hasNearMpc) {
    throw new Error(say(t, 'EVM 账户地址不可用', 'EVM address unavailable'));
  }
  const ethersLib = getEthersLib();
  if (!ethersLib) throw new Error(say(t, '签名组件未就绪，请稍后重试', 'Signing engine not ready. Please try again.'));
  const evmSender = resolveWalletEvmSender(wallet, ethersLib);

  let res: Record<string, unknown>;
  if (pool.isKyberSwapStake) {
    const amountRaw = toBaseUnits(amount, pool.decimals || 18);
    const q = await quoteEvmDexSwap({
      chainKey: pool.chain, srcToken: nativeEvmSentinel, destToken: pool.contract,
      amountRaw, srcDecimals: 18, destDecimals: 18, slippageBps, feeBps: 0
    });
    if (!q || !q.ok) throw new Error((q && q.error) || say(t, 'HyperEVM 质押报价失败', 'HyperEVM staking quote failed'));
    res = await executeEvmDexSwap({
      wallet, chainKey: pool.chain, routeSource: q.routeSource, routeData: q.routeData,
      srcToken: nativeEvmSentinel, destToken: pool.contract, amountRaw, srcDecimals: 18, slippageBps, feeBps: 0
    });
  } else if (pool.isErc4626) {
    if (pool.isTokenStake) {
      const gasBal = resolveChainBalance(wallet, pool.chain);
      if (gasBal < (defaultGasBuffers[pool.chain] || 0.002)) {
        throw new Error(say(t, `${pool.chainLabel} 原生 Gas 不足`, `Insufficient native gas on ${pool.chainLabel}`));
      }
    }
    const rawAssets = toBaseUnits(amount, pool.decimals || 6);
    const data = new ethersLib.Interface(['function deposit(uint256 assets, address receiver) returns (uint256)']).encodeFunctionData('deposit', [rawAssets, evmSender]);
    res = await sendEvmContractCall({
      wallet, chainKey: pool.chain, to: pool.contract, data, value: '0',
      approvalToken: pool.tokenContract, spender: pool.contract, approvalAmount: rawAssets
    });
  } else if (pool.isAaveV3) {
    const gasBal = resolveChainBalance(wallet, pool.chain);
    const minGas = pool.chain === 'eth' ? 0.005 : (defaultGasBuffers[pool.chain] || 0.002);
    if (gasBal < minGas) throw new Error(say(t, `${pool.chainLabel} ETH Gas 余额不足`, `Insufficient ETH gas on ${pool.chainLabel}`));
    const rawAssets = toBaseUnits(amount, pool.decimals || 6);
    if (pool.isNativeWrapSupply) {
      const addrLower = String(pool.tokenContract || '').toLowerCase();
      const map = wallet.erc20Balances;
      const flat = map ? map[`${pool.chain}_${addrLower}`] : undefined;
      const nestedMap = map ? map[pool.chain] : undefined;
      const nested = nestedMap && typeof nestedMap === 'object'
        ? (nestedMap as Record<string, unknown>)[addrLower]
        : undefined;
      const wethBal = Number(flat ?? nested ?? 0);
      const amountWei = BigInt(rawAssets);
      const wethRaw = BigInt(toBaseUnits(Math.max(0, Number.isFinite(wethBal) ? wethBal : 0), 18));
      if (wethRaw < amountWei) {
        const shortfallWeiBig = amountWei - wethRaw;
        const shortfallHuman = Number(fromBaseUnits(shortfallWeiBig.toString(), 18));
        if (gasBal < shortfallHuman + minGas) {
          throw new Error(say(t, `${pool.chainLabel} ETH 余额不足以完成 Wrap 与 Supply Gas`, `Insufficient ${pool.chainLabel} ETH for wrap + supply gas`));
        }
        if (shortfallWeiBig > 0n) {
          const wrapRes = await sendEvmContractCall({ wallet, chainKey: pool.chain, to: pool.tokenContract, data: '0xd0e30db0', value: shortfallWeiBig.toString() });
          if (!wrapRes || !wrapRes.txHash) {
            throw new Error(say(t, '封装 ETH 未完成，已取消存入', 'ETH wrap did not complete; supply cancelled'));
          }
          await waitForEvmTxConfirmation(pool.chain, wrapRes.txHash, 45000);
        }
      }
    }
    const data = new ethersLib.Interface(['function supply(address asset, uint256 amount, address onBehalfOf, uint16 referralCode)']).encodeFunctionData('supply', [pool.tokenContract, rawAssets, evmSender, 0]);
    res = await sendEvmContractCall({
      wallet, chainKey: pool.chain, to: pool.contract, data, value: '0',
      approvalToken: pool.tokenContract, spender: pool.contract, approvalAmount: rawAssets
    });
  } else {
    const data = new ethersLib.Interface(['function submit(address _referral) payable returns (uint256)']).encodeFunctionData('submit', [referral || zeroAddress]);
    res = await sendEvmContractCall({
      wallet, chainKey: pool.chain, to: pool.contract, data, value: toBaseUnits(amount, pool.decimals || 18)
    });
  }

  return { ...res, poolId: pool.id, inSymbol: pool.inSymbol, outSymbol: pool.outSymbol, amount: Number(amount) };
}
