  // PRL 跨链后续载荷（Domain recovery.buildPearlBridgeFollowUp）：唯一实现在 Domain，缺桥直接抛错。
  function pearlBridgeFollowUpOf({ intents, toToken, recipient, expectedInRaw, slippageBps }) {
    return requireSwapRelayDomain().buildPearlBridgeFollowUp({
      originAsset: intents.PRL_NEAR_ASSET_ID, hubContract: intents.PRL_NEAR_CONTRACT,
      destinationAsset: intents.PRL_PEARL_ASSET_ID, recipient, expectedInRaw, slippageBps, toSymbol: toToken.symbol
    });
  }

  // 目标链 DEX 后续交付（Domain recovery.buildDestDexFollowUp）——SOL / EVM 二选一。
  function destDexFollowUpOf({ chain, toToken, expectedInRaw, reserve, preSolLamports, preNativeRaw, gasReserveMode = null, isNewSolAta = null, slippageBps }) {
    return requireSwapRelayDomain().buildDestDexFollowUp({ chain, toToken, expectedInRaw, reserve, preSolLamports, preNativeRaw, gasReserveMode, isNewSolAta, slippageBps });
  }

  // 121/122 的 Domain 入口：浏览器优先 NearCAExecution.{swap,swapExec}（bundle 顶层 IIFE 会覆盖 window.NearCAFramework），
  // Node 单测直连模块；只取纯函数，不取钱包/私钥。缺桥直接抛错，不静默跳过多段校验。
  // 用 var 而非 let：120 的 SMART_HUB 分支会在 121 的声明语句之前调用 destDexFollowUpOf（同一函数作用域，let 会 TDZ）。
  var _swapRelayDomainCache;
  function getSwapRelayDomain() {
    if (_swapRelayDomainCache !== undefined) return _swapRelayDomainCache;
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const exec = (host && host.NearCAExecution) || {};
    const merged = { ...((host && host.NearCAFramework) || {}), ...(exec.swap || {}), ...(exec.swapExec || {}) };
    // Node 旧测试只挂了部分 Domain 模块，缺失的从 src/domain 直连补齐（浏览器没有 require，自动跳过）。
    ['execution', 'exec-sequence', 'recovery', 'stage-amount'].forEach((name) => Object.assign(merged, safeRequire(`./domain/swap/${name}.mjs`) || {}));
    const ready = typeof merged.classifyPearlOriginFollowUp === 'function' && typeof merged.buildSwapOrder === 'function' && typeof merged.planNep141DepositAmount === 'function';
    return (_swapRelayDomainCache = ready ? merged : null);
  }
  function requireSwapRelayDomain() {
    const domain = getSwapRelayDomain();
    if (domain) return domain;
    throw new Error(t('兑换执行模块未加载，请刷新页面后重试', 'Swap execution module unavailable; please reload'));
  }

      const isDirect1ClickPrl = Boolean((originIsPrl !== destIsPrl) && activeQuote && isDirectOneClickQuote(activeQuote));

      // NEAR NEP-141 余额读取（实时优先、旧缓存兜底）：121 里三处重复分支收敛成一处。
      const nearNep141BalanceOf = async (tokenContract, decimals) => {
        const map = await intents.fetchNearNep141Balances(nearId, { [tokenContract]: decimals }).catch(() => null);
        const live = map && map[tokenContract];
        if (live && live.formatted !== undefined) return Number(live.formatted);
        const cached = wallet.nearNep141Balances && wallet.nearNep141Balances[tokenContract];
        return cached && cached.formatted !== undefined ? Number(cached.formatted) : null;
      };

      // Sub-route A: NEAR Token -> PRL (Pearl L1) via Ref Finance -> 1Click bridge
      if (!isDirect1ClickPrl && !originIsPrl && destIsPrl && toToken.blockchain === 'prl' && fromToken.blockchain === 'near') {
        advanceStep(0, 'active');
        const refRes = await contracts.executeNearRefFinanceSwap({
          wallet,
          tokenIn: fromToken.contractAddress || 'wrap.near',
          tokenOut: intents.PRL_NEAR_CONTRACT,
          amountRaw,
          slippageBps: st.swap.slippageBps,
          tokenBalance: avail,
          inputDecimals: fromToken.decimals,
          tokenSymbol: fromToken.symbol
        });
        advanceStep(0, 'done', { txHash: refRes.txHash, chain: 'near' });
        advanceStep(1, 'active');
        const prlOutRaw = refRes.amountOut || (st.swap.quoteData && st.swap.quoteData.refQuote && st.swap.quoteData.refQuote.amountOut);
        const bridgeQuote = await intents.quoteIntentSwapOrWithdraw({
          originAsset: intents.PRL_NEAR_ASSET_ID,
          destinationAsset: intents.PRL_PEARL_ASSET_ID,
          amountRaw: prlOutRaw,
          slippageBps: st.swap.slippageBps,
          recipient,
          refundTo: nearId,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          dry: false
        }).catch((err) => ({ ok: false, error: err && err.message ? err.message : 'Bridge quote failed' }));
        if (!bridgeQuote.ok || !bridgeQuote.depositAddress) {
          recordSwapFollowUpFailure({
            st, wallet, fromToken, toToken, originTxHash: refRes.txHash, fallbackDepositAddress: `near_prl_${Date.now()}`,
            errorText: toUserFriendlyError(bridgeQuote.error, '获取 PRL 跨链桥路由失败，请点击继续重试', 'Failed to get PRL bridge route; tap Resume to retry'),
            followUp: pearlBridgeFollowUpOf({ intents, toToken, recipient, expectedInRaw: prlOutRaw, slippageBps: st.swap.slippageBps })
          });
          throw new Error(toUserFriendlyError(bridgeQuote.error, '获取 PRL 跨链桥路由失败，请点击订单卡片中的“继续执行下一步”重试', 'Failed to get PRL bridge route; tap Resume in the order card'));
        }
        const realPrlBal = await nearNep141BalanceOf(intents.PRL_NEAR_CONTRACT, 8);
        // 转出金额/最小到账校验在 Domain（planNep141DepositAmount）：缺金额或余额不足都在发网络前停下。
        const prlDeposit = requireSwapRelayDomain().planNep141DepositAmount({ amountRaw: prlOutRaw, decimals: 8, availableHuman: realPrlBal });
        if (!prlDeposit.ok) throw new Error(prlDeposit.code === 'SWAP_DEPOSIT_BALANCE_SHORT'
          ? t(`PRL 余额不足 (当前可用: ${prlDeposit.availableHuman}，需要: ${prlDeposit.amountHuman})`, `Insufficient PRL (available: ${prlDeposit.availableHuman}, required: ${prlDeposit.amountHuman})`)
          : t('兑换后未获得预期 PRL 数量', 'Missing PRL amount after swap'));
        let sendBridge;
        try {
          sendBridge = await contracts.executeNearNep141Transfer({
            wallet,
            tokenContract: intents.PRL_NEAR_CONTRACT,
            receiverId: bridgeQuote.depositAddress,
            amount: prlDeposit.amountHuman,
            decimals: 8,
            tokenSymbol: 'PRL',
            tokenBalance: realPrlBal
          });
        } catch (bridgeErr) {
          recordSwapFollowUpFailure({
            st, wallet, fromToken, toToken, originTxHash: refRes.txHash, fallbackDepositAddress: `near_prl_${Date.now()}`,
            errorText: toUserFriendlyError(bridgeErr, '第一阶段已换出 PRL，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to PRL; tap Resume for Stage 2'),
            followUp: pearlBridgeFollowUpOf({ intents, toToken, recipient, expectedInRaw: prlOutRaw, slippageBps: st.swap.slippageBps })
          });
          throw bridgeErr;
        }
        await intents.submitExternalDepositTxHash({
          depositAddress: bridgeQuote.depositAddress,
          txHash: sendBridge.txHash,
          nearSenderAccount: nearId
        }).catch(() => {});
        st.swap.activeOrder = bridgeOrderOf({ wallet, fromToken: { ...fromToken, symbol: 'PRL' }, toToken: { ...toToken, symbol: 'PRL' }, depositAddress: bridgeQuote.depositAddress, originTxHash: sendBridge.txHash });
        if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
        recordWalletActivity(wallet, {
          type: 'swap',
          symbol: fromToken.symbol,
          toSymbol: toToken.symbol,
          chain: fromToken.blockchain,
          amount: amt,
          txHash: sendBridge.txHash,
          title: `${fromToken.symbol} ➔ ${toToken.symbol}`
        });
        renderSwapOrderCard();
        startSwapPolling(st.swap.activeOrder);
        advanceStep(1, 'done', { txHash: sendBridge.txHash, chain: 'near' });
        stepper.finish(true, { text: t('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'), inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
        showToast(`✅ ${t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min')}`);
        return;
      }

      // Sub-route P: PRL -> NEAR-chain token via Ref multi-hop (tokens 1Click does not list, e.g. oRHEA)
      if (!isDirect1ClickPrl && originIsPrl && !destIsPrl && toToken.blockchain === 'near' && toToken.contractAddress
          && st.swap.quoteData?.compositeType === 'PRL_TO_NEAR_REF' && st.swap.quoteData.refQuote) {
        const refQ = st.swap.quoteData.refQuote;
        if (fromToken.blockchain === 'near') {
          advanceStep(0, 'active');
          const res = await contracts.executeNearRefFinanceSwap({
            wallet,
            routeData: refQ.routeData,
            actions: refQ.actions,
            poolIds: refQ.poolIds,
            minAmountOut: refQ.minAmountOut,
            tokenIn: intents.PRL_NEAR_CONTRACT,
            tokenOut: toToken.contractAddress,
            amountRaw,
            slippageBps: st.swap.slippageBps,
            tokenBalance: avail,
            inputDecimals: 8,
            tokenSymbol: 'PRL'
          });
          advanceStep(0, 'done', { txHash: res.txHash, chain: 'near' });
          stepper.finish(true, { text: t('兑换成功', 'Swap completed'), doneTitle: t('兑换成功', 'Swap Completed') });
          recordWalletActivity(wallet, {
            type: 'swap',
            symbol: fromToken.symbol,
            toSymbol: toToken.symbol,
            chain: fromToken.blockchain,
            amount: amt,
            txHash: res.txHash,
            title: `${fromToken.symbol} ➔ ${toToken.symbol}`
          });
          showToast(`✅ ${t('兑换成功', 'Swap completed')}: ${shortenAddr(res.txHash)}`);
          refreshAllBalancesAsync(false);
          return;
        }
        const bridgeLive = await intents.quoteIntentSwapOrWithdraw({
          originAsset: fromToken.assetId,
          destinationAsset: intents.PRL_NEAR_ASSET_ID,
          amountRaw,
          slippageBps: st.swap.slippageBps,
          recipient: nearId,
          refundTo,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          dry: false
        });
        requireBridgeDepositOf(bridgeLive, 'prl_origin_deposit', '创建 PRL 跨链订单失败', 'Failed to create PRL bridge order');
        advanceStep(0, 'active');
        const bridgeTx = await broadcastOriginDepositTx({ wallet, fromToken, amt: amtStr, avail, depositAddress: bridgeLive.depositAddress, gasOverride: originGasOverride });
        requireSwapTxHashOf(bridgeTx, 'prl_origin_deposit');
        advanceStep(0, 'done', { txHash: bridgeTx.txHash, chain: fromToken.blockchain });
        if (flowPlan.steps.length > 1) advanceStep(1, 'active');
        stepper.finish(true, { text: t('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'), inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
        st.swap.activeOrder = bridgeOrderOf({
          wallet, fromToken, toToken, depositAddress: bridgeLive.depositAddress, memo: bridgeLive.memo || null, originTxHash: bridgeTx.txHash,
          followUp: {
            followUpRefSwap: {
              tokenIn: intents.PRL_NEAR_CONTRACT,
              tokenOut: toToken.contractAddress,
              amountUsdcRaw: bridgeLive.amountOut,
              slippageBps: st.swap.slippageBps,
              inputDecimals: 8,
              tokenSymbol: 'PRL'
            }
          }
        });
        if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
        recordWalletActivity(wallet, {
          type: 'swap',
          symbol: fromToken.symbol,
          toSymbol: toToken.symbol,
          chain: fromToken.blockchain,
          amount: amt,
          txHash: bridgeTx.txHash,
          title: `${fromToken.symbol} ➔ ${toToken.symbol}`
        });
        await intents.submitExternalDepositTxHash({
          depositAddress: bridgeLive.depositAddress,
          txHash: bridgeTx.txHash,
          nearSenderAccount: nearId
        }).catch(() => {});
        renderSwapOrderCard();
        startSwapPolling(st.swap.activeOrder);
        showToast(`✅ ${t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min')}`);
        return;
      }
      // Sub-route B: PRL (NEAR) -> External chain (e.g. SOL / ETH / BNB)
      if (!isDirect1ClickPrl && originIsPrl && !destIsPrl && fromToken.blockchain === 'near') {
        const preUsdc = await intents.fetchNearNep141Balances(nearId, { usdc: intents.NEAR_USDC_CONTRACT }).catch(() => null);
        const preUsdcRaw = preUsdc?.usdc?.raw != null ? BigInt(preUsdc.usdc.raw) : null;
        const step1Q = (st.swap.quoteData && st.swap.quoteData.refQuote)
          ? st.swap.quoteData.refQuote
          : await contracts.quoteNearRefFinanceSwap({
              tokenIn: intents.PRL_NEAR_CONTRACT,
              tokenOut: intents.NEAR_USDC_CONTRACT,
              amountRaw,
              slippageBps: st.swap.slippageBps
            });
        if (!step1Q.ok || !step1Q.amountOut) {
          throw new Error(step1Q.error || t('暂无可用兑换路径', 'No swap route available'));
        }
        advanceStep(0, 'active');
        const refPrlRes = await contracts.executeNearRefFinanceSwap({
          wallet,
          routeData: step1Q.routeData,
          actions: step1Q.actions,
          tokenIn: intents.PRL_NEAR_CONTRACT,
          tokenOut: intents.NEAR_USDC_CONTRACT,
          amountRaw,
          slippageBps: st.swap.slippageBps,
          tokenBalance: avail,
          inputDecimals: 8,
          tokenSymbol: 'PRL'
        });
        advanceStep(0, 'done', { txHash: refPrlRes.txHash, chain: 'near' });
        if (flowPlan.steps.length > 1) advanceStep(1, 'active');

        recordWalletActivity(wallet, {
          type: 'swap',
          symbol: fromToken.symbol,
          toSymbol: 'USDC',
          chain: 'near',
          amount: amt,
          txHash: refPrlRes.txHash,
          title: `${fromToken.symbol} ➔ USDC (Stage 1)`
        });

        // Verify actual post-swap USDC increase on NEAR before step 2
        const postUsdc = await intents.fetchNearNep141Balances(nearId, { usdc: intents.NEAR_USDC_CONTRACT }).catch(() => null);
        const stageUsdc = stageDeltaOf(preUsdcRaw, postUsdc?.usdc?.raw, step1Q.amountOut || step1Q.minAmountOut || '0');
        if (!stageUsdc.ok) throw new Error(describeStageBalanceFailure('USDC', refPrlRes?.txHash));
        const sendUsdcRaw = stageUsdc.sendRaw;

        // If destination is QTC on NEAR, execute atomic Step 2 directly on Rhea CLMM (dclv2.ref-labs.near) when quoted
        if (
          (st.swap.quoteData?.compositeType === 'PRL_TO_NEAR_DCL' || toToken.assetId === intents.QTC_NEAR_ASSET_ID) &&
          typeof contracts.executeNearDclPoolSwap === 'function'
        ) {
          const dclCheck = await contracts.quoteNearDclPoolSwap({
            tokenIn: intents.NEAR_USDC_CONTRACT,
            tokenOut: intents.QTC_NEAR_CONTRACT,
            amountRaw: sendUsdcRaw,
            slippageBps: st.swap.slippageBps
          }).catch(() => null);
          if (dclCheck && dclCheck.ok) {
            try {
              const realUsdcBal = await nearNep141BalanceOf(intents.NEAR_USDC_CONTRACT, 6);
              const dclRes = await contracts.executeNearDclPoolSwap({
                wallet,
                poolIds: dclCheck.poolIds,
                tokenIn: intents.NEAR_USDC_CONTRACT,
                tokenOut: intents.QTC_NEAR_CONTRACT,
                amountRaw: sendUsdcRaw,
                minAmountOut: dclCheck.minAmountOut,
                slippageBps: st.swap.slippageBps,
                tokenBalance: realUsdcBal,
                inputDecimals: 6,
                tokenSymbol: 'USDC'
              });
              advanceStep(1, 'done', { txHash: dclRes.txHash, chain: 'near' });
              stepper.finish(true, { text: t('兑换成功', 'Swap completed'), doneTitle: t('兑换成功', 'Swap Completed') });
              recordWalletActivity(wallet, {
                type: 'swap',
                symbol: fromToken.symbol,
                toSymbol: toToken.symbol,
                chain: fromToken.blockchain,
                amount: amt,
                txHash: dclRes.txHash,
                title: `${fromToken.symbol} ➔ ${toToken.symbol}`
              });
              showToast(`✅ ${t('兑换成功', 'Swap completed')}: ${shortenAddr(dclRes.txHash)}`);
              refreshAllBalancesAsync(false);
              return;
            } catch (dclErr) {
              recordSwapFollowUpFailure({
                st, wallet, fromToken, toToken, originTxHash: refPrlRes.txHash, fallbackDepositAddress: `near_dcl_${Date.now()}`,
                errorText: toUserFriendlyError(dclErr, '后续兑换暂未完成，请点击继续重试', 'Follow-up swap incomplete; tap Resume to retry'),
                followUp: { followUpDclSwap: { tokenIn: intents.NEAR_USDC_CONTRACT, tokenOut: intents.QTC_NEAR_CONTRACT, amountRaw: sendUsdcRaw, slippageBps: st.swap.slippageBps, toSymbol: toToken.symbol } }
              });
              throw dclErr;
            }
          }
        }

        const isRelaySolDex = activeQuote?.compositeType === 'CROSS_CHAIN_TO_SOL_DEX';
        const isRelayEvmDex = activeQuote?.compositeType === 'CROSS_CHAIN_TO_EVM_DEX';
        const step2DestAsset = (isRelaySolDex || isRelayEvmDex) ? activeQuote.intermediaryAssetId : toToken.assetId;
        const step2Recip = isRelaySolDex
          ? wallet.solAddress
          : (isRelayEvmDex ? resolveWalletEvmAddress(wallet) : recipient);
        if (!step2Recip) throw new Error(t('缺少目标链接收地址', 'Missing destination address'));

        const preSolSnapshot = isRelaySolDex
          ? await contracts.fetchSolanaNativeAndSplBalances(step2Recip, []).catch(() => null)
          : null;
        const preEvmSnapshot = isRelayEvmDex
          ? await contracts.fetchEvmNativeAndErc20Balance(toToken.blockchain, step2Recip).catch(() => null)
          : null;

        let step2Live;
        let sendTx;
        try {
          step2Live = await intents.quoteIntentSwapOrWithdraw({
            originAsset: intents.NEAR_USDC_ASSET_ID,
            destinationAsset: step2DestAsset,
            amountRaw: sendUsdcRaw,
            slippageBps: st.swap.slippageBps,
            recipient: step2Recip,
            refundTo: nearId,
            depositType: 'ORIGIN_CHAIN',
            recipientType: 'DESTINATION_CHAIN',
            dry: false
          });
          requireBridgeDepositOf(step2Live, 'near_swap', '创建跨链订单失败，请重试', 'Failed to create cross-chain order');
          const realStep2UsdcBal = await nearNep141BalanceOf(intents.NEAR_USDC_CONTRACT, 6);
          const step2Deposit = requireSwapRelayDomain().planNep141DepositAmount({ amountRaw: sendUsdcRaw, decimals: 6, availableHuman: realStep2UsdcBal });
          if (!step2Deposit.ok) throw new Error(step2Deposit.code === 'SWAP_DEPOSIT_BALANCE_SHORT'
            ? t(`NEAR USDC 余额不足 (当前可用: ${step2Deposit.availableHuman}，需要: ${step2Deposit.amountHuman})`, `Insufficient NEAR USDC (available: ${step2Deposit.availableHuman}, required: ${step2Deposit.amountHuman})`)
            : t('第一阶段换出的 USDC 数量不完整', 'Stage 1 USDC amount is incomplete'));
          sendTx = await contracts.executeNearNep141Transfer({
            wallet,
            tokenContract: intents.NEAR_USDC_CONTRACT,
            receiverId: step2Live.depositAddress,
            amount: step2Deposit.amountHuman,
            decimals: 6,
            tokenSymbol: 'USDC',
            tokenBalance: realStep2UsdcBal
          });
        } catch (s2Err) {
          const s2Reserve = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', activeQuote).selectedReserve;
          const relayFollow = (isRelaySolDex || isRelayEvmDex) ? destDexFollowUpOf({
            chain: isRelaySolDex ? 'sol' : String(toToken.blockchain || '').toLowerCase(),
            toToken, expectedInRaw: String(step2Live?.amountOut || activeQuote?.intermediaryRaw || '0'), reserve: s2Reserve,
            preSolLamports: isRelaySolDex ? preSolSnapshot?.nativeLamports : null,
            preNativeRaw: isRelayEvmDex ? preEvmSnapshot?.nativeRaw : null,
            slippageBps: st.swap.slippageBps
          }) : {};
          recordSwapFollowUpFailure({
            st, wallet, fromToken, toToken, originTxHash: refPrlRes.txHash,
            fallbackDepositAddress: `near_usdc_bridge_${Date.now()}`,
            errorText: toUserFriendlyError(s2Err, '第一阶段已换出 NEAR USDC，第二步跨链失败，请点击继续重试', 'Stage 1 swapped to NEAR USDC; tap Resume for Stage 2'),
            followUp: {
              followUpBridgeOut: {
                originAsset: intents.NEAR_USDC_ASSET_ID,
                hubContract: intents.NEAR_USDC_CONTRACT,
                hubDecimals: 6,
                destinationAsset: step2DestAsset,
                recipient: step2Recip,
                expectedInRaw: sendUsdcRaw,
                slippageBps: st.swap.slippageBps,
                toSymbol: toToken.symbol,
                ...relayFollow
              }
            }
          });
          throw s2Err;
        }
        await intents.submitExternalDepositTxHash({
          depositAddress: step2Live.depositAddress,
          txHash: sendTx.txHash,
          nearSenderAccount: nearId
        }).catch(() => {});
        const nextOrder = bridgeOrderOf({ wallet, fromToken: { ...fromToken, symbol: 'PRL' }, toToken, depositAddress: step2Live.depositAddress, memo: step2Live.memo || null, originTxHash: sendTx.txHash });
        const subBReserve = getTargetChainGasReserveInfo(wallet, fromToken, toToken, st.swap.gasReserveMode || 'auto', activeQuote).selectedReserve;
        if (isRelaySolDex || isRelayEvmDex) {
          Object.assign(nextOrder, destDexFollowUpOf({
            chain: isRelaySolDex ? 'sol' : String(toToken.blockchain || '').toLowerCase(),
            toToken, expectedInRaw: String(step2Live.amountOut || '0'), reserve: subBReserve,
            preSolLamports: isRelaySolDex ? String(preSolSnapshot?.nativeLamports || '0') : null,
            preNativeRaw: isRelayEvmDex ? String(preEvmSnapshot?.nativeRaw || '0') : null,
            slippageBps: st.swap.slippageBps
          }));
        }
        st.swap.activeOrder = nextOrder;
        if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
        recordWalletActivity(wallet, {
          type: 'swap',
          symbol: fromToken.symbol,
          toSymbol: toToken.symbol,
          chain: fromToken.blockchain,
          amount: amt,
          txHash: sendTx.txHash,
          title: `${fromToken.symbol} ➔ ${toToken.symbol}`
        });
        renderSwapOrderCard();
        startSwapPolling(st.swap.activeOrder);
        advanceStep(1, 'done', { txHash: sendTx.txHash, chain: 'near' });
        stepper.finish(true, { text: t('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'), inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
        showToast(`✅ ${t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min')}`);
        return;
      }

      // Sub-route C: Non-Ref token (e.g. SOL / ETH / BNB / QTC) -> PRL (Step 1: 1Click -> NEAR USDC, Step 2 follow-up: Ref USDC -> PRL [+ Stage 3 -> Pearl L1])
      if (!isDirect1ClickPrl && !originIsPrl && destIsPrl && (fromToken.blockchain !== 'near' || st.swap.quoteData?.compositeType === 'EXTERNAL_TO_PRL')) {
        const destNeedsPearlBridge = toToken.blockchain === 'prl';
        const liveQuote = await intents.quoteIntentSwapOrWithdraw({
          originAsset: fromToken.assetId,
          destinationAsset: intents.NEAR_USDC_ASSET_ID,
          amountRaw,
          slippageBps: st.swap.slippageBps,
          recipient: nearId,
          refundTo,
          depositType: 'ORIGIN_CHAIN',
          recipientType: 'DESTINATION_CHAIN',
          appFeeBps: destNeedsPearlBridge ? 0 : 25,
          dry: false
        });
        requireBridgeDepositOf(liveQuote, 'origin_deposit', '创建跨链第一步订单失败', 'Failed to create step 1 cross-chain order');
        advanceStep(0, 'active');
        const txRes = await broadcastOriginDepositTx({
          wallet,
          fromToken,
          amt: amtStr,
          avail,
          depositAddress: liveQuote.depositAddress,
          gasOverride: originGasOverride
        });
        requireSwapTxHashOf(txRes, 'origin_deposit');
        advanceStep(0, 'done', { txHash: txRes.txHash, chain: fromToken.blockchain });
        if (flowPlan.steps.length > 1) advanceStep(1, 'active');
        stepper.finish(true, { text: t('已从源链转出，目标链预计 1–3 分钟到账，可在下方查看进度', 'Sent from origin chain. Arriving in ~1–3 min — track progress below.'), inTransit: true, doneTitle: t('已转出，等待到账', 'Sent · Waiting for Arrival') });
        st.swap.activeOrder = {
          walletId: wallet.id,
          depositAddress: liveQuote.depositAddress,
          memo: liveQuote.memo || null,
          status: 'PENDING_DEPOSIT',
          fromSymbol: fromToken.symbol,
          toSymbol: toToken.symbol || 'PRL',
          originTxHash: txRes.txHash,
          autoBroadcasted: true,
          createdAt: Date.now(),
          followUpRefSwap: {
            tokenIn: intents.NEAR_USDC_CONTRACT,
            tokenOut: intents.PRL_NEAR_CONTRACT,
            amountUsdcRaw: liveQuote.amountOut,
            slippageBps: st.swap.slippageBps,
            inputDecimals: 6,
            tokenSymbol: 'USDC',
            followUpBridgeOut: destNeedsPearlBridge ? {
              originAsset: intents.PRL_NEAR_ASSET_ID,
              destinationAsset: intents.PRL_PEARL_ASSET_ID,
              hubContract: intents.PRL_NEAR_CONTRACT,
              hubDecimals: 8,
              hubSymbol: 'PRL',
              recipient
            } : null
          }
        };
        if (typeof st.saveActiveSwapOrder === 'function') st.saveActiveSwapOrder(st.swap.activeOrder);
        recordWalletActivity(wallet, {
          type: 'swap',
          symbol: fromToken.symbol,
          toSymbol: toToken.symbol || 'PRL',
          chain: fromToken.blockchain,
          amount: amt,
          txHash: txRes.txHash,
          title: `${fromToken.symbol} ➔ ${toToken.symbol || 'PRL'}`
        });
        await intents.submitExternalDepositTxHash({
          depositAddress: liveQuote.depositAddress,
          txHash: txRes.txHash,
          nearSenderAccount: nearId
        }).catch(() => {});
        renderSwapOrderCard();
        startSwapPolling(st.swap.activeOrder);
        showToast(`✅ ${t('已从源链转出，目标链预计 1–3 分钟到账', 'Sent from origin chain. Arriving in ~1–3 min')}`);
        return;
      }

