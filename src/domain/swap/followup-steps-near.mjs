// Domain 层 · Swap 后续交付（Stage 2/3）NEAR 侧步骤（机密兑换 / Ref / DCL / SOL 跨链 / Hub 跨链）。
// 顺序即优先级；每条步骤只产出描述符（calls + patch + toast），链上调用由旧层执行。
import { describeFollowUpStageUnchanged, resolveFollowUpTokenBalance } from './order-followup.mjs';
import * as SHARED from './followup-shared.mjs';

const {
  toBig, hasMethod, tr, fail, readRaw, refSwapTarget, preOutTarget, HUB_DECIMALS_DEFAULT, DEFAULT_T,
  resolveSwapFollowUpArrivalDelta
} = SHARED;

export const SWAP_FOLLOWUP_NEAR_STEPS = [
  {
    key: 'followUpConfidentialSwap',
    chain: 'near',
    needsEthers: false,
    can: ({ deps }) => hasMethod(deps.intents, 'executeNearcomConfidentialSwapAndWithdraw'),
    reads: () => [],
    resolve: ({ order, deps }) => {
      const conf = order.followUpConfidentialSwap;
      const intents = deps.intents || {};
      return {
        chain: 'near',
        calls: [{
          source: 'intents',
          method: 'executeNearcomConfidentialSwapAndWithdraw',
          args: {
            originAsset: conf.originAsset,
            destinationAsset: conf.destinationAsset,
            destinationChain: conf.destinationChain,
            amountInRaw: conf.amountInRaw,
            slippageBps: conf.slippageBps || 100,
            recipient: conf.recipient,
            feeBps: conf.feeBps !== undefined ? conf.feeBps : 25,
            feeRecipient: conf.feeRecipient || intents.DEFAULT_REFERRAL_ACCOUNT,
            swapDepositAddress: conf.swapDepositAddress || '',
            swapIntentHash: conf.swapIntentHash || '',
            settledOutRaw: conf.settledOutRaw || ''
          },
          writeBack: { path: 'followUpConfidentialSwap', fields: ['swapDepositAddress', 'swapIntentHash', 'settledOutRaw'] }
        }],
        patch: ({ results }) => ({
          status: 'COMPLETED',
          followUpExecuted: true,
          followUpFailed: false,
          confidentialSwapIntentHash: (results[0] && results[0].swapIntentHash) || null,
          confidentialWithdrawIntentHash: (results[0] && results[0].withdrawIntentHash) || null
        }),
        toast: { zh: '机密兑换与提现已自动完成', en: 'Confidential swap & withdraw completed' }
      };
    }
  },
  {
    key: 'followUpRefSwap',
    chain: 'near',
    needsEthers: false,
    can: ({ order, deps }) => {
      const contracts = deps.contracts;
      if (!contracts) return false;
      return refSwapTarget(order.followUpRefSwap, contracts) === 'dcl' || hasMethod(contracts, 'executeNearRefFinanceSwap');
    },
    reads: ({ order }) => {
      const follow = order.followUpRefSwap;
      const specs = [{ kind: 'near', label: 'in', token: follow.tokenIn, decimals: follow.inputDecimals || 6 }];
      const pre = preOutTarget(follow);
      if (pre) specs.push({ kind: 'near', label: 'preOut', token: pre.token, decimals: pre.decimals });
      return specs;
    },
    resolve: ({ order, wallet, reads, deps }) => {
      const follow = order.followUpRefSwap;
      const contracts = deps.contracts;
      const inRead = reads.in || null;
      const liveIn = readRaw(inRead);
      const amountRaw = (follow.amountUsdcRaw && toBig(follow.amountUsdcRaw) > 0n)
        ? String(follow.amountUsdcRaw)
        : String(liveIn === null ? '0' : liveIn);
      if (toBig(amountRaw) <= 0n) return { skip: 'FOLLOWUP_INPUT_ZERO' };
      const swapFn = refSwapTarget(follow, contracts);
      const args = {
        tokenIn: follow.tokenIn,
        tokenOut: follow.tokenOut,
        amountRaw,
        slippageBps: follow.slippageBps || 100,
        tokenBalance: resolveFollowUpTokenBalance({
          liveMap: inRead ? inRead.map : null,
          tokenContract: follow.tokenIn,
          walletBalances: wallet && wallet.nearNep141Balances
        }),
        inputDecimals: follow.inputDecimals || 6,
        tokenSymbol: follow.tokenSymbol || 'USDC'
      };
      if (swapFn === 'dcl') args.poolIds = follow.poolIds;
      const pre = readRaw(reads.preOut);
      const arrivalPreRaw = pre === null ? null : String(pre);
      const dclFollow = follow.followUpDclSwap || null;
      const outFollow = follow.followUpBridgeOut || null;
      const promoteDcl = Boolean(dclFollow) && hasMethod(contracts, 'executeNearDclPoolSwap');
      const promoteBridge = !promoteDcl && Boolean(outFollow && outFollow.destinationAsset);
      const promoted = promoteDcl || promoteBridge;
      return {
        chain: 'near',
        calls: [{ source: 'contracts', method: swapFn === 'dcl' ? 'executeNearDclPoolSwap' : 'executeNearRefFinanceSwap', args }],
        patch: ({ results }) => {
          const swapRes = results[0] || {};
          if (promoteDcl) {
            return {
              followUpRefSwap: null,
              followUpDclSwap: {
                ...dclFollow,
                amountRaw: null,
                slippageBps: dclFollow.slippageBps || follow.slippageBps || 100,
                arrivalPreRaw,
                arrivalExpectedRaw: String(swapRes.amountOut || ''),
                arrivalTxHash: String(swapRes.txHash || '')
              }
            };
          }
          if (promoteBridge) {
            return {
              followUpRefSwap: null,
              followUpBridgeOut: {
                ...outFollow,
                hubContract: outFollow.hubContract || follow.tokenOut,
                arrivalPreRaw,
                arrivalExpectedRaw: String(swapRes.amountOut || outFollow.expectedInRaw || ''),
                arrivalTxHash: String(swapRes.txHash || '')
              }
            };
          }
          return { followUpExecuted: true, followUpFailed: false };
        },
        next: promoteDcl ? 'followUpDclSwap' : (promoteBridge ? 'followUpBridgeOut' : null),
        toast: promoted ? null : { zh: '第二阶段 Ref Finance 已自动兑换', en: 'Step 2 auto-swapped on Ref' },
        toastTx: promoted ? null : ({ results }) => results[0] && results[0].txHash
      };
    }
  },
  {
    key: 'followUpDclSwap',
    chain: 'near',
    needsEthers: false,
    can: ({ deps }) => hasMethod(deps.contracts, 'executeNearDclPoolSwap'),
    reads: ({ order }) => [{ kind: 'near', label: 'in', token: order.followUpDclSwap.tokenIn, decimals: 6 }],
    resolve: ({ order, reads, deps }) => {
      const follow = order.followUpDclSwap;
      const slippageBps = follow.slippageBps || 100;
      let dclInRaw;
      if (follow.arrivalPreRaw !== undefined) {
        const arrival = resolveSwapFollowUpArrivalDelta({
          preRaw: follow.arrivalPreRaw, postRaw: readRaw(reads.in), expectedRaw: follow.arrivalExpectedRaw
        });
        if (arrival.unchanged) {
          throw new Error(describeFollowUpStageUnchanged({ txHash: follow.arrivalTxHash || '' }, deps.t || DEFAULT_T));
        }
        dclInRaw = arrival.amountRaw;
      } else {
        const liveRaw = toBig(readRaw(reads.in));
        const expectedRaw = toBig(follow.amountRaw);
        dclInRaw = (liveRaw > 0n ? (expectedRaw > 0n && liveRaw > expectedRaw ? expectedRaw : liveRaw) : expectedRaw).toString();
      }
      return {
        chain: 'near',
        calls: [
          {
            source: 'contracts',
            method: 'quoteNearDclPoolSwap',
            args: { tokenIn: follow.tokenIn, tokenOut: follow.tokenOut, amountRaw: dclInRaw, slippageBps },
            validate: (res) => ((!res || !res.ok) ? ((res && res.error) || tr(deps, '第二阶段兑换询价失败', 'Stage 2 swap quote failed')) : null)
          },
          {
            source: 'contracts',
            method: 'executeNearDclPoolSwap',
            args: ({ prev }) => ({
              poolIds: prev && prev.poolIds,
              tokenIn: follow.tokenIn,
              tokenOut: follow.tokenOut,
              amountRaw: dclInRaw,
              minAmountOut: prev && prev.minAmountOut,
              slippageBps,
              tokenBalance: Number(deps.fromBaseUnits(dclInRaw, 6)),
              inputDecimals: 6,
              tokenSymbol: 'USDC'
            })
          }
        ],
        patch: { followUpExecuted: true, followUpFailed: false },
        toast: { zh: '第二阶段已自动完成兑换', en: 'Stage 2 auto-swap completed' },
        toastTx: ({ results }) => results[1] && results[1].txHash
      };
    }
  },
  {
    key: 'followUpSolBridgeOut',
    chain: 'sol',
    needsEthers: false,
    can: ({ order, deps }) => Boolean(order.followUpSolBridgeOut && order.followUpSolBridgeOut.destinationAsset && deps.contracts),
    reads: () => [],
    resolve: ({ order, site, deps }) => {
      const follow = order.followUpSolBridgeOut;
      if (!site.solAddr) return { skip: 'FOLLOWUP_SOL_ADDRESS_MISSING' };
      const amountRaw = String(follow.amountRaw || '0');
      return {
        chain: 'sol',
        startPolling: true,
        calls: [
          {
            source: 'intents',
            method: 'quoteIntentSwapOrWithdraw',
            args: {
              originAsset: 'nep141:sol.omft.near',
              destinationAsset: follow.destinationAsset,
              amountRaw,
              slippageBps: follow.slippageBps || 100,
              recipient: follow.recipient,
              refundTo: site.solAddr,
              nearAccountId: site.nearId,
              depositType: 'ORIGIN_CHAIN',
              recipientType: 'DESTINATION_CHAIN',
              dry: false
            },
            validate: (res) => ((!res || !res.ok || !res.depositAddress)
              ? ((res && res.error) || tr(deps, '第二阶段跨链下单失败', 'Stage 2 cross-chain order failed'))
              : null)
          },
          {
            source: 'contracts',
            method: 'executeSolanaNativeTransfer',
            args: ({ prev }) => ({ toAddress: prev && prev.depositAddress, amountSol: Number(deps.fromBaseUnits(amountRaw, 9)) })
          },
          {
            source: 'intents',
            method: 'submitExternalDepositTxHash',
            args: ({ results }) => ({
              depositAddress: results[0] && results[0].depositAddress,
              txHash: results[1] && results[1].txHash,
              nearSenderAccount: site.nearId
            }),
            ignoreErrors: true
          }
        ],
        patch: ({ results }) => ({
          depositAddress: results[0] && results[0].depositAddress,
          memo: (results[0] && results[0].memo) || null,
          status: 'PENDING_DEPOSIT',
          originTxHash: results[1] && results[1].txHash,
          followUpSolBridgeOut: null,
          followUpFailed: false
        }),
        toast: { zh: '第二阶段 SOL 跨链已发出', en: 'Stage 2 SOL bridge sent' },
        toastTx: ({ results }) => results[1] && results[1].txHash
      };
    }
  },
  {
    key: 'followUpBridgeOut',
    chain: 'near',
    needsEthers: false,
    can: ({ order, deps }) => Boolean(order.followUpBridgeOut && order.followUpBridgeOut.destinationAsset && deps.contracts),
    reads: ({ order }) => {
      const follow = order.followUpBridgeOut;
      return [{ kind: 'near', label: 'hub', token: follow.hubContract, decimals: follow.hubDecimals || HUB_DECIMALS_DEFAULT }];
    },
    resolve: ({ order, site, reads, deps }) => {
      const follow = order.followUpBridgeOut;
      if (!site.nearId) return { skip: 'FOLLOWUP_NEAR_ACCOUNT_MISSING' };
      let bridgeInRaw;
      if (follow.arrivalPreRaw !== undefined) {
        const arrival = resolveSwapFollowUpArrivalDelta({
          preRaw: follow.arrivalPreRaw,
          postRaw: readRaw(reads.hub),
          expectedRaw: follow.arrivalExpectedRaw || follow.expectedInRaw
        });
        if (arrival.unchanged) {
          throw new Error(describeFollowUpStageUnchanged({ txHash: follow.arrivalTxHash || '' }, deps.t || DEFAULT_T));
        }
        bridgeInRaw = arrival.amountRaw;
      } else {
        const liveRaw = toBig(readRaw(reads.hub));
        const expectedRaw = toBig(follow.expectedInRaw);
        bridgeInRaw = (liveRaw > 0n ? (expectedRaw > 0n && liveRaw > expectedRaw ? expectedRaw : liveRaw) : expectedRaw).toString();
      }
      return {
        chain: 'near',
        calls: [{
          source: 'legacy',
          method: 'executeFollowUpBridgeOut',
          legacyArgs: ({ wallet, order: cur }) => [wallet, cur, follow, bridgeInRaw, follow.hubContract || '']
        }],
        // 旧层 executeFollowUpBridgeOut 自己落盘新订单、重启轮询并 toast，这里不再二次落盘。
        skipPersist: true,
        toast: null
      };
    }
  },
];
