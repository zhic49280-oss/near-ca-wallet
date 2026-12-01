// Domain 层 · Perps 入金/提现执行编排（1Click 跨链充值 / Arbitrum 直充 / 提现）。
//
// 交易生命周期收在一处：本地预校验 → 预览+生物识别（`beginFlow` 端口）→ 签名广播
// （`hl` / `chains` 端口）→ 成功/失败文案 → 记账 + 刷新。旧分片只剩 busy 锁、toast 与轮询启动。
//
// 依赖全部由调用方注入（ctx）：预览/鉴权/步骤条、链适配器、记账、刷新、toast、格式化、定时器。
// 本模块不发网络请求（只调注入端口）、不读写 DOM、不做国际化（`tr(zh, en)` 注入）、不持有单例。
//
// 红线（AGENTS §2）：余额/报价不足时在本地直接返回 `{ ok: false, reason: 'blocked' }`，
// 不触碰报价端口与链上端口 —— 由测试用调用计数钉住。

import { parsePerpAmountInput } from './funding.mjs';
import { describePerpArbDepositState, describePerpOneClickState, describePerpWithdrawState } from './funding-view.mjs';

/** 执行期的稳定错误码：调用方按码区分「没路由 / 没哈希 / 没上下文 / 提现未确认」，不解析文案。 */
export const PERP_FUNDING_CODES = Object.freeze({
  EMPTY_TX_HASH: 'perp_funding_empty_tx_hash',
  NO_ROUTE: 'perp_funding_no_route',
  NO_CONTEXT: 'perp_funding_no_context',
  WITHDRAW_FAILED: 'perp_funding_withdraw_failed'
});

export class PerpFundingError extends Error {
  constructor(code, message) {
    super(message || String(code));
    this.name = 'PerpFundingError';
    this.code = code;
  }
}

/** 链上转账结果必须带非空 txHash：缺哈希直接抛稳定码，绝不空串记账或提示成功。 */
export function requireTxHash(res) {
  const raw = res && typeof res === 'object' ? res.txHash : res;
  const txHash = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!txHash) throw new PerpFundingError(PERP_FUNDING_CODES.EMPTY_TX_HASH, 'chain returned an empty txHash');
  return txHash;
}

/**
 * Hyperliquid withdraw3 是 L1 签名动作，真实返回 `{ ok: true, amount, destination, response }`（无 EVM txHash）。
 * 必须确认 `res.ok === true` 或存在非空 `txHash`，拒绝 null / `{}` / `{ ok: false }` 假成功。
 */
export function resolveWithdrawResult(res) {
  if (!res || typeof res !== 'object' || res.ok === false) {
    throw new PerpFundingError(PERP_FUNDING_CODES.WITHDRAW_FAILED, (res && res.error) || 'withdraw failed or returned empty result');
  }
  const txHash = String(res.txHash === null || res.txHash === undefined ? '' : res.txHash).trim();
  if (res.ok !== true && !txHash) {
    throw new PerpFundingError(PERP_FUNDING_CODES.WITHDRAW_FAILED, 'withdraw returned unconfirmed response');
  }
  return txHash;
}

const pickTr = (fn) => (typeof fn === 'function' ? fn : (zh) => String(zh === undefined ? '' : zh));
const SOL_NATIVE_MINT = 'So11111111111111111111111111111111111111112';

function perpSlice(state) {
  return (state && state.perp) || null;
}

/** 执行错误 → 用户文案：稳定码有专用文案，其余交给注入的 formatError。 */
function messageOf(err, ctx, fallbackZh, fallbackEn) {
  const T = pickTr(ctx.tr);
  const code = err && err.code;
  if (code === PERP_FUNDING_CODES.EMPTY_TX_HASH) {
    return T('链上交易未返回哈希，请稍后到交易记录确认', 'Transaction returned no hash; please check activity later');
  }
  if (code === PERP_FUNDING_CODES.NO_ROUTE) {
    return T('暂时无法获取跨链充值路由，请稍后重试', 'Cross-chain route unavailable. Please try again.');
  }
  if (code === PERP_FUNDING_CODES.WITHDRAW_FAILED) {
    return T('提现提交未确认，请稍后到交易记录确认', 'Withdrawal submission unconfirmed; please check activity later');
  }
  return typeof ctx.formatError === 'function' ? ctx.formatError(err, fallbackZh, fallbackEn) : T(fallbackZh, fallbackEn);
}

/**
 * 1Click 充值的 Gas 计划：实时 Gas 缓存（60s 内有效，key = wallet:chain:transfer）优先，
 * 缺失时按链默认缓冲；只有原生资产才把 gasBuffer 传给链适配器。
 */
function resolveOneClickGasPlan({ st, wallet, entry, isNative }) {
  const walletKey = wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default';
  const bc = String(entry.blockchain || '').toLowerCase();
  const cached = st && st.perp ? st.perp._ocLiveGas : null;
  const live = cached && cached.key === `${walletKey}:${bc}:transfer` && (Date.now() - cached.ts) < 60_000 ? cached.data : null;
  const gasBuffer = isNative
    ? (live && Number.isFinite(Number(live.gasReserve)) ? Number(live.gasReserve) : (bc === 'sol' ? 0.000005 : null))
    : null;
  return { live, meta: (live && live.meta) || {}, isNative, gasBuffer };
}

/** 跨链充值出款：按链分派到 Chains 适配器（只用注入的 `chains` 命名空间）。 */
async function dispatchOneClickTransfer({ chains, wallet, entry, depositAddress, amountExact, tokenBalance, gasPlan }) {
  const bc = String(entry.blockchain || '');
  if (bc === 'near' && entry.kind !== 'nep141' && entry.symbol === 'NEAR') {
    return chains.signAndSendNearTransfer({ wallet, receiverId: depositAddress, amountNear: amountExact, gasBuffer: gasPlan.gasBuffer });
  }
  if (bc === 'near' && entry.contractAddress) {
    return chains.executeNearNep141Transfer({
      wallet,
      tokenContract: entry.contractAddress,
      receiverId: depositAddress,
      amount: amountExact,
      decimals: entry.decimals || 8,
      tokenSymbol: entry.symbol,
      tokenBalance
    });
  }
  if (bc === 'sol') {
    return !entry.contractAddress || entry.contractAddress === SOL_NATIVE_MINT
      ? chains.executeSolanaNativeTransfer({ wallet, toAddress: depositAddress, amountSol: amountExact, gasBuffer: gasPlan.gasBuffer })
      : chains.executeSolanaSplTransfer({
        wallet,
        mintAddress: entry.contractAddress,
        toAddress: depositAddress,
        amount: amountExact,
        decimals: entry.decimals || 6,
        tokenBalance
      });
  }
  if (bc === 'btc') {
    return chains.executeBitcoinTransfer({
      wallet,
      toAddress: depositAddress,
      amountBtc: amountExact,
      feeDeductMode: 'extra',
      feeRateSatVb: (gasPlan.meta && gasPlan.meta.feeRateSatVb !== undefined) ? gasPlan.meta.feeRateSatVb : null,
      gasBuffer: gasPlan.gasBuffer
    });
  }
  return chains.executeEvmTransfer({
    wallet,
    chainKey: entry.blockchain,
    toAddress: depositAddress,
    amount: amountExact,
    tokenContract: entry.contractAddress,
    decimals: entry.decimals || 18,
    tokenBalance,
    gasBuffer: gasPlan.gasBuffer,
    gasPriceWei: gasPlan.isNative ? ((gasPlan.meta && gasPlan.meta.gasPriceWei !== undefined) ? gasPlan.meta.gasPriceWei : null) : null,
    gasLimit: gasPlan.isNative ? ((gasPlan.meta && gasPlan.meta.gasLimit !== undefined) ? gasPlan.meta.gasLimit : null) : null
  });
}

/**
 * 1Click 跨链充值：本地校验（余额/报价）→ 预览+鉴权 → dry=false 取路由 → 出款 → 记账。
 * 成功返回 `{ ok: true, txHash, depositAddress, amount, symbol }`，由旧层启动到账轮询。
 */
export async function runPerpOneClickDepositFlow(ctx = {}) {
  const T = pickTr(ctx.tr);
  const st = perpSlice(ctx.state);
  const { hl, chains, wallet } = ctx;
  if (!hl || !chains || !wallet || !st) return { ok: false, reason: 'no-context', code: PERP_FUNDING_CODES.NO_CONTEXT };
  const entry = ctx.entry || null;
  const parsed = parsePerpAmountInput(ctx.amountInput);
  const gate = describePerpOneClickState({
    entry,
    amount: parsed.amount,
    quote: st.fundingQuote,
    quoteError: st.fundingQuoteError,
    quoting: false,
    tr: ctx.tr,
    formatBal: ctx.formatBal
  });
  if (gate.disabled) {
    if (gate.error) ctx.toast(gate.error);
    return { ok: false, reason: 'blocked', code: gate.code };
  }
  const amt = parsed.amount;
  const amtExact = parsed.exact;
  const avail = Number(entry.balance || 0);
  const chainName = typeof ctx.chainName === 'function' ? ctx.chainName(entry.blockchain) : String(entry.blockchain || '').toUpperCase();
  const fq = st.fundingQuote;
  const estOut = fq && fq.amountOutFormatted
    ? `${typeof ctx.formatTxNum === 'function' ? ctx.formatTxNum(fq.amountOutFormatted, 4) : fq.amountOutFormatted} USDC`
    : '-- USDC';
  const steps = [
    { title: T(`从 ${chainName} 发送 ${entry.symbol}`, `Send ${entry.symbol} from ${chainName}`), chain: entry.blockchain },
    { title: T('跨链结算至 Hyperliquid 账户', 'Settle to Hyperliquid account'), chain: 'hype' }
  ];
  const preview = {
    title: T('确认合约跨链充值', 'Confirm Perp Cross-Chain Deposit'),
    subtitle: `${entry.symbol} → Hyperliquid USDC`,
    payLabel: T('充值支付', 'Deposit Pay'),
    payAmountText: `${parsed.text || amt} ${entry.symbol}`,
    receiveLabel: T('预计到账', 'Est. Arrival'),
    receiveAmountText: estOut,
    networkPath: `${chainName} → Hyperliquid`,
    feeText: T('由网络自动扣除', 'Network auto-calculated'),
    confirmLabel: T('确认充值', 'Confirm Deposit'),
    steps
  };
  const authText = `${T('跨链充值至 Hyperliquid', 'Cross-chain deposit to Hyperliquid')} (${parsed.text || amt} ${entry.symbol})`;
  let stepper = null;
  let activeStepIdx = 0;
  try {
    const flow = await ctx.beginFlow(preview, authText, T('正在跨链充值至合约', 'Depositing to Perp'), steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
    if (typeof ctx.ensureEthersLoaded === 'function') await ctx.ensureEthersLoaded();
    const q = await hl.quoteOneClickDepositToHlSpot({ wallet, originToken: entry, amount: amtExact, dry: false });
    if (!q || !q.ok || !q.depositAddress) {
      throw new PerpFundingError(PERP_FUNDING_CODES.NO_ROUTE, (q && q.error) || T('获取跨链充值路由失败', 'Failed to get deposit route'));
    }
    const gasPlan = resolveOneClickGasPlan({ st, wallet, entry, isNative: Boolean(ctx.isNativeAsset && ctx.isNativeAsset(entry)) });
    const transfer = await dispatchOneClickTransfer({
      chains,
      wallet,
      entry,
      depositAddress: q.depositAddress,
      amountExact: amtExact,
      tokenBalance: avail,
      gasPlan
    });
    const txHash = requireTxHash(transfer);
    if (String(entry.blockchain || '').toLowerCase() === 'btc' && typeof ctx.optimisticSpend === 'function') {
      ctx.optimisticSpend(wallet, 'btc', amt, Number(transfer.feeBtc) || 0, txHash);
    }
    if (stepper) {
      stepper.setStep(0, 'done', { txHash, chain: entry.blockchain });
      activeStepIdx = 1;
      stepper.setStep(1, 'active');
    }
    if (typeof ctx.recordActivity === 'function') {
      ctx.recordActivity(wallet, {
        type: 'send',
        symbol: entry.symbol,
        chain: entry.blockchain,
        amount: amt,
        to: q.depositAddress,
        txHash,
        title: T('Hyperliquid 跨链充值', 'Hyperliquid Cross-Chain Deposit')
      });
    }
    if (ctx.intents && typeof ctx.intents.submitExternalDepositTxHash === 'function') {
      await ctx.intents.submitExternalDepositTxHash({
        depositAddress: q.depositAddress,
        txHash,
        nearSenderAccount: wallet.nearNamedAccount || wallet.nearAddress
      }).catch(() => {});
    }
    const okMsg = T('跨链充值已发送，正在后台追踪到账状态', 'Deposit sent; tracking arrival in background');
    if (stepper) {
      stepper.setStep(1, 'done');
      stepper.finish(true, okMsg);
    }
    if (typeof ctx.resetForm === 'function') ctx.resetForm();
    st.fundingQuote = null;
    st.fundingQuoteError = '';
    ctx.toast(`✅ ${okMsg}`);
    if (typeof ctx.closeSheets === 'function') ctx.closeSheets();
    if (typeof ctx.refreshBalances === 'function') ctx.refreshBalances();
    return { ok: true, txHash, depositAddress: q.depositAddress, amount: amt, symbol: entry.symbol };
  } catch (err) {
    const msg = messageOf(err, ctx, '跨链充值失败，请稍后重试', 'Deposit failed. Please try again.');
    st.fundingQuoteError = msg;
    if (stepper) {
      stepper.setStep(activeStepIdx, 'error', { error: msg });
      stepper.finish(false, msg);
    }
    ctx.toast(msg);
    return { ok: false, reason: 'error', code: (err && err.code) || '', error: msg };
  }
}

/** Arbitrum USDC 直充 Hyperliquid 桥：单步提交 + 20s/60s 两轮补刷。 */
export async function runPerpArbBridgeDepositFlow(ctx = {}) {
  const T = pickTr(ctx.tr);
  const { hl, wallet } = ctx;
  if (!hl || !wallet) return { ok: false, reason: 'no-context', code: PERP_FUNDING_CODES.NO_CONTEXT };
  const balances = typeof ctx.readBalances === 'function' ? (await ctx.readBalances()) || {} : {};
  const minUsdc = Number(ctx.minUsdc !== undefined ? ctx.minUsdc : (hl.HL_ARB_BRIDGE_MIN_USDC !== undefined ? hl.HL_ARB_BRIDGE_MIN_USDC : 5));
  const minEth = Number(ctx.minEth !== undefined ? ctx.minEth : (hl.HL_ARB_MIN_ETH_GAS !== undefined ? hl.HL_ARB_MIN_ETH_GAS : 0.0002));
  const parsed = parsePerpAmountInput(ctx.amountInput);
  const gate = describePerpArbDepositState({
    amount: parsed.amount,
    arbUsdc: balances.arbUsdc,
    arbEth: balances.arbEth,
    minUsdc,
    minEth,
    tr: ctx.tr
  });
  if (gate.disabled) {
    if (gate.error) ctx.toast(gate.error);
    return { ok: false, reason: 'blocked', code: gate.code };
  }
  const amt = parsed.amount;
  const steps = [{ title: T('向 Hyperliquid 桥接合约转入 USDC', 'Deposit USDC to Hyperliquid bridge'), chain: 'arb' }];
  const doneMsg = T('Arbitrum 充值已提交 (约 1~2 分钟到账)', 'Arbitrum deposit sent (~1-2 min arrival)');
  const preview = {
    title: T('确认 Arbitrum 充值', 'Confirm Arbitrum Deposit'),
    subtitle: `${parsed.text || amt} USDC → Hyperliquid`,
    payLabel: T('充值数量', 'Deposit Amount'),
    payAmountText: `${parsed.text || amt} USDC`,
    receiveLabel: T('预计到账', 'Est. Arrival'),
    receiveAmountText: `${parsed.text || amt} USDC`,
    networkPath: 'Arbitrum → Hyperliquid',
    feeText: T('由 Arbitrum 链扣除 ETH 网络费', 'Paid in ETH on Arbitrum'),
    confirmLabel: T('确认充值', 'Confirm Deposit'),
    steps
  };
  const authText = `${T('Arbitrum 充值 USDC 至 Hyperliquid', 'Deposit Arbitrum USDC to Hyperliquid')} (${parsed.text || amt} USDC)`;
  let stepper = null;
  try {
    const flow = await ctx.beginFlow(preview, authText, T('正在提交 Arbitrum 充值', 'Depositing via Arbitrum'), steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
    if (typeof ctx.ensureEthersLoaded === 'function') await ctx.ensureEthersLoaded();
    const res = await hl.depositArbUsdcToHlBridge({ wallet, amount: parsed.exact });
    const txHash = requireTxHash(res);
    if (stepper) {
      stepper.setStep(0, 'done', { txHash, chain: 'arb' });
      stepper.finish(true, doneMsg);
    }
    if (typeof ctx.recordActivity === 'function') {
      ctx.recordActivity(wallet, {
        type: 'send',
        symbol: 'USDC',
        chain: 'arb',
        amount: amt,
        txHash,
        title: T('Hyperliquid Arbitrum 充值', 'Hyperliquid Arbitrum Deposit')
      });
    }
    const shorten = typeof ctx.shortenAddr === 'function' ? ctx.shortenAddr(txHash) : txHash;
    ctx.toast(`✅ ${doneMsg}: ${shorten}`);
    if (typeof ctx.resetForm === 'function') ctx.resetForm();
    if (typeof ctx.closeSheets === 'function') ctx.closeSheets();
    if (typeof ctx.refreshBalances === 'function') ctx.refreshBalances();
    if (typeof ctx.refresh === 'function') await Promise.resolve(ctx.refresh()).catch(() => {});
    const setTimer = typeof ctx.setTimer === 'function' ? ctx.setTimer : setTimeout;
    for (const delay of [20000, 60000]) {
      const timer = setTimer(() => { if (typeof ctx.refresh === 'function') Promise.resolve(ctx.refresh()).catch(() => {}); }, delay);
      if (timer && typeof timer.unref === 'function') timer.unref();
    }
    return { ok: true, txHash, amount: amt };
  } catch (err) {
    const msg = messageOf(err, ctx, 'Arbitrum 充值失败，请稍后重试', 'Arbitrum deposit failed. Please try again.');
    if (stepper) {
      stepper.setStep(0, 'error', { error: msg });
      stepper.finish(false, msg);
    }
    ctx.toast(msg);
    return { ok: false, reason: 'error', code: (err && err.code) || '', error: msg };
  }
}

/** 提现：Hyperliquid → Arbitrum 钱包（L1 签名动作，返回 ok: true 或带 txHash，拒绝空/失败响应）。 */
export async function runPerpWithdrawFlow(ctx = {}) {
  const T = pickTr(ctx.tr);
  const { hl, wallet } = ctx;
  const st = perpSlice(ctx.state);
  if (!hl || !wallet) return { ok: false, reason: 'no-context', code: PERP_FUNDING_CODES.NO_CONTEXT };
  const account = st && st.account ? st.account : null;
  const withdrawable = account ? Number(account.withdrawable || 0) : 0;
  const amt = Number(String(ctx.amountInput === null || ctx.amountInput === undefined ? '' : ctx.amountInput).trim() || 0);
  const minWithdraw = Number(ctx.minWithdraw !== undefined ? ctx.minWithdraw : (hl.HL_WITHDRAW_MIN_USDC !== undefined ? hl.HL_WITHDRAW_MIN_USDC : 2));
  const fee = Number(ctx.fee !== undefined ? ctx.fee : (hl.HL_WITHDRAW_FEE_USDC !== undefined ? hl.HL_WITHDRAW_FEE_USDC : 1));
  const gate = describePerpWithdrawState({ amount: amt, withdrawable, minWithdraw, fee, tr: ctx.tr });
  if (gate.disabled) {
    if (gate.error) ctx.toast(gate.error);
    return { ok: false, reason: 'blocked', code: gate.code };
  }
  const steps = [{ title: T('签名提交 Hyperliquid 提现至 Arbitrum', 'Sign & submit withdrawal to Arbitrum'), chain: 'hype' }];
  const doneMsg = T('提现请求已提交至 Arbitrum (约几分钟到账)', 'Withdrawal submitted to Arbitrum');
  const preview = {
    title: T('确认合约提现', 'Confirm Perp Withdrawal'),
    subtitle: `${amt} USDC → Arbitrum`,
    payLabel: T('提现金额', 'Withdraw Amount'),
    payAmountText: `${amt} USDC`,
    networkPath: 'Hyperliquid → Arbitrum',
    feeText: T('由 Hyperliquid 扣除标准跨链费', 'Hyperliquid standard bridge fee'),
    confirmLabel: T('确认提现', 'Confirm Withdraw'),
    steps
  };
  const authText = T('提现 USDC 至 Arbitrum 钱包', 'Withdraw USDC to Arbitrum wallet');
  let stepper = null;
  try {
    const flow = await ctx.beginFlow(preview, authText, T('正在提交合约提现', 'Submitting Withdrawal'), steps);
    if (!flow || !flow.ok) return { ok: false, reason: 'cancelled' };
    stepper = flow.stepper;
    if (typeof ctx.ensureEthersLoaded === 'function') await ctx.ensureEthersLoaded();
    const res = await hl.withdrawHlToArbitrum({ wallet, amount: amt, withdrawable });
    const txHash = resolveWithdrawResult(res);
    if (stepper) {
      stepper.setStep(0, 'done', { txHash, chain: 'hype' });
      stepper.finish(true, doneMsg);
    }
    ctx.toast(`✅ ${doneMsg}`);
    if (typeof ctx.resetForm === 'function') ctx.resetForm();
    if (typeof ctx.closeSheets === 'function') ctx.closeSheets();
    if (typeof ctx.refresh === 'function') await Promise.resolve(ctx.refresh()).catch(() => {});
    return { ok: true, txHash, amount: amt, netReceive: gate.netReceive };
  } catch (err) {
    const msg = messageOf(err, ctx, '提现失败，请稍后重试', 'Withdrawal failed. Please try again.');
    if (stepper) {
      stepper.setStep(0, 'error', { error: msg });
      stepper.finish(false, msg);
    }
    ctx.toast(msg);
    return { ok: false, reason: 'error', code: (err && err.code) || '', error: msg };
  }
}
