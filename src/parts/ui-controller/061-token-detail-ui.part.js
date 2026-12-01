  // ==================== Token Detail Sheet：数据整形（渲染由 Preact 独占） ====================
  // 视图唯一实现在 src/app/components/TokenDetailPanel.jsx（applyTokenDetailSheet）；
  // 本分片只负责「取钱包 → 聚合组 → 格式化」，把视图模型推进去，不再自建任何 DOM/HTML。

  let _tokenDetailRenderWarned = false;

  function getTokenDetailSheetBridge() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const bridge = g ? g.__NEARCA_TOKEN_DETAIL_SHEET__ : null;
    return bridge && typeof bridge.apply === 'function' ? bridge : null;
  }

  function buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn) {
    const tokens = getTokens();
    if (!wallet || !symKey) {
      _lastTokenDetailMergedItems = [];
      return { items: [], symKey: '', loading: false, partialUnavailable: false, isEn };
    }
    const items = getMergedTokenHistoryItems(wallet, symKey, chainFilter);
    _lastTokenDetailMergedItems = items;
    return {
      items,
      symKey,
      loading: Boolean(_tokenDetailState.historyLoading),
      partialUnavailable: Boolean(_tokenDetailState.historyPartialUnavailable),
      isEn,
      resolveTxDisplayParts,
      formatRelativeActivityTime,
      formatActivityTime,
      formatTxConfirmBadgeText,
      getChainMeta: (bc) => (tokens && typeof tokens.getChainMeta === 'function' ? tokens.getChainMeta(bc) : null)
    };
  }

  function buildTokenDetailViewModel() {
    const st = getState();
    const tokens = getTokens();
    const contracts = getContracts();
    const wallet = st.getActiveWallet();
    if (!wallet || !_tokenDetailState.symbolKey) return null;

    const group = resolveTokenDetailGroup(wallet, _tokenDetailState.symbolKey);
    if (!group) return null;

    const symKey = group.symbolKey;
    const validChains = new Set(group.entries.map((e) => e.blockchain));
    let chainFilter = _tokenDetailState.chainFilter || 'all';
    if (chainFilter !== 'all' && !validChains.has(chainFilter)) {
      chainFilter = 'all';
      _tokenDetailState.chainFilter = 'all';
    }

    const activeEntry = resolveTokenDetailActiveEntry(group, chainFilter);
    const activeChain = chainFilter !== 'all'
      ? chainFilter
      : (activeEntry ? activeEntry.blockchain : 'near');
    const isEn = st.lang === 'en';

    const chainTotals = new Map();
    for (const e of group.entries) {
      const bc = e.blockchain;
      if (!chainTotals.has(bc)) {
        chainTotals.set(bc, { blockchain: bc, balance: null });
      }
      if (typeof e.balance === 'number' && Number.isFinite(e.balance)) {
        const cur = chainTotals.get(bc);
        cur.balance = (cur.balance === null ? 0 : cur.balance) + e.balance;
      }
    }
    const chainItems = [
      { chain: 'all', label: '' },
      ...Array.from(chainTotals.values()).map((ct) => {
        const meta = tokens.getChainMeta(ct.blockchain);
        const balSuffix = typeof ct.balance === 'number' && ct.balance > 0 ? ` · ${formatBal(ct.balance, 4)}` : '';
        return {
          chain: ct.blockchain,
          label: (meta.shortName || meta.name) + balSuffix
        };
      })
    ];

    const scopedEntries = chainFilter === 'all'
      ? group.entries
      : group.entries.filter((e) => e.blockchain === chainFilter);
    let anyLoaded = false;
    let balSum = 0;
    for (const e of scopedEntries) {
      if (typeof e.balance === 'number' && Number.isFinite(e.balance)) {
        anyLoaded = true;
        balSum += e.balance;
      }
    }
    const displayBal = anyLoaded ? balSum : null;
    const displayUsd = (displayBal !== null && group.price !== null) ? displayBal * group.price : null;

    const recvAddr = getWalletDefaultRecipientForChain(wallet, activeChain) || '';
    const explorerUrl = getExplorerAddressUrl(activeChain, recvAddr);
    const explorerVisible = Boolean(recvAddr) && isValidHttpsUrl(explorerUrl);

    const showBreakdown = chainFilter === 'all';
    const breakdownEntries = showBreakdown
      ? [...group.entries].sort((a, b) => {
        const ba = typeof a.balance === 'number' ? a.balance : -1;
        const bb = typeof b.balance === 'number' ? b.balance : -1;
        return bb - ba;
      })
      : [];

    const allPools = (st.staking && st.staking.pools) || (contracts && contracts.STAKING_POOLS) || [];
    const matchedPools = allPools.filter((p) => {
      if (!p) return false;
      const symMatch = String(p.inSymbol || '').toUpperCase() === symKey || String(p.outSymbol || '').toUpperCase() === symKey;
      if (!symMatch) return false;
      if (chainFilter !== 'all' && String(p.chain || '').toLowerCase() !== chainFilter) return false;
      return true;
    });
    const earnPools = matchedPools.map((p) => ({
      ...p,
      catMeta: getPoolCategoryMeta(p),
      iconUrl: getPoolIconUrl(p),
      apyText: formatPoolApyText(p)
    }));

    const history = buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn);

    return {
      symbol: group.symbol,
      icon: { symbol: group.symbol, blockchain: activeChain, showChainBadge: chainFilter !== 'all' },
      chains: {
        items: chainItems,
        activeChain: chainFilter,
        onSelectChain: (ch) => setTokenDetailChain(ch)
      },
      balanceText: displayBal !== null ? formatBal(displayBal, 6) : '--',
      usdText: displayUsd !== null ? formatUsd(displayUsd) : '--',
      addrVisible: chainFilter !== 'all',
      addrText: recvAddr || '--',
      explorerHref: explorerVisible ? explorerUrl : '#',
      explorerVisible,
      breakdownVisible: showBreakdown,
      breakdown: {
        entries: breakdownEntries,
        symbol: group.symbol,
        isEn,
        formatBal,
        getChainMeta: (bc) => tokens.getChainMeta(bc)
      },
      earnVisible: earnPools.length > 0,
      earn: {
        pools: earnPools,
        isEn,
        onOpenPool: (pid) => openTokenDetailPool(pid)
      },
      historyAllVisible: history.items.length > 0,
      history,
      priceText: group.price !== null ? formatTokenPrice(group.price) : '--'
    };
  }

  function renderTokenDetailSheet() {
    const view = buildTokenDetailViewModel();
    if (!view) return false;
    const bridge = getTokenDetailSheetBridge();
    if (!bridge) {
      // Preact 独占渲染：缺桥等于 UI 未加载，旧层不再自建 DOM（丢一帧好过双渲染）。
      if (!_tokenDetailRenderWarned) {
        _tokenDetailRenderWarned = true;
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[token-detail] Preact 面板未加载，代币详情页保持空态');
        }
      }
      return false;
    }
    return bridge.apply(view);
  }

  function tokenDetailAction(actionType) {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet || !_tokenDetailState.symbolKey) return;
    const group = resolveTokenDetailGroup(wallet, _tokenDetailState.symbolKey);
    if (!group) return;
    const entry = resolveTokenDetailActiveEntry(group, _tokenDetailState.chainFilter);
    if (!entry) return;

    const act = String(actionType || '').toLowerCase();
    if (act === 'send') {
      quickActionSendFromEntry(group.symbol, entry.blockchain, entry.assetId, entry.contractAddress || '');
      return;
    }
    if (act === 'receive') {
      const bc = String(entry.blockchain || 'near').toLowerCase();
      const receiveNet = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'].includes(bc) ? 'evm' : bc;
      closeAllSheets();
      openReceiveSheet(receiveNet);
      return;
    }
    if (act === 'swap' || act === 'bridge') {
      closeAllSheets();
      quickActionSwapFromEntry(entry.assetId, entry.blockchain, entry.contractAddress || '');
      if (act === 'bridge') {
        const catalog = getSwapTokenCatalog();
        const alt = catalog.find((c) =>
          c &&
          String(c.symbol || '').toUpperCase() === group.symbolKey &&
          String(c.blockchain || '').toLowerCase() !== String(entry.blockchain || '').toLowerCase()
        ) || catalog.find((c) => c && String(c.blockchain || '').toLowerCase() !== String(entry.blockchain || '').toLowerCase());
        if (alt) {
          st.swap.toAssetId = alt.assetId;
          st.swap.recipientAddress = '';
          renderSwapView();
        }
      }
    }
  }

  function copyTokenDetailAddress() {
    const st = getState();
    const tokens = getTokens();
    const wallet = st.getActiveWallet();
    if (!wallet || !_tokenDetailState.symbolKey) return;
    const group = resolveTokenDetailGroup(wallet, _tokenDetailState.symbolKey);
    const entry = group ? resolveTokenDetailActiveEntry(group, _tokenDetailState.chainFilter) : null;
    const activeChain = _tokenDetailState.chainFilter !== 'all'
      ? _tokenDetailState.chainFilter
      : (entry ? entry.blockchain : 'near');
    const addr = getWalletDefaultRecipientForChain(wallet, activeChain);
    if (addr) {
      const meta = tokens.getChainMeta(activeChain);
      copyText(addr, `${meta.shortName || activeChain.toUpperCase()} ${t('收款地址', 'Address')}`);
    }
  }

  const _blockscoutBlockedUntil = {};
  const EVM_LOGS_FALLBACK_RPCS = {
    base: 'https://base-rpc.publicnode.com',
    arb: 'https://arb1.arbitrum.io/rpc',
    pol: 'https://polygon-bor-rpc.publicnode.com',
    arc: 'https://rpc.mainnet.arc.io'
  };
  const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

  async function fetchExplorerJsonWithStatus(url, options = {}, timeoutMs = 6000) {
    const infra = getInfra();
    if (!infra) return { ok: false, status: 0, data: null };
    try {
      const res = await infra.requestJson(url, options, timeoutMs);
      if (!res || !res.ok) return { ok: false, status: (res && res.status) || 0, data: null };
      if (!res.data) return { ok: false, status: 403, data: null };
      return { ok: true, status: res.status || 200, data: res.data };
    } catch (_) {
      return { ok: false, status: 0, data: null };
    }
  }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
    const res = await fetchExplorerJsonWithStatus(url, options, timeoutMs);
    return res.ok ? res.data : null;
  }

  async function fetchEvmTransferLogsFallbackAsync(evmChain, evmAddr, contractAddress, decimals, symKey) {
    const rpcUrl = EVM_LOGS_FALLBACK_RPCS[evmChain];
    if (!rpcUrl || !evmAddr || !contractAddress || !/^0x[0-9a-fA-F]{40}$/.test(evmAddr) || !/^0x[0-9a-fA-F]{40}$/.test(contractAddress)) {
      return null;
    }
    const rpcCall = async (method, params) => {
      const res = await fetchExplorerJsonWithStatus(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      }, 6000);
      return res.ok && res.data && res.data.result !== undefined ? res.data.result : null;
    };
    const latestHex = await rpcCall('eth_blockNumber', []);
    if (!latestHex) return null;
    const latestNum = parseInt(String(latestHex), 16);
    if (!Number.isFinite(latestNum) || latestNum <= 0) return null;
    const fromHex = '0x' + Math.max(0, latestNum - 2000).toString(16);
    const paddedAddr = '0x' + evmAddr.toLowerCase().replace(/^0x/, '').padStart(64, '0');
    const [outLogs, inLogs] = await Promise.all([
      rpcCall('eth_getLogs', [{ address: contractAddress, fromBlock: fromHex, toBlock: 'latest', topics: [ERC20_TRANSFER_TOPIC, paddedAddr] }]),
      rpcCall('eth_getLogs', [{ address: contractAddress, fromBlock: fromHex, toBlock: 'latest', topics: [ERC20_TRANSFER_TOPIC, null, paddedAddr] }])
    ]);
    if (!Array.isArray(outLogs) && !Array.isArray(inLogs)) return null;
    const partial = !Array.isArray(outLogs) || !Array.isArray(inLogs);
    const allLogs = [...(Array.isArray(outLogs) ? outLogs : []), ...(Array.isArray(inLogs) ? inLogs : [])];
    const uniqueBlocks = Array.from(new Set(allLogs.map((l) => l && l.blockNumber).filter(Boolean))).slice(0, 12);
    const blockTsMap = {};
    await Promise.all(uniqueBlocks.map(async (bn) => {
      const blk = await rpcCall('eth_getBlockByNumber', [bn, false]).catch(() => null);
      if (blk && blk.timestamp) {
        const ts = parseInt(String(blk.timestamp), 16);
        if (Number.isFinite(ts) && ts > 0) blockTsMap[bn] = ts;
      }
    }));
    const addrLower = evmAddr.toLowerCase();
    const seenLog = new Set();
    const out = [];
    for (const lg of allLogs) {
      if (!lg || !lg.transactionHash) continue;
      const logKey = `${lg.transactionHash}_${lg.logIndex || out.length}`;
      if (seenLog.has(logKey)) continue;
      seenLog.add(logKey);
      const topics = Array.isArray(lg.topics) ? lg.topics : [];
      const fromTopic = topics[1] ? ('0x' + String(topics[1]).slice(-40)).toLowerCase() : '';
      const toTopic = topics[2] ? ('0x' + String(topics[2]).slice(-40)).toLowerCase() : '';
      const isIn = fromTopic !== addrLower;
      let amtVal = null;
      try {
        const rawBig = BigInt(lg.data && lg.data !== '0x' ? lg.data : '0x0');
        amtVal = Number(rawBig) / (10 ** (decimals ?? 18));
      } catch (_) {}
      out.push({
        id: `${evmChain}_log_${lg.transactionHash}_${lg.logIndex || out.length}`,
        type: isIn ? 'receive' : 'send',
        symbol: symKey,
        chain: evmChain,
        amount: Number.isFinite(amtVal) ? amtVal : null,
        txHash: lg.transactionHash,
        title: isIn ? `${t('来自', 'From')} ${shortenAddr(fromTopic)}` : `${t('至', 'To')} ${shortenAddr(toTopic)}`,
        timestamp: lg.blockNumber && blockTsMap[lg.blockNumber] ? blockTsMap[lg.blockNumber] : null
      });
    }
    if (partial) out._partial = true;
    return out;
  }

  async function fetchTokenDetailHistoryAsync() {
    const st = getState();
    const wallet = st.getActiveWallet();
    const symKey = _tokenDetailState.symbolKey;
    const chainFilter = _tokenDetailState.chainFilter || 'all';
    if (!wallet || !symKey) return;

    const group = resolveTokenDetailGroup(wallet, symKey);
    if (!group) return;

    const seq = ++_tokenDetailState.fetchSeq;
    _tokenDetailState.historyLoading = true;
    _tokenDetailState.historyPartialUnavailable = false;
    renderTokenDetailSheet();

    const targetChains = chainFilter !== 'all'
      ? [chainFilter]
      : Array.from(new Set(group.entries.map((e) => e.blockchain)));

    const nearId = wallet.nearNamedAccount || wallet.nearAddress || '';
    const nearContracts = new Set(
      group.entries
        .filter((e) => e.blockchain === 'near' && e.contractAddress)
        .map((e) => String(e.contractAddress).toLowerCase())
    );
    const nearDecByContract = new Map(
      group.entries
        .filter((e) => e.blockchain === 'near' && e.contractAddress)
        .map((e) => [String(e.contractAddress).toLowerCase(), e.decimals || 8])
    );

    const tasks = [];

    if (targetChains.includes('near') && nearId) {
      if (symKey !== 'NEAR') {
        tasks.push((async () => {
          const data = await fetchJsonWithTimeout(`https://api.nearblocks.io/v1/account/${encodeURIComponent(nearId)}/ft-txns?per_page=12`);
          const txns = Array.isArray(data && data.txns) ? data.txns : [];
          const out = [];
          for (const tx of txns) {
            const ftSym = String((tx.ft && tx.ft.symbol) || (tx.ft_meta && tx.ft_meta.symbol) || '').toUpperCase();
            const contractId = String(tx.contract || tx.affected_account_id || '').toLowerCase();
            if (ftSym !== symKey && !nearContracts.has(contractId)) continue;
            const dec = Number((tx.ft && tx.ft.decimals) || nearDecByContract.get(contractId) || 8);
            const deltaNum = Number(tx.delta_amount || 0);
            const isIn = deltaNum >= 0;
            const amtVal = Number.isFinite(deltaNum) ? Math.abs(deltaNum) / (10 ** dec) : null;
            const ts = tx.block_timestamp ? Math.floor(Number(tx.block_timestamp) / 1e9) : null;
            out.push({
              id: `nb_ft_${tx.transaction_hash}`,
              type: isIn ? 'receive' : 'send',
              symbol: symKey,
              chain: 'near',
              amount: amtVal,
              txHash: tx.transaction_hash || '',
              title: tx.involved_account_id ? `${isIn ? t('来自', 'From') : t('发送至', 'To')} ${shortenAddr(tx.involved_account_id)}` : t('NEAR 代币转账', 'NEAR Token Transfer'),
              timestamp: ts
            });
          }
          return out;
        })());
      }

      tasks.push((async () => {
        const data = await fetchJsonWithTimeout(`https://api.nearblocks.io/v1/account/${encodeURIComponent(nearId)}/txns?per_page=12`);
        const txns = Array.isArray(data && data.txns) ? data.txns : [];
        const out = [];
        for (const tx of txns) {
          const actions = Array.isArray(tx.actions) ? tx.actions : [];
          const methods = actions.map((a) => String(a && a.method || '').toLowerCase()).filter(Boolean);
          let type = '';
          let title = '';
          if (methods.includes('deposit_and_stake') || methods.includes('stake')) {
            if (symKey !== 'NEAR') continue;
            type = 'stake';
            title = tx.receiver_account_id || 'NEAR Stake';
          } else if (methods.includes('unstake') || methods.includes('unstake_all') || methods.includes('withdraw_all')) {
            if (symKey !== 'NEAR') continue;
            type = 'unstake';
            title = tx.receiver_account_id || 'NEAR Unstake';
          } else if (methods.includes('ft_transfer_call') || methods.includes('swap')) {
            if (symKey !== 'NEAR' && !nearContracts.has(String(tx.receiver_account_id || '').toLowerCase())) continue;
            type = 'swap';
            title = tx.receiver_account_id || 'NEAR Swap';
          } else if (symKey === 'NEAR') {
            const isOut = String(tx.signer_account_id || '').toLowerCase() === nearId.toLowerCase();
            type = isOut ? 'send' : 'receive';
            title = isOut
              ? `${t('至', 'To')} ${shortenAddr(tx.receiver_account_id)}`
              : `${t('来自', 'From')} ${shortenAddr(tx.signer_account_id)}`;
          } else {
            continue;
          }
          const depRaw = tx.actions_agg && tx.actions_agg.deposit ? Number(tx.actions_agg.deposit) : 0;
          const amtVal = symKey === 'NEAR' && Number.isFinite(depRaw) && depRaw > 0 ? depRaw / 1e24 : null;
          const ts = tx.block_timestamp ? Math.floor(Number(tx.block_timestamp) / 1e9) : null;
          out.push({
            id: `nb_tx_${tx.transaction_hash}`,
            type,
            symbol: symKey,
            chain: 'near',
            amount: amtVal,
            txHash: tx.transaction_hash || '',
            title,
            timestamp: ts
          });
        }
        return out;
      })());
    }

    if (targetChains.includes('prl') && wallet.address) {
      tasks.push((async () => {
        const data = await fetchJsonWithTimeout(`https://api.prlscan.com/v1/addresses/${encodeURIComponent(wallet.address)}/txs?limit=25`);
        const txs = Array.isArray(data) ? data : (Array.isArray(data && data.txs) ? data.txs : (Array.isArray(data && data.items) ? data.items : []));
        return txs.map((tx) => {
          const deltaGrains = Number(tx.delta_grains || 0);
          const feeGrains = Number(tx.fee_grains || 0);
          const delta = deltaGrains / 1e8;
          const feePrl = Number.isFinite(feeGrains) && feeGrains > 0 ? feeGrains / 1e8 : null;
          const isCoinbase = Boolean(tx.is_coinbase);
          const type = delta >= 0 ? 'receive' : 'send';
          const displayAmt = type === 'send' && feePrl !== null && Math.abs(delta) > feePrl
            ? (Math.abs(delta) - feePrl)
            : Math.abs(delta);
          const rawTime = tx.time !== undefined ? tx.time : (tx.timestamp !== undefined ? tx.timestamp : tx.block_time);
          const tsNum = typeof rawTime === 'number'
            ? (rawTime > 1e12 ? Math.floor(rawTime / 1000) : rawTime)
            : (rawTime ? Math.floor(Date.parse(rawTime) / 1000) : null);
          return {
            id: `prl_${tx.txid || tx.hash}`,
            type,
            symbol: 'PRL',
            chain: 'prl',
            amount: Number.isFinite(displayAmt) ? displayAmt : null,
            netAmount: Number.isFinite(delta) ? delta : null,
            fee: feePrl,
            blockHeight: tx.block_height ?? null,
            confirmations: tx.confirmations ?? null,
            status: tx.status || 'confirmed',
            txHash: tx.txid || tx.hash || '',
            title: tx.type_label || (isCoinbase ? t('区块挖矿奖励', 'Mining Reward') : t('Pearl L1 转账', 'Pearl L1 Transfer')),
            timestamp: Number.isFinite(tsNum) ? tsNum : null
          };
        });
      })());
    }

    if (targetChains.includes('sol') && wallet.solAddress && symKey === 'SOL') {
      tasks.push((async () => {
        const data = await fetchJsonWithTimeout('https://solana-rpc.publicnode.com', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'getSignaturesForAddress',
            params: [wallet.solAddress, { limit: 10 }]
          })
        });
        const sigs = Array.isArray(data && data.result) ? data.result : [];
        return sigs.map((s) => ({
          id: `sol_${s.signature}`,
          type: s.err ? 'failed' : 'tx',
          symbol: 'SOL',
          chain: 'sol',
          amount: null,
          txHash: s.signature || '',
          title: s.err ? t('Solana 交易失败', 'Solana Tx Failed') : t('Solana 链上交易', 'Solana Transaction'),
          timestamp: s.blockTime || null
        }));
      })());
    }

    const BLOCKSCOUT_BASES = {
      eth: 'https://eth.blockscout.com',
      base: 'https://base.blockscout.com',
      arb: 'https://arbitrum.blockscout.com',
      op: 'https://optimism.blockscout.com',
      pol: 'https://polygon.blockscout.com',
      arc: 'https://explorer.arc.io'
    };
    let partialUnavailable = false;
    const evmAddr = wallet.evmPrivateKey
      ? (wallet.evmAddress || wallet.mpcEvmAddress)
      : (wallet.mpcEvmAddress || wallet.evmAddress);
    if (evmAddr) {
      for (const [evmChain, baseUrl] of Object.entries(BLOCKSCOUT_BASES)) {
        if (!targetChains.includes(evmChain)) continue;
        tasks.push((async () => {
          const isNativeOnChain = (evmChain === 'arc' && symKey === 'USDC') || (['eth', 'base', 'arb', 'op'].includes(evmChain) && symKey === 'ETH') || (evmChain === 'pol' && symKey === 'POL');
          const tryLogsFallback = async () => {
            if (evmChain === 'arc' && symKey === 'USDC') {
              const arcLogs = await fetchEvmTransferLogsFallbackAsync('arc', evmAddr, '0x3600000000000000000000000000000000000000', 6, symKey);
              if (arcLogs === null || arcLogs._partial) partialUnavailable = true;
              return arcLogs || [];
            }
            const entry = group.entries.find((e) => e.blockchain === evmChain && e.contractAddress && e.contractAddress.toLowerCase() !== '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');
            if (entry && !isNativeOnChain) {
              const tokLogs = await fetchEvmTransferLogsFallbackAsync(evmChain, evmAddr, entry.contractAddress, entry.decimals ?? 18, symKey);
              if (tokLogs === null || tokLogs._partial) partialUnavailable = true;
              return tokLogs || [];
            }
            partialUnavailable = true;
            return [];
          };
          if (_blockscoutBlockedUntil[evmChain] > Date.now()) {
            return tryLogsFallback();
          }
          const endpoint = isNativeOnChain
            ? `${baseUrl}/api/v2/addresses/${encodeURIComponent(evmAddr)}/transactions`
            : `${baseUrl}/api/v2/addresses/${encodeURIComponent(evmAddr)}/token-transfers`;
          const res = await fetchExplorerJsonWithStatus(endpoint);
          if (!res.ok) {
            if (res.status === 403 || res.status === 429) {
              _blockscoutBlockedUntil[evmChain] = Date.now() + 10 * 60 * 1000;
              return tryLogsFallback();
            }
            if (res.status === 0 || res.status >= 500) {
              return tryLogsFallback();
            }
            return [];
          }
          const data = res.data;
          const items = Array.isArray(data && data.items) ? data.items : [];
          const addrLower = evmAddr.toLowerCase();
          const out = [];
          for (const it of items) {
            if (!isNativeOnChain) {
              const tokSym = String(it.token && it.token.symbol || '').toUpperCase();
              if (tokSym !== symKey) continue;
              const dec = Number((it.token && it.token.decimals) ?? (it.total && it.total.decimals) ?? 18);
              const rawVal = Number((it.total && it.total.value) || 0);
              const fromHash = String(it.from && it.from.hash || '').toLowerCase();
              const isIn = fromHash !== addrLower;
              out.push({
                id: `${evmChain}_tok_${it.tx_hash || it.transaction_hash}_${out.length}`,
                type: isIn ? 'receive' : 'send',
                symbol: symKey,
                chain: evmChain,
                amount: Number.isFinite(rawVal) ? rawVal / (10 ** dec) : null,
                txHash: it.tx_hash || it.transaction_hash || '',
                title: isIn ? `${t('来自', 'From')} ${shortenAddr(it.from && it.from.hash)}` : `${t('至', 'To')} ${shortenAddr(it.to && it.to.hash)}`,
                timestamp: it.timestamp ? Math.floor(Date.parse(it.timestamp) / 1000) : null
              });
            } else {
              const fromHash = String(it.from && it.from.hash || '').toLowerCase();
              const isIn = fromHash !== addrLower;
              const valNative = Number(it.value || 0) / 1e18;
              out.push({
                id: `${evmChain}_tx_${it.hash}`,
                type: isIn ? 'receive' : 'send',
                symbol: symKey,
                chain: evmChain,
                amount: Number.isFinite(valNative) ? valNative : null,
                txHash: it.hash || '',
                title: isIn ? `${t('来自', 'From')} ${shortenAddr(it.from && it.from.hash)}` : `${t('至', 'To')} ${shortenAddr(it.to && it.to.hash)}`,
                timestamp: it.timestamp ? Math.floor(Date.parse(it.timestamp) / 1000) : null
              });
            }
          }
          return out;
        })());
      }
    }

    if (targetChains.includes('btc') && wallet.btcAddress) {
      tasks.push((async () => {
        const txs = await fetchJsonWithTimeout(`https://mempool.space/api/address/${encodeURIComponent(wallet.btcAddress)}/txs`);
        if (!Array.isArray(txs)) return [];
        const addr = wallet.btcAddress;
        return txs.slice(0, 12).map((tx) => {
          let receivedSats = 0;
          let spentSats = 0;
          for (const vout of (tx.vout || [])) {
            if (vout && vout.scriptpubkey_address === addr) receivedSats += Number(vout.value || 0);
          }
          for (const vin of (tx.vin || [])) {
            if (vin && vin.prevout && vin.prevout.scriptpubkey_address === addr) spentSats += Number(vin.prevout.value || 0);
          }
          const netSats = receivedSats - spentSats;
          const isIn = netSats >= 0;
          return {
            id: `btc_${tx.txid}`,
            type: isIn ? 'receive' : 'send',
            symbol: 'BTC',
            chain: 'btc',
            amount: Math.abs(netSats) / 1e8,
            txHash: tx.txid || '',
            title: tx.status && tx.status.confirmed ? t('已确认', 'Confirmed') : t('内存池待确认', 'Unconfirmed'),
            timestamp: tx.status && tx.status.block_time ? tx.status.block_time : null
          };
        });
      })());
    }

    const chunks = await Promise.all(tasks.map((p) => p.catch(() => [])));
    if (seq !== _tokenDetailState.fetchSeq || st.activeWalletId !== wallet.id) return;

    _tokenDetailState.historyItems = chunks.flat().filter(Boolean);
    _tokenDetailState.historyPartialUnavailable = partialUnavailable;
    _tokenDetailState.historyLoading = false;
    renderTokenDetailSheet();
  }

  let _autoSyncTimer = null;
  let _autoSyncBoundDoc = null;
  let _autoSyncBoundCapApp = null;
  let _autoSyncEnabled = false;
  let _autoSyncPausedByBg = false;
  let _autoSyncLastImmediateAt = 0;

  function runAutoPriceAndBalanceSyncTick() {
    if (typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden)) return false;
    if (typeof document !== 'undefined') {
      if (typeof document.querySelector === 'function' && document.querySelector('.bottom-sheet.open')) return false;
    }
    if (typeof isAppLocked === 'function' && isAppLocked()) return false;
    const st = getState();
    if (!st || !st.getActiveWallet() || _isRefreshing) return false;
    if (st.activeTab === 'hub') return false;
    if (st.activeTab === 'perp' && st.perp && st.perp.subView === 'trade') return false;
    refreshAllBalancesAsync(false);
    return true;
  }

  function stopAutoPriceAndBalanceSync(opts = {}) {
    if (_autoSyncTimer) {
      clearInterval(_autoSyncTimer);
      _autoSyncTimer = null;
    }
    if (opts && opts.fromBackground) {
      _autoSyncPausedByBg = true;
    } else {
      _autoSyncEnabled = false;
      _autoSyncPausedByBg = false;
    }
  }

  function resumeAutoPriceAndBalanceSyncOnActive() {
    if (!_autoSyncEnabled) return null;
    if (typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden)) return null;
    if (typeof isAppLocked === 'function' && isAppLocked()) return null;
    const shouldImmediate = _autoSyncPausedByBg || !_autoSyncTimer;
    if (!shouldImmediate && _autoSyncTimer) return _autoSyncTimer;
    _autoSyncPausedByBg = false;
    return startAutoPriceAndBalanceSync({ immediate: shouldImmediate });
  }

  function startAutoPriceAndBalanceSync(opts = {}) {
    if (_autoSyncTimer) {
      clearInterval(_autoSyncTimer);
      _autoSyncTimer = null;
    }
    _autoSyncEnabled = true;
    _autoSyncPausedByBg = false;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && _autoSyncBoundDoc !== document) {
      _autoSyncBoundDoc = document;
      document.addEventListener('visibilitychange', () => {
        const bg = (typeof isAppInBackground === 'function' && isAppInBackground()) || Boolean(document.hidden);
        if (bg) {
          stopAutoPriceAndBalanceSync({ fromBackground: true });
        } else {
          resumeAutoPriceAndBalanceSyncOnActive();
        }
      });
    }
    const win = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis.window : null);
    const capApp = win && win.Capacitor && win.Capacitor.Plugins && win.Capacitor.Plugins.App ? win.Capacitor.Plugins.App : null;
    if (capApp && typeof capApp.addListener === 'function' && _autoSyncBoundCapApp !== capApp) {
      _autoSyncBoundCapApp = capApp;
      try {
        capApp.addListener('appStateChange', (stateInfo) => {
          const isActive = Boolean(stateInfo && stateInfo.isActive);
          if (typeof setCapAppBackgrounded === 'function') setCapAppBackgrounded(!isActive);
          if (!isActive) {
            stopAutoPriceAndBalanceSync({ fromBackground: true });
          } else {
            resumeAutoPriceAndBalanceSyncOnActive();
          }
        });
      } catch (_) {}
    }
    if (typeof isAppInBackground === 'function' ? isAppInBackground() : (typeof document !== 'undefined' && document.hidden)) {
      _autoSyncPausedByBg = true;
      return null;
    }
    if (opts && opts.immediate && !(typeof isAppLocked === 'function' && isAppLocked())) {
      const now = Date.now();
      if (now - _autoSyncLastImmediateAt >= 1500) {
        if (runAutoPriceAndBalanceSyncTick()) {
          _autoSyncLastImmediateAt = now;
        }
      }
    }
    _autoSyncTimer = setInterval(runAutoPriceAndBalanceSyncTick, 30000);
    if (_autoSyncTimer && typeof _autoSyncTimer.unref === 'function') {
      _autoSyncTimer.unref();
    }
    return _autoSyncTimer;
  }

