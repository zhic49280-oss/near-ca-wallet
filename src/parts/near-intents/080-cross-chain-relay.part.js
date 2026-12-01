  // 跨链中继（薄 delegate）：阶段判定 / 候选比较 / 金额对账 / 超时恢复 / 发布决策 / 幂等去重
  // 全部在 src/domain/swap/relay.mjs。这里只保留网络编排、签名端口与 i18n。
  // 缺 Domain 桥时显式告警并回落旧的直连报价路径（不做假报价）。
  let _relayDomainCache;
  const _relayDomainWarned = {};
  let _relayDeduper = null;

  function getRelayDomain() {
    if (_relayDomainCache !== undefined) return _relayDomainCache;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    if (bridge && typeof bridge.selectRelayQuote === 'function') return (_relayDomainCache = bridge);
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.selectRelayQuote === 'function') return (_relayDomainCache = fw);
    const mod = safeRequire('./domain/swap/relay.mjs');
    return (_relayDomainCache = mod && typeof mod.selectRelayQuote === 'function' ? mod : null);
  }

  function warnRelayDomainFallback(feature) {
    if (_relayDomainWarned[feature]) return;
    _relayDomainWarned[feature] = true;
    console.warn(`[relay] Domain ${feature} unavailable; using legacy path`);
  }

  // 组合路由的分支判定/候选比较/费用拆分/报价拼装唯一实现：src/domain/swap/relay-exec.mjs。
  // 与 getRelayDomain 同一桥（relay.mjs 已 re-export relay-exec），缺桥时显式失败，不伪造报价。
  function getRelayExecDomain() {
    const domain = getRelayDomain();
    if (domain && typeof domain.classifyLegacyRelayRoute === 'function') return domain;
    warnRelayDomainFallback('relayExec');
    return null;
  }

  let _solverRelay403Until = 0;

  async function _execQuoteCrossChainWithDexRelay(params = {}) {
    const { fromToken, toToken, signal = null } = params;
    if (!fromToken || !toToken) return quoteCrossChainWithDexRelayLegacy(params);
    const fromBc = String(fromToken.blockchain || '').toLowerCase();
    const toBc = String(toToken.blockchain || '').toLowerCase();
    if (fromBc === 'near' && toBc === 'near') return quoteCrossChainWithDexRelayLegacy(params);
    if (fromBc === 'arc' || toBc === 'arc') return quoteCrossChainWithDexRelayLegacy(params);

    const domain = getRelayDomain();
    if (!domain) {
      warnRelayDomainFallback('selectRelayQuote');
      return quoteCrossChainWithDexRelayLegacy(params);
    }
    const context = domain.analyzeRelayQuoteContext({
      fromToken,
      toToken,
      availNearBalance: params.availNearBalance,
      requireThirdPartyRecipient: Boolean(params.requireThirdPartyRecipient),
      hasConfidentialCreds: Boolean(params.nearPrivateSeedHex && params.nearPublicKey && (params.nearImplicitAddress || params.nearAddress)),
      resolveAssetId: (token, hint) => resolveOneClickAssetId(token, hint),
      isPrlAssetId,
      solNativeMint: SOL_NATIVE_WSOL
    });
    if (!context) return quoteCrossChainWithDexRelayLegacy(params);

    // Fast path：1Click 直连对（如 NEAR -> SOL/ETH/USDC）单请求 ~1s 完成；失败才回落 Smart Hub。
    if (context.fastDirectPair) {
      const legacyDirect = await quoteCrossChainWithDexRelayLegacy(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'legacy failed' }));
      if ((signal && signal.aborted) || (legacyDirect && legacyDirect.ok && /^\d+$/.test(String(legacyDirect.amountOut || '')) && BigInt(legacyDirect.amountOut) > 0n)) {
        return legacyDirect;
      }
      const smartFallback = await quoteSmartHubRoute(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'smart route failed' }));
      return (smartFallback && smartFallback.ok) ? smartFallback : legacyDirect;
    }

    const smartPromise = quoteSmartHubRoute(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'smart route failed' }));
    const legacyPromise = quoteCrossChainWithDexRelayLegacy(params).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'legacy failed' }));
    const confPromise = context.tryConfidential
      ? Promise.race([
          quoteNearcomConfidentialSwap({ ...params, dry: true }).catch((e) => ({ ok: false, error: e && e.message ? e.message : 'confidential quote failed' })),
          new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'confidential quote timeout' }), 3500))
        ])
      : Promise.resolve({ ok: false, error: 'skipped' });

    // legacy 一旦成功，多段 Smart Hub 最多再等 2s，避免拖住整页报价。
    const cappedSmartPromise = new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(val);
      };
      smartPromise.then(finish);
      legacyPromise.then((leg) => {
        const legOk = leg && leg.ok && /^\d+$/.test(String(leg.amountOut || '')) && BigInt(leg.amountOut) > 0n;
        if (legOk && !settled) {
          timer = setTimeout(() => finish({ ok: false, error: 'smart route timeout' }), 2000);
        }
      });
    });

    const [smart, legacy, conf] = await Promise.all([cappedSmartPromise, legacyPromise, confPromise]);
    const selected = domain.selectRelayQuote({
      smart,
      legacy,
      conf,
      prlInvolved: context.prlInvolved,
      lowNearGas: context.lowNearGas,
      requireThirdPartyRecipient: Boolean(params.requireThirdPartyRecipient)
    });
    if (selected && selected.quote) return selected.quote;
    return { ok: false, error: t('暂无跨链报价', 'No cross-chain quote available') };
  }

  async function quoteCrossChainWithDexRelayLegacy({
    fromToken,
    toToken,
    amountRaw,
    slippageBps = 100,
    recipient,
    refundTo,
    nearAccountId,
    solAddress,
    evmAddress,
    requireThirdPartyRecipient = false,
    signal = null
  } = {}) {
    if (!fromToken || !toToken) {
      return { ok: false, error: t('缺少代币参数', 'Missing fromToken or toToken') };
    }
    const fromBc = String(fromToken.blockchain || '').toLowerCase();
    const toBc = String(toToken.blockchain || '').toLowerCase();
    const amtStr = String(amountRaw || '0').trim();
    const contracts = getContractsHelper();

    if (fromBc === 'near' && toBc === 'near') {
      return quoteBestNearPairSwap({ fromToken, toToken, amountRaw: amtStr, slippageBps, recipient, nearAccountId, requireThirdPartyRecipient, signal });
    }

    const originIsPrl = isPrlAssetId(fromToken.assetId);
    const destIsPrl = isPrlAssetId(toToken.assetId);
    const resolvedOriginAsset = resolveOneClickAssetId(fromToken, fromBc);
    const resolvedDestAsset = resolveOneClickAssetId(toToken, toBc);
    const exec = getRelayExecDomain();
    if (!exec) {
      return { ok: false, error: t('跨链路由模块不可用，请更新应用后重试', 'Cross-chain route module unavailable; please update the app') };
    }
    const route = exec.classifyLegacyRelayRoute({
      fromToken,
      toToken,
      resolvedOriginAsset,
      resolvedDestAsset,
      originIsPrl,
      destIsPrl,
      solNativeMint: SOL_NATIVE_WSOL,
      evmNativeSentinel: EVM_NATIVE_SENTINEL,
      evmChainKeys: ['eth', 'base', 'arb', 'bsc', 'hood']
    });
    if (!route) return { ok: false, error: t('缺少代币参数', 'Missing fromToken or toToken') };
    const isOriginSolDex = route.originSolDex;
    const isTargetEvmToken = route.targetEvmToken;

    // 1. PRL pairs with 1Click-reachable tokens (not DEX-only target tokens or Arc)
    if (route.branch === 'PRL_PAIR') {
      const prlRes = await quoteIntentSwapOrWithdraw({
        originAsset: resolvedOriginAsset,
        destinationAsset: resolvedDestAsset,
        amountRaw: amtStr,
        slippageBps,
        recipient,
        refundTo,
        nearAccountId,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: true,
        signal
      });
      if (prlRes && prlRes.ok && prlRes.compositeType && !prlRes.routeLabel) {
        if (prlRes.bridgeQuote && prlRes.compositeType === 'PRL_TO_NEAR_REF') {
          prlRes.routeLabel = prlRes.refQuote && prlRes.refQuote.isDcl
            ? '1Click (Pearl➔NEAR) + Rhea DCL'
            : '1Click (Pearl➔NEAR) + Ref Finance';
        } else {
          prlRes.routeLabel = prlRes.compositeType === 'PRL_TO_EXTERNAL' || prlRes.compositeType === 'EXTERNAL_TO_PRL'
            ? 'Ref Finance (#9010) + 1Click'
            : 'Ref Finance (v2.ref-finance.near)';
        }
      }
      return prlRes;
    }

    // Helper: Stage 1 bridge quote from `fromToken` to an intermediate L1 native/hub asset (e.g. SOL, ETH, or Base USDC)
    const quoteBridgeToIntermediate = async (interAssetId, interRecipient) => {
      if (originIsPrl) {
        return quoteCompositePrlSwap({
          originAsset: resolvedOriginAsset,
          destinationAsset: interAssetId,
          amountRaw: amtStr,
          slippageBps,
          recipient: interRecipient,
          refundTo,
          nearAccountId,
          signal
        });
      }
      if (isOriginSolDex && contracts && typeof contracts.quoteSolanaJupiterSwap === 'function') {
        const solS1 = await contracts.quoteSolanaJupiterSwap({
          inputMint: fromToken.contractAddress,
          outputMint: SOL_NATIVE_WSOL,
          amountRaw: amtStr,
          slippageBps,
          signal
        });
        return quoteIntentSwapOrWithdraw({
          originAsset: SOL_1CLICK_ASSET_ID,
          destinationAsset: interAssetId,
          amountRaw: solS1.outAmount,
          slippageBps,
          recipient: interRecipient,
          refundTo: solAddress || refundTo,
          nearAccountId,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          dry: true,
          signal
        });
      }
      if (resolvedOriginAsset.toLowerCase() === interAssetId.toLowerCase()) {
        return { ok: true, amountOut: amtStr, amountInUsd: null, serviceFeeBps: 0 };
      }
      return quoteIntentSwapOrWithdraw({
        originAsset: resolvedOriginAsset,
        destinationAsset: interAssetId,
        amountRaw: amtStr,
        slippageBps,
        recipient: interRecipient,
        refundTo,
        nearAccountId,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: true,
        signal
      });
    };

    // Case D: Any Chain -> Arc Mainnet (5042)
    if (route.branch === 'TO_ARC') {
      const evmUser = /^0x[0-9a-fA-F]{40}$/.test(String(evmAddress || ''))
        ? evmAddress
        : (/^0x[0-9a-fA-F]{40}$/.test(String(recipient || '')) ? recipient : '');
      if (!evmUser) {
        return { ok: false, error: t('请先初始化或提供有效的 EVM 钱包地址', 'Valid EVM address required for Arc bridge quote') };
      }
      const arcRecip = /^0x[0-9a-fA-F]{40}$/.test(String(recipient || '')) ? recipient : evmUser;
      const rawDestAddr = String(toToken.contractAddress || ARC_USDC_CONTRACT).trim();
      const arcDestContract = rawDestAddr.toLowerCase() === EVM_NATIVE_SENTINEL ? ARC_USDC_CONTRACT : rawDestAddr;
      const destIsArcUsdc = arcDestContract.toLowerCase() === ARC_USDC_CONTRACT;
      const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : (destIsArcUsdc ? 6 : 18);

      const pickBestEvmBridge = async (origChainId, origCurrency, bridgeAmt) => {
        const [rQ, lQ] = await Promise.all([
          quoteRelayBridge({
            user: evmUser,
            recipient: destIsArcUsdc ? arcRecip : evmUser,
            originChainId: origChainId,
            destinationChainId: 5042,
            originCurrency: origCurrency,
            destinationCurrency: ARC_USDC_CONTRACT,
            amount: bridgeAmt,
            signal
          }),
          quoteLifiBridge({
            fromChain: origChainId,
            toChain: 5042,
            fromToken: origCurrency,
            toToken: ARC_USDC_CONTRACT,
            fromAmount: bridgeAmt,
            fromAddress: evmUser,
            toAddress: destIsArcUsdc ? arcRecip : evmUser,
            slippageBps,
            signal
          })
        ]);
        const pickedBridge = exec.pickBestBridgeQuote([rQ, lQ]);
        if (!pickedBridge.quote) return rQ && rQ.error ? rQ : lQ;
        return { ...pickedBridge.quote, comparedBridgeCount: pickedBridge.comparedCount };
      };

      const directOriginChainId = ARC_BRIDGE_EVM_CHAINS[fromBc];
      let stage1 = null;
      let bridge = null;
      if (directOriginChainId && directOriginChainId !== 5042) {
        const origCurrency = fromToken.contractAddress || EVM_NATIVE_SENTINEL;
        bridge = await pickBestEvmBridge(directOriginChainId, origCurrency, amtStr);
      } else {
        stage1 = await quoteBridgeToIntermediate(BASE_USDC_1CLICK_ID, evmUser);
        if (!stage1 || !stage1.ok || !stage1.amountOut || BigInt(stage1.amountOut) <= 0n) {
          return stage1 || { ok: false, error: t('跨链至 Base USDC 询价失败', 'Stage 1 Base USDC quote failed') };
        }
        bridge = await pickBestEvmBridge(8453, BASE_USDC_EVM, stage1.amountOut);
      }

      if (!bridge || !bridge.ok) {
        return bridge || { ok: false, error: t('Relay/LI.FI 至 Arc 跨链询价失败', 'Bridge quote to Arc Mainnet failed') };
      }

      const arcUsdcOut = bridge.amountOut;
      let dexQuote = null;
      if (!destIsArcUsdc && contracts && typeof contracts.quoteEvmDexSwap === 'function') {
        dexQuote = await contracts.quoteEvmDexSwap({
          chainKey: 'arc',
          srcToken: ARC_USDC_CONTRACT,
          destToken: arcDestContract,
          amountRaw: arcUsdcOut,
          srcDecimals: 6,
          destDecimals: toDec,
          slippageBps,
          feeBps: 0,
          fromAddress: evmUser,
          signal
        });
        if (!dexQuote || !dexQuote.ok || !dexQuote.amountOut) {
          return dexQuote || { ok: false, error: t('Arc 链内 DEX 兑换询价失败', 'Arc DEX swap quote failed') };
        }
      }

      return exec.buildRelayToArcQuote({
        fromChain: fromBc,
        stage1,
        bridge,
        dexQuote,
        toDecimals: toDec,
        directOrigin: Boolean(directOriginChainId),
        baseUsdcAssetId: BASE_USDC_1CLICK_ID,
        arcUsdcContract: ARC_USDC_CONTRACT,
        formatAmount: fromBaseUnits
      });
    }

    // Case E: Arc Mainnet (5042) -> Any Chain
    if (route.branch === 'FROM_ARC') {
      const evmUser = /^0x[0-9a-fA-F]{40}$/.test(String(evmAddress || ''))
        ? evmAddress
        : (/^0x[0-9a-fA-F]{40}$/.test(String(refundTo || '')) ? refundTo : '');
      if (!evmUser) {
        return { ok: false, error: t('请先初始化或提供有效的 EVM 钱包地址', 'Valid EVM address required for Arc bridge quote') };
      }
      const rawSrcAddr = String(fromToken.contractAddress || ARC_USDC_CONTRACT).trim();
      const arcSrcContract = rawSrcAddr.toLowerCase() === EVM_NATIVE_SENTINEL ? ARC_USDC_CONTRACT : rawSrcAddr;
      const srcIsArcUsdc = arcSrcContract.toLowerCase() === ARC_USDC_CONTRACT;

      let arcUsdcAmt = srcIsArcUsdc && Number(fromToken.decimals) === 18
        ? (BigInt(amtStr) / 1000000000000n).toString()
        : amtStr;
      let stage1Dex = null;
      if (!srcIsArcUsdc && contracts && typeof contracts.quoteEvmDexSwap === 'function') {
        stage1Dex = await contracts.quoteEvmDexSwap({
          chainKey: 'arc',
          srcToken: arcSrcContract,
          destToken: ARC_USDC_CONTRACT,
          amountRaw: amtStr,
          srcDecimals: typeof fromToken.decimals === 'number' ? fromToken.decimals : 18,
          destDecimals: 6,
          slippageBps,
          feeBps: 0,
          fromAddress: evmUser,
          signal
        });
        if (!stage1Dex || !stage1Dex.ok || !stage1Dex.amountOut) {
          return stage1Dex || { ok: false, error: t('Arc 链内换出 USDC 失败', 'Arc DEX stage 1 quote failed') };
        }
        arcUsdcAmt = stage1Dex.amountOut;
      }

      const [rOut, lOut] = await Promise.all([
        quoteRelayBridge({
          user: evmUser,
          recipient: toBc === 'base' && /^0x[0-9a-fA-F]{40}$/.test(String(recipient || '')) ? recipient : evmUser,
          originChainId: 5042,
          destinationChainId: 8453,
          originCurrency: ARC_USDC_CONTRACT,
          destinationCurrency: BASE_USDC_EVM,
          amount: arcUsdcAmt,
          signal
        }),
        quoteLifiBridge({
          fromChain: 5042,
          toChain: 8453,
          fromToken: ARC_USDC_CONTRACT,
          toToken: BASE_USDC_EVM,
          fromAmount: arcUsdcAmt,
          fromAddress: evmUser,
          toAddress: toBc === 'base' && /^0x[0-9a-fA-F]{40}$/.test(String(recipient || '')) ? recipient : evmUser,
          slippageBps,
          signal
        })
      ]);
      const pickedBridge = exec.pickBestBridgeQuote([rOut, lOut]);
      if (!pickedBridge.quote) {
        return rOut && rOut.error ? rOut : lOut;
      }
      const bestBridge = pickedBridge.quote;

      const destIsBaseUsdc = toBc === 'base' && String(toToken.contractAddress || '').toLowerCase() === BASE_USDC_EVM.toLowerCase();
      if (destIsBaseUsdc) {
        return exec.buildRelayFromArcQuote({
          stage1Dex,
          bridge: bestBridge,
          destIsBaseUsdc: true,
          arcUsdcRaw: arcUsdcAmt,
          comparedBridgeCount: pickedBridge.comparedCount,
          formatAmount: fromBaseUnits
        });
      }

      const stage3 = destIsPrl
        ? await quoteCompositePrlSwap({
            originAsset: BASE_USDC_1CLICK_ID,
            destinationAsset: resolvedDestAsset,
            amountRaw: bestBridge.amountOut,
            slippageBps,
            recipient,
            refundTo: evmUser,
            nearAccountId,
            signal
          })
        : await quoteIntentSwapOrWithdraw({
            originAsset: BASE_USDC_1CLICK_ID,
            destinationAsset: resolvedDestAsset,
            amountRaw: bestBridge.amountOut,
            slippageBps,
            recipient,
            refundTo: evmUser,
            nearAccountId,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            dry: true,
            signal
          });
      if (!stage3 || !stage3.ok) {
        return stage3 || { ok: false, error: t('Base USDC 转目标链询价失败', 'Stage 3 cross-chain quote failed') };
      }
      const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : resolveTokenDecimals(resolvedDestAsset);
      return exec.buildRelayFromArcQuote({
        stage1Dex,
        bridge: bestBridge,
        stage3,
        arcUsdcRaw: arcUsdcAmt,
        toDecimals: toDec,
        comparedBridgeCount: pickedBridge.comparedCount,
        formatAmount: fromBaseUnits
      });
    }

    // 2. Target is Solana Token (e.g. 100 NEAR -> NVDAx, TSLAx, JUP, BONK): compare Direct 1Click vs Cross-Chain -> SOL -> Jupiter+Raydium
    if (route.branch === 'TO_SOL' && contracts && typeof contracts.quoteSolanaJupiterSwap === 'function') {
      const canTryDirect = /^(nep141:|1cs_v1:)/i.test(resolvedDestAsset);
      const solRecip = solAddress || recipient;
      const directPromise = canTryDirect
        ? quoteIntentSwapOrWithdraw({
            originAsset: resolvedOriginAsset,
            destinationAsset: resolvedDestAsset,
            amountRaw: amtStr,
            slippageBps,
            recipient: solRecip,
            refundTo,
            nearAccountId,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            dry: true,
            signal
          }).catch(() => null)
        : Promise.resolve(null);

      const relayPromise = (async () => {
        if (!toToken.contractAddress || toToken.contractAddress === SOL_NATIVE_WSOL) return null;
        const stage1 = await quoteBridgeToIntermediate(SOL_1CLICK_ASSET_ID, solRecip);
        if (!stage1 || !stage1.ok || !stage1.amountOut || BigInt(stage1.amountOut) <= 0n) return stage1;
        const stage2 = await contracts.quoteSolanaJupiterSwap({
          inputMint: SOL_NATIVE_WSOL,
          outputMint: toToken.contractAddress,
          amountRaw: stage1.amountOut,
          slippageBps,
          signal
        });
        const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : 6;
        return exec.buildRelayToSolQuote({
          stage1,
          stage2,
          solAssetId: SOL_1CLICK_ASSET_ID,
          toDecimals: toDec,
          formatAmount: fromBaseUnits
        });
      })().catch((err) => ({ ok: false, error: err && err.message ? err.message : 'SOL DEX relay failed' }));

      const [dirRes, relRes] = await Promise.allSettled([directPromise, relayPromise]);
      const dirVal = dirRes.status === 'fulfilled' ? dirRes.value : null;
      const relVal = relRes.status === 'fulfilled' ? relRes.value : null;
      const directPayload = dirVal && dirVal.ok && dirVal.amountOut && BigInt(dirVal.amountOut) > 0n
        ? { ...dirVal, routeLabel: dirVal.routeLabel || '1Click Solver' }
        : null;
      const picked = exec.pickBestBridgeQuote([directPayload, relVal]);
      if (picked.quote) return picked.quote;
      return relVal || dirVal || { ok: false, error: t('暂无跨链至 Solana DEX 报价', 'No Solana DEX relay quote available') };
    }

    // 3. Origin is Solana DEX Token (e.g. NVDAx / TSLAx / JUP -> NEAR / ETH / PRL / QTC)
    if (route.branch === 'FROM_SOL' && contracts && typeof contracts.quoteSolanaJupiterSwap === 'function') {
      try {
        const stage1 = await contracts.quoteSolanaJupiterSwap({
          inputMint: fromToken.contractAddress,
          outputMint: SOL_NATIVE_WSOL,
          amountRaw: amtStr,
          slippageBps,
          signal
        });
        const solRefund = solAddress || refundTo;
        const stage2 = await quoteIntentSwapOrWithdraw({
          originAsset: SOL_1CLICK_ASSET_ID,
          destinationAsset: resolvedDestAsset,
          amountRaw: stage1.outAmount,
          slippageBps,
          recipient,
          refundTo: solRefund,
          nearAccountId,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          dry: true,
          signal
        });
        if (!stage2 || !stage2.ok) return stage2 || { ok: false, error: t('第二阶段跨链询价失败', 'Stage 2 cross-chain quote failed') };
        return exec.buildRelayFromSolQuote({
          stage1,
          stage2,
          solAssetId: SOL_1CLICK_ASSET_ID
        });
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : t('Solana DEX 跨链询价失败', 'SOL DEX cross-chain quote failed') };
      }
    }

    // 4. Direct 1Click (1-request fast path) -> Automatic EVM DEX Relay fallback (e.g. NEAR -> PONS on Robinhood)
    const canTryDirectCross = route.originDirect && route.destDirect;
    const evmInterAsset = EVM_NATIVE_1CLICK_MAP[toBc];
    const canTryEvmRelay = Boolean(isTargetEvmToken && evmInterAsset && contracts && typeof contracts.quoteEvmDexSwap === 'function');

    const runEvmRelay = async () => {
      const targetEvmRecip = evmAddress || recipient;
      const stage1 = await quoteBridgeToIntermediate(evmInterAsset, targetEvmRecip);
      if (!stage1 || !stage1.ok || !stage1.amountOut || BigInt(stage1.amountOut) <= 0n) {
        return stage1 || { ok: false, error: 'Stage 1 EVM bridge failed' };
      }
      const stage2 = await contracts.quoteEvmDexSwap({
        chainKey: toBc,
        srcToken: EVM_NATIVE_SENTINEL,
        destToken: toToken.contractAddress,
        amountRaw: stage1.amountOut,
        srcDecimals: 18,
        destDecimals: typeof toToken.decimals === 'number' ? toToken.decimals : 18,
        slippageBps,
        fromAddress: /^0x[0-9a-fA-F]{40}$/.test(String(targetEvmRecip || '')) ? targetEvmRecip : undefined,
        signal
      });
      if (!stage2 || !stage2.ok || !stage2.amountOut) {
        return stage2 || { ok: false, error: 'Stage 2 EVM DEX quote failed' };
      }
      return exec.buildRelayToEvmDexQuote({
        toChain: toBc,
        intermediateAssetId: evmInterAsset,
        stage1,
        stage2
      });
    };

    let dirVal = null;
    if (canTryDirectCross) {
      dirVal = await quoteIntentSwapOrWithdraw({
        originAsset: resolvedOriginAsset,
        destinationAsset: resolvedDestAsset,
        amountRaw: amtStr,
        slippageBps,
        recipient,
        refundTo,
        nearAccountId,
        depositType: 'ORIGIN_CHAIN',
        recipientType: 'DESTINATION_CHAIN',
        dry: true,
        signal
      }).catch((err) => ({ ok: false, error: err && err.message ? err.message : 'Direct 1Click quote failed' }));
      if (dirVal && dirVal.ok && dirVal.amountOut && BigInt(dirVal.amountOut) > 0n) {
        return { ...dirVal, routeLabel: dirVal.routeLabel || '1Click Cross-Chain' };
      }
    }

    if (canTryEvmRelay) {
      const relVal = await runEvmRelay().catch((err) => ({ ok: false, error: err && err.message ? err.message : 'EVM DEX relay failed' }));
      if (relVal && relVal.ok && relVal.amountOut && BigInt(relVal.amountOut) > 0n) {
        return relVal;
      }
      return dirVal || relVal;
    }

    return dirVal || { ok: false, error: t('暂无跨链报价', 'No cross-chain quote available') };
  }

  /**
   * 签名 intents.near NEP-413 载荷并发布：签名/广播端口在本层注入，发布决策（冷却回落）在 Domain。
   */
  async function signAndPublishNep413Intent(params = {}) {
    const {
      nearAccountId,
      nearPrivateSeedHex,
      nearPublicKey,
      nearPrivateKey,
      intentActions,
      deadlineIso,
      quoteHashes = [],
      executionMode = nearPrivateKey ? 'onchain' : 'relay',
      fallbackOnChain = Boolean(nearPrivateKey)
    } = params;

    if (!nearAccountId || !nearPrivateSeedHex || !nearPublicKey) {
      throw new Error(t('缺少 NEAR 账户或签名私钥', 'Missing NEAR account credentials for NEP-413 signing'));
    }
    if (!Array.isArray(intentActions) || intentActions.length === 0) {
      throw new Error(t('缺少 intents 操作列表', 'intentActions must be a non-empty array'));
    }

    const cryptoEngine = getCryptoEngine();
    if (!cryptoEngine || typeof cryptoEngine.signNep413IntentMessageAsync !== 'function') {
      throw new Error(t('NEP-413 签名引擎不可用', 'NearCACrypto.signNep413IntentMessageAsync unavailable'));
    }

    const domain = getRelayDomain();
    if (!domain) warnRelayDomainFallback('publishIntentWithFallback');
    const message = domain
      ? domain.buildIntentMessage({ nearAccountId, intentActions, deadlineIso, now: Date.now() })
      : JSON.stringify({
        signer_id: nearAccountId,
        deadline: deadlineIso || new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        intents: intentActions
      });

    const signed = await cryptoEngine.signNep413IntentMessageAsync({
      message,
      recipient: INTENTS_CONTRACT_ID,
      nearPrivateSeedHex,
      nearPublicKey
    });

    const signedData = domain
      ? domain.buildNep413SignedData({
        message,
        signed,
        publicKey: nearPublicKey,
        recipient: INTENTS_CONTRACT_ID,
        toBase64: bytesToBase64
      })
      : {
        payload: {
          message,
          nonce: signed.nonceBase64 || (typeof signed.nonce === 'string' ? signed.nonce : (signed.nonce ? bytesToBase64(signed.nonce) : '')),
          recipient: INTENTS_CONTRACT_ID
        },
        standard: 'nep413',
        signature: typeof signed.signature === 'string' && signed.signature.startsWith('ed25519:')
          ? signed.signature
          : `ed25519:${signed.signature}`,
        public_key: nearPublicKey
      };

    const executeOnChain = async () => {
      const contracts = getContractsEngine();
      if (!contracts || typeof contracts.signAndSendNearFunctionCall !== 'function') {
        throw new Error(t('链上合约引擎不可用', 'NearCAContracts.signAndSendNearFunctionCall unavailable'));
      }
      if (!nearPrivateKey) {
        throw new Error(t('链上执行需要 nearPrivateKey', 'nearPrivateKey required for on-chain execute_intents'));
      }
      const txHash = await contracts.signAndSendNearFunctionCall({
        accountId: nearAccountId,
        publicKeyStr: nearPublicKey,
        privateKeyStr: nearPrivateKey,
        receiverId: INTENTS_CONTRACT_ID,
        methodName: 'execute_intents',
        argsJson: JSON.stringify({ signed: [signedData] }),
        gas: '100000000000000',
        depositYocto: '0'
      });
      return { status: 'ONCHAIN_EXECUTED', txHash };
    };

    const publishIntent = ({ signedData: payload, quoteHashes: hashes }) => fetchJsonWithTimeout(
      SOLVER_RELAY_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: `publish_intent_${Date.now()}`,
          method: 'publish_intent',
          params: [{ signed_data: payload, quote_hashes: hashes }]
        })
      },
      12000
    );

    if (domain && typeof domain.publishIntentWithFallback === 'function') {
      const outcome = await domain.publishIntentWithFallback({
        signedData,
        quoteHashes,
        executionMode,
        hasPrivateKey: Boolean(nearPrivateKey),
        fallbackOnChain,
        cooldownUntil: _solverRelay403Until,
        now: () => Date.now(),
        ports: { publishIntent, executeOnChain }
      });
      _solverRelay403Until = Number(outcome.cooldownUntil) || 0;
      if (!outcome.ok) throw new Error(outcome.error || 'Solver relay failed');
      return { signedPayload: signed, relayResult: outcome.relayResult };
    }

    // 缺 Domain 桥：显式告警后走旧的最小发布路径（无冷却判断，失败如实抛出，不假成功）。
    if (executionMode === 'onchain') {
      return { signedPayload: signed, relayResult: await executeOnChain() };
    }
    const resp = await publishIntent({
      signedData,
      quoteHashes: Array.isArray(quoteHashes) ? quoteHashes : []
    });
    if (resp.status === 403) _solverRelay403Until = Date.now() + 10 * 60 * 1000;
    if (!resp.ok || !resp.data) throw new Error(`HTTP ${resp.status}: ${resp.statusText || 'Solver relay failed'}`);
    if (resp.data.error) throw new Error(resp.data.error.message || JSON.stringify(resp.data.error));
    return { signedPayload: signed, relayResult: resp.data.result !== undefined ? resp.data.result : resp.data };
  }

  /**
   * 按充值地址轮询 1Click 订单状态（HTTP 在 Infra，终态/轮询策略在 Domain）。
   */
  async function fetchSwapOrderStatus(depositAddress) {
    const addr = String(depositAddress || '').trim();
    const service = getOneClickService();
    if (!service) {
      warnOneClickInfraFallback();
      return { ok: false, status: null, depositAddress: addr, data: null, error: t('状态查询服务不可用', 'Status service unavailable') };
    }
    const result = await service.fetchStatus(addr);
    if (!result.ok) {
      if (result.errorCode === 'ONECLICK_MISSING_PARAM') {
        return { ...result, error: t('缺少充值地址', 'Missing depositAddress') };
      }
      return result;
    }
    const domain = getRelayDomain();
    const poll = domain
      ? domain.decideRelayOrderPoll({ status: result.status, elapsedMs: 0 })
      : { status: result.status, terminal: false, shouldPoll: true, nextDelayMs: 3000, reason: 'legacy' };
    return { ...result, status: poll.status, poll };
  }

  /**
   * 提交外部链充值 txHash 加速 1Click 履约（同地址+同哈希在窗口内只提交一次）。
   */
  async function submitExternalDepositTxHash({ depositAddress, txHash, nearSenderAccount } = {}) {
    const depAddr = String(depositAddress || '').trim();
    const hash = String(txHash || '').trim();
    if (!depAddr || !hash) {
      return { ok: false, data: null, error: t('缺少充值地址或交易哈希', 'Missing depositAddress or txHash') };
    }

    const domain = getRelayDomain();
    let dedupeKey = '';
    if (domain && typeof domain.createRelayDeduper === 'function' && typeof domain.buildRelayIdempotencyKey === 'function') {
      if (!_relayDeduper) _relayDeduper = domain.createRelayDeduper();
      dedupeKey = domain.buildRelayIdempotencyKey({ depositAddress: depAddr, txHash: hash, stage: 'DEPOSIT_SUBMIT' });
      if (dedupeKey && !_relayDeduper.shouldProcess(dedupeKey)) {
        return { ok: true, data: null, error: null, deduped: true };
      }
    }

    const service = getOneClickService();
    if (!service) {
      warnOneClickInfraFallback();
      return { ok: false, data: null, error: t('充值凭证提交服务不可用', 'Deposit submit service unavailable') };
    }
    const result = await service.submitDeposit({ depositAddress: depAddr, txHash: hash, nearSenderAccount });
    if (result.ok && dedupeKey && _relayDeduper) _relayDeduper.remember(dedupeKey);
    if (!result.ok && result.errorCode === 'ONECLICK_MISSING_PARAM') {
      return { ...result, error: t('缺少充值地址或交易哈希', 'Missing depositAddress or txHash') };
    }
    return result;
  }
