// Domain 层 · Solana 转账用例：选择签名方式、准备 ATA / 代币参数，再交给 Chains 执行构建/签名/广播。
// 依赖方向：Domain -> Chains；RPC 执行器 / 签名引擎 / MPC 回调 / 旧层余额校验均由调用方注入。
// 不产生假签名或假哈希：没有真实签名凭据时直接拒绝执行。
//
// 类型口径：钱包与 RPC 返回值是外部注入边界，这里只声明实际读取的字段；
// Chains 的 .mjs 导出按真实调用契约用 `as unknown as` 收窄（不改运行时）。

import {
  SOLANA_SOLSCAN_TX,
  SOLANA_TOKEN_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SolanaTransferError,
  buildCreateAssociatedTokenAccountIdempotentInstruction,
  buildSplTransferCheckedInstruction,
  buildSystemTransferInstruction,
  createLocalSolanaSigner,
  createMpcSolanaSigner,
  deriveAssociatedTokenAddress,
  isValidSolanaAddress,
  sendSolanaTransaction
} from '../../chains/solana/transfer.mjs';
import { NEAR_MPC_SOLANA_PATH, NEAR_MPC_SOLANA_DOMAIN } from '../../chains/near/mpc.mjs';

const SOL_DECIMALS = 9;
const SPL_DEFAULT_DECIMALS = 6;
const SPL_MIN_SOL_FOR_FEE = 0.00002;
const SPL_REQUIRED_SOL_WITH_ATA_RENT = 0.00205;

/** 钱包最小形状：只读 Solana 身份/余额与 NEAR MPC 凭据（Domain 不落盘私钥）。 */
export interface SolanaWalletLike {
  solAddress?: string | null;
  solPrivateSeedHex?: string | null;
  nearNamedAccount?: string | null;
  nearAddress?: string | null;
  nearPublicKey?: string | null;
  nearPrivateKey?: string | null;
  nativeBalances?: Record<string, number | string | null> | null;
  splBalances?: Record<string, number | null> | null;
}

/** RPC 执行器（Chains 注入；返回值形状由各调用点按需收窄）。 */
export type SolanaRunRpc = (method: string, params: unknown[], timeoutMs?: number) => Promise<unknown>;

/** getAccountInfo(jsonParsed) 的 mint 账户（只读 owner 与 decimals）。 */
export interface SolanaMintInfo {
  value?: {
    owner?: string | null;
    data?: { parsed?: { info?: { decimals?: number | string | null } } | null } | null;
  } | null;
}

/** getTokenAccountsByOwner(jsonParsed) 的返回（只读 uiAmount）。 */
export interface SolanaTokenAccountsResponse {
  value?: Array<{
    account?: {
      data?: { parsed?: { info?: { tokenAmount?: { uiAmount?: number | string | null } | null } | null } | null };
    } | null;
  } | null> | null;
}

/** getAccountInfo(base64) 的返回（只判断账户是否存在）。 */
export interface SolanaAccountResponse {
  value?: unknown;
}

/** 已解析的签名能力（地址用于 feePayer/ATA 派生；签名方法留在 Chains）。 */
export interface SolanaSigner {
  address: string;
  [field: string]: unknown;
}

/** 转账回执（Chains sendSolanaTransaction 的返回）。 */
export interface SolanaTransferReceipt {
  txHash: string;
  explorerUrl?: string;
  [field: string]: unknown;
}

/** NEAR MPC 签名端口（旧层注入）。 */
export type SolanaRequestMpcSignature = (request: unknown) => Promise<unknown>;

/** 主链余额校验端口（旧层 validateSufficientChainBalance）。 */
export type SolanaValidateBalance = (args: {
  wallet: SolanaWalletLike;
  chain: string;
  tokenSymbol: string;
  amount?: string | number | null;
  isNative: boolean;
  gasBuffer?: number | string | null;
  tokenBalance?: number;
}) => unknown;

/** 签名密钥补齐端口（旧层 ensureWalletSigningKeysAsync）。 */
export type SolanaEnsureSigningKeys = (wallet: SolanaWalletLike) => Promise<unknown> | unknown;

/** SOL 余额解析端口（旧层 resolveWalletChainBalance）。 */
export type SolanaResolveSolBalance = (wallet: SolanaWalletLike) => number | string | null;

/** 单笔转账的时间/轮询覆盖。 */
interface SolanaTxTuning {
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => unknown;
}

/** 原生 SOL 转账入参。 */
export interface SolanaNativeTransferParams extends SolanaTxTuning {
  wallet?: SolanaWalletLike | null;
  toAddress?: string | null;
  amountSol?: string | number | null;
  gasBuffer?: number | string | null;
  runRpc?: SolanaRunRpc | null;
  cryptoEngine?: unknown;
  requestMpcSignature?: SolanaRequestMpcSignature | null;
  validateBalance?: SolanaValidateBalance | null;
  ensureWalletSigningKeys?: SolanaEnsureSigningKeys | null;
  explorerBase?: string;
}

/** SPL / Token-2022 转账入参。 */
export interface SolanaSplTransferParams extends SolanaTxTuning {
  wallet?: SolanaWalletLike | null;
  mintAddress?: string | null;
  toAddress?: string | null;
  amount?: string | number | null;
  decimals?: number | string | null;
  programId?: string | null;
  tokenBalance?: string | number | null;
  runRpc?: SolanaRunRpc | null;
  cryptoEngine?: unknown;
  requestMpcSignature?: SolanaRequestMpcSignature | null;
  validateBalance?: SolanaValidateBalance | null;
  ensureWalletSigningKeys?: SolanaEnsureSigningKeys | null;
  resolveSolBalance?: SolanaResolveSolBalance | null;
  fallbackDecimals?: ((mint: string) => number | string | null | undefined) | null;
  explorerBase?: string;
}

/** 旧 NearCAContracts 暴露的能力（过渡接线）。 */
export interface SolanaContractsPort {
  callSolanaRpc?: (method: string, params: unknown[], timeoutMs?: number) => Promise<unknown>;
  requestNearMpcChainSignature?: (request: unknown) => Promise<unknown>;
  validateSufficientChainBalance?: (args: Record<string, unknown>) => unknown;
  ensureWalletSigningKeysAsync?: (wallet: SolanaWalletLike) => Promise<unknown>;
  resolveWalletChainBalance?: (wallet: SolanaWalletLike, chain: string) => number | string | null;
  [field: string]: unknown;
}

/** Domain 处理器（缺 RPC 能力时整体为 null）。 */
export interface SolanaTransferHandlers {
  executeNativeTransfer: (params: SolanaNativeTransferParams) => Promise<SolanaTransferReceipt>;
  executeSplTransfer: (params: SolanaSplTransferParams) => Promise<SolanaTransferReceipt>;
}

/** 发送事务端口（chains/solana/transfer.mjs#sendSolanaTransaction 的真实契约）。 */
const sendTx = sendSolanaTransaction as unknown as (args: {
  instructions: unknown[];
  feePayer: string;
  signer: SolanaSigner;
  runRpc: SolanaRunRpc;
  explorerBase: string;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => unknown;
}) => Promise<SolanaTransferReceipt>;

/** 本地 seed 签名器工厂（Chains 实现，返回 { address, signMessage, ... }）。 */
const createLocalSigner = createLocalSolanaSigner as unknown as (args: {
  cryptoEngine?: unknown;
  seedHex: string;
  address: string;
}) => SolanaSigner;

/** NEAR MPC 签名器工厂。 */
const createMpcSigner = createMpcSolanaSigner as unknown as (args: {
  requestMpcSignature: SolanaRequestMpcSignature;
  wallet: SolanaWalletLike;
  address: string;
  path: string;
  domainId: number;
}) => SolanaSigner;

/** 系统转账指令（Chains 实现，返回编译前的指令对象）。 */
const buildSystemTransfer = buildSystemTransferInstruction as unknown as (args: {
  from: string;
  to: string;
  lamports: string;
}) => unknown;

/** 幂等创建 ATA 指令。 */
const buildAtaIdempotent = buildCreateAssociatedTokenAccountIdempotentInstruction as unknown as (args: {
  payer: string;
  ata: string;
  owner: string;
  mint: string;
  tokenProgram: string;
}) => unknown;

/** TransferChecked 指令（金额为最小单位整数字符串）。 */
const buildSplTransferChecked = buildSplTransferCheckedInstruction as unknown as (args: {
  sourceAta: string;
  mint: string;
  destAta: string;
  owner: string;
  amountRaw: string;
  decimals: number;
  tokenProgram: string;
}) => unknown;

/** ATA 派生（返回 { address, ... }）。 */
const deriveAta = deriveAssociatedTokenAddress as unknown as (args: {
  owner: string;
  mint: string;
  tokenProgram: string;
}) => Promise<{ address: string }>;

/** 地址格式校验（Chains 实现）。 */
const isValidAddress = isValidSolanaAddress as unknown as (address: string) => boolean;

/**
 * 人类可读金额 → 最小单位（与旧 toBaseUnits 行为一致：非法/非正输入返回 '0'）。
 */
export function toBaseUnits(
  amountInput: string | number | null | undefined,
  decimals: number
): string {
  const dec = Number.isInteger(decimals) && decimals >= 0 ? decimals : (Number(decimals) || 0);
  const normalized = String(amountInput === undefined || amountInput === null ? '' : amountInput).trim();
  if (!normalized || normalized.startsWith('-')) return '0';
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const parts = normalized.replace(/^\+/, '').split('.');
  const whole = (parts[0] || '0').replace(/\D/g, '') || '0';
  const fracRaw = (parts[1] || '').replace(/\D/g, '');
  const frac = fracRaw.slice(0, dec).padEnd(dec, '0');
  const combined = (whole + frac).replace(/^0+/, '');
  return combined || '0';
}

function hasNearMpcCredentials(wallet: SolanaWalletLike | null | undefined): boolean {
  return Boolean(
    wallet &&
      (wallet.nearNamedAccount || wallet.nearAddress) &&
      wallet.nearPublicKey &&
      wallet.nearPrivateKey
  );
}

/** 本地 seed 优先；无本地私钥时才走 NEAR MPC。都没有则拒绝（不伪造签名）。 */
function resolveSolanaSigner({
  wallet,
  cryptoEngine,
  requestMpcSignature
}: {
  wallet?: SolanaWalletLike | null;
  cryptoEngine?: unknown;
  requestMpcSignature?: SolanaRequestMpcSignature | null;
}): SolanaSigner {
  const address = String((wallet && wallet.solAddress) || '').trim();
  if (!address) {
    throw new SolanaTransferError('SOLANA_ADDRESS_MISSING', 'Missing Solana wallet address');
  }
  const seedHex = String((wallet && wallet.solPrivateSeedHex) || '').trim();
  if (seedHex) {
    return createLocalSigner({ cryptoEngine, seedHex, address });
  }
  if (typeof requestMpcSignature === 'function' && hasNearMpcCredentials(wallet)) {
    return createMpcSigner({
      requestMpcSignature,
      wallet: wallet as SolanaWalletLike,
      address,
      path: NEAR_MPC_SOLANA_PATH,
      domainId: NEAR_MPC_SOLANA_DOMAIN
    });
  }
  throw new SolanaTransferError('SOLANA_SIGNER_REQUIRED', 'NEAR Master Account or MPC Solana address unavailable');
}

function requireRunRpc(runRpc: SolanaRunRpc | null | undefined): SolanaRunRpc {
  if (typeof runRpc !== 'function') {
    throw new SolanaTransferError('SOLANA_RPC_REQUIRED', 'Solana RPC executor is required');
  }
  return runRpc;
}

/**
 * 执行 Solana 原生 SOL 转账（真实构建/签名/广播）。
 * 返回 { txHash, explorerUrl }，与旧 executeSolanaNativeTransfer 形状一致。
 */
export async function executeSolanaNativeTransferOnChain({
  wallet,
  toAddress,
  amountSol,
  gasBuffer = null,
  runRpc,
  cryptoEngine,
  requestMpcSignature,
  validateBalance,
  ensureWalletSigningKeys,
  explorerBase = SOLANA_SOLSCAN_TX,
  timeoutMs,
  pollMs,
  sleep
}: SolanaNativeTransferParams = {}): Promise<SolanaTransferReceipt> {
  if (!wallet) throw new SolanaTransferError('SOLANA_WALLET_REQUIRED', 'Wallet is required');
  const rpc = requireRunRpc(runRpc);
  const destination = String(toAddress || '').trim();
  if (!isValidAddress(destination)) {
    throw new SolanaTransferError('SOLANA_TO_INVALID', 'Invalid Solana recipient address');
  }
  if (typeof validateBalance === 'function') {
    validateBalance({
      wallet,
      chain: 'sol',
      tokenSymbol: 'SOL',
      amount: amountSol,
      isNative: true,
      gasBuffer
    });
  }
  if (typeof ensureWalletSigningKeys === 'function') await ensureWalletSigningKeys(wallet);
  const signer = resolveSolanaSigner({ wallet, cryptoEngine, requestMpcSignature });
  const lamports = toBaseUnits(amountSol, SOL_DECIMALS);
  if (!/^\d+$/.test(lamports) || BigInt(lamports) <= 0n) {
    throw new SolanaTransferError('SOLANA_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  }
  return sendTx({
    instructions: [buildSystemTransfer({ from: signer.address, to: destination, lamports })],
    feePayer: signer.address,
    signer,
    runRpc: rpc,
    explorerBase,
    timeoutMs,
    pollMs,
    sleep
  });
}

async function resolveSplTokenMeta({
  wallet,
  mintStr,
  decimals,
  programId,
  runRpc,
  fallbackDecimals
}: {
  wallet?: SolanaWalletLike | null;
  mintStr: string;
  decimals?: number | string | null;
  programId?: string | null;
  runRpc: SolanaRunRpc;
  fallbackDecimals?: ((mint: string) => number | string | null | undefined) | null;
}): Promise<{ decimals: number; tokenProgram: string }> {
  let dec: number | null = decimals !== null && decimals !== undefined && Number.isFinite(Number(decimals)) ? Number(decimals) : null;
  let tokenProgram = programId ? String(programId).trim() : '';
  if (!tokenProgram || dec === null) {
    const mintInfo = await runRpc('getAccountInfo', [mintStr, { encoding: 'jsonParsed' }], 5000).catch(() => null) as SolanaMintInfo | null;
    if (!tokenProgram) {
      const owner = mintInfo && mintInfo.value && mintInfo.value.owner ? String(mintInfo.value.owner) : '';
      tokenProgram = owner === SOLANA_TOKEN_2022_PROGRAM_ID ? SOLANA_TOKEN_2022_PROGRAM_ID : SOLANA_TOKEN_PROGRAM_ID;
    }
    if (dec === null) {
      const parsed = mintInfo && mintInfo.value && mintInfo.value.data && mintInfo.value.data.parsed;
      const parsedDec = parsed && parsed.info ? parsed.info.decimals : undefined;
      if (Number.isFinite(Number(parsedDec)) && parsedDec !== undefined && parsedDec !== null) {
        dec = Number(parsedDec);
      } else {
        const fallback = typeof fallbackDecimals === 'function' ? fallbackDecimals(mintStr) : SPL_DEFAULT_DECIMALS;
        dec = Number.isFinite(Number(fallback)) ? Number(fallback) : SPL_DEFAULT_DECIMALS;
      }
    }
  }
  if (!tokenProgram) tokenProgram = SOLANA_TOKEN_PROGRAM_ID;
  const finalDecimals: number = dec === null ? SPL_DEFAULT_DECIMALS : dec;
  return { decimals: finalDecimals, tokenProgram };
}

/**
 * 执行 Solana SPL / Token-2022 转账：解析 mint 精度与 Token Program、幂等创建接收方 ATA、
 * 构建 TransferChecked 指令并签名广播。返回 { txHash, explorerUrl }，与旧形状一致。
 */
export async function executeSolanaSplTransferOnChain({
  wallet,
  mintAddress,
  toAddress,
  amount,
  decimals = null,
  programId = null,
  tokenBalance = null,
  runRpc,
  cryptoEngine,
  requestMpcSignature,
  validateBalance,
  ensureWalletSigningKeys,
  resolveSolBalance,
  fallbackDecimals,
  explorerBase = SOLANA_SOLSCAN_TX,
  timeoutMs,
  pollMs,
  sleep
}: SolanaSplTransferParams = {}): Promise<SolanaTransferReceipt> {
  if (!wallet) throw new SolanaTransferError('SOLANA_WALLET_REQUIRED', 'Wallet is required');
  const rpc = requireRunRpc(runRpc);
  const mintStr = String(mintAddress || '').trim();
  const destination = String(toAddress || '').trim();
  if (!mintStr) throw new SolanaTransferError('SOLANA_MINT_REQUIRED', 'Missing Solana token mint address');
  if (!isValidAddress(mintStr)) throw new SolanaTransferError('SOLANA_MINT_INVALID', 'Invalid Solana mint address');
  if (!isValidAddress(destination)) {
    throw new SolanaTransferError('SOLANA_TO_INVALID', 'Invalid Solana recipient address');
  }

  const solBalance = (): number => {
    if (typeof resolveSolBalance === 'function') {
      const value = Number(resolveSolBalance(wallet));
      return Number.isFinite(value) ? value : 0;
    }
    const value = wallet.nativeBalances ? Number(wallet.nativeBalances.sol) : NaN;
    return Number.isFinite(value) ? value : 0;
  };

  let cachedBalance =
    tokenBalance !== null && tokenBalance !== undefined
      ? Number(tokenBalance)
      : (wallet.splBalances && wallet.splBalances[mintStr] !== undefined && wallet.splBalances[mintStr] !== null
          ? Number(wallet.splBalances[mintStr])
          : null);
  if ((cachedBalance === null || !Number.isFinite(cachedBalance)) && wallet.solAddress) {
    const splAccRes = await rpc('getTokenAccountsByOwner', [wallet.solAddress, { mint: mintStr }, { encoding: 'jsonParsed' }], 5000).catch(() => null) as SolanaTokenAccountsResponse | null;
    const splAccList = splAccRes && Array.isArray(splAccRes.value) ? splAccRes.value : null;
    if (splAccList) {
      let sum = 0;
      for (const item of splAccList) {
        const uiAmt = Number(item && item.account && item.account.data && item.account.data.parsed && item.account.data.parsed.info && item.account.data.parsed.info.tokenAmount && item.account.data.parsed.info.tokenAmount.uiAmount);
        if (Number.isFinite(uiAmt) && uiAmt > 0) sum += uiAmt;
      }
      cachedBalance = sum;
    }
  }
  if (typeof validateBalance === 'function') {
    validateBalance({
      wallet,
      chain: 'sol',
      tokenSymbol: 'SPL',
      amount,
      isNative: false,
      tokenBalance: Number.isFinite(cachedBalance) ? Number(cachedBalance) : 0
    });
  }
  const solGasAvailPre = solBalance();
  if (solGasAvailPre < SPL_MIN_SOL_FOR_FEE) {
    throw new SolanaTransferError(
      'SOLANA_GAS_INSUFFICIENT',
      `Insufficient SOL for gas/ATA rent (Need ${SPL_MIN_SOL_FOR_FEE}, Available: ${solGasAvailPre.toFixed(5)} SOL)`,
      { requiredSol: SPL_MIN_SOL_FOR_FEE, availableSol: solGasAvailPre }
    );
  }

  if (typeof ensureWalletSigningKeys === 'function') await ensureWalletSigningKeys(wallet);
  const signer = resolveSolanaSigner({ wallet, cryptoEngine, requestMpcSignature });

  const { decimals: dec, tokenProgram } = await resolveSplTokenMeta({
    wallet,
    mintStr,
    decimals,
    programId,
    runRpc: rpc,
    fallbackDecimals
  });
  const rawAmount = toBaseUnits(amount, dec);
  if (!/^\d+$/.test(rawAmount) || BigInt(rawAmount) <= 0n) {
    throw new SolanaTransferError('SOLANA_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  }

  const owner = signer.address;
  const [sourceAta, destAta] = await Promise.all([
    deriveAta({ owner, mint: mintStr, tokenProgram }),
    deriveAta({ owner: destination, mint: mintStr, tokenProgram })
  ]);

  const destAtaInfo = await rpc('getAccountInfo', [destAta.address, { encoding: 'base64' }], 4000).catch(() => null) as SolanaAccountResponse | null;
  const needAtaRent = !destAtaInfo || !destAtaInfo.value;
  const requiredSol = needAtaRent ? SPL_REQUIRED_SOL_WITH_ATA_RENT : SPL_MIN_SOL_FOR_FEE;
  const solGasAvail = solBalance();
  if (solGasAvail < requiredSol) {
    throw new SolanaTransferError(
      'SOLANA_GAS_INSUFFICIENT',
      `Insufficient SOL for gas/ATA rent (Need ${requiredSol.toFixed(5)}, Available: ${solGasAvail.toFixed(5)} SOL)`,
      { requiredSol, availableSol: solGasAvail }
    );
  }

  const instructions = [
    buildAtaIdempotent({
      payer: owner,
      ata: destAta.address,
      owner: destination,
      mint: mintStr,
      tokenProgram
    }),
    buildSplTransferChecked({
      sourceAta: sourceAta.address,
      mint: mintStr,
      destAta: destAta.address,
      owner,
      amountRaw: rawAmount,
      decimals: dec,
      tokenProgram
    })
  ];

  return sendTx({
    instructions,
    feePayer: owner,
    signer,
    runRpc: rpc,
    explorerBase,
    timeoutMs,
    pollMs,
    sleep
  });
}

/**
 * 过渡接线：把旧 NearCAContracts 暴露的 RPC / MPC / 余额校验包成 Domain 处理器。
 * 缺 RPC 能力时返回 null，调用方回退到旧实现（不被静默吞掉）。
 * 签名引擎只接受注入（Domain 不得直接依赖 Infra）：未注入时由 Chains 侧默认取
 * `src/infra/crypto`，不再读全局 NearCACrypto。
 */
export function createSolanaTransferHandlers({
  contracts = {},
  cryptoEngine = null,
  explorerBase = SOLANA_SOLSCAN_TX
}: {
  contracts?: SolanaContractsPort | null;
  cryptoEngine?: unknown;
  explorerBase?: string;
} = {}): SolanaTransferHandlers | null {
  if (!contracts || typeof contracts.callSolanaRpc !== 'function') return null;
  const callSolanaRpc = contracts.callSolanaRpc;
  const requestNearMpcChainSignature = contracts.requestNearMpcChainSignature;
  const validateSufficientChainBalance = contracts.validateSufficientChainBalance;
  const ensureWalletSigningKeysAsync = contracts.ensureWalletSigningKeysAsync;
  const resolveWalletChainBalance = contracts.resolveWalletChainBalance;
  const deps = {
    runRpc: (method: string, params: unknown[], timeoutMs?: number): Promise<unknown> => callSolanaRpc(method, params, timeoutMs),
    cryptoEngine: cryptoEngine || null,
    requestMpcSignature:
      typeof requestNearMpcChainSignature === 'function'
        ? (req: unknown) => requestNearMpcChainSignature(req)
        : null,
    validateBalance:
      typeof validateSufficientChainBalance === 'function'
        ? (args: Record<string, unknown>) => validateSufficientChainBalance(args)
        : null,
    ensureWalletSigningKeys:
      typeof ensureWalletSigningKeysAsync === 'function'
        ? (wallet: SolanaWalletLike) => ensureWalletSigningKeysAsync(wallet)
        : null,
    resolveSolBalance:
      typeof resolveWalletChainBalance === 'function'
        ? (wallet: SolanaWalletLike) => resolveWalletChainBalance(wallet, 'sol')
        : null,
    explorerBase
  };
  return {
    executeNativeTransfer: (params: SolanaNativeTransferParams) => executeSolanaNativeTransferOnChain({ ...deps, ...params }),
    executeSplTransfer: (params: SolanaSplTransferParams) => executeSolanaSplTransferOnChain({ ...deps, ...params })
  };
}
