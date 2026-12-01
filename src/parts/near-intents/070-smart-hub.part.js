  /**
   * Super-Aggregator: automatically quotes ANY Token <-> ANY Token across:
   * 1) NEAR multi-pool (Ref V2 AMM vs Rhea CLMM dclv2 vs 1Click)
   * 2) Direct 1Click cross-chain bridge
   * 3) 2-Stage Cross-Chain Bridge (1Click / Ref #9010) + Target Chain DEX (Jupiter/Raydium or EVM Kyber/Para/OpenOcean)
   * 4) Arc Mainnet (5042) Cross-Chain Relay (1Click <-> Base USDC <-> Relay/Li.Fi <-> KyberSwap Arc)
   */
  // ==================== Smart Hub Router (any chain -> any chain via NEAR liquidity hub) ====================
  // 薄 delegate：入口/出口剪枝、组合上限、DEX-only 腿判定、收款人解析、候选排序（0.3% 容差）、
  // 阶段明细与服务费 → src/domain/swap/smart-hub.mjs。
  // 本片只保留网络编排（1Click / Ref / Jupiter / EVM 聚合器报价）、取消信号与文案。
  // Stages: [1Click bridge-in -> NEAR hub] -> [Ref v2 multi-hop / Rhea CLMM on NEAR] -> [1Click bridge-out -> destination chain]
  let _smartHubDomainCache;
  const _smartHubDomainWarned = {};
  const SMART_HUB_EVM_CHAINS = ['eth', 'base', 'arb', 'op', 'pol', 'avax', 'bsc', 'hood'];

  function getSmartHubDomain() {
    if (_smartHubDomainCache !== undefined) return _smartHubDomainCache;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && typeof fw.rankHubCandidates === 'function') return (_smartHubDomainCache = fw);
    const mod = safeRequire('./domain/swap/smart-hub.mjs');
    return (_smartHubDomainCache = mod && typeof mod.rankHubCandidates === 'function' ? mod : null);
  }

  function requireSmartHubDomain(feature) {
    const mod = getSmartHubDomain();
    if (mod) return mod;
    if (!_smartHubDomainWarned[feature]) {
      _smartHubDomainWarned[feature] = true;
      console.warn(`[smart-hub] Domain ${feature} unavailable; smart hub route fails explicitly`);
    }
    throw new Error(t('智能路由模块不可用', 'Smart hub module unavailable'));
  }

  function chainLabel(bc) {
    const b = String(bc || '').toLowerCase();
    return b === 'prl' ? 'Pearl' : b.toUpperCase();
  }

  async function quoteSmartHubRoute({
    fromToken,
    toToken,
    amountRaw,
    slippageBps = 100,
    recipient,
    refundTo,
    nearAccountId,
    evmAddress = '',
    solAddress = '',
    signal = null
  } = {}) {
    try {
      const domain = requireSmartHubDomain('quoteSmartHubRoute');
      const contracts = getContractsHelper();
      const nearAcct = String(nearAccountId || '').trim();
      if (!fromToken || !toToken || !nearAcct || !contracts || typeof contracts.quoteNearRefFinanceSwap !== 'function') {
        return { ok: false, error: t('智能路由参数不完整', 'Smart route parameters incomplete') };
      }
      const fromBc = String(fromToken.blockchain || '').toLowerCase();
      const toBc = String(toToken.blockchain || '').toLowerCase();
      const amtStr = String(amountRaw || '0').trim();
      if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) return { ok: false, error: t('兑换数量无效', 'Invalid amount') };

      const hubCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const hubSignal = (hubCtrl && signal && typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function')
        ? AbortSignal.any([signal, hubCtrl.signal])
        : (hubCtrl ? hubCtrl.signal : signal);
      let onExtAbort = null;
      if (hubCtrl && signal && (!hubSignal || hubSignal === hubCtrl.signal)) {
        if (signal.aborted) hubCtrl.abort();
        else {
          onExtAbort = () => hubCtrl.abort();
          signal.addEventListener('abort', onExtAbort, { once: true });
        }
      }
      try {

      const fromAsset = resolveOneClickAssetId(fromToken, fromBc);
      const toAsset = resolveOneClickAssetId(toToken, toBc);
      const toDec = typeof toToken.decimals === 'number' ? toToken.decimals : resolveTokenDecimals(toAsset);
      const fromDec = typeof fromToken.decimals === 'number' ? fromToken.decimals : resolveTokenDecimals(fromAsset);
      const toNearContract = toBc === 'near' ? (toToken.contractAddress || extractNearTokenContract(toToken.assetId) || 'wrap.near') : null;
      const fromNearContract = fromBc === 'near' ? (fromToken.contractAddress || extractNearTokenContract(fromToken.assetId) || 'wrap.near') : null;
      if (fromBc === 'near' && toBc === 'near') return { ok: false, error: 'same-chain' };
      const okAmt = (q) => q && q.ok && /^\d+$/.test(String(q.amountOut || '')) && BigInt(q.amountOut) > 0n;

      const legs = domain.classifyHubLegs(
        { fromBc, toBc, fromToken, toToken, fromAsset, toAsset },
        { solNativeMint: SOL_NATIVE_WSOL, evmNativeSentinel: EVM_NATIVE_SENTINEL, evmChains: SMART_HUB_EVM_CHAINS }
      );
      const bridgeOutDestAsset = domain.resolveHubBridgeOutDestination({
        targetIsSolDex: legs.targetIsSolDex,
        targetIsEvmDex: legs.targetIsEvmDex,
        toBc,
        toAsset,
        solAssetId: SOL_1CLICK_ASSET_ID,
        evmNativeMap: EVM_NATIVE_1CLICK_MAP
      });
      const bridgeOutRecipient = domain.resolveHubBridgeOutRecipient({
        targetIsSolDex: legs.targetIsSolDex,
        targetIsEvmDex: legs.targetIsEvmDex,
        solAddress,
        evmAddress,
        recipient
      });

      // Optional Stage 0: Origin Chain DEX -> Origin Chain Native (when origin token is DEX-only)
      let stage0Dex = null;
      let bridgeInOriginAsset = fromAsset;
      let bridgeInAmountRaw = amtStr;
      let bridgeInRefundTo = refundTo || nearAcct;
      if (legs.originIsSolDex && typeof contracts.quoteSolanaJupiterSwap === 'function') {
        const jupS0 = await contracts.quoteSolanaJupiterSwap({
          inputMint: fromToken.contractAddress,
          outputMint: SOL_NATIVE_WSOL,
          amountRaw: amtStr,
          slippageBps,
          signal: hubSignal
        }).catch(() => null);
        if (!jupS0 || !jupS0.outAmount || BigInt(jupS0.outAmount) <= 0n) {
          return { ok: false, error: t('Solana 源链 DEX 询价失败', 'Origin Solana DEX quote failed') };
        }
        stage0Dex = { chain: 'sol', quote: jupS0, label: `${jupS0.bestSource || 'Jupiter'} (➔SOL)` };
        bridgeInOriginAsset = SOL_1CLICK_ASSET_ID;
        bridgeInAmountRaw = String(jupS0.outAmount);
      } else if (legs.originIsEvmDex && EVM_NATIVE_1CLICK_MAP[fromBc] && typeof contracts.quoteEvmDexSwap === 'function') {
        const validEvmFrom = domain.pickEvmAddress([evmAddress, refundTo, recipient]);
        const evmS0 = await contracts.quoteEvmDexSwap({
          chainKey: fromBc,
          srcToken: fromToken.contractAddress,
          destToken: EVM_NATIVE_SENTINEL,
          amountRaw: amtStr,
          srcDecimals: fromDec,
          destDecimals: 18,
          slippageBps,
          fromAddress: validEvmFrom || undefined,
          signal: hubSignal
        }).catch(() => null);
        if (!evmS0 || !evmS0.ok || !evmS0.amountOut || BigInt(evmS0.amountOut) <= 0n) {
          return { ok: false, error: t('EVM 源链 DEX 询价失败', 'Origin EVM DEX quote failed') };
        }
        stage0Dex = { chain: fromBc, quote: evmS0, label: `${evmS0.bestSource || evmS0.label} (➔${fromBc.toUpperCase()})` };
        bridgeInOriginAsset = EVM_NATIVE_1CLICK_MAP[fromBc];
        bridgeInAmountRaw = String(evmS0.amountOut);
      }

      // ---- Entry options (pruned: Pearl PRL only enters via PRL hub; non-PRL prioritizes USDC + wNEAR)
      const hasBridgeOut = toBc !== 'near';
      const entryFeeBps = domain.resolveHubEntryFeeBps({ hasBridgeOut });
      let entries = [];
      let bridgeInErr = '';
      if (fromBc === 'near') {
        entries.push(domain.createNearEntryOption({
          contract: fromNearContract,
          decimals: fromDec,
          symbol: fromToken.symbol,
          amountRaw: amtStr,
          hubAsset: fromAsset
        }));
      } else {
        const bridged = await Promise.all(domain.selectHubEntryPools(fromBc).map(async (h) => {
          if (String(bridgeInOriginAsset).toLowerCase() === h.asset.toLowerCase()) return null;
          const q = await quoteRawOneClick({
            originAsset: bridgeInOriginAsset,
            destinationAsset: h.asset,
            amountRaw: bridgeInAmountRaw,
            slippageBps,
            recipient: nearAcct,
            refundTo: bridgeInRefundTo,
            nearAccountId: nearAcct,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            appFeeBps: entryFeeBps,
            dry: true,
            signal: hubSignal
          }).catch((err) => ({ ok: false, error: err && err.message ? err.message : '' }));
          if (!okAmt(q) && q && q.error && !bridgeInErr) bridgeInErr = q.error;
          return domain.createBridgedEntryOption({ pool: h, quote: q });
        }));
        entries = bridged.filter(Boolean);
      }
      if (entries.length === 0) {
        return { ok: false, error: bridgeInErr || t('该来源资产暂无法跨入 NEAR 流动性', 'Origin asset cannot be bridged into NEAR liquidity') };
      }

      // ---- Exit options (pruned <= 6 combos max: Pearl PRL exits via PRL hub; other chains via USDC + wNEAR)
      const exits = toBc === 'near'
        ? [domain.createNearExitOption({ contract: toNearContract, decimals: toDec, symbol: toToken.symbol, asset: toAsset })]
        : domain.selectHubExitPools(toBc).map((h) => domain.createHubExitOption({ pool: h })).filter(Boolean);
      const combos = domain.buildHubCombinations({ entries, exits, fromBc, bridgeInOriginAsset, bridgeOutDestAsset });

      const evaluated = await safeRaceWithGraceWindow(combos.map(async ({ e, x }) => {
        try {
          let midOut = e.out;
          let swapQ = null;
          if (e.contract !== x.contract) {
            swapQ = await contracts.quoteNearRefFinanceSwap({ tokenIn: e.contract, tokenOut: x.contract, amountRaw: e.out, slippageBps, signal: hubSignal }).catch(() => null);
            if (!okAmt(swapQ)) return null;
            midOut = String(swapQ.amountOut);
          }
          let bridgeOut = null;
          let finalOut = midOut;
          if (!x.isFinal) {
            bridgeOut = await quoteRawOneClick({
              originAsset: x.asset,
              destinationAsset: bridgeOutDestAsset,
              amountRaw: midOut,
              slippageBps,
              recipient: bridgeOutRecipient,
              refundTo: nearAcct,
              nearAccountId: nearAcct,
              depositType: 'ORIGIN_CHAIN',
              recipientType: 'DESTINATION_CHAIN',
              appFeeBps: 25,
              dry: true,
              signal: hubSignal
            }).catch(() => null);
            if (!okAmt(bridgeOut)) return null;
            finalOut = String(bridgeOut.amountOut);
          }
          let destDexQ = null;
          if (legs.targetIsSolDex && typeof contracts.quoteSolanaJupiterSwap === 'function') {
            destDexQ = await contracts.quoteSolanaJupiterSwap({
              inputMint: SOL_NATIVE_WSOL,
              outputMint: toToken.contractAddress,
              amountRaw: finalOut,
              slippageBps,
              signal: hubSignal
            }).catch(() => null);
            if (!destDexQ || !destDexQ.outAmount || BigInt(destDexQ.outAmount) <= 0n) return null;
            finalOut = String(destDexQ.outAmount);
          } else if (legs.targetIsEvmDex && typeof contracts.quoteEvmDexSwap === 'function') {
            const validEvmFrom = domain.pickEvmAddress([evmAddress, recipient, refundTo]);
            destDexQ = await contracts.quoteEvmDexSwap({
              chainKey: toBc,
              srcToken: EVM_NATIVE_SENTINEL,
              destToken: toToken.contractAddress,
              amountRaw: finalOut,
              srcDecimals: 18,
              destDecimals: toDec,
              slippageBps,
              fromAddress: validEvmFrom || undefined,
              signal: hubSignal
            }).catch(() => null);
            if (!destDexQ || !destDexQ.ok || !destDexQ.amountOut || BigInt(destDexQ.amountOut) <= 0n) return null;
            finalOut = String(destDexQ.amountOut);
          }
          const stageCount = domain.countHubStages({
            hasOriginDex: Boolean(stage0Dex),
            hasBridgeIn: Boolean(e.bridgeIn),
            hasNearSwap: Boolean(swapQ),
            hasBridgeOut: Boolean(bridgeOut),
            hasDestDex: Boolean(destDexQ)
          });
          if (stageCount === 0) return null;
          return { ok: true, amountOut: finalOut, e, x, swapQ, bridgeOut, destDexQ, midOut, finalOut, outBig: BigInt(finalOut), stageCount };
        } catch (_) {
          return null;
        }
      }), 1200, 11000);
      if (hubCtrl && !hubCtrl.signal.aborted) hubCtrl.abort();

      const ranked = domain.rankHubCandidates(
        evaluated.map((r) => (r && r.status === 'fulfilled' ? r.value : null)).filter(Boolean)
      );
      if (ranked.length === 0) {
        return { ok: false, error: t('暂无可用的跨链/多跳兑换路径', 'No viable multi-stage route found') };
      }
      const best = ranked[0];
      const stages = domain.buildHubStages({
        best,
        stage0Dex,
        fromBc,
        toBc,
        bridgeInOriginAsset,
        bridgeOutDestAsset,
        bridgeOutRecipient
      });
      const labels = [];
      if (stage0Dex) labels.push(stage0Dex.label);
      if (best.e.bridgeIn) {
        labels.push(
          domain.isDirectHubBridge(best)
            ? `1Click (${chainLabel(fromBc)}➔${chainLabel(toBc)})`
            : `1Click (${chainLabel(fromBc)}➔NEAR ${best.e.symbol})`
        );
      }
      if (best.swapQ) labels.push(best.swapQ.label || 'Ref Finance');
      if (best.bridgeOut) labels.push(`1Click (NEAR➔${chainLabel(toBc)})`);
      if (best.destDexQ) {
        labels.push(best.destDexQ.routeLabel || best.destDexQ.bestSource || best.destDexQ.label || `${toBc.toUpperCase()} DEX`);
      }
      const routeLabel = `${ranked.length > 1 ? '⚡ ' : ''}${labels.join(' + ')}`;
      return {
        ok: true,
        compositeType: 'SMART_HUB_ROUTE',
        stages,
        depositAddress: null,
        memo: null,
        amountOut: best.finalOut,
        amountOutFormatted: fromBaseUnits(best.finalOut, toDec),
        amountInUsd: (best.e.bridgeIn && best.e.bridgeIn.amountInUsd) || null,
        amountOutUsd: (best.bridgeOut && best.bridgeOut.amountOutUsd) || null,
        serviceFeeBps: domain.resolveHubServiceFeeBps({ hasBridgeIn: Boolean(best.e.bridgeIn), hasBridgeOut: Boolean(best.bridgeOut) }),
        comparedPools: ranked.length,
        bestSource: labels.join(' + '),
        routeLabel,
        error: null
      };
      } finally {
        if (signal && onExtAbort) {
          try { signal.removeEventListener('abort', onExtAbort); } catch (_) {}
        }
      }
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : t('智能路由询价失败', 'Smart route quote failed') };
    }
  }

  /**
   * Public cross-chain quote entry: fast-paths direct 1Click-capable pairs in 1 request, falling back
   * to Smart Hub Router only when needed (PRL pairs, DEX-only targets, or no direct liquidity).
   */
  async function quoteCrossChainWithDexRelay(params = {}) {
    const { fromToken, toToken, amountRaw, slippageBps = 100, recipient, signal = null } = params;
    if (!fromToken || !toToken) return quoteCrossChainWithDexRelayLegacy(params);
    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    const cacheKey = `xc|${fromToken.blockchain}:${fromToken.assetId}|${toToken.blockchain}:${toToken.assetId}|${String(amountRaw || '')}|${slippageBps}|${String(recipient || '')}`;
    const hit = _quoteCache.get(cacheKey);
    if (hit && hit.fetchRef === curFetch && Date.now() - hit.ts < 10_000) return { ...hit.val };
    const inflight = _quoteInFlight.get(cacheKey);
    if (inflight && inflight.fetchRef === curFetch) {
      if (!signal) return inflight.promise;
      return Promise.race([
        inflight.promise,
        new Promise((r) => {
          const onA = () => r({ ok: false, error: t('请求已取消', 'Request aborted') });
          if (signal.aborted) onA();
          else signal.addEventListener('abort', onA, { once: true });
        })
      ]);
    }
    const run = _execQuoteCrossChainWithDexRelay({ ...params, signal: null }).then((res) => {
      if (res && res.ok) {
        _quoteCache.set(cacheKey, { ts: Date.now(), fetchRef: curFetch, val: res });
        if (_quoteCache.size > 60) _quoteCache.delete(_quoteCache.keys().next().value);
      }
      return res;
    }).finally(() => {
      const cur = _quoteInFlight.get(cacheKey);
      if (cur && cur.promise === run) _quoteInFlight.delete(cacheKey);
    });
    _quoteInFlight.set(cacheKey, { fetchRef: curFetch, promise: run });
    if (!signal) return run;
    return Promise.race([
      run,
      new Promise((r) => {
        const onA = () => r({ ok: false, error: t('请求已取消', 'Request aborted') });
        if (signal.aborted) onA();
        else signal.addEventListener('abort', onA, { once: true });
      })
    ]);
  }
