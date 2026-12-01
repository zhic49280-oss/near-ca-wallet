// Domain 层 · Send 执行编排（纯函数 + 一次性守卫；不做链上调用、不碰私钥/状态/DOM）。
// 依赖规则：不 import UI / Chains / Infra；签名能力只以布尔能力位传入。

export const SEND_EXECUTION_ERRORS = Object.freeze({
  IN_FLIGHT: 'SEND_IN_FLIGHT',
  DUPLICATE_SUBMIT: 'SEND_DUPLICATE_SUBMIT',
  MULTI_STAGE_BLOCKED: 'SEND_MULTI_STAGE_BLOCKED',
  SIGNER_UNAVAILABLE: 'SEND_SIGNER_UNAVAILABLE'
});

export const SEND_STAGE_ORIGIN = 'origin';
export const SEND_STAGE_SETTLE = 'settle';

/** 重复提交窗口：同一意图在这个时间内再次提交视为误触。 */
export const SEND_DUPLICATE_WINDOW_MS = 8_000;

export function buildSendIntentKey({ walletId = '', chain = '', assetId = '', recipient = '', amount = '' } = {}) {
  return [walletId, chain, assetId, recipient, amount].map((part) => String(part === undefined || part === null ? '' : part).trim()).join('|');
}

/**
 * 单飞 + 重复提交守卫。
 * - begin：已有在途执行 → IN_FLIGHT；刚成功过的同一意图（窗口内）→ DUPLICATE_SUBMIT；
 * - finish({ ok })：释放锁，成功的意图进入短窗口防重。
 */
export function createSendExecutionGuard({ now = () => Date.now(), duplicateWindowMs = SEND_DUPLICATE_WINDOW_MS } = {}) {
  let inFlight = null;
  let lastSucceeded = null;
  return {
    begin(intent = {}) {
      if (inFlight) return { ok: false, code: SEND_EXECUTION_ERRORS.IN_FLIGHT, activeKey: inFlight.key };
      const key = buildSendIntentKey(intent);
      if (lastSucceeded && lastSucceeded.key === key && (Number(now()) - lastSucceeded.at) < Number(duplicateWindowMs)) {
        return { ok: false, code: SEND_EXECUTION_ERRORS.DUPLICATE_SUBMIT, activeKey: key };
      }
      inFlight = { key, startedAt: Number(now()) };
      return { ok: true, code: '', key };
    },
    finish({ ok = false } = {}) {
      const key = inFlight ? inFlight.key : '';
      inFlight = null;
      if (ok && key) lastSucceeded = { key, at: Number(now()) };
      return { ok: true, key };
    },
    isBusy() {
      return Boolean(inFlight);
    },
    reset() {
      inFlight = null;
      lastSucceeded = null;
    }
  };
}

/** 多段闪兑仍在执行时禁止再发起跨链发送（避免同一笔资金被两条路径同时搬走）。 */
export function hasBlockingMultiStageSend({ order = null, walletId = '', hasPendingFollowUp = null } = {}) {
  if (!order) return false;
  if (walletId && order.walletId && order.walletId !== walletId) return false;
  const pending = typeof hasPendingFollowUp === 'function' ? Boolean(hasPendingFollowUp(order)) : Boolean(order.followUpConfidentialSwap || order.followUpRefSwap || order.followUpDclSwap || order.followUpBridgeOut);
  if (!pending) return false;
  if (order.followUpExecuted) return false;
  if (order.followUpFailed) return true;
  return !['SUCCESS', 'COMPLETED', 'FAILED', 'REFUNDED'].includes(String(order.status || '').toUpperCase());
}

/**
 * 签名方式选择：只根据“是否持有本地私钥能力 / 是否有 MPC 签名端口”判定，
 * 私钥本身不进 Domain；两者都没有则显式失败（fail-closed，不落回假执行）。
 */
export function selectSendSigningMode({ hasLocalKey = false, hasMpcSigner = false } = {}) {
  if (hasLocalKey) return 'local';
  if (hasMpcSigner) return 'mpc';
  return '';
}

/**
 * 执行计划：同链 → 单段直接转给收款地址；跨链 → 源链转出到 1Click 充值地址 + 目标链结算。
 * requiresEthers 仅 EVM 源链为真，供旧层决定是否加载 ethers。
 */
export function buildSendExecutionPlan({
  asset = null,
  isSameChain = true,
  isEvmOrigin = false,
  hasLocalKey = false,
  hasMpcSigner = false
} = {}) {
  const signerMode = selectSendSigningMode({ hasLocalKey, hasMpcSigner });
  const stages = isSameChain
    ? [{ id: SEND_STAGE_ORIGIN, chain: String((asset && asset.blockchain) || '').toLowerCase() }]
    : [
      { id: SEND_STAGE_ORIGIN, chain: String((asset && asset.blockchain) || '').toLowerCase() },
      { id: SEND_STAGE_SETTLE, chain: '' }
    ];
  return {
    isSameChain,
    stages,
    stageOrder: stages.map((s) => s.id),
    destinationRole: isSameChain ? 'recipient' : 'depositAddress',
    requiresEthers: Boolean(isEvmOrigin),
    signerMode,
    canExecute: Boolean(signerMode)
  };
}

/**
 * 失败归因：区分“可重试的网络/路由失败”和“确定性拒绝”，供 UI 决定提示与是否保留订单。
 */
export function classifySendFailure({ error = null, stage = SEND_STAGE_ORIGIN } = {}) {
  const code = String((error && error.code) || '');
  const message = String((error && error.message) || error || '');
  const deterministic = [
    'SEND_BALANCE_INSUFFICIENT',
    'SEND_GAS_INSUFFICIENT',
    'SEND_NATIVE_GAS_INSUFFICIENT',
    'SEND_SOL_RENT_EXEMPT',
    'SEND_AMOUNT_INVALID',
    'SEND_RECIPIENT_INVALID',
    'SEND_RECIPIENT_UNRECOGNIZED',
    'SEND_SIGNER_UNAVAILABLE'
  ].includes(code);
  const aborted = /abort|cancel|user rejected|rejected by user|denied/i.test(code) || /reject|cancel/i.test(message);
  return {
    stage,
    code: code || (deterministic ? 'SEND_DETERMINISTIC' : 'SEND_FAILED'),
    retryable: !deterministic && !aborted,
    aborted,
    closeTxFlow: true
  };
}

/**
 * 原生币提交前是否“推迟过期实时 Gas 检查”：
 * Max 扫单或命中同 key 实时 Gas 缓存时，签名前会重新校准，前置只校验金额不超过余额。
 */
export function shouldDeferStaleNativeGasCheck({ isNative = false, isMaxSweep = false, liveGas = null, cacheKey = '' } = {}) {
  if (!isNative) return false;
  if (isMaxSweep) return true;
  return Boolean(liveGas && cacheKey && liveGas.key === cacheKey && liveGas.data);
}

/**
 * 共享执行守卫单例（同一页面内所有发送入口共用，防并发双击/刚成功重复提交）。
 * 单例生命周期归 Domain；旧层只调用 begin/finish。
 */
let _sharedSendGuard = null;
export function getSendExecutionGuard() {
  if (!_sharedSendGuard) _sharedSendGuard = createSendExecutionGuard();
  return _sharedSendGuard;
}

/** 测试与「换钱包」场景可重置共享守卫。 */
export function resetSendExecutionGuard() {
  _sharedSendGuard = null;
}
