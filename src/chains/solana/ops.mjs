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
} from './accounts.mjs';
import {
  SOLANA_RENT_FEE_PER_BATCH_SOL,
  planReclaimBatches,
  scanReclaimableTokenAccounts,
  summarizeReclaimResult
} from './rent.mjs';
import { findProgramDerivedAddress } from './pda.mjs';
import { resolveStakeWithdrawLamports } from './staking.mjs';

const JUP_VOTER_PROGRAM_ID = 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj';
const JUP_LOCKER_ADDR = 'CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN';
const STAKE_PROGRAM_ID = 'Stake11111111111111111111111111111111111111';

export async function fetchSolanaAccountStakingPositions({
  solAddress,
  chains = null,
  base58Decode,
  base64ToBytes,
  runRpc,
  now = () => Date.now()
} = {}) {
  const addr = String(solAddress || '').trim();
  if (!addr) return [];
  const pdaFn = (chains && chains.findProgramDerivedAddress) || findProgramDerivedAddress;
  const parseEpochFn = (chains && chains.parseEpochNumber) || parseEpochNumber;
  const parseEscrowFn = (chains && chains.parseJupiterEscrowAccount) || parseJupiterEscrowAccount;
  const parseStakeFn = (chains && chains.parseNativeStakeAccounts) || parseNativeStakeAccounts;

  let ownerBytes;
  try {
    ownerBytes = base58Decode(addr);
    if (!ownerBytes || ownerBytes.length !== 32) return [];
  } catch (_) {
    return [];
  }

  const positions = [];
  try {
    const escrowPda = await pdaFn({
      seeds: [new TextEncoder().encode('Escrow'), base58Decode(JUP_LOCKER_ADDR), ownerBytes],
      programId: base58Decode(JUP_VOTER_PROGRAM_ID)
    });

    const [escrowRes, stakeAccountsRes, epochInfoRes] = await Promise.all([
      runRpc('getAccountInfo', [escrowPda.address, { encoding: 'base64' }]).catch(() => null),
      runRpc('getProgramAccounts', [
        STAKE_PROGRAM_ID,
        { encoding: 'jsonParsed', filters: [{ memcmp: { offset: 12, bytes: addr } }] }
      ], 6000).catch(() => null),
      runRpc('getEpochInfo', [], 3500).catch(() => null)
    ]);
    const currentEpoch = parseEpochFn(epochInfoRes);

    const escrowData = escrowRes && escrowRes.value && escrowRes.value.data && escrowRes.value.data[0];
    if (escrowData) {
      const escrow = parseEscrowFn(base64ToBytes(String(escrowData)));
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

export async function scanSolanaReclaimableAccountsFlow({
  solAddress,
  options = {},
  chains = null,
  runRpc,
  fromBaseUnits,
  translate
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  const addr = String(solAddress || '').trim();
  if (!addr) throw new Error(t('当前钱包未绑定 Solana 地址', 'Solana address unavailable'));
  const scanFn = (chains && chains.scanReclaimableTokenAccounts) || scanReclaimableTokenAccounts;
  const parseOwnedFn = (chains && chains.parseOwnedTokenAccounts) || parseOwnedTokenAccounts;
  const classifyFn = (chains && chains.classifyReclaimableAccount) || classifyReclaimableAccount;
  const summarizeFn = (chains && chains.summarizeReclaimableAccounts) || summarizeReclaimableAccounts;
  const priceResolver = typeof options.priceResolver === 'function' ? options.priceResolver : null;

  try {
    const summary = await scanFn({
      runRpc,
      owner: addr,
      priceResolver,
      toUiAmount: (raw, decimals) => Number(fromBaseUnits(raw, decimals)),
      parseAccounts: parseOwnedFn,
      classifyAccount: classifyFn,
      summarizeAccounts: summarizeFn
    });
    return {
      ok: true,
      accounts: summary.accounts,
      emptyCount: summary.emptyCount,
      dustCount: summary.dustCount,
      totalReclaimableSol: summary.totalReclaimableSol
    };
  } catch (err) {
    if (err && err.code === 'SOLANA_RENT_SCAN_FAILED') {
      throw new Error(t('Solana 网络扫描失败，请稍后重试', 'Solana network scan failed, please retry'));
    }
    throw err;
  }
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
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

  await ensureWalletSigningKeys(wallet);
  validateBalance({
    wallet,
    chain: 'sol',
    tokenSymbol: 'SOL',
    amount: feePerBatch * plan.batchCount,
    isNative: false,
    tokenBalance: resolveSolBalance(wallet)
  });

  const txHashes = [];
  for (const chunk of plan.batches) {
    const instructions = buildIxFn({ ownerAddress: wallet.solAddress, accounts: chunk });
    if (instructions.length === 0) continue;
    const res = await buildAndBroadcastInstructions({ wallet, instructions });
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet || !wallet.solAddress || !stakeAccount) {
    throw new Error(t('缺少 Solana 质押账户地址', 'Missing Solana stake account address'));
  }
  await ensureWalletSigningKeys(wallet);
  validateBalance({
    wallet,
    chain: 'sol',
    tokenSymbol: 'SOL',
    amount: 0.00001,
    isNative: false,
    tokenBalance: resolveSolBalance(wallet)
  });
  const buildDeactivateFn = (chains && chains.buildStakeDeactivateInstruction) || buildStakeDeactivateInstruction;
  const ix = buildDeactivateFn({ stakeAccount, authority: wallet.solAddress });
  const res = await buildAndBroadcastInstructions({ wallet, instructions: [ix] });
  return { ok: true, txHash: res.txHash, explorerUrl: `${explorerBase}${res.txHash}` };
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
} = {}) {
  const t = typeof translate === 'function' ? translate : (zh) => zh;
  if (!wallet || !wallet.solAddress || !stakeAccount) {
    throw new Error(t('缺少 Solana 质押账户地址', 'Missing Solana stake account address'));
  }
  await ensureWalletSigningKeys(wallet);
  const resolveLamportsFn = (chains && chains.resolveStakeWithdrawLamports) || resolveStakeWithdrawLamports;
  const buildWithdrawFn = (chains && chains.buildStakeWithdrawInstruction) || buildStakeWithdrawInstruction;
  let withdrawLamports;
  try {
    withdrawLamports = await resolveLamportsFn({ runRpc, stakeAccount, lamports });
  } catch (err) {
    if (err && err.code === 'SOLANA_STAKE_EMPTY') {
      throw new Error(t('该质押账户可提取 SOL 为 0', 'Stake account has 0 withdrawable lamports'));
    }
    throw err;
  }
  validateBalance({
    wallet,
    chain: 'sol',
    tokenSymbol: 'SOL',
    amount: 0.00001,
    isNative: false,
    tokenBalance: resolveSolBalance(wallet)
  });
  const ix = buildWithdrawFn({
    stakeAccount,
    recipient: wallet.solAddress,
    authority: wallet.solAddress,
    lamports: withdrawLamports.toString()
  });
  const res = await buildAndBroadcastInstructions({ wallet, instructions: [ix] });
  return { ok: true, txHash: res.txHash, explorerUrl: `${explorerBase}${res.txHash}` };
}
