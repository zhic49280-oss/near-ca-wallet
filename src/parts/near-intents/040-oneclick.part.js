  // 1Click 报价（薄 delegate）：参数归一 / dry·real 请求 / 错误码分类 / 轮询判定在 src/infra/oneclick.mjs。
  // 依赖方向：旧分片 → Infra。缺 Infra 时显式告警并返回失败结果（绝不给假报价）。
  let _oneClickServiceCache = null;
  let _oneClickInfraWarned = false;

  function warnOneClickInfraFallback() {
    if (_oneClickInfraWarned) return;
    _oneClickInfraWarned = true;
    console.warn('[oneclick] Infra 1Click service unavailable; quotes disabled');
  }

  function getOneClickService() {
    if (_oneClickServiceCache) return _oneClickServiceCache;
    const infra = getInfra();
    if (!infra || typeof infra.createOneClickService !== 'function') return null;
    _oneClickServiceCache = infra.createOneClickService({
      requestJson: (url, options, timeoutMs) => fetchJsonWithTimeout(url, options, timeoutMs),
      apiBaseUrl: ONECLICK_API_URL,
      resolveAssetId: (tokenOrAssetId, blockchainHint) => resolveOneClickAssetId(tokenOrAssetId, blockchainHint),
      defaultReferral: DEFAULT_REFERRAL_ACCOUNT,
      fromBaseUnits: (raw, decimals) => fromBaseUnits(raw, decimals),
      resolveTokenDecimals: (assetId) => resolveTokenDecimals(assetId),
      fetchRef: () => (typeof globalThis !== 'undefined' && globalThis.fetch) || null,
      now: () => Date.now()
    });
    return _oneClickServiceCache;
  }

  function emptyOneClickQuote(error) {
    return {
      ok: false,
      quote: null,
      depositAddress: null,
      memo: null,
      amountOut: null,
      amountOutFormatted: null,
      amountInUsd: null,
      amountOutUsd: null,
      serviceFeeBps: 0,
      error
    };
  }

  // 组合路由比较/费用拆分/池比价/请求校验的唯一实现：src/domain/swap/relay-exec.mjs（relay.mjs 已 re-export）。
  // 浏览器走 NearCAFramework / NearCAExecution.nearIntents；Node 单测把旧桥与模块合并（同一份实现，桥优先）。
  let _oneClickRelayExecCache;
  let _relayExecWarned = false;
  function getOneClickRelayExecDomain() {
    if (_oneClickRelayExecCache !== undefined) return _oneClickRelayExecCache;
    const mod = safeRequire('./domain/swap/relay-exec.mjs');
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.nearIntents) || null;
    const fw = (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    const host = [bridge, fw].find((m) => m && typeof m.pickPreferredCompositeQuote === 'function') || null;
    if (host) return (_oneClickRelayExecCache = mod ? Object.assign({}, mod, host) : host);
    if (mod && typeof mod.pickPreferredCompositeQuote === 'function') return (_oneClickRelayExecCache = mod);
    if (!_relayExecWarned) {
      _relayExecWarned = true;
      console.warn('[oneclick] Domain relay-exec unavailable; quote path fails explicitly');
    }
    return null;
  }

  function requireOneClickRelayExec() {
    const domain = getOneClickRelayExecDomain();
    if (!domain) throw new Error(t('跨链路由模块不可用，请更新应用后重试', 'Cross-chain route module unavailable; please update the app'));
    return domain;
  }

  // 比价文案：Domain 决定格式，文案（最优/N 池）仍由本层本地化。
  function buildPoolComparisonLabel(bestSource, comparedCount) {
    const domain = requireOneClickRelayExec();
    return domain.buildPoolRouteLabel({ bestSource, comparedCount, bestLabel: t('最优', 'Best'), poolsLabel: (n) => t(`比价 ${n} 池`, `${n} pools`) });
  }

  // 报价请求前置校验：Domain 决定错误码，文案只在这里映射。
  function classifyQuoteRequest(params) {
    const domain = getOneClickRelayExecDomain();
    return domain ? domain.classifyOneClickQuoteRequest(params) : { ok: false, code: 'module_unavailable' };
  }

  async function quoteRawOneClick(params = {}) {
    const service = getOneClickService();
    if (!service) {
      warnOneClickInfraFallback();
      return emptyOneClickQuote(t('1Click 报价服务不可用', '1Click quote service unavailable'));
    }
    const result = await service.quote(params);
    if (result && result.errorCode === 'ONECLICK_AMOUNT_TOO_LOW' && result.minAmountHuman) {
      return {
        ...result,
        error: t(
          `跨链金额过低，最低需约 ${result.minAmountHuman}`,
          `Amount too low for bridge (min ~${result.minAmountHuman})`
        )
      };
    }
    return result;
  }

  /**
   * Composite Ref Finance (#9010) + 1Click router for PRL pairs across Pearl, NEAR, and external chains.
   */
  async function quoteCompositePrlSwap({
    originAsset,
    destinationAsset,
    amountRaw,
    slippageBps = 100,
    recipient,
    refundTo,
    nearAccountId,
    signal = null
  } = {}) {
    try {
      const exec = requireOneClickRelayExec();
      const originIsPrl = isPrlAssetId(originAsset);
      const destIsPrl = isPrlAssetId(destinationAsset);
      const amtStr = String(amountRaw || '0').trim();
      const nearAccount = nearAccountId || recipient || refundTo;

      // Case 1: PRL (Pearl) <-> PRL (NEAR) -> native 1Click 1:1 bridge
      if (originIsPrl && destIsPrl) {
        return await quoteRawOneClick({
          originAsset,
          destinationAsset,
          amountRaw: amtStr,
          slippageBps,
          recipient,
          refundTo: refundTo || recipient,
          nearAccountId: nearAccount,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          dry: true,
          signal
        });
      }

      // Case 2: Selling PRL -> NEAR token or External chain token
      if (originIsPrl) {
        let effectivePrlIn = amtStr;
        let bridgeQuote = null;
        let bridgeFeeCharged = 0;
        const originIsPearlL1 = String(originAsset).toLowerCase() === PRL_PEARL_ASSET_ID;
        const directNearDest = extractNearTokenContract(destinationAsset);
        if (originIsPearlL1) {
          const wantedBridgeFee = directNearDest ? 25 : 0;
          bridgeQuote = await quoteRawOneClick({
            originAsset: PRL_PEARL_ASSET_ID,
            destinationAsset: PRL_NEAR_ASSET_ID,
            amountRaw: amtStr,
            slippageBps,
            recipient: nearAccount,
            refundTo: refundTo || nearAccount,
            nearAccountId: nearAccount,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            appFeeBps: wantedBridgeFee,
            dry: true,
            signal
          }).catch((e) => ({ ok: false, error: e && e.message ? e.message : '' }));
          if (!bridgeQuote || !bridgeQuote.ok || !bridgeQuote.amountOut || BigInt(bridgeQuote.amountOut) <= 0n) {
            return emptyOneClickQuote((bridgeQuote && bridgeQuote.error) || t('PRL 跨链至 NEAR 桥接报价失败', 'PRL bridge-in quote unavailable'));
          }
          effectivePrlIn = bridgeQuote.amountOut;
          bridgeFeeCharged = wantedBridgeFee;
        }

        if (directNearDest) {
          let refQ = await quoteRefSmartRouterPath({
            tokenIn: PRL_NEAR_CONTRACT,
            tokenOut: directNearDest,
            amountRaw: effectivePrlIn,
            slippageBps,
            signal
          });
          if (!refQ.ok) {
            // Multi-hop fallback (e.g. PRL -> USDC -> RHEA -> oRHEA) via Ref v2 pools in a single atomic route
            const helper = getContractsHelper();
            if (helper && typeof helper.quoteNearRefFinanceSwap === 'function') {
              const alt = await helper.quoteNearRefFinanceSwap({
                tokenIn: PRL_NEAR_CONTRACT,
                tokenOut: directNearDest,
                amountRaw: effectivePrlIn,
                slippageBps,
                signal
              }).catch(() => null);
              if (alt && alt.ok) refQ = alt;
            }
          }
          // Only short-circuit if Ref Finance actually has a direct route; otherwise fall through to PRL->USDC->1Click
          if (refQ.ok) {
            const dec = NEAR_ASSET_DECIMALS[String(destinationAsset).toLowerCase()] || resolveTokenDecimals(destinationAsset);
            return {
              ok: true,
              compositeType: 'PRL_TO_NEAR_REF',
              refQuote: refQ,
              bridgeQuote,
              depositAddress: null,
              memo: null,
              amountOut: refQ.amountOut,
              amountOutFormatted: fromBaseUnits(refQ.amountOut, dec),
              amountInUsd: bridgeQuote ? bridgeQuote.amountInUsd : null,
              amountOutUsd: null,
              serviceFeeBps: bridgeFeeCharged,
              error: null
            };
          }
        }

        // PRL -> USDC (Ref Finance Pool #9010) -> Destination Chain / DCL / 1Click Token
        const refToUsdc = await quoteRefSmartRouterPath({
          tokenIn: PRL_NEAR_CONTRACT,
          tokenOut: NEAR_USDC_CONTRACT,
          amountRaw: effectivePrlIn,
          slippageBps,
          signal
        });
        if (!refToUsdc.ok) {
          return { ok: false, quote: null, depositAddress: null, memo: null, amountOut: null, amountOutFormatted: null, amountInUsd: null, amountOutUsd: null, error: refToUsdc.error };
        }
        const { exitFeeBps, totalFeeBps } = exec.splitCompositeFeeBps({ bridgeFeeBps: bridgeFeeCharged, appFeeBps: 25 });
        // When buying NEAR-side QTC, concurrently compare Rhea CLMM (dclv2) vs 1Click Solver and pick the highest output
        if (String(destinationAsset).toLowerCase() === QTC_NEAR_ASSET_ID) {
          const [dclRes, oneClickRes] = await Promise.allSettled([
            quoteNearDclPoolSwap({
              tokenIn: NEAR_USDC_CONTRACT,
              tokenOut: QTC_NEAR_CONTRACT,
              amountRaw: refToUsdc.amountOut,
              slippageBps,
              signal
            }).catch(() => null),
            quoteRawOneClick({
              originAsset: NEAR_USDC_ASSET_ID,
              destinationAsset,
              amountRaw: refToUsdc.amountOut,
              slippageBps,
              recipient,
              refundTo: nearAccount,
              nearAccountId: nearAccount,
              depositType: 'ORIGIN_CHAIN',
              recipientType: 'DESTINATION_CHAIN',
              appFeeBps: exitFeeBps,
              dry: true,
              signal
            }).catch(() => null)
          ]);
          const dclStep2 = dclRes.status === 'fulfilled' ? dclRes.value : null;
          const oneClickStep2 = oneClickRes.status === 'fulfilled' ? oneClickRes.value : null;
          const usdcMeta = {
            intermediaryUsdcAssetId: NEAR_USDC_ASSET_ID,
            intermediaryUsdcContract: NEAR_USDC_CONTRACT,
            intermediaryUsdcRaw: refToUsdc.amountOut
          };
          const candidates = [];
          if (dclStep2 && dclStep2.ok && exec.isPositiveQuoteAmount(dclStep2.amountOut)) {
            candidates.push({
              source: 'Ref #9010 + Rhea CLMM (dclv2)',
              outBig: BigInt(dclStep2.amountOut),
              payload: {
                ok: true,
                compositeType: 'PRL_TO_NEAR_DCL',
                refQuote: refToUsdc,
                dclQuote: dclStep2,
                bridgeQuote,
                ...usdcMeta,
                depositAddress: null,
                memo: null,
                amountOut: dclStep2.amountOut,
                amountOutFormatted: fromBaseUnits(dclStep2.amountOut, 12),
                amountInUsd: bridgeQuote ? bridgeQuote.amountInUsd : null,
                amountOutUsd: null,
                serviceFeeBps: bridgeFeeCharged,
                error: null
              }
            });
          }
          if (oneClickStep2 && oneClickStep2.ok && exec.isPositiveQuoteAmount(oneClickStep2.amountOut)) {
            candidates.push({
              source: 'Ref #9010 + 1Click Solver',
              outBig: BigInt(oneClickStep2.amountOut),
              payload: {
                ...oneClickStep2,
                compositeType: 'PRL_TO_EXTERNAL',
                refQuote: refToUsdc,
                oneClickQuote: oneClickStep2,
                bridgeQuote,
                ...usdcMeta,
                serviceFeeBps: totalFeeBps
              }
            });
          }
          const compared = exec.pickBestPoolQuote(candidates);
          if (compared.best) {
            return {
              ...compared.best.payload,
              comparedPools: compared.comparedCount,
              bestSource: compared.best.source,
              routeLabel: buildPoolComparisonLabel(compared.best.source, compared.comparedCount)
            };
          }
        }
        const oneClickStep2 = await quoteRawOneClick({
          originAsset: NEAR_USDC_ASSET_ID,
          destinationAsset,
          amountRaw: refToUsdc.amountOut,
          slippageBps,
          recipient,
          refundTo: nearAccount,
          nearAccountId: nearAccount,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          appFeeBps: exitFeeBps,
          dry: true,
          signal
        });
        if (!oneClickStep2.ok) return oneClickStep2;
        return {
          ...oneClickStep2,
          compositeType: 'PRL_TO_EXTERNAL',
          refQuote: refToUsdc,
          oneClickQuote: oneClickStep2,
          bridgeQuote,
          intermediaryUsdcAssetId: NEAR_USDC_ASSET_ID,
          intermediaryUsdcContract: NEAR_USDC_CONTRACT,
          intermediaryUsdcRaw: refToUsdc.amountOut,
          serviceFeeBps: totalFeeBps
        };
      }

      // Case 3: Buying PRL <- NEAR token or External chain token
      if (destIsPrl) {
        const destIsPearlL1 = String(destinationAsset).toLowerCase() === PRL_PEARL_ASSET_ID;
        const directNearSrc = extractNearTokenContract(originAsset);
        if (directNearSrc) {
          const refQ = await quoteRefSmartRouterPath({
            tokenIn: directNearSrc,
            tokenOut: PRL_NEAR_CONTRACT,
            amountRaw: amtStr,
            slippageBps,
            signal
          });
          // Only return immediately if Ref Finance has direct pool liquidity; otherwise fall through to 1Click->USDC->PRL
          if (refQ.ok) {
            let finalPrlOut = refQ.amountOut;
            let bridgeQuote = null;
            if (destIsPearlL1) {
              bridgeQuote = await quoteRawOneClick({
                originAsset: PRL_NEAR_ASSET_ID,
                destinationAsset: PRL_PEARL_ASSET_ID,
                amountRaw: refQ.amountOut,
                slippageBps,
                recipient,
                refundTo: nearAccount,
                nearAccountId: nearAccount,
                depositType: 'ORIGIN_CHAIN',
                recipientType: 'DESTINATION_CHAIN',
                appFeeBps: 25,
                dry: true,
                signal
              }).catch((e) => ({ ok: false, error: e && e.message ? e.message : '' }));
              if (!bridgeQuote || !bridgeQuote.ok || !bridgeQuote.amountOut || BigInt(bridgeQuote.amountOut) <= 0n) {
                return emptyOneClickQuote((bridgeQuote && bridgeQuote.error) || t('PRL 跨回主网桥接报价失败', 'PRL bridge-out quote unavailable'));
              }
              finalPrlOut = bridgeQuote.amountOut;
            }
            return {
              ok: true,
              compositeType: 'NEAR_TO_PRL_REF',
              refQuote: refQ,
              bridgeQuote,
              depositAddress: null,
              memo: null,
              amountOut: finalPrlOut,
              amountOutFormatted: fromBaseUnits(finalPrlOut, 8),
              amountInUsd: null,
              amountOutUsd: bridgeQuote?.amountOutUsd || null,
              serviceFeeBps: destIsPearlL1 ? 25 : 0,
              error: null
            };
          }
        }

        // External / 1Click Token -> NEAR USDC (1Click) -> PRL (Ref Finance Pool #9010) [-> Pearl L1 bridge]
        const oneClickStep1 = await quoteRawOneClick({
          originAsset,
          destinationAsset: NEAR_USDC_ASSET_ID,
          amountRaw: amtStr,
          slippageBps,
          recipient: nearAccount,
          refundTo: refundTo || nearAccount,
          nearAccountId: nearAccount,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          appFeeBps: 25,
          dry: true,
          signal
        });
        if (!oneClickStep1.ok || !oneClickStep1.amountOut) return oneClickStep1;

        const refFromUsdc = await quoteRefSmartRouterPath({
          tokenIn: NEAR_USDC_CONTRACT,
          tokenOut: PRL_NEAR_CONTRACT,
          amountRaw: oneClickStep1.amountOut,
          slippageBps,
          signal
        });
        if (!refFromUsdc.ok) {
          return { ok: false, quote: null, depositAddress: null, memo: null, amountOut: null, amountOutFormatted: null, amountInUsd: null, amountOutUsd: null, error: refFromUsdc.error };
        }
        let finalPrlOut = refFromUsdc.amountOut;
        let bridgeOutQuote = null;
        if (destIsPearlL1) {
          bridgeOutQuote = await quoteRawOneClick({
            originAsset: PRL_NEAR_ASSET_ID,
            destinationAsset: PRL_PEARL_ASSET_ID,
            amountRaw: refFromUsdc.amountOut,
            slippageBps,
            recipient,
            refundTo: nearAccount,
            nearAccountId: nearAccount,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            appFeeBps: 0,
            dry: true,
            signal
          }).catch((e) => ({ ok: false, error: e && e.message ? e.message : '' }));
          if (!bridgeOutQuote || !bridgeOutQuote.ok || !bridgeOutQuote.amountOut || BigInt(bridgeOutQuote.amountOut) <= 0n) {
            return { ...emptyOneClickQuote((bridgeOutQuote && bridgeOutQuote.error) || t('PRL 跨回主网桥接报价失败', 'PRL bridge-out quote unavailable')), serviceFeeBps: 25 };
          }
          finalPrlOut = bridgeOutQuote.amountOut;
        }
        return {
          ok: true,
          compositeType: 'EXTERNAL_TO_PRL',
          oneClickQuote: oneClickStep1,
          refQuote: refFromUsdc,
          bridgeQuote: bridgeOutQuote,
          intermediaryUsdcAssetId: NEAR_USDC_ASSET_ID,
          intermediaryUsdcContract: NEAR_USDC_CONTRACT,
          depositAddress: null,
          memo: null,
          amountOut: finalPrlOut,
          amountOutFormatted: fromBaseUnits(finalPrlOut, 8),
          amountInUsd: oneClickStep1.amountInUsd || null,
          amountOutUsd: bridgeOutQuote?.amountOutUsd || null,
          serviceFeeBps: 25,
          error: null
        };
      }

      return { ok: false, quote: null, depositAddress: null, memo: null, amountOut: null, amountOutFormatted: null, amountInUsd: null, amountOutUsd: null, error: t('未识别 PRL 路由参数', 'Invalid PRL route') };
    } catch (err) {
      return emptyOneClickQuote(err && err.message ? err.message : t('PRL 组合路由询价失败', 'PRL composite quote failed'));
    }
  }

  /**
   * Requests a dry or live 1Click intent swap/withdraw quote supporting INTENTS & ORIGIN_CHAIN deposits,
   * automatically composing Ref Finance (#9010) + 1Click routes when PRL is paired with another token.
   */
  async function quoteIntentSwapOrWithdraw(params = {}) {
    const {
      originAsset,
      destinationAsset,
      amountRaw,
      slippageBps = 100,
      recipient,
      refundTo,
      depositType = 'ORIGIN_CHAIN',
      recipientType = 'DESTINATION_CHAIN',
      refundType,
      dry = true,
      appFeeBps = 25,
      referral = DEFAULT_REFERRAL_ACCOUNT,
      deadlineIso,
      signal = null
    } = params;

    // 参数校验（资产对 → 正整数金额 → 收款地址）由 Domain 决策，文案只在这里本地化。
    const requestCheck = classifyQuoteRequest({ originAsset, destinationAsset, amountRaw, recipient });
    if (requestCheck.code === 'missing_assets') return emptyOneClickQuote(t('缺少源资产或目标资产标识', 'Missing originAsset or destinationAsset'));
    if (requestCheck.code === 'invalid_amount') return emptyOneClickQuote(t('兑换数量必须大于 0', 'Quote amountRaw must be a positive integer string'));
    if (requestCheck.code === 'module_unavailable') return emptyOneClickQuote(t('跨链路由模块不可用，请更新应用后重试', 'Cross-chain route module unavailable; please update the app'));
    if (!requestCheck.ok) return emptyOneClickQuote(t('缺少目标收款地址', 'Missing recipient address'));
    const exec = requireOneClickRelayExec();
    const amountStr = requestCheck.amountRaw;

    const originIsPrl = isPrlAssetId(originAsset);
    const destIsPrl = isPrlAssetId(destinationAsset);
    if (dry !== false && (originIsPrl !== destIsPrl)) {
      const [directSettled, compSettled] = await Promise.allSettled([
        quoteRawOneClick({ ...params, amountRaw: amountStr }),
        quoteCompositePrlSwap({
          originAsset,
          destinationAsset,
          amountRaw: amountStr,
          slippageBps,
          recipient,
          refundTo,
          nearAccountId: params.nearAccountId,
          signal
        })
      ]);
      const directRes = directSettled.status === 'fulfilled' ? directSettled.value : null;
      const compRes = compSettled.status === 'fulfilled' ? compSettled.value : null;
      const directOk = Boolean(directRes && directRes.ok && exec.isPositiveQuoteAmount(directRes.amountOut));
      const compOk = Boolean(compRes && compRes.ok && exec.isPositiveQuoteAmount(compRes.amountOut));
      if (directOk) {
        const directOut = {
          ...directRes,
          routeSource: 'NEAR_INTENTS_1CLICK',
          bestSource: '1Click Solver',
          routeLabel: directRes.routeLabel || '⚡ 1Click Direct'
        };
        if (!compOk) return directOut;
        const picked = exec.pickPreferredCompositeQuote({ primary: directRes, alternative: compRes });
        if (picked.choice !== 'alternative') return directOut;
        return compRes;
      }
      return compRes || emptyOneClickQuote(t('PRL 路由询价失败', 'PRL route quote failed'));
    }

    try {
      return await quoteRawOneClick({
        ...params,
        amountRaw: amountStr
      });
    } catch (err) {
      return emptyOneClickQuote(err && err.message ? err.message : t('询价请求失败', 'Quote request failed'));
    }
  }

