// Domain 层 · Solana 转账用例：选择签名方式、准备 ATA / 代币参数，再交给 Chains 执行构建/签名/广播。
// 依赖方向：Domain -> Chains；RPC 执行器 / 签名引擎 / MPC 回调 / 旧层余额校验均由调用方注入。
// 不产生假签名或假哈希：没有真实签名凭据时直接拒绝执行。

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

/**
 * 人类可读金额 → 最小单位（与旧 toBaseUnits 行为一致：非法/非正输入返回 '0'）。
 */
export function toBaseUnits(amountInput, decimals) {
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

function hasNearMpcCredentials(wallet) {
  return Boolean(
    wallet &&
      (wallet.nearNamedAccount || wallet.nearAddress) &&
      wallet.nearPublicKey &&
      wallet.nearPrivateKey
  );
}

/** 本地 seed 优先；无本地私钥时才走 NEAR MPC。都没有则拒绝（不伪造签名）。 */
function resolveSolanaSigner({ wallet, cryptoEngine, requestMpcSignature }) {
  const address = String((wallet && wallet.solAddress) || '').trim();
  if (!address) {
    throw new SolanaTransferError('SOLANA_ADDRESS_MISSING', 'Missing Solana wallet address');
  }
  const seedHex = String((wallet && wallet.solPrivateSeedHex) || '').trim();
  if (seedHex) {
    return createLocalSolanaSigner({ cryptoEngine, seedHex, address });
  }
  if (typeof requestMpcSignature === 'function' && hasNearMpcCredentials(wallet)) {
    return createMpcSolanaSigner({
      requestMpcSignature,
      wallet,
      address,
      path: NEAR_MPC_SOLANA_PATH,
      domainId: NEAR_MPC_SOLANA_DOMAIN
    });
  }
  throw new SolanaTransferError('SOLANA_SIGNER_REQUIRED', 'NEAR Master Account or MPC Solana address unavailable');
}

function requireRunRpc(runRpc) {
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
} = {}) {
  if (!wallet) throw new SolanaTransferError('SOLANA_WALLET_REQUIRED', 'Wallet is required');
  const rpc = requireRunRpc(runRpc);
  const destination = String(toAddress || '').trim();
  if (!isValidSolanaAddress(destination)) {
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
  return sendSolanaTransaction({
    instructions: [buildSystemTransferInstruction({ from: signer.address, to: destination, lamports })],
    feePayer: signer.address,
    signer,
    runRpc: rpc,
    explorerBase,
    timeoutMs,
    pollMs,
    sleep
  });
}

async function resolveSplTokenMeta({ wallet, mintStr, decimals, programId, runRpc, fallbackDecimals }) {
  let dec = decimals !== null && decimals !== undefined && Number.isFinite(Number(decimals)) ? Number(decimals) : null;
  let tokenProgram = programId ? String(programId).trim() : '';
  if (!tokenProgram || dec === null) {
    const mintInfo = await runRpc('getAccountInfo', [mintStr, { encoding: 'jsonParsed' }], 5000).catch(() => null);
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
  return { decimals: dec, tokenProgram };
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
} = {}) {
  if (!wallet) throw new SolanaTransferError('SOLANA_WALLET_REQUIRED', 'Wallet is required');
  const rpc = requireRunRpc(runRpc);
  const mintStr = String(mintAddress || '').trim();
  const destination = String(toAddress || '').trim();
  if (!mintStr) throw new SolanaTransferError('SOLANA_MINT_REQUIRED', 'Missing Solana token mint address');
  if (!isValidSolanaAddress(mintStr)) throw new SolanaTransferError('SOLANA_MINT_INVALID', 'Invalid Solana mint address');
  if (!isValidSolanaAddress(destination)) {
    throw new SolanaTransferError('SOLANA_TO_INVALID', 'Invalid Solana recipient address');
  }

  const solBalance = () => {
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
    const splAccRes = await rpc('getTokenAccountsByOwner', [wallet.solAddress, { mint: mintStr }, { encoding: 'jsonParsed' }], 5000).catch(() => null);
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
      tokenBalance: Number.isFinite(cachedBalance) ? cachedBalance : 0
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
    deriveAssociatedTokenAddress({ owner, mint: mintStr, tokenProgram }),
    deriveAssociatedTokenAddress({ owner: destination, mint: mintStr, tokenProgram })
  ]);

  const destAtaInfo = await rpc('getAccountInfo', [destAta.address, { encoding: 'base64' }], 4000).catch(() => null);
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
    buildCreateAssociatedTokenAccountIdempotentInstruction({
      payer: owner,
      ata: destAta.address,
      owner: destination,
      mint: mintStr,
      tokenProgram
    }),
    buildSplTransferCheckedInstruction({
      sourceAta: sourceAta.address,
      mint: mintStr,
      destAta: destAta.address,
      owner,
      amountRaw: rawAmount,
      decimals: dec,
      tokenProgram
    })
  ];

  return sendSolanaTransaction({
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
export function createSolanaTransferHandlers({ contracts = {}, cryptoEngine = null, explorerBase = SOLANA_SOLSCAN_TX } = {}) {
  if (!contracts || typeof contracts.callSolanaRpc !== 'function') return null;
  const deps = {
    runRpc: (method, params, timeoutMs) => contracts.callSolanaRpc(method, params, timeoutMs),
    cryptoEngine: cryptoEngine || null,
    requestMpcSignature:
      typeof contracts.requestNearMpcChainSignature === 'function'
        ? (req) => contracts.requestNearMpcChainSignature(req)
        : null,
    validateBalance:
      typeof contracts.validateSufficientChainBalance === 'function'
        ? (args) => contracts.validateSufficientChainBalance(args)
        : null,
    ensureWalletSigningKeys:
      typeof contracts.ensureWalletSigningKeysAsync === 'function'
        ? (wallet) => contracts.ensureWalletSigningKeysAsync(wallet)
        : null,
    resolveSolBalance:
      typeof contracts.resolveWalletChainBalance === 'function'
        ? (wallet) => contracts.resolveWalletChainBalance(wallet, 'sol')
        : null,
    explorerBase
  };
  return {
    executeNativeTransfer: (params) => executeSolanaNativeTransferOnChain({ ...deps, ...params }),
    executeSplTransfer: (params) => executeSolanaSplTransferOnChain({ ...deps, ...params })
  };
}
