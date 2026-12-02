// Domain 层 · Send Sheet 视图/交互编排（唯一实现）。
// 依赖规则：不 import UI / Chains / Infra。DOM 写入、状态读写、面板推送、i18n、剪贴板、
// 实时 Gas 估算与签名广播全部由 host 注入；本模块只做「什么时候做什么」的判定与顺序。
// 旧分片 080-send 只保留 Domain 桥、表单原始读写原语与薄 delegate（见文件末尾 host 契约）。
//
// host 契约（全部可选，缺失即降级为纯计算）：
// - 文案/格式化：t(zh,en) / toast(msg) / formatBal / shortenAddr / toUserFriendlyError
// - 表单：getFormVm() / pushFormVm(patch,replace) / setFieldValue(id,field,v,skipFocused) /
//         setFieldState(field,v) / clearField(id,field) / readFieldText(field,domId)
// - DOM/弹窗：$(id) / pushPanelProps(slot,props) / openSheet(id) / resetFormFields(ids)
// - 能力：getState / getTokens / getContracts / getIntents / getCrypto / getFramework /
//         getWalletTokenRawBaseUnits / buildAllOnChainAssetGroups / getWalletDefaultRecipientForChain /
//         isOneClickAsset / resolveDestinationAssetForNetwork / hasPendingSwapFollowUp
// - 副作用：resetSendTxReceipt / renderSendTxReceipt / recordWalletActivity / applyOptimisticChainSpend /
//           verifySecurityAuthAsync / buildSendTxFlowPlan / openTxPreviewModalAsync / closeTxFlowModal /
//           createTxStepperController / ensureEthersLoaded / dispatchOnChainSend / refreshAllBalancesAsync /
//           renderSwapOrderCard / startOrderStatusPolling / updateSendRoutePreview / readClipboard
// - 作用域状态：getTargetEvmChain() / setTargetEvmChain(ck) / resetCrossQuoteState()
// - 跨链报价缓存：crossQuote.plan(asset,destAsset,amountStr,recipient,wallet,dry) /
//                 crossQuote.isCached(key) / crossQuote.cachedQuote()

import { SEND_GAS_RECOMPUTE_REASONS } from './gas-reconcile.mjs';

export function createSendSheetFlow({ host = {}, getDomain = null, evmChainKeys = [], defaultVisibleSymbols = [] } = {}) {
  const D = () => (getDomain && typeof getDomain === 'function' ? getDomain() : null) || {};
  const t = (zh, en) => (typeof host.t === 'function' ? host.t(zh, en) : zh);
  const st = () => (typeof host.getState === 'function' ? host.getState() : {});
  const vm = () => (typeof host.getFormVm === 'function' ? host.getFormVm() || {} : {});
  const el = (id) => (typeof host.$ === 'function' ? host.$((id)) : null);
  const toast = (msg) => { if (typeof host.toast === 'function') host.toast(msg); };
  const pushVm = (patch, replace = false) => {
    if (typeof host.pushFormVm === 'function') host.pushFormVm(patch, replace);
    return vm();
  };
  const panel = (slot, props) => {
    if (typeof host.pushPanelProps === 'function') host.pushPanelProps(slot, props);
  };
  const now = () => (typeof host.now === 'function' ? Number(host.now()) : Date.now());
  const fieldText = (field, domId) => (typeof host.readFieldText === 'function' ? host.readFieldText(field, domId) : '');
  const walletKeyOf = (wallet) => (wallet ? (wallet.id || wallet.nearNamedAccount || wallet.nearAddress || 'default') : 'none');

  let maxSeq = 0;
  let langBound = false;
  // 上一次做实时 Gas 估算时的金额（仅内存；用于「金额变」触发判定，不持久化）。
  let lastGasAmountStr = '';

  function contractsOf() { return typeof host.getContracts === 'function' ? host.getContracts() : null; }
  function intentsOf() { return typeof host.getIntents === 'function' ? host.getIntents() : null; }
  function cryptoOf() { return typeof host.getCrypto === 'function' ? host.getCrypto() : null; }
  function tokensOf() { return typeof host.getTokens === 'function' ? host.getTokens() : null; }
  function fromBaseUnits() {
    const contracts = contractsOf();
    return contracts && typeof contracts.fromBaseUnits === 'function' ? (raw, dec) => contracts.fromBaseUnits(raw, dec) : null;
  }

  // 稳定错误码 → 用户文案（唯一实现在 Domain；i18n 与金额格式化由 host 注入）。
  function describeError(res) {
    const domain = D();
    if (typeof domain.describeSendFailure !== 'function') return '';
    return domain.describeSendFailure(res, {
      t,
      formatBalance: (v) => (host.formatBal ? host.formatBal(v, 4) : String(v)),
      formatGas: (v) => (host.formatBal ? host.formatBal(v, 6) : String(v))
    });
  }

  function getSourceEntries(wallet) {
    const domain = D();
    if (typeof domain.buildSendSourceEntries !== 'function') return [];
    const tokens = tokensOf();
    return domain.buildSendSourceEntries({
      groups: typeof host.buildAllOnChainAssetGroups === 'function'
        ? host.buildAllOnChainAssetGroups(wallet || st().getActiveWallet())
        : [],
      resolveChainMeta: (blockchain) => (tokens ? tokens.getChainMeta(blockchain) : { shortName: blockchain }),
      shortenAddress: (address, head, tail) => (host.shortenAddr ? host.shortenAddr(address, head, tail) : address)
    });
  }

  function getWalletNativeBalanceForToken(wallet, blockchain, symbol, contractAddress = null) {
    const fn = D().resolveWalletNativeBalanceForToken
      || (typeof host.getFramework === 'function' && host.getFramework() ? host.getFramework().resolveWalletNativeBalanceForToken : null);
    if (!wallet || typeof fn !== 'function') return null;
    const state = st();
    return fn(wallet, blockchain, symbol, contractAddress, (w, bc, addr) => state.getWalletErc20Balance(w, bc, addr));
  }

  function getSelectedAsset() {
    // 浏览器里选中项来自面板视图模型（零 DOM 回读）；Node 旧单测/未开 sheet 才回退读 select。
    const current = vm();
    const sym = String(current.symbol || (el('send-asset-select')?.value || '')).toUpperCase();
    const srcKey = current.sourceKey || (el('send-source-select')?.value || '');
    const all = getSourceEntries(st().getActiveWallet());
    return all.find((e) => e.key === srcKey) || all.find((e) => e.symbolKey === sym) || all[0] || null;
  }

  function getSourceAvailable() {
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    if (!wallet || !asset) return null;
    return getWalletNativeBalanceForToken(wallet, asset.blockchain, asset.symbol, asset.contractAddress);
  }

  function selectSource(symbolKey, preferredChainKey = '', preferredAssetId = '') {
    const state = st();
    const wallet = state.getActiveWallet();
    const domain = D();
    if (!wallet || typeof domain.selectSendSourceEntry !== 'function') return;
    const { matching, chosen } = domain.selectSendSourceEntry(getSourceEntries(wallet), { symbolKey, preferredAssetId, preferredChainKey });
    pushVm({
      symbol: String(symbolKey || ''),
      sourceKey: chosen ? chosen.key : '',
      sourceOptions: matching.map((e) => ({
        key: e.key,
        label: `${e.chainLabel}${e.balance !== null && e.balance !== undefined ? ` (${host.formatBal ? host.formatBal(e.balance, 4) : e.balance} ${e.symbol})` : ''}`
      }))
    });
  }

  // 钱包级 Gas 计划（实时缓存 TTL + 链默认 buffer）在 Domain 里派生 walletKey。
  function resolveGasPlan(wallet, asset) {
    const domain = D();
    if (typeof domain.resolveWalletSendGasPlan !== 'function') return null;
    const state = st();
    const contracts = contractsOf();
    return domain.resolveWalletSendGasPlan({
      asset,
      wallet,
      liveGasCache: state.send && state.send._liveGas,
      buffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {},
      now: now()
    });
  }

  // 实时 Gas 预取：TTL/链变/金额变判定在 Domain（planSendGasRecompute），网络走 contracts。
  async function prefetchLiveGas(force = false) {
    const domain = D();
    const state = st();
    const asset = getSelectedAsset();
    if (!asset || typeof domain.planSendGasRecompute !== 'function' || typeof domain.runSendLiveGasPrefetch !== 'function') return null;
    const wallet = typeof state.getActiveWallet === 'function' ? state.getActiveWallet() : null;
    const plan = domain.planSendGasRecompute({
      asset,
      walletKey: walletKeyOf(wallet),
      amountStr: fieldText('amount', 'send-amount-input'),
      prevAmountStr: lastGasAmountStr,
      liveGasCache: (state.send && state.send._liveGas) || null,
      force,
      isMaxSweep: Boolean(state.send && state.send._isMaxSweep),
      now: now()
    });
    if (!plan.shouldFetch || plan.reason === SEND_GAS_RECOMPUTE_REASONS.NOT_NATIVE) return null;
    const res = await domain.runSendLiveGasPrefetch({
      asset,
      wallet,
      force: true,
      deps: {
        contracts: contractsOf(),
        readCache: () => (st().send && st().send._liveGas) || null,
        writeCache: (record) => {
          const current = st();
          if (!current.send) current.send = {};
          current.send._liveGas = record;
        },
        onUpdated: () => onAmountInput({ preserveMaxSweep: Boolean(st().send && st().send._isMaxSweep) })
      }
    });
    if (res) lastGasAmountStr = fieldText('amount', 'send-amount-input');
    return res;
  }

  function renderEvmChainPills() {
    const tokens = tokensOf();
    panel('send-evm-chain-pills', {
      choices: evmChainKeys.map((ck) => ({ key: ck, label: tokens ? tokens.getChainMeta(ck).shortName : ck })),
      activeKey: host.getTargetEvmChain ? host.getTargetEvmChain() : ''
    });
  }

  function setTargetEvmChain(chainKey) {
    const ck = String(chainKey || '').toLowerCase();
    if (!evmChainKeys.includes(ck)) return;
    if (typeof host.setTargetEvmChain === 'function') host.setTargetEvmChain(ck);
    renderEvmChainPills();
    onRecipientInput();
  }

  // 语言切换后按钮态/文案必须跟随：重推同一份 props 即按当前语言重算文案。
  function bindLanguageRefresh() {
    const state = st();
    if (langBound || !state || typeof state.onLanguageChange !== 'function') return;
    langBound = true;
    state.onLanguageChange(() => { if (vm().symbol) pushVm({}); });
  }

  function clearMaxSweepState(state) {
    const target = state || st();
    if (!target || !target.send || typeof target.send !== 'object') return;
    const domain = D();
    Object.assign(target.send, typeof domain.buildSendMaxSweepRecord === 'function'
      ? domain.buildSendMaxSweepRecord({ active: false })
      : { _isMaxSweep: false, _maxSweepKey: '', _maxSweepAmount: '' });
  }

  function markMaxSweep(asset, amtStr, active = true) {
    const state = st();
    if (!state.send) state.send = {};
    const domain = D();
    const record = typeof domain.buildSendMaxSweepRecord === 'function'
      ? domain.buildSendMaxSweepRecord({ asset, amountStr: amtStr, active })
      : { _isMaxSweep: Boolean(active && amtStr && amtStr !== '0'), _maxSweepKey: active ? asset.key : '', _maxSweepAmount: active ? amtStr : '' };
    Object.assign(state.send, record);
    return record;
  }

  function resetAfterSuccess(state) {
    const target = state || st();
    if (typeof host.clearField === 'function') {
      host.clearField('send-amount-input', 'amount');
      host.clearField('send-recipient-input', 'recipient');
    }
    pushVm({ amount: '', busy: false });
    clearMaxSweepState(target);
    if (typeof host.resetCrossQuoteState === 'function') host.resetCrossQuoteState();
    const domain = D();
    const resetPlan = typeof domain.buildSendFormResetPlan === 'function' ? domain.buildSendFormResetPlan() : null;
    const fields = resetPlan ? resetPlan.stateFields : ['recipient', 'amount', 'quote'];
    if (target.send && typeof target.send === 'object') fields.forEach((f) => { target.send[f] = f === 'quote' ? null : ''; });
  }

  function hideGasFix() {
    const banner = el('send-gas-fix-banner');
    if (banner) banner.classList.add('hidden');
    panel('send-gas-fix-text', { text: '' });
  }

  function openSheet(opts = {}) {
    const state = st();
    const wallet = state.getActiveWallet();
    const domain = D();
    if (!wallet || typeof domain.buildSendSheetPlan !== 'function') return;
    bindLanguageRefresh();
    const sheetPlan = domain.buildSendSheetPlan({
      entries: getSourceEntries(wallet),
      opts,
      defaultVisibleSymbols: Array.isArray(defaultVisibleSymbols) ? defaultVisibleSymbols : [],
      evmChainKeys
    });
    // 重新打开 = 全新表单：选项、选中项、余额、金额、收款人、发送中标记一次性替换，杜绝上次残留。
    pushVm({ symbolOptions: sheetPlan.symbolOptions, busy: false, amount: '', recipient: '', available: null, availableEffective: null, availableText: '' }, true);
    selectSource(sheetPlan.initialSymbol, opts.chainKey || '', opts.assetId || '');
    if (typeof host.setTargetEvmChain === 'function') host.setTargetEvmChain(sheetPlan.targetEvmChain);
    const chainRow = el('send-evm-chain-row');
    if (chainRow) chainRow.classList.add('hidden');
    const routePreview = el('send-route-preview');
    if (routePreview) routePreview.classList.add('hidden');
    panel('send-detected-net', { text: '', tone: '' });
    if (typeof host.setFieldValue === 'function') host.setFieldValue('send-recipient-input', 'recipient', opts.recipient || '', true);
    clearMaxSweepState(state);
    lastGasAmountStr = '';
    if (typeof host.resetSendTxReceipt === 'function') host.resetSendTxReceipt();
    hideGasFix();
    if (typeof host.resetCrossQuoteState === 'function') host.resetCrossQuoteState();
    refreshAvailability();
    if (opts.recipient) onRecipientInput();
    if (typeof host.openSheet === 'function') host.openSheet('sheet-send');
  }

  // 切币种：选项先落到面板，再按 Domain 计划做「金额/Max/回执/旧报价」四清。
  function onAssetChange(symbol) {
    const sym = String(symbol !== undefined && symbol !== null ? symbol : (el('send-asset-select')?.value || '')).toUpperCase();
    if (!sym) return;
    pushVm({ symbol: sym });
    selectSource(sym);
    const domain = D();
    const change = typeof domain.planSendAssetChange === 'function'
      ? domain.planSendAssetChange({ asset: getSelectedAsset(), evmChainKeys })
      : { targetEvmChain: '' };
    if (typeof host.resetCrossQuoteState === 'function') host.resetCrossQuoteState();
    lastGasAmountStr = '';
    if (change.clearMaxSweep) clearMaxSweepState(st());
    // 切换币种/来源链必须清空金额：不做 activeElement 保护，避免输入框聚焦时残留旧金额。
    if (change.clearAmount && typeof host.clearField === 'function') host.clearField('send-amount-input', 'amount');
    if (change.clearReceipt && typeof host.resetSendTxReceipt === 'function') host.resetSendTxReceipt();
    if (change.targetEvmChain && typeof host.setTargetEvmChain === 'function') host.setTargetEvmChain(change.targetEvmChain);
    refreshAvailability();
    onRecipientInput();
    onAmountInput();
  }

  // 来源链/币种切换后必须清空金额（含 Max 快照），不允许聚焦中残留；同时刷新可用余额与面板按钮态。
  function refreshAvailability(sourceKey) {
    if (sourceKey !== undefined && sourceKey !== null) pushVm({ sourceKey: String(sourceKey) });
    clearMaxSweepState(st());
    if (typeof host.clearField === 'function') host.clearField('send-amount-input', 'amount');
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const avail = getSourceAvailable();
    panel('send-available-bal', { text: asset ? `${host.formatBal ? host.formatBal(avail, 6) : avail} ${asset.symbol}` : '' });
    // 确认按钮的余额拦截用「扣 Gas 预留后的可用余额」，与执行前 planSendSubmission 同一口径。
    const domain = D();
    const view = typeof domain.buildSendAvailabilityView === 'function' && asset && wallet
      ? domain.buildSendAvailabilityView({
        asset,
        avail,
        gasPlan: resolveGasPlan(wallet, asset),
        fromBaseUnits: fromBaseUnits(),
        formatBalance: (v) => (host.formatBal ? host.formatBal(v, 4) : String(v))
      })
      : { available: avail, availableEffective: null, availableText: '--' };
    pushVm({ available: view.available, availableEffective: view.availableEffective, availableText: view.availableText });
    if (asset && typeof domain.isNativeSendAsset === 'function' && domain.isNativeSendAsset(asset)) {
      prefetchLiveGas(false).catch(() => {});
    }
    onAmountInput();
  }

  function onAmountInput(opts = {}) {
    if (typeof host.updateSendRoutePreview === 'function') host.updateSendRoutePreview();
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const amtStr = opts && opts.value !== undefined ? String(opts.value) : fieldText('amount', 'send-amount-input');
    if (typeof host.setFieldState === 'function') host.setFieldState('amount', amtStr);
    if (!(opts && opts.preserveMaxSweep)) clearMaxSweepState(state);
    const domain = D();
    const hint = typeof domain.evaluateSendAmountHintView === 'function' && wallet && asset
      ? domain.evaluateSendAmountHintView({
        asset,
        amountStr: amtStr,
        avail: getSourceAvailable(),
        gasPlan: resolveGasPlan(wallet, asset),
        fromBaseUnits: fromBaseUnits(),
        contracts: contractsOf(),
        t,
        formatBalance: (v) => (host.formatBal ? host.formatBal(v, 6) : String(v))
      })
      : null;
    const banner = el('send-gas-fix-banner');
    if (banner) banner.classList.toggle('hidden', !(hint && hint.showFix));
    panel('send-gas-fix-text', { text: hint ? hint.text : '' });
    return hint ? hint.feePlan : null;
  }

  // 「设为最大可花」：落值判定在 Domain（planSendMaxFixAmount），这里只写字段。
  function applyMaxFix() {
    const feePlan = onAmountInput();
    const domain = D();
    const plan = typeof domain.planSendMaxFixAmount === 'function'
      ? domain.planSendMaxFixAmount({ feePlan, avail: getSourceAvailable() })
      : { apply: Boolean(feePlan && feePlan.maxSpendableStr && feePlan.maxSpendableStr !== '0'), amountStr: (feePlan && feePlan.maxSpendableStr) || '' };
    if (!plan.apply || !plan.amountStr) return;
    const asset = getSelectedAsset();
    if (typeof host.setFieldValue === 'function') host.setFieldValue('send-amount-input', 'amount', plan.amountStr, true);
    if (asset) markMaxSweep(asset, plan.amountStr);
    onAmountInput({ preserveMaxSweep: true });
  }

  // 「全部」按钮：编排（实时 Gas 预取 → 最大可花 → Max 快照）在 Domain，这里注入陈旧判定。
  async function setMaxAmount() {
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const domain = D();
    if (!asset || typeof domain.resolveSendMaxAmount !== 'function') return;
    const maxBtn = el('btn-send-max');
    const seq = ++maxSeq;
    if (maxBtn) maxBtn.disabled = true;
    try {
      const plan = await domain.resolveSendMaxAmount({
        asset,
        bal: getSourceAvailable(),
        deps: buildDeps(wallet, asset),
        isStale: () => seq !== maxSeq || (getSelectedAsset() || {}).key !== asset.key
      });
      if (plan.code === 'SEND_BALANCE_SYNCING') {
        toast(t('余额同步中，请稍候', 'Balance syncing, please wait'));
        return;
      }
      if (!plan.ok) return;
      if (typeof host.setFieldValue === 'function') host.setFieldValue('send-amount-input', 'amount', plan.amountStr, true);
      const sweep = markMaxSweep(asset, plan.amountStr, Boolean(plan.amountStr && plan.amountStr !== '0'));
      onAmountInput({ preserveMaxSweep: sweep._isMaxSweep });
    } finally {
      if (maxBtn) maxBtn.disabled = false;
    }
  }

  async function pasteRecipient() {
    const text = typeof host.readClipboard === 'function' ? await host.readClipboard() : '';
    if (!text) return toast(t('请手动粘贴地址', 'Please paste address manually'));
    if (typeof host.setFieldValue === 'function') host.setFieldValue('send-recipient-input', 'recipient', String(text).trim());
    onRecipientInput();
  }

  function checkAddressValid(crypto, net, addr) {
    const domain = D();
    const validateFn = crypto && typeof crypto.validateChainAddress === 'function'
      ? (network, address) => crypto.validateChainAddress(network, address)
      : null;
    if (typeof domain.checkSendRecipientAddress === 'function') {
      const res = domain.checkSendRecipientAddress({ address: addr, detectNetwork: () => net, validateAddress: validateFn, t });
      return { valid: Boolean(res.valid), error: res.error || '' };
    }
    if (!net) return { valid: false, error: t('无法识别地址格式，请核对', 'Unrecognized address format') };
    if (!validateFn) return { valid: true, error: '' };
    const legacy = validateFn(net, addr);
    return legacy && typeof legacy === 'object' ? { valid: Boolean(legacy.valid), error: legacy.error || '' } : { valid: Boolean(legacy), error: '' };
  }

  function onRecipientInput(value) {
    const crypto = cryptoOf();
    const raw = value !== undefined && value !== null ? String(value) : fieldText('recipient', 'send-recipient-input');
    if (typeof host.setFieldState === 'function') host.setFieldState('recipient', raw);
    // 地址识别 + 逐链校验 + 提示文案的唯一实现在 Domain（sheet.mjs#resolveSendRecipientUi）。
    const domain = D();
    const tokens = tokensOf();
    const view = typeof domain.resolveSendRecipientUi === 'function'
      ? domain.resolveSendRecipientUi({
        address: raw,
        targetEvmChain: host.getTargetEvmChain ? host.getTargetEvmChain() : '',
        detectNetwork: (address) => (crypto && typeof crypto.detectAddressNetwork === 'function' ? crypto.detectAddressNetwork(address) : ''),
        validateAddress: crypto && typeof crypto.validateChainAddress === 'function' ? (network, addr) => crypto.validateChainAddress(network, addr) : null,
        chainMeta: (chainKey) => (tokens ? tokens.getChainMeta(chainKey) : { shortName: chainKey }),
        t
      })
      : { text: '', tone: '', showEvmRow: false };
    panel('send-detected-net', { text: view.text || '', tone: view.tone || '' });
    const chainRow = el('send-evm-chain-row');
    if (chainRow) chainRow.classList[view.showEvmRow ? 'remove' : 'add']('hidden');
    if (view.showEvmRow) renderEvmChainPills();
    if (typeof host.updateSendRoutePreview === 'function') host.updateSendRoutePreview();
  }

  // 执行编排与端口装配都在 Domain（flow.mjs）；这里只给能力（Chain 客户端、UI 副作用、状态读写）。
  function buildDeps(wallet, asset) {
    const state = st();
    const contracts = contractsOf();
    const intents = intentsOf();
    const crypto = cryptoOf();
    return {
      t,
      toast,
      describeError,
      friendlyError: host.toUserFriendlyError,
      shortenAddress: host.shortenAddr,
      formatAmount: host.formatBal,
      crypto,
      contracts,
      intents,
      fromBaseUnits: fromBaseUnits(),
      readRawUnits: () => (asset && typeof host.getWalletTokenRawBaseUnits === 'function'
        ? host.getWalletTokenRawBaseUnits(wallet, asset.blockchain, asset.contractAddress)
        : null),
      validateAddress: crypto && typeof crypto.validateChainAddress === 'function' ? (network, addr) => crypto.validateChainAddress(network, addr) : null,
      resolveDestAsset: ({ symbol, network, assetId, targetChain }) => (typeof host.resolveDestinationAssetForNetwork === 'function'
        ? host.resolveDestinationAssetForNetwork(symbol, network, assetId, targetChain)
        : null),
      hasPendingFollowUp: host.hasPendingSwapFollowUp || null,
      resolveGasPlan: () => resolveGasPlan(wallet, asset),
      readLiveGasCache: () => (state.send && state.send._liveGas) || null,
      prefetchLiveGas: (force) => prefetchLiveGas(force),
      // 实时 Gas 自动微调：金额下调后必须同步 State/DOM 与 Max 快照，再刷新提示条。
      applyAmount: (amountStr) => {
        if (typeof host.setFieldValue === 'function') host.setFieldValue('send-amount-input', 'amount', amountStr, true);
        markMaxSweep(asset, amountStr);
        onAmountInput({ preserveMaxSweep: true });
      },
      refreshAmountHint: () => onAmountInput(),
      quoteCrossChain: async ({ amountText, dry, destAsset, recipient }) => {
        const cache = host.crossQuote || {};
        const plan = typeof cache.plan === 'function' ? cache.plan(asset, destAsset, amountText, recipient, wallet, dry) : null;
        if (!plan) return { plan: null, quote: null };
        const quote = dry && typeof cache.isCached === 'function' && cache.isCached(plan.key)
          ? cache.cachedQuote()
          : await intents.quoteIntentSwapOrWithdraw(plan.request);
        return { plan, quote };
      },
      resolveQuoteOutHuman: (quote, destAsset) => quote && (quote.amountOutFormatted
        || intents.fromBaseUnits(String(quote.amountOut || '0'), (destAsset && destAsset.decimals) ?? 8)),
      buildPreviewPlan: (args) => (typeof host.buildSendTxFlowPlan === 'function' ? host.buildSendTxFlowPlan(args) : null),
      confirmPreview: (previewConfig) => (typeof host.openTxPreviewModalAsync === 'function' ? host.openTxPreviewModalAsync(previewConfig) : true),
      authorize: (reason) => host.verifySecurityAuthAsync(wallet, reason),
      closeTxFlow: (onlyIfOpen) => {
        if (typeof host.closeTxFlowModal !== 'function') return null;
        return !onlyIfOpen || (el('sheet-tx-flow') && el('sheet-tx-flow').classList.contains('open')) ? host.closeTxFlowModal() : null;
      },
      startStepper: (title, steps) => (typeof host.createTxStepperController === 'function' ? host.createTxStepperController(title, steps) : null),
      ensureEthers: () => (typeof host.ensureEthersLoaded === 'function' ? host.ensureEthersLoaded() : null),
      ensureSigningKeys: () => (contracts && typeof contracts.ensureWalletSigningKeysAsync === 'function' ? contracts.ensureWalletSigningKeysAsync(wallet) : null),
      dispatch: (args) => (typeof host.dispatchOnChainSend === 'function' ? host.dispatchOnChainSend({ contracts, ...args }) : null),
      applyOptimisticSpend: (chain, netAmount, fee, txHash) => host.applyOptimisticChainSpend(wallet, chain, netAmount, fee, txHash),
      recordActivity: (item) => host.recordWalletActivity(wallet, item),
      submitDepositHash: (payload) => intents.submitExternalDepositTxHash(payload).catch(() => {}),
      applyOrder: (order) => {
        state.swap.activeOrder = order;
        if (typeof state.saveActiveSwapOrder === 'function') state.saveActiveSwapOrder(order);
        if (typeof host.renderSwapOrderCard === 'function') host.renderSwapOrderCard();
        if (typeof host.startOrderStatusPolling === 'function') host.startOrderStatusPolling();
      },
      showReceipt: (payload) => (typeof host.renderSendTxReceipt === 'function' ? host.renderSendTxReceipt(payload) : null),
      resetForm: () => resetAfterSuccess(state),
      refreshBalances: () => host.refreshAllBalancesAsync(false),
      setBusy: (busy) => pushVm({ busy: Boolean(busy) }),
      guard: getExecutionGuard()
    };
  }

  function getExecutionGuard() {
    const domain = D();
    return typeof domain.getSendExecutionGuard === 'function' ? domain.getSendExecutionGuard() : null;
  }

  async function execute() {
    const state = st();
    const wallet = state.getActiveWallet();
    const asset = getSelectedAsset();
    const domain = D();
    if (typeof domain.runUnifiedSendFlow !== 'function') {
      return toast(t('余额或参数校验未通过', 'Balance or validation check failed'));
    }
    if (!wallet || !asset) return;
    const amountText = fieldText('amount', 'send-amount-input');
    const isMaxSweep = typeof domain.isSendMaxSweepActive === 'function'
      ? Boolean(domain.isSendMaxSweepActive(state && state.send, asset, amountText))
      : false;
    await domain.runUnifiedSendFlow({
      input: {
        wallet,
        asset,
        recipientText: fieldText('recipient', 'send-recipient-input'),
        amountText,
        avail: getSourceAvailable(),
        isMaxSweep,
        liveGasCache: (state.send && state.send._liveGas) || null,
        pendingOrder: state.swap && state.swap.activeOrder,
        walletId: wallet.id || wallet.nearNamedAccount || '',
        evmChainKeys,
        targetEvmChain: host.getTargetEvmChain ? host.getTargetEvmChain() : '',
        oneClickSupported: typeof host.isOneClickAsset === 'function' ? host.isOneClickAsset(asset, asset.blockchain) : false
      },
      ports: domain.buildSendFlowPorts({ wallet, asset, deps: buildDeps(wallet, asset) })
    });
  }

  return {
    describeError,
    getSourceEntries,
    getWalletNativeBalanceForToken,
    getSelectedAsset,
    getSourceAvailable,
    selectSource,
    resolveGasPlan,
    prefetchLiveGas,
    renderEvmChainPills,
    setTargetEvmChain,
    bindLanguageRefresh,
    clearMaxSweepState,
    markMaxSweep,
    resetAfterSuccess,
    hideGasFix,
    openSheet,
    onAssetChange,
    refreshAvailability,
    onAmountInput,
    applyMaxFix,
    setMaxAmount,
    pasteRecipient,
    checkAddressValid,
    onRecipientInput,
    buildDeps,
    execute,
    // 测试/诊断用：当前 Gas 缓存对应的金额（不持久化）。
    getLastGasAmountStr: () => lastGasAmountStr
  };
}
