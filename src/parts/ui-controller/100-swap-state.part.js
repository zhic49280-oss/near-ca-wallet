  // ==================== Unified Any-Chain Swap Controller ====================

  let _swapQuoteTimer = null;
  let _orderPollTimer = null;
  let _orderPollCount = 0;

  let _swapCatalogCache = null;
  let _swapCatalogLiveRef = null;
  let _swapCatalogDynRef = null;
  let _swapCatalogPrlPrice = null;
  let _swapCatalogCoreLen = -1;

  // Swap 的纯逻辑（目录/表单状态/报价决策/按钮闸门/NEAR Gas 计划）全部在 Domain（src/domain/swap/*）；
  // 这里只做缓存、DOM 接线与旧分片作用域能力注入。
  let _swapDomainCache;
  const _SWAP_DOMAIN_MODULES = [
    './domain/swap/execution.mjs',
    './domain/swap/catalog.mjs',
    './domain/swap/form-state.mjs',
    './domain/swap/button-state.mjs',
    './domain/swap/price-impact.mjs',
    './domain/swap/amounts.mjs',
    './domain/swap/quote-select.mjs',
    './domain/swap/quote-view.mjs',
    './domain/swap/preflight.mjs',
    './domain/swap/route-plan.mjs',
    './domain/swap/stage-amount.mjs',
    './domain/swap/recovery.mjs',
    './domain/swap/origin-deposit.mjs'
  ];
  // 浏览器走 globalThis.NearCAExecution.swap（src/domain/swap/swap-bridge.mjs 发布，framework bundle 会加载它）；
  // 其次 window.NearCAFramework；Node 单测/无框架时 require 真实 Domain 模块。都缺失时返回空对象由调用处显式失败。
  function getSwapDomain() {
    if (_swapDomainCache !== undefined) return _swapDomainCache;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.swap) || null;
    if (bridge && typeof bridge.buildSwapTokenCatalog === 'function' && typeof bridge.evaluateSwapButtonState === 'function') {
      return (_swapDomainCache = bridge);
    }
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.buildSwapTokenCatalog === 'function' && typeof fw.evaluateSwapButtonState === 'function') {
      return (_swapDomainCache = fw);
    }
    const merged = {};
    _SWAP_DOMAIN_MODULES.forEach((rel) => { const mod = safeRequire(rel); if (mod) Object.assign(merged, mod); });
    return (_swapDomainCache = typeof merged.buildSwapTokenCatalog === 'function' ? merged : {});
  }

  function getSwapTokenCatalog() {
    const st = getState();
    const tokens = getTokens();
    const prlPrice = getSymbolPrice('PRL');
    const coreList = tokens.UNIFIED_CORE_TOKENS || [];
    if (
      _swapCatalogCache &&
      st.liveTokens === _swapCatalogLiveRef &&
      st.dynamicSolTokens === _swapCatalogDynRef &&
      prlPrice === _swapCatalogPrlPrice &&
      coreList.length === _swapCatalogCoreLen
    ) {
      return _swapCatalogCache;
    }

    const domain = getSwapDomain();
    const list = domain.buildSwapTokenCatalog({
      coreTokens: coreList,
      prlToken: domain.createPrlCatalogToken(prlPrice),
      dexTokens: Object.values(tokens.DEX_CHAIN_TOKENS || {}).flat(),
      dynamicTokens: st.dynamicSolTokens || [],
      liveTokens: st.liveTokens || []
    });

    _swapCatalogLiveRef = st.liveTokens;
    _swapCatalogDynRef = st.dynamicSolTokens;
    _swapCatalogPrlPrice = prlPrice;
    _swapCatalogCoreLen = coreList.length;
    _swapCatalogCache = list;
    return list;
  }

  function resolveSwapToken(assetId, fallbackIdx = 0) {
    return getSwapDomain().findSwapCatalogToken(getSwapTokenCatalog(), assetId, fallbackIdx);
  }

  function getSwapTokenAvailableBalance(token) {
    const wallet = getState().getActiveWallet();
    if (!wallet || !token) return null;
    return getWalletNativeBalanceForToken(wallet, token.blockchain, token.symbol, token.contractAddress);
  }

  function isSameChainContractSwap(fromToken, toToken) {
    return getSwapDomain().isSameChainContractSwap(fromToken, toToken, EVM_CHAIN_KEYS);
  }

  function isPrlSwapToken(tok) {
    return getSwapDomain().isPrlSwapToken(tok);
  }

  function isSwapOriginSupported(token) {
    return getSwapDomain().isSwapOriginSupported(token, EVM_CHAIN_KEYS);
  }

  const SWAP_LIVE_GAS_TTL_MS = 15_000;

  // Swap 执行计划的纯逻辑在 Domain 层（src/domain/swap/execution.mjs）；
  // 这里只负责把旧分片作用域里的状态/合约/文案能力注入给它。
  // 浏览器走 window.NearCAFramework 桥接；Node 单测在框架被替换/缺失时直接 require 真实 Domain 模块。
  function getSwapExecutionModule() {
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.getTargetChainGasReserveInfo === 'function') return fw;
    const mod = safeRequire('./domain/swap/execution.mjs');
    return mod && typeof mod.getTargetChainGasReserveInfo === 'function' ? mod : null;
  }

  function getSwapExecutionBridge() {
    const mod = getSwapExecutionModule();
    if (!mod) throw new Error('Swap execution Domain module unavailable (src/domain/swap/execution.mjs)');
    return mod;
  }

  function getSwapExecutionDeps() {
    const contracts = getContracts();
    const intents = getIntents();
    return {
      evmChainKeys: EVM_CHAIN_KEYS,
      destGasTtlMs: SWAP_LIVE_GAS_TTL_MS,
      now: () => Date.now(),
      gasBuffers: (contracts && contracts.DEFAULT_GAS_BUFFERS) || {},
      t,
      fromBaseUnits: intents && typeof intents.fromBaseUnits === 'function'
        ? (raw, decimals) => intents.fromBaseUnits(raw, decimals)
        : null,
      getDestDexLiveGas: () => {
        const st = getState();
        return (st.swap && st.swap._destDexLiveGas) || null;
      },
      isNativeSwapToken: isSwapTokenNative,
      isSameChainContractSwap,
      isPrlSwapToken,
      isDirectOneClickQuote,
      buildLiveGasCacheKey: buildSwapLiveGasCacheKey,
      getFreshLiveGas: getFreshSwapLiveGas,
      resolveNearPlan: resolveSwapNearGasRequirementPlan
    };
  }

  function resolveSwapNearRouteNeeds(opts = {}) {
    return getSwapDomain().resolveSwapNearRouteNeeds(opts, getSwapExecutionDeps());
  }

  function buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken = null, toToken = null, quoteData = null) {
    return getSwapDomain().buildSwapLiveGasCacheKey(wallet, chain, kind, fromToken, toToken, quoteData, getSwapExecutionDeps());
  }

  function getFreshSwapLiveGas(cacheKey) {
    const st = getState();
    const cached = st.swap && st.swap._liveGas;
    if (cached && cached.key === cacheKey && (Date.now() - cached.ts) < SWAP_LIVE_GAS_TTL_MS && cached.data) {
      return cached.data;
    }
    return null;
  }

  function resolveSwapNearGasRequirementPlan(opts = {}) {
    return getSwapDomain().resolveSwapNearGasRequirementPlan(opts, getSwapExecutionDeps());
  }

  function validateSwapNearGasRequirement(options = {}) {
    return getSwapExecutionBridge().validateSwapNearGasRequirement(options, getSwapExecutionDeps());
  }

  function resolveWalletEvmAddress(wallet) {
    if (!wallet) return '';
    const contracts = getContracts();
    if (contracts && typeof contracts.resolveWalletEvmSender === 'function') {
      return contracts.resolveWalletEvmSender(wallet) || '';
    }
    if (wallet.evmPrivateKey) {
      return wallet.evmAddress || wallet.mpcEvmAddress || '';
    }
    return wallet.mpcEvmAddress || wallet.evmAddress || '';
  }

  function getWalletDefaultRecipientForChain(wallet, blockchain) {
    return getSwapDomain().resolveDefaultRecipientForChain(wallet, blockchain, { resolveEvmAddress: resolveWalletEvmAddress });
  }

  function getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode = 'auto', quoteData = null) {
    return getSwapExecutionBridge().getTargetChainGasReserveInfo(wallet, fromToken, toToken, mode, quoteData, getSwapExecutionDeps());
  }

  function computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride = null) {
    return getSwapExecutionBridge().computeNetSwapOutput(quoteData, toToken, gasReserveInfo, grossOutNumOverride, getSwapExecutionDeps());
  }

  function updateSwapDetailsSummary() {
    const st = getState();
    const sumEl = $('swap-details-summary');
    if (!sumEl) return;
    const bps = Number(st.swap.slippageBps || 100);
    sumEl.textContent = `${t('滑点', 'Slippage')} ${(bps / 100).toString()}%`;
  }

  function toggleSwapDetails() {
    const body = $('swap-details-body');
    const btn = $('swap-details-toggle');
    if (!body || !btn) return;
    const isHidden = body.classList.toggle('hidden');
    btn.setAttribute('aria-expanded', isHidden ? 'false' : 'true');
  }

  function renderSwapGasReserveRow(wallet, fromToken, toToken) {
    const st = getState();
    const row = $('swap-gas-reserve-row');
    const info = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', st.swap.quoteData || null);
    updateSwapDetailsSummary(wallet, fromToken, toToken, info);
    if (!row) return;
    if (!info.showSelector) {
      row.classList.add('hidden');
      return;
    }
    row.classList.remove('hidden');
    const lbl = $('swap-gas-reserve-label');
    if (lbl) {
      const tag = info.isNewSolAta ? t(' (含开户租金)', ' (+ATA rent)') : '';
      lbl.textContent = `${t('目标链 Gas 预留', 'Target Gas Reserve')}${tag}`;
    }
    const autoBtn = row.querySelector('[data-gas-mode="auto"]');
    const extraBtn = row.querySelector('[data-gas-mode="extra"]');
    if (autoBtn) autoBtn.textContent = `${t('默认', 'Auto')} (${info.recommendedReserve} ${info.gasSymbol})`;
    if (extraBtn) extraBtn.textContent = `${t('多留', 'Extra')} (${info.extraReserve} ${info.gasSymbol})`;
    row.querySelectorAll('[data-gas-mode]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-gas-mode') === (st.swap.gasReserveMode === 'extra' ? 'extra' : 'auto'));
    });
  }

  function setSwapGasReserveMode(mode) {
    const st = getState();
    st.swap.gasReserveMode = mode === 'extra' ? 'extra' : 'auto';
    const wallet = st.getActiveWallet();
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    renderSwapGasReserveRow(wallet, fromToken, toToken);
    if (st.swap.quoteData && fromToken && toToken) {
      const info = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode, st.swap.quoteData);
      const { netOutNum, ratio } = computeNetSwapOutput(st.swap.quoteData, toToken, info);
      const amtOutText = formatBal(netOutNum, 6);
      st.swap.amountOut = amtOutText;
      if ($('swap-amount-out')) $('swap-amount-out').value = amtOutText;
      const outPrice = getTokenUnitPrice(toToken);
      const numUsdOut = st.swap.quoteData.amountOutUsd && Number(st.swap.quoteData.amountOutUsd) > 0
        ? Number(st.swap.quoteData.amountOutUsd) * ratio
        : (outPrice !== null && Number.isFinite(netOutNum) ? netOutNum * outPrice : null);
      st.swap._usdOutVal = numUsdOut;
      const usdOut = numUsdOut !== null ? formatUsd(numUsdOut) : '--';
      if ($('swap-usd-out')) $('swap-usd-out').textContent = usdOut;
    }
    updateSwapPrimaryButtonState();
  }

  function isSwapTokenNative(tok) {
    return getSwapDomain().isSwapTokenNative(tok);
  }

  function isDirectOneClickQuote(quoteData) {
    return getSwapDomain().isOneClickBestQuote(quoteData);
  }

  function isCustomThirdPartySwapRecipient(wallet, toToken) {
    const st = getState();
    if (!wallet || !toToken) return false;
    const custom = String(st.swap.recipientAddress || '').trim();
    if (!custom) return false;
    const selfAddr = String(getWalletDefaultRecipientForChain(wallet, toToken.blockchain) || '').trim();
    if (!selfAddr) return false;
    return custom.toLowerCase() !== selfAddr.toLowerCase();
  }

  function doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData = null) {
    if (!fromToken || !toToken) return false;
    if (isSameChainContractSwap(fromToken, toToken)) {
      if (quoteData && (isDirectOneClickQuote(quoteData) || quoteData.compositeType === 'NEARCOM_CONFIDENTIAL_SWAP')) return false;
      return true;
    }

    const toBc = String(toToken.blockchain || '').toLowerCase();
    const arcUsdcLower = '0x3600000000000000000000000000000000000000';
    const evmNativeSentinel = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
    const solNativeMint = 'So11111111111111111111111111111111111111112';

    if (quoteData) {
      const compType = String(quoteData.compositeType || '');
      if (compType === 'NEARCOM_CONFIDENTIAL_SWAP') return false;
      const stages = Array.isArray(quoteData.stages) ? quoteData.stages : [];
      if (compType === 'SMART_HUB_ROUTE' && stages.length > 0) {
        const lastType = stages[stages.length - 1]?.type;
        return lastType === 'DEST_DEX' || lastType === 'NEAR_SWAP';
      }
      if (['CROSS_CHAIN_TO_SOL_DEX', 'CROSS_CHAIN_TO_EVM_DEX', 'PRL_TO_NEAR_REF', 'PRL_TO_NEAR_DCL', 'NEAR_TO_PRL_REF'].includes(compType)) {
        return true;
      }
      if (['EVM_TO_ARC_MAINNET', 'CROSS_CHAIN_TO_ARC_MAINNET'].includes(compType)) {
        const arcDestLower = String(toToken.contractAddress || arcUsdcLower).toLowerCase();
        return Boolean(toToken.contractAddress && arcDestLower !== arcUsdcLower && arcDestLower !== evmNativeSentinel);
      }
      return false;
    }

    if (toBc === 'arc') {
      const arcDestLower = String(toToken.contractAddress || arcUsdcLower).toLowerCase();
      return Boolean(toToken.contractAddress && arcDestLower !== arcUsdcLower && arcDestLower !== evmNativeSentinel);
    }

    const intents = getIntents();
    const resolvedDest = (intents && typeof intents.resolveOneClickAssetId === 'function')
      ? intents.resolveOneClickAssetId(toToken, toBc)
      : String(toToken.assetId || '');
    const isOneClickDirect = /^(nep141:|nep245:|1cs_v1:)/i.test(String(resolvedDest || ''));

    if (toBc === 'sol' && toToken.contractAddress && toToken.contractAddress !== solNativeMint && !isOneClickDirect) {
      return true;
    }
    if (['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood'].includes(toBc)
      && toToken.contractAddress
      && toToken.contractAddress.toLowerCase() !== evmNativeSentinel
      && !isOneClickDirect) {
      return true;
    }
    return false;
  }

  function syncSwapRecipientInputState(wallet, fromToken, toToken, quoteData = null, opts = {}) {
    const st = getState();
    const recInput = $('swap-recipient-input');
    const contactsBtn = $('swap-recipient-contacts-btn');
    if (!recInput) return false;
    const keepNearThirdPartyEditable = Boolean(
      !quoteData &&
      fromToken && toToken &&
      String(fromToken.blockchain || '').toLowerCase() === 'near' &&
      String(toToken.blockchain || '').toLowerCase() === 'near' &&
      isCustomThirdPartySwapRecipient(wallet, toToken)
    );
    const locked = doesSwapRouteRequireSelfRecipient(fromToken, toToken, quoteData) && !keepNearThirdPartyEditable;
    if (locked) {
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      if (activeEl !== recInput) {
        recInput.value = getWalletDefaultRecipientForChain(wallet, toToken?.blockchain);
      }
      recInput.disabled = true;
      if (contactsBtn) contactsBtn.disabled = true;
    } else {
      recInput.disabled = false;
      if (contactsBtn) contactsBtn.disabled = false;
      if (opts && opts.autoFillDefault && !st.swap.recipientAddress && toToken) {
        st.swap.recipientAddress = getWalletDefaultRecipientForChain(wallet, toToken.blockchain);
      }
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      if (activeEl !== recInput) {
        recInput.value = st.swap.recipientAddress || '';
      }
    }
    return locked;
  }

  function computeSwapPriceImpact(usdIn, usdOut) {
    return getSwapDomain().computeSwapPriceImpact(usdIn, usdOut);
  }

  function updateSwapPriceImpactUI() {
    const st = getState();
    const banner = $('swap-price-impact-banner');
    if (!banner) return null;
    const domain = getSwapDomain();
    const hasQuote = Boolean(st.swap.quoteData && Number(st.swap.amountOut) > 0);
    const impact = hasQuote
      ? domain.computeSwapPriceImpact(st.swap._usdInVal, st.swap._usdOutVal)
      : { pct: null, level: 'none', usdIn: null, usdOut: null };
    const gate = domain.evaluateSwapImpactGate(impact);
    if (!hasQuote || !gate.warn) {
      banner.classList.add('hidden');
      banner.classList.remove('is-high', 'is-critical');
      banner.textContent = '';
      return impact;
    }
    banner.classList.remove('hidden');
    banner.classList.toggle('is-critical', gate.level === 'critical');
    banner.classList.toggle('is-high', gate.level !== 'critical');
    banner.textContent = domain.describeSwapImpactMessage(impact, { t, formatUsd });
    return impact;
  }

  function updateSwapUsdEstimates() {
    const st = getState();
    const amt = Number(st.swap.amountIn);
    const fromToken = resolveSwapToken(st.swap.fromAssetId, 0);
    const toToken = resolveSwapToken(st.swap.toAssetId, 1);
    const q = st.swap.quoteData || null;
    const inEl = $('swap-usd-in');
    const outEl = $('swap-usd-out');
    let numIn = null;
    if (Number.isFinite(amt) && amt > 0 && fromToken) {
      const qUsdIn = q && Number(q.amountInUsd) > 0 ? Number(q.amountInUsd) : null;
      const unitIn = getTokenUnitPrice(fromToken);
      numIn = qUsdIn !== null ? qUsdIn : (unitIn !== null ? amt * unitIn : null);
    }
    st.swap._usdInVal = numIn;
    if (inEl) {
      inEl.textContent = numIn !== null ? formatUsd(numIn) : '--';
    }
    const outAmt = Number(st.swap.amountOut);
    let numOut = null;
    if (Number.isFinite(outAmt) && outAmt > 0 && toToken && q) {
      const wallet = st.getActiveWallet();
      const gInfo = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', q);
      const { ratio } = computeNetSwapOutput(q, toToken, gInfo);
      const qUsdOut = Number(q.amountOutUsd) > 0 ? Number(q.amountOutUsd) * ratio : null;
      const unitOut = getTokenUnitPrice(toToken);
      numOut = qUsdOut !== null ? qUsdOut : (unitOut !== null ? outAmt * unitOut : null);
    }
    if (q && Number.isFinite(outAmt) && outAmt > 0) {
      st.swap._usdOutVal = numOut;
      if (outEl) outEl.textContent = numOut !== null ? formatUsd(numOut) : '--';
    } else if (!Number.isFinite(outAmt) || outAmt <= 0) {
      st.swap._usdOutVal = null;
      if (outEl) outEl.textContent = '--';
    }
  }
