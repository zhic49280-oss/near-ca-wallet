// Chains 层 · EVM 原生 / ERC-20 转账：EIP-1559 交易字段构建、签名、广播与回执校验。
// 依赖规则：只使用注入的 ethers / provider 执行器 / 签名器 / 回执查询；不依赖 UI / Domain / 旧全局。
// 不产生假签名或假哈希：签名器与广播必须由调用方真实注入。
// ERC-20 calldata、地址/金额校验、原生哨兵与统一错误类型都在 ./erc20.mjs（唯一实现），本模块 re-export。
//
// 类型说明：本模块是 Chains 层唯一「交易出手」的地方，对外承诺三件事：
// 1) 交易字段是判别联合（type 0 legacy / type 2 EIP-1559），金额与 gas 一律 bigint；
// 2) 签名器 / provider 是结构化接口，ethers 只在注入边界用 as unknown as 收窄，模块内不 import ethers；
// 3) 回执形状用 EvmReceiptLike 描述，status 兼容 number / boolean / hex 字符串（各 RPC 差异）。
import {
  ARC_USDC_PRECOMPILE,
  EVM_ERC20_TRANSFER_ABI,
  EVM_NATIVE_TOKEN_SENTINEL,
  EvmTransferError,
  encodeErc20TransferCalldata,
  isNativeEvmToken,
  isValidEvmAddress
} from './erc20.ts';

export {
  ARC_USDC_PRECOMPILE,
  EVM_ERC20_TRANSFER_ABI,
  EVM_NATIVE_TOKEN_SENTINEL,
  EvmTransferError,
  isNativeEvmToken,
  isValidEvmAddress
};

/** EVM 链键（小写短名；真实取值由 ./registry.mjs 的 EVM_CHAINS 决定）。 */
export type EvmChainKey = string;

/** 0x 前缀 EVM 地址（20 字节）。 */
export type EvmAddress = `0x${string}`;

/** 0x 前缀十六进制串（calldata / 签名后的 raw transaction / hash）。 */
export type EvmHex = `0x${string}`;

/** 最小单位金额（十进制字符串或 bigint，交由 BigInt() 解析）。 */
export type EvmAmountInput = string | number | bigint;

/** 注入的 gas 报价（ethers getFeeData() 的原始形状）。 */
export interface EvmFeeData {
  gasPrice?: EvmAmountInput | null;
  maxFeePerGas?: EvmAmountInput | null;
  maxPriorityFeePerGas?: EvmAmountInput | null;
}

/** legacy（type 0）交易字段。 */
export interface EvmLegacyTxRequest {
  chainId: number;
  nonce: number;
  to: string | null;
  data: string;
  value: bigint;
  gasLimit: bigint;
  type: 0;
  gasPrice: bigint;
}

/** EIP-1559（type 2）交易字段。 */
export interface EvmEip1559TxRequest {
  chainId: number;
  nonce: number;
  to: string | null;
  data: string;
  value: bigint;
  gasLimit: bigint;
  type: 2;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

/** 交给签名器的交易字段（判别联合：type 决定 gasPrice 还是 maxFeePerGas 生效）。 */
export type EvmTxRequest = EvmLegacyTxRequest | EvmEip1559TxRequest;

/** 注入的 ethers 表面：只声明本模块真正调用的构造函数，其余由调用方注入完整库。 */
// ethers 的静态构造器在运行时是函数（`typeof X === 'function'` 是既有守卫），
// 所以这里显式 extends Function，让 typeof 收窄后仍能调用其静态方法。
export interface EthersSignatureCtor extends Function {
  from(sig: { r: string; s: string; yParity: number }): unknown;
}

export interface EthersTransactionLike {
  unsignedHash?: string;
  signature?: unknown;
  from?: string;
  serialized?: string;
}

export interface EthersTransactionCtor extends Function {
  from(tx: EvmTxRequest): EthersTransactionLike;
}

export interface EthersWalletLike {
  address: string;
  signTransaction(tx: EvmTxRequest): Promise<string>;
}

export interface EthersWalletCtor {
  new (privateKey: string): EthersWalletLike;
}

export interface EthersLib {
  Wallet?: EthersWalletCtor;
  Interface?: unknown;
  Transaction?: EthersTransactionCtor;
  Signature?: EthersSignatureCtor;
}

/** 签名器契约：本地私钥与 MPC/硬件签名器共用（address 缺省时由调用方给 fromAddress）。 */
export interface EvmTxSignerLike {
  address?: string;
  signTransaction(tx: EvmTxRequest): Promise<string>;
}

/** MPC 签名输出：r/s 必填，yParity（或旧字段 recovery_id）用于复原地址校验。 */
export interface EvmDigestSignature {
  r: string;
  s: string;
  yParity?: number;
  recovery_id?: number;
}

export type EvmSignDigest = (digest: Uint8Array) => Promise<EvmDigestSignature | null | undefined>;

/** 交易回执（各 RPC 的 status 形状不一致，统一在这里收口）。 */
export interface EvmReceiptLike {
  status?: number | boolean | string | null;
  blockNumber?: number | string | null;
  [key: string]: unknown;
}

/** 注入的 provider：只声明转账生命周期用到的 4 个方法。 */
export interface EvmProviderLike {
  getTransactionCount(address: string, blockTag?: string): Promise<number | null>;
  getFeeData(): Promise<EvmFeeData | null>;
  estimateGas(tx: { from: string; to: string | null; data: string; value: bigint }): Promise<bigint | null>;
  broadcastTransaction(rawSigned: string): Promise<{ hash?: string }>;
}

/** RPC 池 / 故障转移执行器（真实实现对每个 provider 重试；本模块只要求最终返回 task 结果）。 */
export type EvmProviderRunner = <T>(task: (provider: EvmProviderLike) => Promise<T>) => Promise<T>;

export const EVM_DEFAULT_GAS_PRICE_WEI = 1000000000n;

export function hexToBytes(hex: string | null | undefined): Uint8Array {
  const clean = String(hex || '').replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new EvmTransferError('EVM_HEX_INVALID', 'Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** 估算失败时的兜底 gas：原生转账 21000；合约调用 Arbitrum 60 万、其余 35 万（沿用旧行为）。 */
export function getEvmFallbackGasLimit(chainKey: string | null | undefined, hasData: boolean | null | undefined): bigint {
  if (!hasData) return 21000n;
  return String(chainKey || '').toLowerCase() === 'arb' ? 600000n : 350000n;
}

/** 确定性失败（会重试也没用的）估算错误必须直接抛出，不能被兜底 gas 掩盖。 */
export function isDeterministicEstimateError(err: unknown): boolean {
  if (!err) return false;
  const e = err as { code?: unknown; shortMessage?: unknown; message?: unknown };
  const msg = String(e.shortMessage || e.message || '').toLowerCase();
  return Boolean(
    e.code === 'CALL_EXCEPTION' ||
      e.code === 'INSUFFICIENT_FUNDS' ||
      e.code === 'NONCE_EXPIRED' ||
      /revert|execution reverted|insufficient funds|invalid opcode|out of gas/i.test(msg)
  );
}

export interface ResolveEvmGasLimitParams {
  estimate?: EvmAmountInput | null;
  callerGasLimit?: EvmAmountInput | null;
  explicitTransferGas?: boolean;
  chainKey?: string;
  hasData?: boolean;
  bufferBps?: EvmAmountInput;
}

/**
 * gasLimit 决策：
 * - 调用方显式给了「原生转账 + 显式 gas」→ 直接用该值（不再估算放大）；
 * - 有节点估算 → 估算值按 bufferBps 放大，且不低于调用方下限；
 * - 估算失败 → 调用方下限，否则按链兜底值。
 */
export function resolveEvmGasLimit({
  estimate = null,
  callerGasLimit = null,
  explicitTransferGas = false,
  chainKey = '',
  hasData = false,
  bufferBps = 12000
}: ResolveEvmGasLimitParams = {}): bigint {
  const hasCallerGas = callerGasLimit !== null && callerGasLimit !== undefined;
  const callerFloor = hasCallerGas ? BigInt(callerGasLimit) : 0n;
  const fallbackLimit = callerFloor > 0n ? callerFloor : getEvmFallbackGasLimit(chainKey, hasData);
  if (explicitTransferGas) return fallbackLimit;
  if (estimate === null || estimate === undefined) return fallbackLimit;
  const buffered = (BigInt(estimate) * BigInt(bufferBps)) / 10000n;
  return buffered > callerFloor ? buffered : callerFloor;
}

export interface BuildEvmTxRequestParams {
  chainId?: EvmAmountInput | null;
  nonce?: EvmAmountInput | null;
  to?: string | null;
  data?: string | null;
  value?: EvmAmountInput | null;
  gasLimit?: EvmAmountInput | null;
  feeData?: EvmFeeData;
  gasPriceWei?: EvmAmountInput | null;
}

/**
 * 构建 EIP-1559 / legacy 交易请求字段（纯函数，不触网）。
 * gasPriceWei 显式给出时退化为 type 0（旧层「实时 Gas 价」路径）。
 */
export function buildEvmTxRequest({
  chainId,
  nonce,
  to = null,
  data = '0x',
  value = '0',
  gasLimit,
  feeData = {},
  gasPriceWei = null
}: BuildEvmTxRequestParams = {}): EvmTxRequest {
  if (chainId === null || chainId === undefined || Number.isNaN(Number(chainId))) {
    throw new EvmTransferError('EVM_CHAIN_CONFIG_MISSING', 'EVM chainId is required');
  }
  if (nonce === null || nonce === undefined || Number.isNaN(Number(nonce))) {
    throw new EvmTransferError('EVM_NONCE_UNAVAILABLE', 'EVM nonce is required to build a transaction');
  }
  if (gasLimit === null || gasLimit === undefined) {
    throw new EvmTransferError('EVM_GAS_LIMIT_MISSING', 'EVM gasLimit is required to build a transaction');
  }
  const base = {
    chainId: Number(chainId),
    nonce: Number(nonce),
    to: to ? String(to).trim() : null,
    data: data || '0x',
    value: BigInt(value || '0'),
    gasLimit: BigInt(gasLimit)
  };
  if (gasPriceWei !== null && gasPriceWei !== undefined) {
    return { ...base, type: 0, gasPrice: BigInt(gasPriceWei) };
  }
  if (feeData.maxFeePerGas) {
    const maxFee = BigInt(feeData.maxFeePerGas);
    const prioRaw =
      feeData.maxPriorityFeePerGas !== null && feeData.maxPriorityFeePerGas !== undefined
        ? BigInt(feeData.maxPriorityFeePerGas)
        : (maxFee / 4n || 1000000n);
    return { ...base, type: 2, maxFeePerGas: maxFee, maxPriorityFeePerGas: prioRaw > maxFee ? maxFee : prioRaw };
  }
  return { ...base, type: 0, gasPrice: feeData.gasPrice ? BigInt(feeData.gasPrice) : EVM_DEFAULT_GAS_PRICE_WEI };
}

export interface EncodeErc20TransferDataParams {
  ethers?: EthersLib | null;
  to: string;
  amountRaw: EvmAmountInput;
}

/**
 * ERC-20 transfer(address,uint256) calldata；金额必须为正整数最小单位。
 * 编码唯一实现在 ./erc20.mjs（不再依赖 ethers）；ethers 参数保留只为兼容既有调用点。
 */
export function encodeErc20TransferData({ ethers, to, amountRaw }: EncodeErc20TransferDataParams): string {
  void ethers;
  return encodeErc20TransferCalldata({ to, amountRaw });
}

export function isEvmReceiptSuccess(receipt: EvmReceiptLike | null | undefined): boolean {
  if (!receipt || typeof receipt !== 'object') return false;
  const st = receipt.status;
  if (st === undefined || st === null) return false;
  if (typeof st === 'number') return st === 1;
  if (typeof st === 'boolean') return st;
  const norm = String(st).trim().toLowerCase();
  return norm === '0x1' || norm === '1' || norm === '0x01';
}

function defaultSleep(ms: number): Promise<unknown> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface WaitForEvmReceiptParams {
  getReceipt?: ((txHash: string) => Promise<EvmReceiptLike | null>) | null;
  txHash?: string | null;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
}

/**
 * 轮询交易回执：revert 立即抛错；超时返回 null 由调用方决定文案。
 * getReceipt / sleep / now 均可注入，便于确定性测试。
 */
export async function waitForEvmReceipt({
  getReceipt,
  txHash,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep = defaultSleep,
  now = Date.now
}: WaitForEvmReceiptParams = {}): Promise<EvmReceiptLike | null> {
  if (typeof getReceipt !== 'function') {
    throw new EvmTransferError('EVM_RECEIPT_POLLER_REQUIRED', 'getReceipt is required');
  }
  if (!txHash) throw new EvmTransferError('EVM_TX_HASH_MISSING', 'EVM transaction hash is required');
  const deadline = now() + Number(timeoutMs || 0);
  while (now() < deadline) {
    const receipt = await Promise.resolve()
      .then(() => getReceipt(txHash))
      .catch(() => null);
    if (receipt && (receipt.blockNumber || (receipt.status !== undefined && receipt.status !== null))) {
      if (receipt.status !== undefined && receipt.status !== null && !isEvmReceiptSuccess(receipt)) {
        throw new EvmTransferError('EVM_TX_REVERTED', `On-chain transaction reverted (tx: ${txHash})`, { txHash });
      }
      if (isEvmReceiptSuccess(receipt) || receipt.blockNumber) return receipt;
    }
    await sleep(pollMs);
  }
  return null;
}

export interface CreateLocalEvmSignerParams {
  ethers?: EthersLib | null;
  privateKey?: string | null;
}

/** 本地私钥签名器：ethers.Wallet 直接对交易字段签名。 */
export function createLocalEvmSigner({ ethers, privateKey }: CreateLocalEvmSignerParams = {}): EvmTxSignerLike {
  if (!ethers || typeof ethers.Wallet !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  const key = String(privateKey || '').trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key) && !/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new EvmTransferError('EVM_PRIVATE_KEY_REQUIRED', 'EVM private key is required');
  }
  const wallet = new ethers.Wallet(key.startsWith('0x') ? key : `0x${key}`);
  return {
    address: wallet.address,
    async signTransaction(txRequest: EvmTxRequest): Promise<string> {
      return wallet.signTransaction(txRequest);
    }
  };
}

export interface CreateMpcEvmSignerParams {
  ethers?: EthersLib | null;
  address?: string | null;
  signDigest?: EvmSignDigest | null;
}

/**
 * 外部分片签名器（NEAR MPC / 硬件钱包）：对未签名交易哈希取签名，再复原发送地址校验。
 * signDigest(digestBytes) 必须返回 { r, s, yParity }，不允许伪造。
 */
export function createMpcEvmSigner({ ethers, address, signDigest }: CreateMpcEvmSignerParams = {}): EvmTxSignerLike {
  if (!ethers || typeof ethers.Transaction !== 'function' || typeof ethers.Signature !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  if (!isValidEvmAddress(address)) {
    throw new EvmTransferError('EVM_SIGNER_ADDRESS_INVALID', 'Invalid EVM signer address');
  }
  if (typeof signDigest !== 'function') {
    throw new EvmTransferError('EVM_SIGN_DIGEST_REQUIRED', 'signDigest is required');
  }
  const signerAddress = String(address).trim();
  const txCtor = ethers.Transaction;
  const sigCtor = ethers.Signature;
  return {
    address: signerAddress,
    async signTransaction(txRequest: EvmTxRequest): Promise<string> {
      const unsigned = txCtor.from(txRequest);
      const digest = hexToBytes(String(unsigned.unsignedHash || '').replace(/^0x/i, ''));
      if (digest.length !== 32) {
        throw new EvmTransferError('EVM_UNSIGNED_HASH_INVALID', 'EVM unsigned transaction hash must be 32 bytes');
      }
      const sig = await signDigest(digest);
      if (!sig || !sig.r || !sig.s) {
        throw new EvmTransferError('EVM_SIGNATURE_MISSING', 'EVM signer returned no signature');
      }
      const r = String(sig.r);
      const s = String(sig.s);
      const baseParity = Number(sig.yParity !== undefined ? sig.yParity : sig.recovery_id || 0) & 1;
      let recovered: string | null = null;
      for (const yParity of [baseParity, baseParity ^ 1]) {
        unsigned.signature = sigCtor.from({ r, s, yParity });
        if (unsigned.from && unsigned.from.toLowerCase() === signerAddress.toLowerCase()) {
          recovered = unsigned.from;
          break;
        }
      }
      if (!recovered) {
        throw new EvmTransferError('EVM_SIGNER_MISMATCH', 'MPC signature recovered address mismatch', {
          signerAddress
        });
      }
      return String(unsigned.serialized);
    }
  };
}

export interface SendEvmTransferParams {
  ethers?: EthersLib | null;
  chainKey?: string;
  chainId?: EvmAmountInput | null;
  explorerBase?: string;
  fromAddress?: string | null;
  to?: string | null;
  data?: string;
  value?: EvmAmountInput;
  gasPriceWei?: EvmAmountInput | null;
  gasLimit?: EvmAmountInput | null;
  bufferBps?: EvmAmountInput;
  signer?: EvmTxSignerLike | null;
  runWithProvider?: EvmProviderRunner | null;
  getReceipt?: ((txHash: string) => Promise<EvmReceiptLike | null>) | null;
  timeoutMs?: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
}

/** 转账生命周期结果：真实广播得到的哈希 + 浏览器链接 + 已确认回执。 */
export interface EvmTransferResult {
  txHash: string;
  explorerUrl: string;
  receipt: EvmReceiptLike;
}

/**
 * 完整转账生命周期：构建字段 → 签名 → 广播 → 等回执 → 返回 { txHash, explorerUrl, receipt }。
 * runWithProvider(taskFn) 负责 RPC 池/故障转移；signer 负责真实签名；getReceipt 负责回执查询。
 */
export async function sendEvmTransfer({
  ethers,
  chainKey = '',
  chainId,
  explorerBase = '',
  fromAddress,
  to,
  data = '0x',
  value = '0',
  gasPriceWei = null,
  gasLimit = null,
  bufferBps = 12000,
  signer,
  runWithProvider,
  getReceipt,
  timeoutMs = 45000,
  pollMs = 1800,
  sleep
}: SendEvmTransferParams = {}): Promise<EvmTransferResult> {
  if (!ethers || typeof ethers.Interface !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  if (typeof runWithProvider !== 'function') {
    throw new EvmTransferError('EVM_PROVIDER_REQUIRED', 'runWithProvider is required');
  }
  if (!signer || typeof signer.signTransaction !== 'function') {
    throw new EvmTransferError('EVM_SIGNER_REQUIRED', 'A real EVM signer is required');
  }
  const sender = String(fromAddress || signer.address || '').trim();
  if (!isValidEvmAddress(sender)) throw new EvmTransferError('EVM_FROM_INVALID', 'Invalid EVM sender address');
  if (to && !isValidEvmAddress(to)) throw new EvmTransferError('EVM_TO_INVALID', 'Invalid EVM recipient address');

  const txRequest = await runWithProvider(async (provider) => {
    const nonce = await provider.getTransactionCount(sender, 'pending');
    if (nonce === null || nonce === undefined) {
      throw new EvmTransferError('EVM_NONCE_UNAVAILABLE', 'EVM nonce query returned no value');
    }
    const explicitTransferGas = Boolean(gasLimit && (!data || data === '0x'));
    const valueBig = BigInt(value || '0');
    const [feeData, estimate] = await Promise.all([
      provider.getFeeData(),
      explicitTransferGas
        ? Promise.resolve(null)
        : provider.estimateGas({ from: sender, to: to || null, data: data || '0x', value: valueBig }).catch((err) => {
            if (isDeterministicEstimateError(err)) throw err;
            return null;
          })
    ]);
    const resolvedGasLimit = resolveEvmGasLimit({
      estimate,
      callerGasLimit: gasLimit,
      explicitTransferGas,
      chainKey,
      hasData: Boolean(data && data !== '0x'),
      bufferBps
    });
    return buildEvmTxRequest({
      chainId,
      nonce,
      to,
      data,
      value,
      gasLimit: resolvedGasLimit,
      feeData: feeData || {},
      gasPriceWei
    });
  });

  let rawSigned: string;
  try {
    rawSigned = await signer.signTransaction(txRequest);
  } catch (err) {
    if (err && (err as { name?: unknown }).name === 'EvmTransferError') throw err;
    const wrapped = new EvmTransferError('EVM_SIGN_FAILED', (err ? (err as Error).message : '') || 'EVM transaction signing failed');
    wrapped.cause = err;
    throw wrapped;
  }
  if (!rawSigned || typeof rawSigned !== 'string' || !/^0x[0-9a-fA-F]+$/.test(rawSigned)) {
    throw new EvmTransferError('EVM_SIGNATURE_MISSING', 'EVM signer returned no serialized transaction');
  }

  let txResp: { hash?: string };
  try {
    txResp = await runWithProvider((provider) => provider.broadcastTransaction(rawSigned));
  } catch (err) {
    // 保留原错误字段（调用方会看 code/shortMessage），只标注阶段。
    if (err && typeof err === 'object') (err as { evmStage?: string }).evmStage = 'broadcast';
    throw err;
  }
  const txHash = txResp && txResp.hash;
  if (!txHash) {
    throw new EvmTransferError('EVM_TX_HASH_MISSING', 'EVM transaction broadcast returned no txHash', {
      txResp: txResp || null
    });
  }

  const receipt = await waitForEvmReceipt({ getReceipt, txHash, timeoutMs, pollMs, sleep });
  if (!receipt) {
    throw new EvmTransferError(
      'EVM_RECEIPT_TIMEOUT',
      `On-chain transaction confirmation timed out; please check explorer (tx: ${txHash})`,
      { txHash }
    );
  }
  return {
    txHash,
    explorerUrl: `${explorerBase || ''}${txHash}`,
    receipt
  };
}
