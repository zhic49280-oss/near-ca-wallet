// Domain 层 · PRL 跨链与 Ref #9010 组合路由询价客户端。
// 纯编排：1Click/Ref/DCL 报价与本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。

import * as relayExecDefault from './relay-exec.mjs';
import {
  NEAR_USDC_ASSET_ID,
  NEAR_USDC_CONTRACT,
  PRL_NEAR_ASSET_ID,
  PRL_NEAR_CONTRACT,
  PRL_PEARL_ASSET_ID,
  QTC_NEAR_ASSET_ID,
  QTC_NEAR_CONTRACT,
  extractNearTokenContract,
  isPrlAssetId
} from './intents-constants.mjs';
import { emptyOneClickQuote } from './intents-oneclick-client.mjs';

export async function quoteCompositePrlSwapClient({
  originAsset,
  destinationAsset,
  amountRaw,
  slippageBps = 100,
  recipient,
  refundTo,
  nearAccountId,
  signal = null
} = {}, ports = {}) {
  const t = ports.translate || ((_zh, en) => en);
  try {
    const exec = ports.execDomain || relayExecDefault;
    const {
      quoteRawOneClick,
      quoteRefSmartRouterPath,
      quoteNearDclPoolSwap,
      getContractsHelper,
      nearAssetDecimals = {},
      resolveTokenDecimals,
      fromBaseUnits
    } = ports;

    const originIsPrl = isPrlAssetId(originAsset);
    const destIsPrl = isPrlAssetId(destinationAsset);
    const amtStr = String(amountRaw || '0').trim();
    const nearAccount = nearAccountId || recipient || refundTo;

    const quoteOriginToDestDry = ({ orig, dest, amt, recip, ref, appFeeBps }) => quoteRawOneClick({
      originAsset: orig,
      destinationAsset: dest,
      amountRaw: amt,
      slippageBps,
      recipient: recip,
      refundTo: ref,
      nearAccountId: nearAccount,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      ...(appFeeBps !== undefined ? { appFeeBps } : {}),
      dry: true,
      signal
    });

    if (originIsPrl && destIsPrl) {
      return await quoteOriginToDestDry({
        orig: originAsset,
        dest: destinationAsset,
        amt: amtStr,
        recip: recipient,
        ref: refundTo || recipient
      });
    }

    if (originIsPrl) {
      let effectivePrlIn = amtStr;
      let bridgeQuote = null;
      let bridgeFeeCharged = 0;
      const originIsPearlL1 = String(originAsset).toLowerCase() === PRL_PEARL_ASSET_ID;
      const directNearDest = extractNearTokenContract(destinationAsset);
      if (originIsPearlL1) {
        const wantedBridgeFee = directNearDest ? 25 : 0;
        bridgeQuote = await quoteOriginToDestDry({
          orig: PRL_PEARL_ASSET_ID,
          dest: PRL_NEAR_ASSET_ID,
          amt: amtStr,
          recip: nearAccount,
          ref: refundTo || nearAccount,
          appFeeBps: wantedBridgeFee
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
          const helper = typeof getContractsHelper === 'function' ? getContractsHelper() : null;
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
        if (refQ.ok) {
          const dec = nearAssetDecimals[String(destinationAsset).toLowerCase()] || resolveTokenDecimals(destinationAsset);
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

      const refToUsdc = await quoteRefSmartRouterPath({
        tokenIn: PRL_NEAR_CONTRACT,
        tokenOut: NEAR_USDC_CONTRACT,
        amountRaw: effectivePrlIn,
        slippageBps,
        signal
      });
      if (!refToUsdc.ok) {
        return { ...emptyOneClickQuote(refToUsdc.error), serviceFeeBps: undefined };
      }
      const { exitFeeBps, totalFeeBps } = exec.splitCompositeFeeBps({ bridgeFeeBps: bridgeFeeCharged, appFeeBps: 25 });
      if (String(destinationAsset).toLowerCase() === QTC_NEAR_ASSET_ID) {
        const [dclRes, oneClickRes] = await Promise.allSettled([
          quoteNearDclPoolSwap({
            tokenIn: NEAR_USDC_CONTRACT,
            tokenOut: QTC_NEAR_CONTRACT,
            amountRaw: refToUsdc.amountOut,
            slippageBps,
            signal
          }).catch(() => null),
          quoteOriginToDestDry({
            orig: NEAR_USDC_ASSET_ID,
            dest: destinationAsset,
            amt: refToUsdc.amountOut,
            recip: recipient,
            ref: nearAccount,
            appFeeBps: exitFeeBps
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
            routeLabel: exec.buildPoolRouteLabel({
              bestSource: compared.best.source,
              comparedCount: compared.comparedCount,
              bestLabel: t('最优', 'Best'),
              poolsLabel: (n) => t(`比价 ${n} 池`, `${n} pools`)
            })
          };
        }
      }
      const oneClickStep2 = await quoteOriginToDestDry({
        orig: NEAR_USDC_ASSET_ID,
        dest: destinationAsset,
        amt: refToUsdc.amountOut,
        recip: recipient,
        ref: nearAccount,
        appFeeBps: exitFeeBps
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
        if (refQ.ok) {
          let finalPrlOut = refQ.amountOut;
          let bridgeQuote = null;
          if (destIsPearlL1) {
            bridgeQuote = await quoteOriginToDestDry({
              orig: PRL_NEAR_ASSET_ID,
              dest: PRL_PEARL_ASSET_ID,
              amt: refQ.amountOut,
              recip: recipient,
              ref: nearAccount,
              appFeeBps: 25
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

      const oneClickStep1 = await quoteOriginToDestDry({
        orig: originAsset,
        dest: NEAR_USDC_ASSET_ID,
        amt: amtStr,
        recip: nearAccount,
        ref: refundTo || nearAccount,
        appFeeBps: 25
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
        return { ...emptyOneClickQuote(refFromUsdc.error), serviceFeeBps: undefined };
      }
      let finalPrlOut = refFromUsdc.amountOut;
      let bridgeOutQuote = null;
      if (destIsPearlL1) {
        bridgeOutQuote = await quoteOriginToDestDry({
          orig: PRL_NEAR_ASSET_ID,
          dest: PRL_PEARL_ASSET_ID,
          amt: refFromUsdc.amountOut,
          recip: recipient,
          ref: nearAccount,
          appFeeBps: 0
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

    return { ...emptyOneClickQuote(t('未识别 PRL 路由参数', 'Invalid PRL route')), serviceFeeBps: undefined };
  } catch (err) {
    return emptyOneClickQuote(err && err.message ? err.message : t('PRL 组合路由询价失败', 'PRL composite quote failed'));
  }
}
