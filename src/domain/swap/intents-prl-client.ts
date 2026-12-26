import { DEFAULT_SLIPPAGE_BPS } from '../../shared/defaults.ts';
// Domain 层 · PRL 跨链与 Ref #9010 组合路由询价客户端。
// 纯编排：1Click/Ref/DCL 报价与本地化端口由调用方注入，本模块不碰私钥、不直接 import infra/chains。
//
// 类型口径：报价端口统一返回 SwapQuotePayload（金额为 base units 字符串），本文件只做分支与拼装，
// 不换算单位、不补默认金额；拿不到正数 amountOut 的分支一律走失败报价。

import * as relayExecDefault from './relay-exec.ts';
import { PLATFORM_FEE_BPS } from './service-fee-policy.ts';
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
} from './intents-constants.ts';
import { emptyOneClickQuote } from './intents-oneclick-client.ts';
import type { DexContractsPort, QuoteFn, SwapQuotePayload, TrFn } from './client-types.ts';

function errText(err: unknown, fallback: string): string {
  const message = err && typeof err === 'object' ? (err as { message?: unknown }).message : null;
  return typeof message === 'string' && message ? message : fallback;
}

/** PRL 组合路由询价端口（1Click / Ref / DCL / 合约 helper / 精度换算）。 */
export interface PrlQuotePorts {
  execDomain?: typeof relayExecDefault;
  quoteRawOneClick: QuoteFn;
  quoteRefSmartRouterPath: QuoteFn;
  quoteNearDclPoolSwap: QuoteFn;
  getContractsHelper?: () => DexContractsPort | null;
  nearAssetDecimals?: Record<string, number>;
  resolveTokenDecimals: (assetId: string) => number;
  fromBaseUnits: (raw: string, decimals: number) => string;
  translate?: TrFn;
}

/** 比价候选（outBig 用于 BigInt 比较，payload 是拼装好的报价）。 */
interface PoolCandidate {
  source: string;
  outBig: bigint;
  payload: SwapQuotePayload;
}

// 同层 .mjs 的 1:1 调用契约：默认值会让 tsc 把参数推成 null 窄类型，这里按真实调用形状重新声明；
// 运行期仍是同一个函数对象，调用点与迁移前逐字一致。
const pickBestPoolQuote = relayExecDefault.pickBestPoolQuote as unknown as (
  candidates: PoolCandidate[]
) => { best?: PoolCandidate | null; comparedCount: number };
const buildPoolRouteLabel = relayExecDefault.buildPoolRouteLabel as unknown as (args: {
  bestSource: string;
  comparedCount: number;
  bestLabel: string;
  poolsLabel?: ((n: number) => string) | null;
}) => string;

export async function quoteCompositePrlSwapClient({
  originAsset,
  destinationAsset,
  amountRaw,
  slippageBps = DEFAULT_SLIPPAGE_BPS,
  recipient,
  refundTo,
  nearAccountId,
  signal = null
}: {
  originAsset?: string;
  destinationAsset?: string;
  amountRaw?: string | number | null;
  slippageBps?: number;
  recipient?: string;
  refundTo?: string;
  nearAccountId?: string;
  signal?: AbortSignal | null;
} = {}, ports: PrlQuotePorts): Promise<SwapQuotePayload> {
  const t: TrFn = ports.translate || ((_zh, en) => en);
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

    const quoteOriginToDestDry = ({
      orig,
      dest,
      amt,
      recip,
      ref,
      appFeeBps
    }: {
      orig?: string;
      dest?: string;
      amt?: string | null;
      recip?: string;
      ref?: string;
      appFeeBps?: number;
    }): Promise<SwapQuotePayload> => quoteRawOneClick({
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
      let bridgeQuote: SwapQuotePayload | null = null;
      let bridgeFeeCharged = 0;
      const originIsPearlL1 = String(originAsset).toLowerCase() === PRL_PEARL_ASSET_ID;
      const directNearDest = extractNearTokenContract(destinationAsset);
      if (originIsPearlL1) {
        const wantedBridgeFee = PLATFORM_FEE_BPS;
        bridgeQuote = await quoteOriginToDestDry({
          orig: PRL_PEARL_ASSET_ID,
          dest: PRL_NEAR_ASSET_ID,
          amt: amtStr,
          recip: nearAccount,
          ref: refundTo || nearAccount,
          appFeeBps: wantedBridgeFee
        }).catch((e): SwapQuotePayload => ({ ok: false, error: errText(e, '') }));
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
          const dec = nearAssetDecimals[String(destinationAsset).toLowerCase()] || resolveTokenDecimals(destinationAsset as string);
          return {
            ok: true,
            compositeType: 'PRL_TO_NEAR_REF',
            refQuote: refQ,
            bridgeQuote,
            depositAddress: null,
            memo: null,
            amountOut: refQ.amountOut,
            amountOutFormatted: fromBaseUnits(refQ.amountOut as string, dec),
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
      const { exitFeeBps, totalFeeBps } = exec.splitCompositeFeeBps({ bridgeFeeBps: bridgeFeeCharged, appFeeBps: PLATFORM_FEE_BPS });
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
        const candidates: PoolCandidate[] = [];
        if (dclStep2 && dclStep2.ok && exec.isPositiveQuoteAmount(dclStep2.amountOut)) {
          candidates.push({
            source: 'Ref #9010 + Rhea CLMM (dclv2)',
            outBig: BigInt(dclStep2.amountOut as string),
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
              amountOutFormatted: fromBaseUnits(dclStep2.amountOut as string, 12),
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
            outBig: BigInt(oneClickStep2.amountOut as string),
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
        const compared = pickBestPoolQuote(candidates);
        if (compared.best) {
          return {
            ...compared.best.payload,
            comparedPools: compared.comparedCount,
            bestSource: compared.best.source,
            routeLabel: buildPoolRouteLabel({
              bestSource: compared.best.source,
              comparedCount: compared.comparedCount,
              bestLabel: t('最优', 'Best'),
              poolsLabel: (n: number) => t(`比价 ${n} 池`, `${n} pools`)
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
          let bridgeQuote: SwapQuotePayload | null = null;
          if (destIsPearlL1) {
            bridgeQuote = await quoteOriginToDestDry({
              orig: PRL_NEAR_ASSET_ID,
              dest: PRL_PEARL_ASSET_ID,
              amt: refQ.amountOut,
              recip: recipient,
              ref: nearAccount,
              appFeeBps: PLATFORM_FEE_BPS
            }).catch((e): SwapQuotePayload => ({ ok: false, error: errText(e, '') }));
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
            amountOutFormatted: fromBaseUnits(finalPrlOut as string, 8),
            amountInUsd: null,
            amountOutUsd: bridgeQuote?.amountOutUsd || null,
            serviceFeeBps: PLATFORM_FEE_BPS,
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
        appFeeBps: PLATFORM_FEE_BPS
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
      let bridgeOutQuote: SwapQuotePayload | null = null;
      if (destIsPearlL1) {
        bridgeOutQuote = await quoteOriginToDestDry({
          orig: PRL_NEAR_ASSET_ID,
          dest: PRL_PEARL_ASSET_ID,
          amt: refFromUsdc.amountOut,
          recip: recipient,
          ref: nearAccount,
          appFeeBps: PLATFORM_FEE_BPS
        }).catch((e): SwapQuotePayload => ({ ok: false, error: errText(e, '') }));
        if (!bridgeOutQuote || !bridgeOutQuote.ok || !bridgeOutQuote.amountOut || BigInt(bridgeOutQuote.amountOut) <= 0n) {
          return { ...emptyOneClickQuote((bridgeOutQuote && bridgeOutQuote.error) || t('PRL 跨回主网桥接报价失败', 'PRL bridge-out quote unavailable')), serviceFeeBps: PLATFORM_FEE_BPS };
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
        amountOutFormatted: fromBaseUnits(finalPrlOut as string, 8),
        amountInUsd: oneClickStep1.amountInUsd || null,
        amountOutUsd: bridgeOutQuote?.amountOutUsd || null,
        serviceFeeBps: PLATFORM_FEE_BPS,
        error: null
      };
    }

    return { ...emptyOneClickQuote(t('未识别 PRL 路由参数', 'Invalid PRL route')), serviceFeeBps: undefined };
  } catch (err) {
    return emptyOneClickQuote(errText(err, t('PRL 组合路由询价失败', 'PRL composite quote failed')));
  }
}
