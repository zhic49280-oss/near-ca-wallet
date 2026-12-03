// Chains 层 · Solana 质押仓位查询、租金回收与质押操作编排。
// 依赖规则：只依赖同层模块，不 import UI / Domain / 旧全局；钱包校验/签名/RPC 由调用方注入。
import {
  buildCloseOrBurnInstructions,
  buildStakeDeactivateInstruction,
  buildStakeWithdrawInstruction,
  classifyReclaimableAccount,
  parseEpochNumber,
  parseJupiterEscrowAccount,
  parseNativeStakeAccounts,
  parseOwnedTokenAccounts,
  summarizeReclaimableAccounts
} from './accounts.ts';
import {
  SOLANA_RENT_FEE_PER_BATCH_SOL,
  planReclaimBatches,
  scanReclaimableTokenAccounts,
  summarizeReclaimResult
} from './rent.ts';
import type { SolanaReclaimSummary, SolanaReclaimTarget } from './rent.ts';
import { findProgramDerivedAddress } from './pda.ts';
import { resolveStakeWithdrawLamports } from './staking.ts';

const JUP_VOTER_PROGRAM_ID = 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj';
const JUP_LOCKER_ADDR = 'CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN';
const STAKE_PROGRAM_ID = 'Stake11111111111111111111111111111111111111';

/** 注入的只读 RPC 端口。 */
export type SolanaOpsRunRpc = (method: string, params: unknown[], timeoutMs?: number) => Promise<unknown>;

/** 注入的地址解码端口（Infra bytes）。 */
export type SolanaOpsBase58Decode = (value: string) => Uint8Array;
export type SolanaOpsBase64ToBytes = (value: string) => Uint8Array;

/** 注入的用户文案端口。 */
export type SolanaOpsTranslate = (zh: string, en: string) => string;

/** 可覆盖的同层函数表（旧层组合根注入；缺省用本模块 import 的实现）。 */
export interface SolanaOpsChains {
  findProgramDerivedAddress?: typeof findProgramDerivedAddress;
  parseEpochNumber?: typeof parseEpochNumber;
  parseJupiterEscrowAccount?: typeof parseJupiterEscrowAccount;
  parseNativeStakeAccounts?: typeof parseNativeStakeAccounts;
  scanReclaimableTokenAccounts?: typeof scanReclaimableTokenAccounts;
  parseOwnedTokenAccounts?: typeof parseOwnedTokenAccounts;
  classifyReclaimableAccount?: typeof classifyReclaimableAccount;
  summarizeReclaimableAccounts?: typeof summarizeReclaimableAccounts;
  planReclaimBatches?: typeof planReclaimBatches;
  SOLANA_RENT_FEE_PER_BATCH_SOL?: number;
  buildCloseOrBurnInstructions?: typeof buildCloseOrBurnInstructions;
  summarizeReclaimResult?: typeof summarizeReclaimResult;
  buildStakeDeactivateInstruction?: typeof buildStakeDeactivateInstruction;
  buildStakeWithdrawInstruction?: typeof buildStakeWithdrawInstruction;
  resolveStakeWithdrawLamports?: typeof resolveStakeWithdrawLamports;
}

/** 注入的钱包对象（只声明本模块读写的字段）。 */
export interface SolanaOpsWallet {
  solAddress?: string;
  [field: string]: unknown;
}

/** 余额校验端口入参。 */
export interface SolanaOpsValidateBalanceArgs {
  wallet: SolanaOpsWallet;
  chain: string;
  tokenSymbol: string;
  amount: number;
  isNative: boolean;
  tokenBalance: number;
}

/** 签名广播端口。 */
export type SolanaOpsBuildAndBroadcast = (args: {
  wallet: SolanaOpsWallet;
  instructions: unknown[];
}) => Promise<{ txHash: string }>;

/** `fetchSolanaAccountStakingPositions` 入参。 */
export interface SolanaPositionsArgs {
  solAddress?: unknown;
  chains?: SolanaOpsChains | null;
  base58Decode?: SolanaOpsBase58Decode;
  base64ToBytes?: SolanaOpsBase64ToBytes;
  runRpc?: SolanaOpsRunRpc;
  now?: () => number;
}

export async function fetchSolanaAccountStakingPositions({
  solAddress,
  chains = null,
  base58Decode,
  base64ToBytes,
  runRpc,
  now = () => Date.now()
}: SolanaPositionsArgs = {}) {
  const addr = String(solAddress || '').trim();
  if (!addr) return [];
  const decode58 = base58Decode as SolanaOpsBase58Decode;
  const decode64 = base64ToBytes as SolanaOpsBase64ToBytes;
  const callRpc = runRpc as SolanaOpsRunRpc;
  const pdaFn = (chains && chains.findProgramDerivedAddress) || findProgramDerivedAddress;
  const parseEpochFn = (chains && chains.parseEpochNumber) || parseEpochNumber;
  const parseEscrowFn = (chains && chains.parseJupiterEscrowAccount) || parseJupiterEscrowAccount;
  const parseStakeFn = (chains && chains.parseNativeStakeAccounts) || parseNativeStakeAccounts;

  let ownerBytes: Uint8Array;
  try {
    ownerBytes = decode58(addr);
    if (!ownerBytes || ownerBytes.length !== 32) return [];
  } catch (_) {
    return [];
  }

  const positions: Array<Record<string, unknown>> = [];
  try {
    const escrowPda = await pdaFn({
      seeds: [new TextEncoder().encode('Escrow'), decode58(JUP_LOCKER_ADDR), ownerBytes],
      programId: decode58(JUP_VOTER_PROGRAM_ID)
    });

    const [escrowRes, stakeAccountsRes, epochInfoRes] = await Promise.all([
      callRpc('getAccountInfo', [escrowPda.address, { encoding: 'base64' }]).catch(() => null),
      callRpc('getProgramAccounts', [
        STAKE_PROGRAM_ID,
        { encoding: 'jsonParsed', filters: [{ memcmp: { offset: 12, bytes: addr } }] }
      ], 6000).catch(() => null),
      callRpc('getEpochInfo', [], 3500).catch(() => null)
    ]);
    const currentEpoch = parseEpochFn(epochInfoRes);

    const escrowValue = escrowRes ? (escrowRes as { value?: { data?: unknown[] } | null }).value : null;
    const escrowData = escrowValue && escrowValue.data && escrowValue.data[0];
    if (escrowData) {
      const escrow = parseEscrowFn(decode64(String(escrowData)));
      if (escrow && escrow.amountRaw > 0n) {
        const stakedJup = Number(escrow.amountRaw) / 1e6;
        if (Number.isFinite(stakedJup) && stakedJup > 0.00001) {
          positions.push({
            type: 'jupiter_dao',
            poolId: 'jupiter_jup',
            chain: 'sol',
            symbol: 'JUP',
            title: 'Jupiter DAO (ASR)',
            subtitle: escrowPda.address,
            amount: stakedJup,
            totalAmount: stakedJup,
            isMaxLock: escrow.isMaxLock,
            escrowEndsAtSec: escrow.escrowEndsAtSec,
            canWithdraw: !escrow.isMaxLock && Math.floor(now() / 1000) >= escrow.escrowEndsAtSec,
            amountText: `${stakedJup.toFixed(4)} JUP`
          });
        }
      }
    }

    positions.push(...parseStakeFn(stakeAccountsRes, currentEpoch));
  } catch (_) {}
  return positions;
}

/** `scanSolanaReclaimableAccountsFlow` 入参。 */
export interface SolanaScanReclaimArgs {
  solAddress?: unknown;
  options?: { priceResolver?: ((mint: string) => number | null | undefined) | null };
  chains?: SolanaOpsChains | null;
  runRpc?: SolanaOpsRunRpc;
  fromBaseUnits?: (raw: string, decimals: number) => string | number;
  translate?: SolanaOpsTranslate | null;
}

export async function scanSolanaReclaimableAccountsFlow({
  solAddress,
  options = {},
  chains = null,
  runRpc,
  fromBaseUnits,
  translate
}: SolanaScanReclaimArgs = {}) {
  const t: SolanaOpsTranslate = typeof translate === 'function' ? translate : (zh) => zh;
  const addr = String(solAddress || '').trim();
  if (!addr) throw new Error(t('当前钱包未绑定 Solana 地址', 'Solana address unavailable'));
  const scanFn = (chains && chains.scanReclaimableTokenAccounts) || scanReclaimableTokenAccounts;
  const parseOwnedFn = (chains && chains.parseOwnedTokenAccounts) || parseOwnedTokenAccounts;
  const classifyFn = (chains && chains.classifyReclaimableAccount) || classifyReclaimableAccount;
  const summarizeFn = (chains && chains.summarizeReclaimableAccounts) || summarizeReclaimableAccounts;
  const priceResolver = typeof options.priceResolver === 'function' ? options.priceResolver : null;
  const fromBase = fromBaseUnits as (raw: string, decimals: number) => string | number;

  try {
    const summary = await scanFn({
      runRpc,
      owner: addr,
      priceResolver,
      toUiAmount: (raw, decimals) => Number(fromBase(raw, decimals)),
      parseAccounts: parseOwnedFn as unknown as (result: unknown) => SolanaReclaimTarget[],
      classifyAccount: classifyFn as unknown as (args: {
        account: SolanaReclaimTarget;
        fallbackProgramId: string;
        priceResolver: ((mint: string) => number | null | undefined) | null;
        toUiAmount: (raw: string, decimals: number) => number;
      }) => SolanaReclaimTarget | null,
      summarizeAccounts: summarizeFn as unknown as (accounts: SolanaReclaimTarget[]) => SolanaReclaimSummary
    });
    return {
      ok: true,
      accounts: summary.accounts,
      emptyCount: summary.emptyCount,
      dustCount: summary.dustCount,
      totalReclaimableSol: summary.totalReclaimableSol
    };
  } catch (err) {
    if (err && (err as { code?: unknown }).code === 'SOLANA_RENT_SCAN_FAILED') {
      throw new Error(t('Solana 网络扫描失败，请稍后重试', 'Solana network scan failed, please retry'));
    }
    throw err;
  }
}

/** `executeSolanaRentReclaimFlow` 入参。 */
export interface SolanaRentReclaimArgs {
  wallet?: SolanaOpsWallet | null;
  accounts?: unknown;
  chains?: SolanaOpsChains | null;
  ensureWalletSigningKeys?: (wallet: SolanaOpsWallet) => Promise<unknown>;
  validateBalance?: (args: SolanaOpsValidateBalanceArgs) => void;
  resolveSolBalance?: (wallet: SolanaOpsWallet) => number;
  buildAndBroadcastInstructions?: SolanaOpsBuildAndBroadcast;
  translate?: SolanaOpsTranslate | null;
}

export async function executeSolanaRentReclaimFlow({
  wallet,
  accounts = [],
  chains = null,
  ensureWalletSigningKeys,
  validateBalance,
  resolveSolBalance,
  buildAndBroadcastInstructions,
  translate
}: SolanaRentReclaimArgs = {}) {
  const t: SolanaOpsTranslate = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet || !wallet.solAddress) {
    throw new Error(t('Solana 地址不可用', 'Solana address unavailable'));
  }
  const planFn = (chains && chains.planReclaimBatches) || planReclaimBatches;
  const feePerBatch = (chains && chains.SOLANA_RENT_FEE_PER_BATCH_SOL) || SOLANA_RENT_FEE_PER_BATCH_SOL;
  const buildIxFn = (chains && chains.buildCloseOrBurnInstructions) || buildCloseOrBurnInstructions;
  const summarizeResultFn = (chains && chains.summarizeReclaimResult) || summarizeReclaimResult;

  const plan = planFn(accounts);
  if (plan.list.length === 0) {
    throw new Error(t('请选择至少一个可回收账户', 'Select at least one account to reclaim'));
  }

  const ensureKeys = ensureWalletSigningKeys as (wallet: SolanaOpsWallet) => Promise<unknown>;
  const checkBalance = validateBalance as (args: SolanaOpsValidateBalanceArgs) => void;
  const solBalance = resolveSolBalance as (wallet: SolanaOpsWallet) => number;
  const broadcast = buildAndBroadcastInstructions as SolanaOpsBuildAndBroadcast;

  await ensureKeys(wallet);
  checkBalance({
    wallet,
    chain: 'sol',
    tokenSymbol: 'SOL',
    amount: feePerBatch * plan.batchCount,
    isNative: false,
    tokenBalance: solBalance(wallet)
  });

  const txHashes: string[] = [];
  for (const chunk of plan.batches) {
    const instructions = (buildIxFn as unknown as (args: { ownerAddress?: string; accounts: SolanaReclaimTarget[] }) => unknown[])({ ownerAddress: wallet.solAddress, accounts: chunk });
    if (instructions.length === 0) continue;
    const res = await broadcast({ wallet, instructions });
    if (res && res.txHash) txHashes.push(res.txHash);
  }

  const summary = summarizeResultFn({ accounts: plan.list, txHashes });
  return {
    ok: true,
    txHashes: summary.txHashes,
    closedCount: summary.closedCount,
    burnedCount: summary.burnedCount,
    reclaimedSol: summary.reclaimedSol
  };
}

/** `deactivateSolanaStakeAccountFlow` 入参。 */
export interface SolanaDeactivateStakeArgs {
  wallet?: SolanaOpsWallet | null;
  stakeAccount?: unknown;
  chains?: SolanaOpsChains | null;
  ensureWalletSigningKeys?: (wallet: SolanaOpsWallet) => Promise<unknown>;
  validateBalance?: (args: SolanaOpsValidateBalanceArgs) => void;
  resolveSolBalance?: (wallet: SolanaOpsWallet) => number;
  buildAndBroadcastInstructions?: SolanaOpsBuildAndBroadcast;
  explorerBase?: string;
  translate?: SolanaOpsTranslate | null;
}

export async function deactivateSolanaStakeAccountFlow({
  wallet,
  stakeAccount,
  chains = null,
  ensureWalletSigningKeys,
  validateBalance,
  resolveSolBalance,
  buildAndBroadcastInstructions,
  explorerBase = '',
  translate
}: SolanaDeactivateStakeArgs = {}) {
  const t: SolanaOpsTranslate = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet || !wallet.solAddress || !stakeAccount) {
    throw new Error(t('缺少 Solana 质押账户地址', 'Missing Solana stake account address'));
  }
  const ensureKeys = ensureWalletSigningKeys as (wallet: SolanaOpsWallet) => Promise<unknown>;
  const checkBalance = validateBalance as (args: SolanaOpsValidateBalanceArgs) => void;
  const solBalance = resolveSolBalance as (wallet: SolanaOpsWallet) => number;
  const broadcast = buildAndBroadcastInstructions as SolanaOpsBuildAndBroadcast;
  await ensureKeys(wallet);
  checkBalance({
    wallet,
    chain: 'sol',
    tokenSymbol: 'SOL',
    amount: 0.00001,
    isNative: false,
    tokenBalance: solBalance(wallet)
  });
  const buildDeactivateFn = (chains && chains.buildStakeDeactivateInstruction) || buildStakeDeactivateInstruction;
  const ix = buildDeactivateFn({ stakeAccount, authority: wallet.solAddress });
  const res = await broadcast({ wallet, instructions: [ix] });
  return { ok: true, txHash: res.txHash, explorerUrl: `${explorerBase}${res.txHash}` };
}

/** `withdrawSolanaStakeAccountFlow` 入参。 */
export interface SolanaWithdrawStakeArgs extends SolanaDeactivateStakeArgs {
  lamports?: string | number | bigint | null;
  runRpc?: SolanaOpsRunRpc;
}

export async function withdrawSolanaStakeAccountFlow({
  wallet,
  stakeAccount,
  lamports,
  chains = null,
  runRpc,
  ensureWalletSigningKeys,
  validateBalance,
  resolveSolBalance,
  buildAndBroadcastInstructions,
  explorerBase = '',
  translate
}: SolanaWithdrawStakeArgs = {}) {
  const t: SolanaOpsTranslate = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet || !wallet.solAddress || !stakeAccount) {
    throw new Error(t('缺少 Solana 质押账户地址', 'Missing Solana stake account address'));
  }
  const ensureKeys = ensureWalletSigningKeys as (wallet: SolanaOpsWallet) => Promise<unknown>;
  const checkBalance = validateBalance as (args: SolanaOpsValidateBalanceArgs) => void;
  const solBalance = resolveSolBalance as (wallet: SolanaOpsWallet) => number;
  const broadcast = buildAndBroadcastInstructions as SolanaOpsBuildAndBroadcast;
  await ensureKeys(wallet);
  const resolveLamportsFn = (chains && chains.resolveStakeWithdrawLamports) || resolveStakeWithdrawLamports;
  const buildWithdrawFn = (chains && chains.buildStakeWithdrawInstruction) || buildStakeWithdrawInstruction;
  let withdrawLamports: bigint;
  try {
    withdrawLamports = await resolveLamportsFn({ runRpc, stakeAccount, lamports });
  } catch (err) {
    if (err && (err as { code?: unknown }).code === 'SOLANA_STAKE_EMPTY') {
      throw new Error(t('该质押账户可提取 SOL 为 0', 'Stake account has 0 withdrawable lamports'));
    }
    throw err;
  }
  checkBalance({
    wallet,
    chain: 'sol',
    tokenSymbol: 'SOL',
    amount: 0.00001,
    isNative: false,
    tokenBalance: solBalance(wallet)
  });
  const ix = buildWithdrawFn({
    stakeAccount,
    recipient: wallet.solAddress,
    authority: wallet.solAddress,
    lamports: withdrawLamports.toString()
  });
  const res = await broadcast({ wallet, instructions: [ix] });
  return { ok: true, txHash: res.txHash, explorerUrl: `${explorerBase}${res.txHash}` };
}
