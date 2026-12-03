// Domain 层 · Send 统一转账执行编排（纯状态推进 + 端口注入）。
// 依赖规则：不 import UI / Chains / Infra；签名、提交、网络、DOM、i18n 全部由 ports 注入。
//
// 顺序与迁移前的 `080-send.part.js#executeUnifiedSend` 逐步一致：
//   余额同步中拒绝 → 本地前置校验（零网络）→ 单飞/重复提交守卫 → 签名前实时 Gas 校准
//   → 跨链 dry 报价 → 确认弹窗 → 生物识别/系统锁屏 → 签名前二次 Gas 校准 → 真实报价
//   → 源链构建/签名/提交（Chains）→ 回执/活动记录/余额刷新。
// 任一步失败只回到 toast/步骤条，绝不落回"假执行"；成功/失败都必须经过 finally 释放守卫。
//
// 类型口径：金额沿用迁移前形状（human 单位 number / 十进制字符串，最小单位整数字符串），
// .mjs 边界（报价/活动/提交计划/Gas 校准）用 `as unknown as` 收窄，不改任何判定与顺序。

import { planSendSubmission } from './submission.ts';
import { resolveSendAvailableBalance } from './availability.ts';
import { resolveSendLiveGasForSign } from './gas-reconcile.ts';
import { shouldDeferStaleNativeGasCheck, classifySendFailure } from './execute.ts';
import { buildSendActivityItem, buildCrossChainSendActivityItem, buildCrossChainSendOrder, buildSendAuthReason } from './activity.mjs';
import { resolveSendDecimals } from './send-asset.ts';
import { resolveNativeFeeDeductPlan } from '../amounts/fee-plan.ts';
import type { NativeFeeDeductPlan } from '../amounts/fee-plan.ts';
import type { SendAssetLike } from './preflight.ts';
import type { SendWalletLike, SendGasPlan, SendLiveGasCacheRecord, SendFromBaseUnits, SendContractsPort } from './availability.ts';

export const SEND_FLOW_CODES = Object.freeze({
  WALLET_MISSING: 'SEND_WALLET_MISSING',
  ASSET_MISSING: 'SEND_ASSET_MISSING',
  BALANCE_SYNCING: 'SEND_BALANCE_SYNCING',
  PREVIEW_CANCELLED: 'SEND_PREVIEW_CANCELLED',
  AUTH_CANCELLED: 'SEND_AUTH_CANCELLED',
  ACTIVITY_UNAVAILABLE: 'SEND_ACTIVITY_DOMAIN_UNAVAILABLE'
});

/** 跨链发送后 body 需要写回 activeOrder 的状态键（Domain 只给数据，写状态由 ports 完成）。 */
export const SEND_CROSS_ORDER_STATUS = 'PENDING_DEPOSIT';

/** 跨链报价（1Click quote 的最小字段；失败时带 error）。 */
export interface SendCrossQuote { ok?: boolean; error?: unknown; depositAddress?: string; memo?: string | null; amountOut?: string | number; amountOutFormatted?: string; }
/** quoteCrossChain 端口返回（plan 只用于缓存键/透传）。 */
export interface SendCrossQuoteEnvelope { plan?: unknown; quote: SendCrossQuote | null }
/** 发送后活动记录（state.activity 条目）。 */
export interface SendActivityItem { type: string; symbol: string; chain: string; amount: number; fee: number | null; netAmount: number | null; counterparty?: string; txHash: string; title: string; }
/** 跨链发送写回 swap.activeOrder 的载荷。 */
export interface SendCrossOrder { walletId?: string | null; depositAddress?: string; memo?: string | null; status: string; fromSymbol: string; toSymbol: string; originTxHash: string; autoBroadcasted: boolean; createdAt: number; }
/** Chains 层 dispatch 端口返回（同链 / 跨链源链转出）。 */
export interface SendDispatchResult { txHash?: string; fee?: number | string | null; netSent?: number | null }
/** UI 步骤条控制器。 */
export interface SendStepper { setStep: (index: number, state: string, payload?: Record<string, unknown>) => void; finish: (ok: boolean, detail?: string | Record<string, unknown>) => void; }
/** 单飞/重复提交守卫（Domain execute.ts 的实现）。 */
export interface SendIntentGuard { begin: (intent: { walletId: string; chain: string; assetId?: string | null; recipient: string; amount: string }) => { ok: boolean; code?: string; params?: Record<string, unknown> }; finish?: (result: { ok: boolean }) => void; }
/** 确认弹窗计划（UI 生成，Domain 只透传）。 */
export interface SendPreviewPlan { previewConfig: unknown; steps: unknown[] }
/** 签名前 Gas 校准结果的 gas 段（reconcileSendLiveGasBeforeSign 的成功形状）。 */
export interface SendGasForSignGas { trimmed: boolean; amtStr: string; amt: number; gasPlan: SendGasPlan | null; gasBuffer: number | null; gasBuf?: number | null; gasMeta: Record<string, unknown>; effectiveAvail: number; applyAmountStr?: string; ok?: boolean; code?: string; }
/** resolveSendLiveGasForSign 的稳定返回（ok=false 时 error 已本地化）。 */
export interface SendGasForSignResult { ok: boolean; code: string; error: string; gas: SendGasForSignGas }
/** 提交前校验计划（planSendSubmission 的返回；失败只带 code/params）。 */
export interface SendSubmissionOk {
  ok: true; code: string; recipient: string; network: string; duplicates: number;
  amount: { value: number; normalized: string; text: string };
  route: { isSameChain: boolean; isEvmOrigin: boolean; targetChain: string };
  destAsset: SendAssetLike | null; preflight: unknown;
}
export interface SendSubmissionFailure { ok: false; code: string; params?: Record<string, unknown>; network?: string }
export type SendSubmissionPlan = SendSubmissionOk | SendSubmissionFailure;
/** 跨链报价端口入参。 */
export interface SendQuoteArgs { amountText: string | number; dry: boolean; destAsset: SendAssetLike | null; recipient: string }
/** 预览计划端口入参。 */
export interface SendPreviewArgs { asset: SendAssetLike; exactAmt: string | number; amountNum: number; recipient: string; isSameChain: boolean; detectedNet: string; targetEvmChain: string; preDestAsset: SendAssetLike | null; preQuotedCross: SendCrossQuote | null; gasPlan: SendGasPlan | null }
/** Chains dispatch 端口入参。 */
export interface SendDispatchArgs { wallet: SendWalletLike; asset: SendAssetLike; isEvmOrigin: boolean; isNativeGas: boolean; toAddress: string; exactAmt: string | number; avail: number; gasBuf: number | null | undefined; gasMeta: Record<string, unknown> }
/** Gas 抵扣计划入参。 */
export interface SendFeePlanArgs { amount: number; avail: number; gasBuffer: number | null; rawBaseUnits?: string | number | bigint | null; exactFeeBaseUnits?: string | null }
/** Gas 子端口（reconcileSendLiveGasBeforeSign 读取）。 */
export interface SendGasPorts { walletKey: string; fromBaseUnits: SendFromBaseUnits | null; readLiveGasCache?: (() => SendLiveGasCacheRecord | null) | null; prefetchLiveGas?: ((force: boolean) => unknown) | null; resolveGasPlan?: (() => SendGasPlan | null) | null; resolveFeePlan?: ((args: SendFeePlanArgs) => NativeFeeDeductPlan) | null }

/** 端口装配用到的扁平依赖袋（UI 组合根注入）。 */
export interface SendFlowDeps {
  contracts?: SendContractsPort | null;
  crypto?: { detectAddressNetwork?: (address: string) => string } | null;
  t?: (zh: string, en?: string) => string; toast?: (msg: string) => void; describeError?: (res: unknown) => string;
  friendlyError?: (err: unknown, zh: string, en?: string) => string; shortenAddress?: (value: unknown) => string;
  formatAmount?: (value: number, digits?: number) => string;
  validateAddress?: ((network: string, address: string) => boolean | { valid?: boolean } | null) | null;
  detectNetwork?: ((address: string) => string) | null;
  resolveDestAsset?: ((args: { symbol?: string | null; network?: string; assetId?: string | null; targetChain?: string }) => SendAssetLike | null) | null;
  hasPendingFollowUp?: ((order: unknown) => boolean) | null;
  fromBaseUnits?: SendFromBaseUnits | null;
  resolveGasPlan?: (() => SendGasPlan | null) | null;
  readLiveGasCache?: (() => SendLiveGasCacheRecord | null) | null;
  prefetchLiveGas?: ((force: boolean) => unknown) | null;
  applyAmount?: ((amountStr: string) => void) | null;
  refreshAmountHint?: (() => void) | null;
  quoteCrossChain?: ((args: SendQuoteArgs) => Promise<SendCrossQuoteEnvelope | null>) | null;
  resolveQuoteOutHuman?: ((quote: SendCrossQuote, destAsset: SendAssetLike | null) => string | number | null) | null;
  buildPreviewPlan?: ((args: SendPreviewArgs) => SendPreviewPlan | null) | null;
  confirmPreview?: ((config: unknown) => Promise<boolean> | boolean) | null;
  authorize?: ((reason: string) => Promise<boolean> | boolean) | null;
  closeTxFlow?: ((onlyIfOpen: boolean) => void) | null;
  startStepper?: ((title: string, steps: unknown[]) => SendStepper | null) | null;
  ensureEthers?: (() => unknown) | null;
  ensureSigningKeys?: (() => unknown) | null;
  dispatch?: ((args: SendDispatchArgs) => Promise<SendDispatchResult | null> | SendDispatchResult | null) | null;
  applyOptimisticSpend?: ((chain: string | null | undefined, amount: number, fee: number, txHash: string) => void) | null;
  recordActivity?: ((item: SendActivityItem) => void) | null;
  submitDepositHash?: ((payload: { depositAddress?: string; txHash: string; nearSenderAccount?: string | null }) => unknown) | null;
  applyOrder?: ((order: SendCrossOrder) => void) | null;
  showReceipt?: ((payload: Record<string, unknown>) => void) | null;
  resetForm?: (() => void) | null;
  refreshBalances?: (() => void) | null;
  setBusy?: ((busy: boolean) => void) | null;
  guard?: SendIntentGuard | null;
}

/** 编排端口：buildSendFlowPorts 装配后的形状（UI 副作用 + Gas 子端口）。 */
export type SendFlowPorts = SendFlowDeps & {
  gasPorts?: SendGasPorts;
  applyCrossChainOrder?: ((order: SendCrossOrder) => void) | null;
  applyTrimmedAmount?: ((amountStr: string) => void) | null;
  nativeGasReserve?: (chain: string | null | undefined) => number;
  resolveWalletChainBalance?: (wallet: SendWalletLike, chain: string | null | undefined) => number | string | null;
};

/** UI 在点击瞬间采集的发送快照（不读 DOM）。 */
export interface SendFlowInput {
  wallet?: SendWalletLike | null;
  asset?: SendAssetLike | null;
  recipientText?: string | null;
  amountText?: string | null;
  avail?: number | string | null;
  isMaxSweep?: boolean;
  liveGasCache?: SendLiveGasCacheRecord | null;
  pendingOrder?: unknown;
  walletId?: string;
  evmChainKeys?: string[];
  targetEvmChain?: string;
  oneClickSupported?: boolean;
}

/** 编排结果（ok=false 只带稳定 code 与可选参数/文案）。 */
export interface SendFlowResult { ok: boolean; code: string; kind?: 'same_chain' | 'cross_chain'; txHash?: string; amount?: number; activityItem?: SendActivityItem; order?: SendCrossOrder; message?: string; params?: Record<string, unknown> }

/** .mjs 边界：默认参数（=null）会让 TS 把入参推成 null，这里按真实契约收窄。 */
const planSubmission = planSendSubmission as unknown as (args: Record<string, unknown>) => SendSubmissionPlan;
const resolveForSign = resolveSendLiveGasForSign as unknown as (args: { asset: SendAssetLike | null; avail: number | string | null; rawAmtStr: string; isNative: boolean; isMaxSweep: boolean; gasPlan: SendGasPlan | null; liveDecimals: number | string; ports: Record<string, unknown> }) => Promise<SendGasForSignResult>;
const shouldDeferGas = shouldDeferStaleNativeGasCheck as unknown as (args: { isNative: boolean; isMaxSweep: boolean; liveGas: SendLiveGasCacheRecord | null; cacheKey: string }) => boolean;
const classifyFailure = classifySendFailure as unknown as (args: { error: unknown }) => { closeTxFlow?: boolean };
const buildActivity = buildSendActivityItem as unknown as (args: { asset: SendAssetLike | null; recipient: string; txHash: string; amount: number; fee?: number | string | null; netSent?: number | null; t: (zh: string, en?: string) => string; shortenAddress: (value: unknown) => string }) => SendActivityItem;
const buildCrossActivity = buildCrossChainSendActivityItem as unknown as (args: { asset: SendAssetLike | null; recipient: string; txHash: string; amount: number; fee?: number | string | null; t: (zh: string, en?: string) => string; shortenAddress: (value: unknown) => string }) => SendActivityItem;
const buildOrder = buildCrossChainSendOrder as unknown as (args: { wallet: SendWalletLike; asset: SendAssetLike | null; destAsset: SendAssetLike | null; quote: SendCrossQuote; depositTxHash: string }) => SendCrossOrder;
const buildAuthReason = buildSendAuthReason as unknown as (args: { isCrossChain: boolean; amountText: string | number; asset: SendAssetLike | null; destAsset: SendAssetLike | null; outHuman: string | number | null; t: (zh: string, en?: string) => string; formatAmount?: (value: number, digits?: number) => string }) => string;

function toText(value: unknown): string {
  return String(value === undefined || value === null ? '' : value);
}

/** 兼容旧实现：err 为假值时原样返回（0 / '' 都被 toText 保留），对象取字段。 */
function errorField(err: unknown, key: 'message' | 'code'): unknown {
  return err ? (err as Record<string, unknown>)[key] : err;
}

/**
 * 端口装配：把旧层注入的「原始能力」（Chain 客户端、UI 副作用、状态读写）整理成
 * runUnifiedSendFlow 需要的端口形状（Gas 子端口、文案适配、订单写回顺序都在这里定）。
 * 旧层因此只剩一个 flat deps 对象，不再自己拼 gasPorts / 顺序。
 */
export function buildSendFlowPorts({ wallet = null, asset = null, deps = {} }: { wallet?: SendWalletLike | null; asset?: SendAssetLike | null; deps?: SendFlowDeps } = {}): SendFlowPorts {
  const contracts = deps.contracts || null;
  const crypto = deps.crypto || null;
  const chain = String((asset && asset.blockchain) || '');
  const walletKey = (wallet && (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default')) || 'default';
  const contractsFromBaseUnits = contracts && typeof contracts.fromBaseUnits === 'function' ? contracts.fromBaseUnits.bind(contracts) : null;
  const fromBaseUnits = typeof deps.fromBaseUnits === 'function' ? deps.fromBaseUnits : contractsFromBaseUnits;
  const detectNetwork = crypto && typeof crypto.detectAddressNetwork === 'function' ? crypto.detectAddressNetwork.bind(crypto) : null;
  const resolveFeePlan = (args: SendFeePlanArgs): NativeFeeDeductPlan => resolveNativeFeeDeductPlan({
    wallet,
    chain,
    amount: args.amount,
    avail: args.avail,
    isNative: true,
    gasBuffer: args.gasBuffer,
    decimals: resolveSendDecimals(asset, 6),
    rawBaseUnits: args.rawBaseUnits,
    exactFeeBaseUnits: args.exactFeeBaseUnits
  });
  return {
    t: deps.t,
    toast: deps.toast,
    describeError: deps.describeError,
    friendlyError: deps.friendlyError,
    shortenAddress: deps.shortenAddress,
    formatAmount: deps.formatAmount,
    detectNetwork,
    validateAddress: deps.validateAddress || null,
    resolveDestAsset: deps.resolveDestAsset || null,
    hasPendingFollowUp: deps.hasPendingFollowUp || null,
    nativeGasReserve: (gasChain) => (contracts && typeof contracts.getNativeGasReserve === 'function' ? contracts.getNativeGasReserve(gasChain) : 0),
    resolveWalletChainBalance: (target, chainKey) => (contracts && typeof contracts.resolveWalletChainBalance === 'function'
      ? contracts.resolveWalletChainBalance(target, chainKey)
      : Number((target.nativeBalances && target.nativeBalances[String(chainKey ?? '')]) ?? 0)),
    fromBaseUnits,
    resolveGasPlan: deps.resolveGasPlan,
    gasPorts: {
      walletKey,
      fromBaseUnits,
      readLiveGasCache: deps.readLiveGasCache,
      prefetchLiveGas: deps.prefetchLiveGas,
      resolveGasPlan: deps.resolveGasPlan,
      resolveFeePlan
    },
    applyTrimmedAmount: deps.applyAmount || null,
    refreshAmountHint: deps.refreshAmountHint || null,
    quoteCrossChain: deps.quoteCrossChain || null,
    resolveQuoteOutHuman: deps.resolveQuoteOutHuman || null,
    buildPreviewPlan: deps.buildPreviewPlan || null,
    confirmPreview: deps.confirmPreview || null,
    authorize: deps.authorize || null,
    closeTxFlow: deps.closeTxFlow || null,
    startStepper: deps.startStepper || null,
    ensureEthers: deps.ensureEthers || null,
    ensureSigningKeys: deps.ensureSigningKeys || null,
    dispatch: deps.dispatch || null,
    applyOptimisticSpend: deps.applyOptimisticSpend || null,
    recordActivity: deps.recordActivity || null,
    submitDepositHash: deps.submitDepositHash || null,
    applyCrossChainOrder: deps.applyOrder || null,
    showReceipt: deps.showReceipt || null,
    resetForm: deps.resetForm || null,
    refreshBalances: deps.refreshBalances || null,
    setBusy: deps.setBusy || null,
    guard: deps.guard || null
  };
}

/**
 * 统一转账执行。
 *
 * input 是 UI 在点击瞬间采集的快照（状态/视图模型，不读 DOM）；ports 是副作用与能力，
 * 形状见 `SendFlowInput` / `SendFlowPorts`（Gas 子端口见 `SendGasPorts`）。
 */
export async function runUnifiedSendFlow({ input = {}, ports = {} }: { input?: SendFlowInput; ports?: SendFlowPorts } = {}): Promise<SendFlowResult> {
  const t = typeof ports.t === 'function' ? ports.t : (zh: string) => zh;
  const shorten = typeof ports.shortenAddress === 'function' ? ports.shortenAddress : (value: unknown) => toText(value);
  const toast = (msg?: string | null) => { if (msg && typeof ports.toast === 'function') ports.toast(msg); };
  const describe = (res: unknown) => (typeof ports.describeError === 'function' ? ports.describeError(res) || '' : '');
  const friendly = (err: unknown, zh: string, en?: string): string => (
    typeof ports.friendlyError === 'function'
      ? ports.friendlyError(err, zh, en)
      : toText(errorField(err, 'message') || zh)
  );
  const closeTxFlow = (onlyIfOpen = false) => {
    if (typeof ports.closeTxFlow === 'function') ports.closeTxFlow(Boolean(onlyIfOpen));
  };

  const wallet = input.wallet || null;
  const asset = input.asset || null;
  if (!wallet) return { ok: false, code: SEND_FLOW_CODES.WALLET_MISSING };
  if (!asset) return { ok: false, code: SEND_FLOW_CODES.ASSET_MISSING };

  let rawAmtStr = toText(input.amountText).trim();
  let amountNum = Number(rawAmtStr || 0);

  // 余额同步中绝不发请求；保持空/未同步语义。
  const avail = input.avail;
  if (avail === null || avail === undefined) {
    toast(t('余额同步中，请稍候重试', 'Balance syncing, please wait'));
    return { ok: false, code: SEND_FLOW_CODES.BALANCE_SYNCING };
  }

  const fromBaseUnits = typeof ports.fromBaseUnits === 'function' ? ports.fromBaseUnits : null;
  let gasPlan: SendGasPlan | null = typeof ports.resolveGasPlan === 'function' ? ports.resolveGasPlan() : null;
  const isNativeGas = Boolean(gasPlan && gasPlan.isNative);
  let gasBuf: number | null | undefined = gasPlan && gasPlan.isNative ? gasPlan.gasBuffer : null;
  let gasMeta: Record<string, unknown> = (gasPlan && gasPlan.liveGas && gasPlan.liveGas.meta) || {};
  let effectiveAvail = resolveSendAvailableBalance({
    asset,
    avail,
    gasPlan: isNativeGas ? gasPlan : null,
    fromBaseUnits
  }).effectiveAvail;

  const chainKey = String(asset.blockchain || '').toLowerCase();
  const walletKey = wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default';
  const walletId = wallet.id || wallet.nearNamedAccount || '';
  const cacheKey = `${walletKey}:${chainKey}:transfer`;
  const isMaxSweep = Boolean(input.isMaxSweep);
  const liveGasCache = input.liveGasCache || null;
  const deferStaleGasCheck = shouldDeferGas({ isNative: isNativeGas, isMaxSweep, liveGas: liveGasCache, cacheKey });

  // 收款地址（含多收款人去重）→ 金额精度 → 余额/Gas 预留 → 跨链能力，全部本地判定，零网络。
  const submission = planSubmission({
    asset,
    recipient: toText(input.recipientText),
    rawAmount: rawAmtStr,
    detectNetwork: ports.detectNetwork || null,
    validateAddress: ports.validateAddress || null,
    evmChainKeys: input.evmChainKeys || [],
    targetEvmChain: input.targetEvmChain || 'eth',
    balance: effectiveAvail,
    isNative: isNativeGas,
    gasBuffer: gasBuf,
    nativeGasReserve: !isNativeGas && typeof ports.nativeGasReserve === 'function' ? ports.nativeGasReserve(asset.blockchain) : 0,
    nativeBalance: !isNativeGas && typeof ports.resolveWalletChainBalance === 'function'
      ? ports.resolveWalletChainBalance(wallet, asset.blockchain)
      : null,
    deferStaleGasCheck,
    decimals: resolveSendDecimals(asset, 8),
    pendingOrder: input.pendingOrder || null,
    walletId,
    hasPendingFollowUp: ports.hasPendingFollowUp || null,
    oneClickSupported: Boolean(input.oneClickSupported),
    resolveDestAsset: ports.resolveDestAsset || null
  });
  if (!submission.ok) {
    if (submission.code === 'SEND_GAS_INSUFFICIENT' && typeof ports.refreshAmountHint === 'function') ports.refreshAmountHint();
    const msg = describe(submission);
    if (msg) toast(msg);
    return { ok: false, code: submission.code || '', params: submission.params || {} };
  }

  const recipient = submission.recipient || '';
  rawAmtStr = submission.amount!.text;
  amountNum = submission.amount!.value;
  const detectedNet = submission.network || '';
  const isSameChain = Boolean(submission.route && submission.route.isSameChain);
  const isEvmOrigin = Boolean(submission.route && submission.route.isEvmOrigin);
  const targetEvmChain = (submission.route && submission.route.targetChain) || '';
  const destAsset = submission.destAsset || null;

  // 幂等/重复提交拦截：同一意图在途或刚成功过则直接拒绝（本地，零网络）。
  const guard = ports.guard || null;
  if (guard && typeof guard.begin === 'function') {
    const begin = guard.begin({ walletId, chain: chainKey, assetId: asset.assetId, recipient, amount: rawAmtStr });
    if (!begin.ok) {
      const blocked = describe(begin);
      if (blocked) toast(blocked);
      return { ok: false, code: begin.code || '' };
    }
  }

  let sendSucceeded = false;
  let stepper: SendStepper | null = null;
  if (typeof ports.setBusy === 'function') ports.setBusy(true);

  try {
    // 实时 Gas 自动微调：余额仍覆盖但预留变高时，把金额下调到「最大可花」并提示。
    const applyGas = (gas: SendGasForSignGas) => {
      if (!gas || !gas.trimmed || !gas.applyAmountStr) return;
      rawAmtStr = gas.amtStr;
      amountNum = gas.amt;
      if (typeof ports.applyTrimmedAmount === 'function') ports.applyTrimmedAmount(gas.applyAmountStr);
      toast(t(
        `Gas 略有上涨，已自动将发送数量微调为 ${gas.applyAmountStr} ${asset.symbol}`,
        `Gas increased slightly; auto-adjusted amount to ${gas.applyAmountStr} ${asset.symbol}`
      ));
    };
    const liveGasPorts = { ...(ports.gasPorts || {}), describeError: describe };
    const reconcileGas = (amountText: string | number): Promise<SendGasForSignResult> => resolveForSign({
      asset,
      avail,
      rawAmtStr: String(amountText),
      isNative: true,
      isMaxSweep,
      gasPlan,
      liveDecimals: resolveSendDecimals(asset, 18),
      ports: liveGasPorts as unknown as Record<string, unknown>
    });

    if (isNativeGas) {
      const preGas = await reconcileGas(rawAmtStr);
      if (!preGas.ok) {
        if (preGas.code === 'SEND_GAS_INSUFFICIENT' && typeof ports.refreshAmountHint === 'function') ports.refreshAmountHint();
        throw new Error(preGas.error);
      }
      ({ gasPlan, gasBuf, gasMeta, effectiveAvail } = preGas.gas);
      applyGas(preGas.gas);
    }

    let exactAmt: string | number = rawAmtStr || amountNum;
    let preQuotedCross: SendCrossQuote | null = null;

    if (!isSameChain) {
      if (typeof ports.ensureSigningKeys === 'function') await ports.ensureSigningKeys();
      const preQuote = typeof ports.quoteCrossChain === 'function'
        ? await ports.quoteCrossChain({ amountText: exactAmt, dry: true, destAsset, recipient })
        : null;
      if (!preQuote || !preQuote.plan) throw new Error(t('跨链金额无效，请重新输入', 'Invalid cross-chain amount'));
      preQuotedCross = preQuote.quote;
      if (!preQuotedCross || !preQuotedCross.ok) {
        throw new Error(friendly(preQuotedCross && preQuotedCross.error, '获取跨链转账路由失败，请重试', 'Failed to obtain cross-chain route'));
      }
    }

    const outHuman = preQuotedCross && typeof ports.resolveQuoteOutHuman === 'function'
      ? ports.resolveQuoteOutHuman(preQuotedCross, destAsset)
      : null;
    const authReason = buildAuthReason({
      isCrossChain: !isSameChain,
      amountText: exactAmt,
      asset,
      destAsset,
      outHuman,
      t,
      formatAmount: typeof ports.formatAmount === 'function' ? ports.formatAmount : undefined
    });

    const sendPlan = typeof ports.buildPreviewPlan === 'function'
      ? ports.buildPreviewPlan({
        asset,
        exactAmt,
        amountNum,
        recipient,
        isSameChain,
        detectedNet,
        targetEvmChain,
        preDestAsset: destAsset,
        preQuotedCross,
        gasPlan
      })
      : null;
    if (sendPlan && typeof ports.confirmPreview === 'function' && !(await ports.confirmPreview(sendPlan.previewConfig))) {
      return { ok: false, code: SEND_FLOW_CODES.PREVIEW_CANCELLED };
    }

    // 生物识别 / 系统锁屏确认（应用内 PIN 体系禁止，见 AGENTS.md §9）。
    if (typeof ports.authorize === 'function' && !(await ports.authorize(authReason))) {
      closeTxFlow();
      return { ok: false, code: SEND_FLOW_CODES.AUTH_CANCELLED };
    }

    if (isNativeGas) {
      const postGas = await reconcileGas(String(exactAmt));
      if (!postGas.ok) {
        closeTxFlow();
        throw new Error(postGas.error);
      }
      ({ gasPlan, gasBuf, gasMeta, effectiveAvail } = postGas.gas);
      if (postGas.gas.trimmed) {
        exactAmt = postGas.gas.amtStr;
        amountNum = postGas.gas.amt;
      }
      applyGas(postGas.gas);
    }

    stepper = sendPlan && typeof ports.startStepper === 'function'
      ? ports.startStepper(t('正在发送转账', 'Sending Transfer'), sendPlan.steps)
      : null;
    if (stepper) stepper.setStep(0, 'active');
    if (isEvmOrigin && typeof ports.ensureEthers === 'function') await ports.ensureEthers();
    if (typeof ports.ensureSigningKeys === 'function') await ports.ensureSigningKeys();

    if (!isSameChain) {
      const realQuote = typeof ports.quoteCrossChain === 'function'
        ? await ports.quoteCrossChain({ amountText: exactAmt, dry: false, destAsset, recipient })
        : null;
      if (!realQuote || !realQuote.plan) throw new Error(t('跨链金额无效，请重新输入', 'Invalid cross-chain amount'));
      preQuotedCross = realQuote.quote;
      if (!preQuotedCross || !preQuotedCross.ok || !preQuotedCross.depositAddress) {
        throw new Error(friendly(preQuotedCross && preQuotedCross.error, '获取跨链转账路由失败，请重试', 'Failed to obtain cross-chain route'));
      }
    }

    // 构建/签名/提交只经 Chains（旧层注入的 dispatch 端口），Domain 不碰私钥。
    const dispatchTo = async (toAddress: string): Promise<SendDispatchResult | null> => (typeof ports.dispatch === 'function'
      ? ports.dispatch({ wallet, asset, isEvmOrigin, isNativeGas, toAddress, exactAmt, avail: effectiveAvail, gasBuf, gasMeta })
      : null);

    if (isSameChain) {
      const sent = await dispatchTo(recipient);
      if (!sent || !sent.txHash) throw new Error(t('暂不支持该代币的同链转账', 'Direct transfer is not supported for this token yet'));
      const activityItem = buildActivity({
        asset,
        recipient,
        txHash: sent.txHash,
        amount: amountNum,
        fee: sent.fee,
        netSent: sent.netSent,
        t,
        shortenAddress: shorten
      });
      if (!activityItem) throw new Error(SEND_FLOW_CODES.ACTIVITY_UNAVAILABLE);
      const isUtxo = asset.blockchain === 'prl' || asset.blockchain === 'btc';
      if (isUtxo && typeof ports.applyOptimisticSpend === 'function') {
        ports.applyOptimisticSpend(asset.blockchain, activityItem.amount, activityItem.fee || 0, sent.txHash);
      }
      if (typeof ports.recordActivity === 'function') ports.recordActivity(activityItem);
      const sentMsg = t('转账已发出', 'Transfer sent');
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: sent.txHash, chain: asset.blockchain });
        stepper.finish(true, { text: sentMsg, doneTitle: t('转账已发出', 'Transfer Sent') });
      }
      if (typeof ports.showReceipt === 'function') {
        ports.showReceipt({
          chain: asset.blockchain,
          symbol: asset.symbol,
          amount: activityItem.amount,
          recipient,
          txHash: sent.txHash,
          statusText: sentMsg,
          activityItem
        });
      }
      if (typeof ports.resetForm === 'function') ports.resetForm();
      sendSucceeded = true;
      toast(`✅ ${sentMsg}: ${shorten(sent.txHash)}`);
      if (typeof ports.refreshBalances === 'function') ports.refreshBalances();
      return { ok: true, code: '', kind: 'same_chain', txHash: sent.txHash, amount: activityItem.amount, activityItem };
    }

    // 跨链：源链转出到 1Click 充值地址 → 提交 txHash → 写 activeOrder → 等待目标链结算。
    // 上面的真实报价分支已校验 depositAddress 非空（失败即 throw），这里沿用同一不变量。
    const quote = preQuotedCross as SendCrossQuote & { depositAddress: string };
    const crossSent = await dispatchTo(quote.depositAddress);
    const depositTxHash = (crossSent && crossSent.txHash) || '';
    const depositFeeNum = (crossSent && crossSent.fee !== null && crossSent.fee !== undefined && Number.isFinite(Number(crossSent.fee)))
      ? Number(crossSent.fee)
      : null;
    if (depositTxHash && (asset.blockchain === 'prl' || asset.blockchain === 'btc') && typeof ports.applyOptimisticSpend === 'function') {
      ports.applyOptimisticSpend(asset.blockchain, amountNum, depositFeeNum || 0, depositTxHash);
    }
    if (!depositTxHash) {
      throw new Error(t(
        `暂不支持从 ${String(asset.blockchain || '').toUpperCase()} 发起跨链发送`,
        `Cross-chain send from ${String(asset.blockchain || '').toUpperCase()} is unavailable`
      ));
    }

    if (stepper) {
      stepper.setStep(0, 'done', { txHash: depositTxHash, chain: asset.blockchain });
      stepper.setStep(1, 'active');
    }
    const nearSenderAccount = wallet.nearNamedAccount || wallet.nearAddress;
    if (typeof ports.submitDepositHash === 'function') {
      await ports.submitDepositHash({ depositAddress: quote.depositAddress, txHash: depositTxHash, nearSenderAccount });
    }

    const order = buildOrder({ wallet, asset, destAsset, quote, depositTxHash });
    if (order && typeof ports.applyCrossChainOrder === 'function') ports.applyCrossChainOrder(order);

    const crossActivityItem = buildCrossActivity({
      asset,
      recipient,
      txHash: depositTxHash,
      amount: amountNum,
      fee: depositFeeNum,
      t,
      shortenAddress: shorten
    });
    if (!crossActivityItem) throw new Error(SEND_FLOW_CODES.ACTIVITY_UNAVAILABLE);
    if (typeof ports.recordActivity === 'function') ports.recordActivity(crossActivityItem);

    const crossMsg = t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min');
    if (stepper) {
      stepper.setStep(1, 'active');
      stepper.finish(true, { text: crossMsg, inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
    }
    if (typeof ports.showReceipt === 'function') {
      ports.showReceipt({
        chain: asset.blockchain,
        symbol: asset.symbol,
        amount: amountNum,
        recipient,
        txHash: depositTxHash,
        statusText: crossMsg,
        activityItem: crossActivityItem
      });
    }
    if (typeof ports.resetForm === 'function') ports.resetForm();
    sendSucceeded = true;
    toast(`✅ ${crossMsg}: ${shorten(depositTxHash)}`);
    if (typeof ports.refreshBalances === 'function') ports.refreshBalances();
    return {
      ok: true,
      code: '',
      kind: 'cross_chain',
      txHash: depositTxHash,
      amount: amountNum,
      activityItem: crossActivityItem,
      order
    };
  } catch (err) {
    const errMsg = friendly(err, '转账失败，请重试', 'Transfer failed. Please try again.');
    const failure = classifyFailure({ error: err });
    if (stepper) {
      stepper.setStep(0, 'error', { error: errMsg });
      stepper.finish(false, errMsg);
    } else if (failure.closeTxFlow) {
      closeTxFlow(true);
    }
    toast(errMsg);
    return { ok: false, code: toText(errorField(err, 'code')), message: errMsg };
  } finally {
    if (guard && typeof guard.finish === 'function') guard.finish({ ok: sendSucceeded });
    if (typeof ports.setBusy === 'function') ports.setBusy(false);
  }
}
