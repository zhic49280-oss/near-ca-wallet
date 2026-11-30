// Chains 层 · EVM 原生 / ERC-20 转账：EIP-1559 交易字段构建、签名、广播与回执校验。
// 依赖规则：只使用注入的 ethers / provider 执行器 / 签名器 / 回执查询；不依赖 UI / Domain / 旧全局。
// 不产生假签名或假哈希：签名器与广播必须由调用方真实注入。

export const EVM_NATIVE_TOKEN_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const ARC_USDC_PRECOMPILE = '0x3600000000000000000000000000000000000000';
export const EVM_DEFAULT_GAS_PRICE_WEI = 1000000000n;
export const EVM_ERC20_TRANSFER_ABI = Object.freeze(['function transfer(address to, uint256 value) returns (bool)']);
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export class EvmTransferError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'EvmTransferError';
    this.code = code;
    Object.assign(this, extra);
  }
}

export function isValidEvmAddress(value) {
  return EVM_ADDRESS_RE.test(String(value || '').trim());
}

export function isNativeEvmToken(tokenContract) {
  const raw = String(tokenContract || '').trim().toLowerCase();
  return !raw || raw === EVM_NATIVE_TOKEN_SENTINEL || raw === ARC_USDC_PRECOMPILE;
}

export function hexToBytes(hex) {
  const clean = String(hex || '').replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new EvmTransferError('EVM_HEX_INVALID', 'Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** 估算失败时的兜底 gas：原生转账 21000；合约调用 Arbitrum 60 万、其余 35 万（沿用旧行为）。 */
export function getEvmFallbackGasLimit(chainKey, hasData) {
  if (!hasData) return 21000n;
  return String(chainKey || '').toLowerCase() === 'arb' ? 600000n : 350000n;
}

/** 确定性失败（会重试也没用的）估算错误必须直接抛出，不能被兜底 gas 掩盖。 */
export function isDeterministicEstimateError(err) {
  if (!err) return false;
  const msg = String(err.shortMessage || err.message || '').toLowerCase();
  return Boolean(
    err.code === 'CALL_EXCEPTION' ||
      err.code === 'INSUFFICIENT_FUNDS' ||
      err.code === 'NONCE_EXPIRED' ||
      /revert|execution reverted|insufficient funds|invalid opcode|out of gas/i.test(msg)
  );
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
} = {}) {
  const hasCallerGas = callerGasLimit !== null && callerGasLimit !== undefined;
  const callerFloor = hasCallerGas ? BigInt(callerGasLimit) : 0n;
  const fallbackLimit = callerFloor > 0n ? callerFloor : getEvmFallbackGasLimit(chainKey, hasData);
  if (explicitTransferGas) return fallbackLimit;
  if (estimate === null || estimate === undefined) return fallbackLimit;
  const buffered = (BigInt(estimate) * BigInt(bufferBps)) / 10000n;
  return buffered > callerFloor ? buffered : callerFloor;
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
} = {}) {
  if (chainId === null || chainId === undefined || Number.isNaN(Number(chainId))) {
    throw new EvmTransferError('EVM_CHAIN_CONFIG_MISSING', 'EVM chainId is required');
  }
  if (nonce === null || nonce === undefined || Number.isNaN(Number(nonce))) {
    throw new EvmTransferError('EVM_NONCE_UNAVAILABLE', 'EVM nonce is required to build a transaction');
  }
  if (gasLimit === null || gasLimit === undefined) {
    throw new EvmTransferError('EVM_GAS_LIMIT_MISSING', 'EVM gasLimit is required to build a transaction');
  }
  const txRequest = {
    chainId: Number(chainId),
    nonce: Number(nonce),
    to: to ? String(to).trim() : null,
    data: data || '0x',
    value: BigInt(value || '0'),
    gasLimit: BigInt(gasLimit)
  };
  if (gasPriceWei !== null && gasPriceWei !== undefined) {
    txRequest.type = 0;
    txRequest.gasPrice = BigInt(gasPriceWei);
  } else if (feeData.maxFeePerGas) {
    const maxFee = BigInt(feeData.maxFeePerGas);
    const prioRaw = (feeData.maxPriorityFeePerGas !== null && feeData.maxPriorityFeePerGas !== undefined)
      ? BigInt(feeData.maxPriorityFeePerGas)
      : ((maxFee / 4n) || 1000000n);
    txRequest.type = 2;
    txRequest.maxFeePerGas = maxFee;
    txRequest.maxPriorityFeePerGas = prioRaw > maxFee ? maxFee : prioRaw;
  } else {
    txRequest.type = 0;
    txRequest.gasPrice = feeData.gasPrice ? BigInt(feeData.gasPrice) : EVM_DEFAULT_GAS_PRICE_WEI;
  }
  return txRequest;
}

/** ERC-20 transfer(address,uint256) calldata；金额必须为正整数最小单位。 */
export function encodeErc20TransferData({ ethers, to, amountRaw } = {}) {
  if (!ethers || typeof ethers.Interface !== 'function') {
    throw new EvmTransferError('EVM_ETHERS_REQUIRED', 'ethers library is required');
  }
  if (!isValidEvmAddress(to)) throw new EvmTransferError('EVM_TO_INVALID', 'Invalid EVM recipient address');
  let raw;
  try {
    raw = BigInt(amountRaw);
  } catch (_) {
    throw new EvmTransferError('EVM_AMOUNT_INVALID', 'Invalid EVM transfer amount');
  }
  if (raw <= 0n) throw new EvmTransferError('EVM_AMOUNT_TOO_SMALL', 'Transfer amount too small');
  const iface = new ethers.Interface([...EVM_ERC20_TRANSFER_ABI]);
  return iface.encodeFunctionData('transfer', [String(to).trim(), raw]);
}

export function isEvmReceiptSuccess(receipt) {
  if (!receipt || typeof receipt !== 'object') return false;
  const st = receipt.status;
  if (st === undefined || st === null) return false;
  if (typeof st === 'number') return st === 1;
  if (typeof st === 'boolean') return st;
  const norm = String(st).trim().toLowerCase();
  return norm === '0x1' || norm === '1' || norm === '0x01';
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
} = {}) {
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

/** 本地私钥签名器：ethers.Wallet 直接对交易字段签名。 */
export function createLocalEvmSigner({ ethers, privateKey } = {}) {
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
    async signTransaction(txRequest) {
      return wallet.signTransaction(txRequest);
    }
  };
}

/**
 * 外部分片签名器（NEAR MPC / 硬件钱包）：对未签名交易哈希取签名，再复原发送地址校验。
 * signDigest(digestBytes) 必须返回 { r, s, yParity }，不允许伪造。
 */
export function createMpcEvmSigner({ ethers, address, signDigest } = {}) {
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
  return {
    address: signerAddress,
    async signTransaction(txRequest) {
      const unsigned = ethers.Transaction.from(txRequest);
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
      let recovered = null;
      for (const yParity of [baseParity, baseParity ^ 1]) {
        unsigned.signature = ethers.Signature.from({ r, s, yParity });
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
      return unsigned.serialized;
    }
  };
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
} = {}) {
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

  let rawSigned;
  try {
    rawSigned = await signer.signTransaction(txRequest);
  } catch (err) {
    if (err && err.name === 'EvmTransferError') throw err;
    const wrapped = new EvmTransferError('EVM_SIGN_FAILED', (err && err.message) || 'EVM transaction signing failed');
    wrapped.cause = err;
    throw wrapped;
  }
  if (!rawSigned || typeof rawSigned !== 'string' || !/^0x[0-9a-fA-F]+$/.test(rawSigned)) {
    throw new EvmTransferError('EVM_SIGNATURE_MISSING', 'EVM signer returned no serialized transaction');
  }

  let txResp;
  try {
    txResp = await runWithProvider((provider) => provider.broadcastTransaction(rawSigned));
  } catch (err) {
    // 保留原错误字段（调用方会看 code/shortMessage），只标注阶段。
    if (err && typeof err === 'object') err.evmStage = 'broadcast';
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
