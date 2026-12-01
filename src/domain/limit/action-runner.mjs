// Domain 层 · 限价单下单 / 授权动作编排（端口注入）。
//
// 这段原来是旧分片 151 的 `executeLimitOrderAction`（约 250 行，UI 层直接调用链适配器，
// 违反 AGENTS §10.1「UI 严禁直接发链上请求」）。现在交易生命周期（预览 → 生物识别 →
// 步骤条 → 授权轮询 → 下单 → 收尾刷新）完整落在 Domain，旧分片只负责：并发锁、
// State 落笔与端口注入。
//
// 端口约定（全部由调用方注入，本模块不读 State、不写 DOM、不碰私钥、不发裸 HTTP）：
// - t / formatNum / formatUsd / chainName / expiry / exactBuyRaw / worsePromptSuffix
// - openPreview / verifyAuth / closePreview / createStepper / showToast / userFriendlyError
// - supportsEvm / ensureEthers / evmOwner / checkAllowance / approveEvm
// - resolvePoolId / priceToPoint / placeNear / placeSol / placeEvm / toBaseUnits
// - setError / setAllowance / clearDraft / renderCalcs / refreshBalances / refreshMarket / refreshOrders / sleep
import { isLimitAllowanceConfirmed } from './form-model.mjs';

/** 授权后确认额度的轮询节奏（ms）：与旧层逐值一致，避免确认过快/过慢。 */
export const LIMIT_ALLOWANCE_POLL_DELAYS = Object.freeze([250, 350, 1000, 1500, 2000, 2000, 2000, 2000]);

function noop() {}

/** 收尾刷新失败不得改写主流程结果（旧层 `.catch(() => {})` 的等价语义）。 */
async function safeCall(fn) {
  if (typeof fn !== 'function') return;
  try {
    await fn();
  } catch (_) { /* 刷新失败静默，主流程结果保持 */ }
}

/**
 * 封装原生币为可卖代币（NEAR wrap.near / EVM WETH 等）的前置安全验证与链上调用。
 * 金额与「是否需要封装」的判定已由 `planLimitWrapAmount` / `shouldShowLimitWrapButton` 给出，
 * 本函数只做：生物识别 → 必要时加载 ethers → 调适配器 → 通知刷新。
 */
export async function runLimitWrapAction({
  chain = 'near',
  wallet = null,
  sellToken = null,
  amount = 0,
  ports = {}
} = {}) {
  const p = ports || {};
  const t = typeof p.t === 'function' ? p.t : (zh) => zh;
  if (!wallet || !sellToken) return { ok: false };
  const chainKey = String(chain || 'near');
  const authed = typeof p.verifyAuth === 'function'
    ? await p.verifyAuth(wallet, t(`封装 ${amount} 原生代币`, `Wrap ${amount} native coin`))
    : false;
  if (!authed) return { ok: false, cancelled: true };
  if (chainKey !== 'near' && chainKey !== 'sol' && typeof p.ensureEthers === 'function') await p.ensureEthers();
  const amountRaw = typeof p.toBaseUnits === 'function' ? p.toBaseUnits(String(amount), sellToken.decimals) : null;
  if (chainKey === 'near') await p.wrapNear({ wallet, amountRaw });
  else await p.wrapEvm({ wallet, chainKey, amountRaw });
  if (typeof p.showToast === 'function') p.showToast(t('封装成功，正在同步余额', 'Wrapped successfully'));
  if (typeof p.refreshBalances === 'function') await p.refreshBalances();
  if (typeof p.refreshMarket === 'function') await p.refreshMarket();
  if (typeof p.renderView === 'function') p.renderView();
  return { ok: true };
}

/** 领取/撤单确认弹窗的公共骨架（订单号走调用方注入的缩写端口，mono 等宽展示）。 */
function buildOrderActionPreview({
  t = (zh) => zh,
  shortenAddr = (value) => String(value),
  orderId = '',
  title = '',
  subtitle = '',
  networkPath = '',
  feeText = '',
  confirmLabel = '',
  steps = []
} = {}) {
  return {
    title,
    subtitle,
    networkPath,
    feeText,
    detailRows: [{ label: t('订单编号', 'Order ID'), value: shortenAddr(orderId, 8, 6), mono: true }],
    confirmLabel,
    steps
  };
}

/** 领取已成交限价单的确认弹窗（NEAR 专用，Gas 文案固定）。 */
export function buildLimitClaimPreview({ orderId = '', buyToken = '', ports = {} } = {}) {
  const p = ports || {};
  const t = typeof p.t === 'function' ? p.t : (zh) => zh;
  const steps = p.steps || [{ title: t('链上领取已成交资产', 'Claim filled order on NEAR'), chain: 'near' }];
  return buildOrderActionPreview({
    t,
    shortenAddr: p.shortenAddr,
    orderId,
    title: t('确认领取资产', 'Confirm Claim'),
    subtitle: buyToken || '',
    networkPath: 'NEAR',
    feeText: '< 0.01 NEAR',
    confirmLabel: t('确认领取', 'Claim'),
    steps
  });
}

/** 撤销限价单的确认弹窗（按链给网络与 Gas 文案）。 */
export function buildLimitCancelPreview({ chain = 'near', orderId = '', sellToken = '', buyToken = '', ports = {} } = {}) {
  const p = ports || {};
  const t = typeof p.t === 'function' ? p.t : (zh) => zh;
  const chainKey = String(chain || 'near');
  const chainName = typeof p.chainName === 'function' ? p.chainName(chainKey) : chainKey.toUpperCase();
  const steps = p.steps || [{ title: t('提交撤单请求', 'Submit order cancellation'), chain: chainKey }];
  return buildOrderActionPreview({
    t,
    shortenAddr: p.shortenAddr,
    orderId,
    title: t('确认撤销限价单', 'Confirm Cancel Order'),
    subtitle: sellToken && buyToken ? `${sellToken} → ${buyToken}` : '',
    networkPath: chainName,
    feeText: chainKey === 'near' ? '< 0.01 NEAR' : t('由网络自动扣除', 'Network auto-calculated'),
    confirmLabel: t('确认撤单', 'Cancel Order'),
    steps
  });
}

/**
 * 领取已成交限价单（NEAR DCL）：预览 → 生物识别 → 步骤条 → 链上领取 → 刷新。
 * 终态闸门（已结束/无可领取）由 `decideLimitOrderAction` 在旧层先判定，未通过时本函数不会被调用。
 */
export async function runLimitClaimAction({ wallet = null, orderId = '', buyToken = '', ports = {} } = {}) {
  const p = ports || {};
  const t = typeof p.t === 'function' ? p.t : (zh) => zh;
  const showToast = typeof p.showToast === 'function' ? p.showToast : noop;
  if (!wallet || !orderId) return { ok: false };
  let stepper = null;
  try {
    const previewConfig = buildLimitClaimPreview({ orderId, buyToken, ports: { t, shortenAddr: p.shortenAddr } });
    if (typeof p.openPreview === 'function' && !(await p.openPreview(previewConfig))) return { ok: false, cancelled: true };
    const authed = typeof p.verifyAuth === 'function' ? await p.verifyAuth(wallet, t('领取已成交限价单资产', 'Claim filled limit order')) : false;
    if (!authed) {
      if (typeof p.closePreview === 'function') p.closePreview();
      return { ok: false, cancelled: true };
    }
    stepper = typeof p.createStepper === 'function' ? p.createStepper(t('正在领取资产', 'Claiming Order'), previewConfig.steps) : null;
    if (stepper) stepper.setStep(0, 'active');
    const res = await p.claimNear({ wallet, orderId, buyToken });
    if (stepper) {
      stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', chain: 'near' });
      stepper.finish(true, t('已领取至钱包', 'Claimed to wallet'));
    }
    showToast(t('已领取至钱包', 'Claimed to wallet'));
    await safeCall(p.refreshBalances);
    await safeCall(p.refreshOrders);
    return { ok: true };
  } catch (err) {
    const msg = typeof p.userFriendlyError === 'function'
      ? p.userFriendlyError(err, '领取失败，请稍后重试', 'Claim failed. Please try again.')
      : String((err && err.message) || err);
    if (stepper) {
      stepper.setStep(0, 'error', { error: msg });
      stepper.finish(false, msg);
    }
    showToast(msg);
    return { ok: false, error: msg };
  }
}

/** 撤销限价单：预览 → 生物识别 → 步骤条 → 按链撤单 → 刷新。 */
export async function runLimitCancelAction({
  chain = 'near',
  wallet = null,
  orderId = '',
  remainAmount = '',
  sellToken = '',
  buyToken = '',
  ports = {}
} = {}) {
  const p = ports || {};
  const t = typeof p.t === 'function' ? p.t : (zh) => zh;
  const showToast = typeof p.showToast === 'function' ? p.showToast : noop;
  if (!wallet || !orderId) return { ok: false };
  const chainKey = String(chain || 'near');
  const chainName = typeof p.chainName === 'function' ? p.chainName(chainKey) : chainKey.toUpperCase();
  let stepper = null;
  try {
    const previewConfig = buildLimitCancelPreview({
      chain: chainKey,
      orderId,
      sellToken,
      buyToken,
      ports: { t, shortenAddr: p.shortenAddr, chainName: () => chainName }
    });
    if (typeof p.openPreview === 'function' && !(await p.openPreview(previewConfig))) return { ok: false, cancelled: true };
    const authed = typeof p.verifyAuth === 'function' ? await p.verifyAuth(wallet, t('撤销限价单', 'Cancel limit order')) : false;
    if (!authed) {
      if (typeof p.closePreview === 'function') p.closePreview();
      return { ok: false, cancelled: true };
    }
    stepper = typeof p.createStepper === 'function' ? p.createStepper(t('正在撤销限价单', 'Cancelling Limit Order'), previewConfig.steps) : null;
    if (stepper) stepper.setStep(0, 'active');
    let res = null;
    if (chainKey === 'near') {
      res = await p.cancelNear({ wallet, orderId, remainAmount, sellToken, buyToken });
    } else if (chainKey === 'sol') {
      res = await p.cancelSolana({ wallet, orderPubkey: orderId });
    } else {
      if (typeof p.ensureEthers === 'function') await p.ensureEthers();
      res = await p.cancelEvm({ wallet, chainKey, orderUid: orderId });
    }
    if (stepper) {
      stepper.setStep(0, 'done', { txHash: (res && res.txHash) || '', chain: chainKey });
      stepper.finish(true, t('限价单已撤销', 'Order cancelled'));
    }
    showToast(t('已撤单', 'Order cancelled'));
    await safeCall(p.refreshBalances);
    await safeCall(p.refreshOrders);
    return { ok: true };
  } catch (err) {
    const msg = typeof p.userFriendlyError === 'function'
      ? p.userFriendlyError(err, '撤单失败，请稍后重试', 'Cancel failed. Please try again.')
      : String((err && err.message) || err);
    if (stepper) {
      stepper.setStep(0, 'error', { error: msg });
      stepper.finish(false, msg);
    }
    showToast(msg);
    return { ok: false, error: msg };
  }
}


/**
 * 执行一次限价单动作（授权或下单）。
 * 前置校验（余额/授权/Gas/最低额）已在 `evaluateLimitSubmitState` 完成；本函数只处理
 * `submitState.disabled === true` 的兜底（直接提示，不发任何请求）。
 *
 * @returns {Promise<{ ok:boolean, blocked?:boolean, cancelled?:boolean, approved?:boolean, error?:string }>}
 */
export async function runLimitOrderAction({
  chain = 'near',
  wallet = null,
  sellToken = null,
  buyToken = null,
  amountIn = '',
  targetRate = '',
  snappedPoint = null,
  splitTwoTicks = false,
  expiryDays = 7,
  poolInfo = null,
  sellBalance = null,
  submitState = null,
  ports = {}
} = {}) {
  const p = ports || {};
  const t = typeof p.t === 'function' ? p.t : (zh) => zh;
  const fmtNum = typeof p.formatNum === 'function' ? p.formatNum : (value) => value;
  const fmtUsd = typeof p.formatUsd === 'function' ? p.formatUsd : () => '';
  const showToast = typeof p.showToast === 'function' ? p.showToast : noop;
  const renderCalcs = typeof p.renderCalcs === 'function' ? p.renderCalcs : noop;
  const sleep = typeof p.sleep === 'function' ? p.sleep : ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  if (!wallet || !sellToken || !buyToken || !submitState) return { ok: false };
  if (submitState.disabled) {
    showToast(submitState.text);
    return { ok: false, blocked: true };
  }

  const chainKey = String(chain || 'near');
  const isApprove = submitState.action === 'approve';
  const chainName = typeof p.chainName === 'function' ? p.chainName(chainKey) : chainKey.toUpperCase();
  const rateNum = Number(targetRate);
  const sellAmtNum = Number(amountIn);
  const worsePromptSuffix = isApprove
    ? ''
    : (typeof p.worsePromptSuffix === 'function' ? (p.worsePromptSuffix(rateNum) || '') : '');

  const sellPrice = typeof p.tokenPrice === 'function' ? p.tokenPrice(sellToken) : null;
  const sellUsd = sellPrice ? sellAmtNum * sellPrice : null;
  const buyPrice = typeof p.tokenPrice === 'function' ? p.tokenPrice(buyToken) : null;
  const buyAmtNum = sellAmtNum > 0 && rateNum > 0 ? sellAmtNum * rateNum : 0;
  const buyUsd = buyPrice && buyAmtNum > 0 ? buyAmtNum * buyPrice : null;

  const actionTitle = isApprove
    ? t(`授权 ${sellToken.symbol}`, `Approve ${sellToken.symbol}`)
    : `${t(`提交 ${sellToken.symbol} → ${buyToken.symbol} 限价单`, `Place ${sellToken.symbol} → ${buyToken.symbol} Limit Order`)}${worsePromptSuffix}`;
  const limitFeeText = chainKey === 'near'
    ? '< 0.02 NEAR'
    : (chainKey === 'sol' ? '≈ 0.0005 SOL' : t('由网络自动扣除', 'Network auto-calculated'));
  const expiry = typeof p.expiry === 'function' ? p.expiry(expiryDays) : { days: expiryDays, expiresAt: 0 };
  const expiryLabel = chainKey === 'near'
    ? t('长期有效（成交或撤单前）', 'Good til cancelled')
    : `${expiry.days} ${t('天', 'days')}`;
  const flowSteps = isApprove
    ? [
      { title: t(`授权 ${sellToken.symbol} 交易额度`, `Approve ${sellToken.symbol} allowance`), chain: chainKey },
      { title: t('确认链上授权生效', 'Confirm allowance on-chain'), chain: chainKey }
    ]
    : [
      { title: t(`提交 ${sellToken.symbol} → ${buyToken.symbol} 限价单`, `Submit ${sellToken.symbol} → ${buyToken.symbol} limit order`), chain: chainKey }
    ];
  const previewConfig = isApprove
    ? {
      title: t('确认授权代币', 'Confirm Token Approval'),
      subtitle: `${sellToken.symbol} · ${chainName}`,
      networkPath: chainName,
      feeText: limitFeeText,
      detailRows: [
        { label: t('授权代币', 'Token'), value: sellToken.symbol },
        { label: t('所属网络', 'Network'), value: chainName }
      ],
      confirmLabel: t('确认授权', 'Confirm Approve'),
      steps: flowSteps
    }
    : {
      title: t('确认限价单', 'Confirm Limit Order'),
      subtitle: `${sellToken.symbol} → ${buyToken.symbol}`,
      rateLabel: t('目标限价', 'Limit Price'),
      rateText: `1 ${sellToken.symbol} = ${fmtNum(rateNum, 6)} ${buyToken.symbol}`,
      payLabel: t('卖出数量', 'Sell Amount'),
      payAmountText: `${amountIn} ${sellToken.symbol}`,
      payUsdText: fmtUsd(sellUsd),
      receiveLabel: t('目标获得', 'Target Receive'),
      receiveAmountText: `${fmtNum(buyAmtNum, 6)} ${buyToken.symbol}`,
      receiveUsdText: fmtUsd(buyUsd),
      networkPath: chainName,
      feeText: limitFeeText,
      detailRows: [
        { label: t('有效期', 'Expiry'), value: expiryLabel },
        ...(worsePromptSuffix ? [{ label: t('价格提示', 'Price Notice'), value: worsePromptSuffix.replace(/^\s*\(|\)\s*$/g, ''), tone: 'amber' }] : [])
      ],
      confirmLabel: t('确认下单', 'Place Order'),
      steps: flowSteps
    };

  if (typeof p.setError === 'function') p.setError('');
  renderCalcs();
  let stepper = null;
  let activeStepIdx = 0;
  try {
    if (typeof p.openPreview === 'function' && !(await p.openPreview(previewConfig))) {
      return { ok: false, cancelled: true };
    }
    const authed = typeof p.verifyAuth === 'function' ? await p.verifyAuth(wallet, actionTitle) : false;
    if (!authed) {
      if (typeof p.closePreview === 'function') p.closePreview();
      return { ok: false, cancelled: true };
    }

    stepper = typeof p.createStepper === 'function'
      ? p.createStepper(isApprove ? t('正在授权代币', 'Approving Token') : t('正在提交限价单', 'Placing Limit Order'), flowSteps)
      : null;
    if (stepper) stepper.setStep(0, 'active');

    if (p.supportsEvm && typeof p.ensureEthers === 'function') await p.ensureEthers();

    if (isApprove) {
      const appRes = await p.approveEvm({ wallet, chainKey, tokenAddress: sellToken.contractAddress });
      if (stepper) {
        stepper.setStep(0, 'done', { txHash: (appRes && appRes.txHash) || '', chain: chainKey });
        activeStepIdx = 1;
        stepper.setStep(1, 'active');
      }
      showToast(t(`${sellToken.symbol} 授权已提交，正在确认额度...`, `${sellToken.symbol} approval submitted, confirming...`));
      const owner = typeof p.evmOwner === 'function' ? p.evmOwner(wallet) : null;
      let sellBaseNeeded = 1n;
      try {
        sellBaseNeeded = BigInt(p.toBaseUnits(String(amountIn || '0'), sellToken.decimals));
      } catch (_) { sellBaseNeeded = 1n; }
      let allowanceConfirmed = false;
      const checkAllowance = typeof p.checkAllowance === 'function' ? p.checkAllowance : p.checkEvmAllowance;
      if (owner && typeof checkAllowance === 'function') {
        for (let i = 0; i < LIMIT_ALLOWANCE_POLL_DELAYS.length; i++) {
          await sleep(LIMIT_ALLOWANCE_POLL_DELAYS[i]);
          const nextAllow = await Promise.resolve(checkAllowance({
            chainKey,
            owner,
            tokenAddress: sellToken.contractAddress
          })).catch(() => null);
          if (nextAllow === null || nextAllow === undefined) continue;
          if (typeof p.setAllowance === 'function') p.setAllowance(nextAllow.toString());
          renderCalcs();
          // 额度是否已覆盖本次卖出量由 Domain 判定（BigInt 比较，0 需要量按 1 wei 兜底）。
          if (isLimitAllowanceConfirmed({ allowanceRaw: nextAllow, neededRaw: sellBaseNeeded })) {
            allowanceConfirmed = true;
            showToast(t(`${sellToken.symbol} 授权已确认`, `${sellToken.symbol} allowance confirmed`));
            break;
          }
        }
      }
      if (stepper) {
        stepper.setStep(1, 'done');
        stepper.finish(
          true,
          allowanceConfirmed
            ? t(`${sellToken.symbol} 授权已确认`, `${sellToken.symbol} allowance confirmed`)
            : t('授权交易已提交，请稍后刷新确认', 'Approval tx submitted; refresh shortly to confirm')
        );
      }
      if (!allowanceConfirmed) {
        showToast(t('授权交易已提交，请稍后刷新确认', 'Approval tx submitted; refresh shortly to confirm'));
      }
      if (typeof p.refreshMarket === 'function') await p.refreshMarket();
      return { ok: true, approved: allowanceConfirmed };
    }

    const sellRaw = p.toBaseUnits(String(amountIn), sellToken.decimals);
    const buyRawRes = p.exactBuyRaw({ amount: amountIn, rate: targetRate, outDecimals: buyToken.decimals });
    if (!buyRawRes || !buyRawRes.ok) throw new Error(t('请输入有效的数量和目标价格', 'Enter a valid amount and target price'));
    const buyRaw = buyRawRes.raw;

    let orderRes = null;
    if (chainKey === 'near') {
      const poolId = (poolInfo && poolInfo.poolId) || p.resolvePoolId(sellToken.contractAddress, buyToken.contractAddress);
      const point = (snappedPoint !== null && snappedPoint !== undefined)
        ? snappedPoint
        : p.priceToPoint({
          rateOutPerIn: rateNum,
          sellToken: sellToken.contractAddress,
          buyToken: buyToken.contractAddress,
          poolId,
          poolInfo,
          sellDecimals: sellToken.decimals,
          buyDecimals: buyToken.decimals
        });
      orderRes = await p.placeNear({
        wallet,
        poolId,
        sellToken: sellToken.contractAddress,
        buyToken: buyToken.contractAddress,
        amountRaw: sellRaw,
        point,
        splitTwoTicks: Boolean(splitTwoTicks),
        rateOutPerIn: rateNum,
        poolInfo,
        sellDecimals: sellToken.decimals,
        buyDecimals: buyToken.decimals,
        sellSymbol: sellToken.symbol,
        tokenBalance: sellBalance
      });
    } else if (chainKey === 'sol') {
      orderRes = await p.placeSol({
        wallet,
        inputMint: sellToken.contractAddress,
        outputMint: buyToken.contractAddress,
        makingAmount: sellRaw,
        takingAmount: buyRaw,
        expiredAt: expiry.expiresAt,
        inputUsdValue: sellUsd,
        sellBalance,
        sellDecimals: sellToken.decimals,
        sellSymbol: sellToken.symbol
      });
    } else {
      orderRes = await p.placeEvm({
        wallet,
        chainKey,
        sellToken: sellToken.contractAddress,
        buyToken: buyToken.contractAddress,
        sellAmount: sellRaw,
        buyAmount: buyRaw,
        validTo: expiry.expiresAt,
        sellUsdValue: sellUsd,
        sellBalance,
        sellDecimals: sellToken.decimals,
        sellSymbol: sellToken.symbol
      });
    }

    if (stepper) {
      stepper.setStep(0, 'done', { txHash: (orderRes && orderRes.txHash) || '', chain: chainKey });
      stepper.finish(true, t('限价单已提交', 'Limit order placed'));
    }

    // 下单成功后清空金额 + 委托价（AGENTS §4：不允许跨单残留）。
    if (typeof p.clearDraft === 'function') p.clearDraft();
    showToast(t('限价单已提交', 'Limit order placed'));
    await safeCall(p.refreshBalances);
    await safeCall(p.refreshMarket);
    await safeCall(p.refreshOrders);
    return { ok: true };
  } catch (err) {
    const msg = typeof p.userFriendlyError === 'function'
      ? p.userFriendlyError(err, '限价单提交失败，请稍后重试', 'Limit order failed. Please try again.')
      : String((err && err.message) || err);
    if (typeof p.setError === 'function') p.setError(msg);
    if (stepper) {
      stepper.setStep(activeStepIdx, 'error', { error: msg });
      stepper.finish(false, msg);
    }
    showToast(msg);
    if (err && Array.isArray(err.partialTxHashes) && err.partialTxHashes.length > 0) {
      if (typeof p.clearDraft === 'function') p.clearDraft();
      await safeCall(p.refreshBalances);
      await safeCall(p.refreshOrders);
    }
    return { ok: false, error: msg };
  } finally {
    renderCalcs();
  }
}
