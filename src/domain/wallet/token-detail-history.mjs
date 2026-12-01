// Domain 层 · 代币详情多链历史抓取、日志回退与本地合并归一（零 DOM / 零 Infra）。
import { defaultT, defaultShortenAddr } from './token-detail-format.mjs';

export * from './token-detail-format.mjs';

export const EVM_LOGS_FALLBACK_RPCS = Object.freeze({
  base: 'https://base-rpc.publicnode.com',
  arb: 'https://arb1.arbitrum.io/rpc',
  pol: 'https://polygon-bor-rpc.publicnode.com',
  arc: 'https://rpc.mainnet.arc.io'
});

export const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const ARC_USDC_PRECOMPILE = '0x3600000000000000000000000000000000000000';
export const BLOCKSCOUT_COOLDOWN_MS = 10 * 60 * 1000;

export const BLOCKSCOUT_BASES = Object.freeze({
  eth: 'https://eth.blockscout.com',
  base: 'https://base.blockscout.com',
  arb: 'https://arbitrum.blockscout.com',
  op: 'https://optimism.blockscout.com',
  pol: 'https://polygon.blockscout.com',
  arc: 'https://explorer.arc.io'
});

/** 合并本地活动与链上远端记录：同 txHash+chain 由链上字段覆写并保留本地 Swap 元数据，按时间倒序。 */
export function getMergedTokenHistoryItems(wallet, symKey, chainFilter = 'all', remoteOverride = null, stateHistoryItems = []) {
  const symUpper = String(symKey || '').toUpperCase();
  const cf = String(chainFilter || 'all').toLowerCase();
  const localList = Array.isArray(wallet && wallet.activityHistory) ? wallet.activityHistory : [];
  const matchedLocal = localList
    .filter((item) => item
      && (String(item.symbol || '').toUpperCase() === symUpper || String(item.toSymbol || '').toUpperCase() === symUpper)
      && (cf === 'all' || String(item.chain || '').toLowerCase() === cf))
    .map((item) => ({ ...item, source: 'local' }));

  const remoteList = Array.isArray(remoteOverride)
    ? remoteOverride
    : (Array.isArray(stateHistoryItems) ? stateHistoryItems : []);
  const byKey = new Map();
  for (const item of matchedLocal) {
    const key = item.txHash ? `${item.txHash.toLowerCase()}_${item.chain || ''}` : item.id;
    if (!byKey.has(key)) byKey.set(key, item);
  }
  for (const remoteItem of remoteList) {
    if (!remoteItem) continue;
    const key = remoteItem.txHash ? `${remoteItem.txHash.toLowerCase()}_${remoteItem.chain || ''}` : remoteItem.id;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        ...existing,
        ...remoteItem,
        type: existing.type === 'swap' ? 'swap' : (remoteItem.type || existing.type),
        toSymbol: existing.toSymbol || remoteItem.toSymbol || '',
        toAmount: existing.toAmount ?? remoteItem.toAmount ?? null,
        source: remoteItem.source || 'onchain'
      });
    } else {
      byKey.set(key, remoteItem);
    }
  }
  return Array.from(byKey.values()).sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
}

async function fetchJsonOrNull(requestJson, url, options = {}, timeoutMs = 6000) {
  if (typeof requestJson !== 'function') return null;
  const res = await requestJson(url, options, timeoutMs);
  return res && res.ok ? res.data : null;
}

/** EVM Blockscout 受限或超时后的 eth_getLogs 双向 Transfer 日志回退抓取。 */
export async function fetchEvmTransferLogsFallback({
  evmChain, evmAddr, contractAddress, decimals, symKey,
  requestJson, t = defaultT, shortenAddr = defaultShortenAddr
} = {}) {
  const rpcUrl = EVM_LOGS_FALLBACK_RPCS[evmChain];
  if (!rpcUrl || !evmAddr || !contractAddress || !/^0x[0-9a-fA-F]{40}$/.test(evmAddr) || !/^0x[0-9a-fA-F]{40}$/.test(contractAddress)) {
    return null;
  }
  if (typeof requestJson !== 'function') return null;
  const rpcCall = async (method, params) => {
    const res = await requestJson(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    }, 6000);
    return res && res.ok && res.data && res.data.result !== undefined ? res.data.result : null;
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
    const ts = blk && blk.timestamp ? parseInt(String(blk.timestamp), 16) : 0;
    if (Number.isFinite(ts) && ts > 0) blockTsMap[bn] = ts;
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
      amtVal = Number(BigInt(lg.data && lg.data !== '0x' ? lg.data : '0x0')) / (10 ** (decimals ?? 18));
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

function buildNearHistoryTasks({ wallet, group, symKey, requestJson, t, shortenAddr }) {
  const nearId = wallet.nearNamedAccount || wallet.nearAddress || '';
  if (!nearId) return [];
  const entries = (group && Array.isArray(group.entries) ? group.entries : []).filter((e) => e.blockchain === 'near' && e.contractAddress);
  const nearContracts = new Set(entries.map((e) => String(e.contractAddress).toLowerCase()));
  const nearDecByContract = new Map(entries.map((e) => [String(e.contractAddress).toLowerCase(), e.decimals || 8]));
  const tasks = [];

  if (symKey !== 'NEAR') {
    tasks.push((async () => {
      const data = await fetchJsonOrNull(requestJson, `https://api.nearblocks.io/v1/account/${encodeURIComponent(nearId)}/ft-txns?per_page=12`);
      const out = [];
      for (const tx of (Array.isArray(data && data.txns) ? data.txns : [])) {
        const ftSym = String((tx.ft && tx.ft.symbol) || (tx.ft_meta && tx.ft_meta.symbol) || '').toUpperCase();
        const contractId = String(tx.contract || tx.affected_account_id || '').toLowerCase();
        if (ftSym !== symKey && !nearContracts.has(contractId)) continue;
        const dec = Number((tx.ft && tx.ft.decimals) || nearDecByContract.get(contractId) || 8);
        const deltaNum = Number(tx.delta_amount || 0);
        const isIn = deltaNum >= 0;
        out.push({
          id: `nb_ft_${tx.transaction_hash}`,
          type: isIn ? 'receive' : 'send',
          symbol: symKey,
          chain: 'near',
          amount: Number.isFinite(deltaNum) ? Math.abs(deltaNum) / (10 ** dec) : null,
          txHash: tx.transaction_hash || '',
          title: tx.involved_account_id ? `${isIn ? t('来自', 'From') : t('发送至', 'To')} ${shortenAddr(tx.involved_account_id)}` : t('NEAR 代币转账', 'NEAR Token Transfer'),
          timestamp: tx.block_timestamp ? Math.floor(Number(tx.block_timestamp) / 1e9) : null
        });
      }
      return out;
    })());
  }

  tasks.push((async () => {
    const data = await fetchJsonOrNull(requestJson, `https://api.nearblocks.io/v1/account/${encodeURIComponent(nearId)}/txns?per_page=12`);
    const out = [];
    for (const tx of (Array.isArray(data && data.txns) ? data.txns : [])) {
      const methods = (Array.isArray(tx.actions) ? tx.actions : []).map((a) => String((a && a.method) || '').toLowerCase()).filter(Boolean);
      let type = '', title = '';
      if (methods.includes('deposit_and_stake') || methods.includes('stake')) {
        if (symKey !== 'NEAR') continue;
        type = 'stake'; title = tx.receiver_account_id || 'NEAR Stake';
      } else if (methods.includes('unstake') || methods.includes('unstake_all') || methods.includes('withdraw_all')) {
        if (symKey !== 'NEAR') continue;
        type = 'unstake'; title = tx.receiver_account_id || 'NEAR Unstake';
      } else if (methods.includes('ft_transfer_call') || methods.includes('swap')) {
        if (symKey !== 'NEAR' && !nearContracts.has(String(tx.receiver_account_id || '').toLowerCase())) continue;
        type = 'swap'; title = tx.receiver_account_id || 'NEAR Swap';
      } else if (symKey === 'NEAR') {
        const isOut = String(tx.signer_account_id || '').toLowerCase() === nearId.toLowerCase();
        type = isOut ? 'send' : 'receive';
        title = isOut ? `${t('至', 'To')} ${shortenAddr(tx.receiver_account_id)}` : `${t('来自', 'From')} ${shortenAddr(tx.signer_account_id)}`;
      } else { continue; }
      const depRaw = tx.actions_agg && tx.actions_agg.deposit ? Number(tx.actions_agg.deposit) : 0;
      out.push({
        id: `nb_tx_${tx.transaction_hash}`, type, symbol: symKey, chain: 'near',
        amount: symKey === 'NEAR' && Number.isFinite(depRaw) && depRaw > 0 ? depRaw / 1e24 : null,
        txHash: tx.transaction_hash || '', title,
        timestamp: tx.block_timestamp ? Math.floor(Number(tx.block_timestamp) / 1e9) : null
      });
    }
    return out;
  })());
  return tasks;
}

function normalizePearlTx(tx, t) {
  const delta = Number(tx.delta_grains || 0) / 1e8;
  const feeGrains = Number(tx.fee_grains || 0);
  const feePrl = Number.isFinite(feeGrains) && feeGrains > 0 ? feeGrains / 1e8 : null;
  const type = delta >= 0 ? 'receive' : 'send';
  const displayAmt = type === 'send' && feePrl !== null && Math.abs(delta) > feePrl ? Math.abs(delta) - feePrl : Math.abs(delta);
  const rawTime = tx.time !== undefined ? tx.time : (tx.timestamp !== undefined ? tx.timestamp : tx.block_time);
  const tsNum = typeof rawTime === 'number'
    ? (rawTime > 1e12 ? Math.floor(rawTime / 1000) : rawTime)
    : (rawTime ? Math.floor(Date.parse(rawTime) / 1000) : null);
  return {
    id: `prl_${tx.txid || tx.hash}`, type, symbol: 'PRL', chain: 'prl',
    amount: Number.isFinite(displayAmt) ? displayAmt : null,
    netAmount: Number.isFinite(delta) ? delta : null,
    fee: feePrl, blockHeight: tx.block_height ?? null, confirmations: tx.confirmations ?? null,
    status: tx.status || 'confirmed', txHash: tx.txid || tx.hash || '',
    title: tx.type_label || (tx.is_coinbase ? t('区块挖矿奖励', 'Mining Reward') : t('Pearl L1 转账', 'Pearl L1 Transfer')),
    timestamp: Number.isFinite(tsNum) ? tsNum : null
  };
}

function normalizeBlockscoutItems(items, evmChain, evmAddr, symKey, isNativeOnChain, t, shortenAddr) {
  const addrLower = evmAddr.toLowerCase();
  const out = [];
  for (const it of items) {
    const fromAddr = it && it.from && it.from.hash;
    const toAddr = it && it.to && it.to.hash;
    const isIn = String(fromAddr || '').toLowerCase() !== addrLower;
    const title = isIn ? `${t('来自', 'From')} ${shortenAddr(fromAddr)}` : `${t('至', 'To')} ${shortenAddr(toAddr)}`;
    const timestamp = it && it.timestamp ? Math.floor(Date.parse(it.timestamp) / 1000) : null;
    if (!isNativeOnChain) {
      if (String((it.token && it.token.symbol) || '').toUpperCase() !== symKey) continue;
      const dec = Number((it.token && it.token.decimals) ?? (it.total && it.total.decimals) ?? 18);
      const rawVal = Number((it.total && it.total.value) || 0);
      out.push({
        id: `${evmChain}_tok_${it.tx_hash || it.transaction_hash}_${out.length}`,
        type: isIn ? 'receive' : 'send', symbol: symKey, chain: evmChain,
        amount: Number.isFinite(rawVal) ? rawVal / (10 ** dec) : null,
        txHash: it.tx_hash || it.transaction_hash || '', title, timestamp
      });
    } else {
      const valNative = Number(it.value || 0) / 1e18;
      out.push({
        id: `${evmChain}_tx_${it.hash}`, type: isIn ? 'receive' : 'send', symbol: symKey, chain: evmChain,
        amount: Number.isFinite(valNative) ? valNative : null, txHash: it.hash || '', title, timestamp
      });
    }
  }
  return out;
}

/** 并发抓取多链代币链上历史并归一；Blockscout 403/429 进入冷却并回退 eth_getLogs。 */
export async function fetchTokenDetailOnChainHistory({
  wallet, group, symKey, chainFilter = 'all', requestJson,
  blockscoutBlockedUntil = {}, t = defaultT, shortenAddr = defaultShortenAddr, now = () => Date.now()
} = {}) {
  if (!wallet || !group || !symKey || typeof requestJson !== 'function') return { items: [], partialUnavailable: false };
  const symUpper = String(symKey).toUpperCase();
  const cf = String(chainFilter || 'all').toLowerCase();
  const targetChains = cf !== 'all' ? [cf] : Array.from(new Set(group.entries.map((e) => e.blockchain)));
  const tasks = [];
  let partialUnavailable = false;

  if (targetChains.includes('near')) {
    tasks.push(...buildNearHistoryTasks({ wallet, group, symKey: symUpper, requestJson, t, shortenAddr }));
  }
  if (targetChains.includes('prl') && wallet.address) {
    tasks.push((async () => {
      const data = await fetchJsonOrNull(requestJson, `https://api.prlscan.com/v1/addresses/${encodeURIComponent(wallet.address)}/txs?limit=25`);
      const txs = Array.isArray(data) ? data : (Array.isArray(data && data.txs) ? data.txs : (Array.isArray(data && data.items) ? data.items : []));
      return txs.map((tx) => normalizePearlTx(tx, t));
    })());
  }
  if (targetChains.includes('sol') && wallet.solAddress && symUpper === 'SOL') {
    tasks.push((async () => {
      const data = await fetchJsonOrNull(requestJson, 'https://solana-rpc.publicnode.com', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSignaturesForAddress', params: [wallet.solAddress, { limit: 10 }] })
      });
      return (Array.isArray(data && data.result) ? data.result : []).map((s) => ({
        id: `sol_${s.signature}`, type: s.err ? 'failed' : 'tx', symbol: 'SOL', chain: 'sol', amount: null,
        txHash: s.signature || '', title: s.err ? t('Solana 交易失败', 'Solana Tx Failed') : t('Solana 链上交易', 'Solana Transaction'), timestamp: s.blockTime || null
      }));
    })());
  }

  const evmAddr = wallet.evmPrivateKey ? (wallet.evmAddress || wallet.mpcEvmAddress) : (wallet.mpcEvmAddress || wallet.evmAddress);
  if (evmAddr) {
    for (const [evmChain, baseUrl] of Object.entries(BLOCKSCOUT_BASES)) {
      if (!targetChains.includes(evmChain)) continue;
      tasks.push((async () => {
        const isNativeOnChain = (evmChain === 'arc' && symUpper === 'USDC')
          || (['eth', 'base', 'arb', 'op'].includes(evmChain) && symUpper === 'ETH')
          || (evmChain === 'pol' && symUpper === 'POL');
        const tryLogsFallback = async () => {
          if (evmChain === 'arc' && symUpper === 'USDC') {
            const arcLogs = await fetchEvmTransferLogsFallback({
              evmChain: 'arc', evmAddr, contractAddress: ARC_USDC_PRECOMPILE, decimals: 6, symKey: symUpper, requestJson, t, shortenAddr
            });
            if (arcLogs === null || arcLogs._partial) partialUnavailable = true;
            return arcLogs || [];
          }
          const entry = group.entries.find((e) => e.blockchain === evmChain && e.contractAddress && e.contractAddress.toLowerCase() !== '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');
          if (entry && !isNativeOnChain) {
            const tokLogs = await fetchEvmTransferLogsFallback({
              evmChain, evmAddr, contractAddress: entry.contractAddress, decimals: entry.decimals ?? 18, symKey: symUpper, requestJson, t, shortenAddr
            });
            if (tokLogs === null || tokLogs._partial) partialUnavailable = true;
            return tokLogs || [];
          }
          partialUnavailable = true;
          return [];
        };
        if (Number(blockscoutBlockedUntil[evmChain] || 0) > now()) return tryLogsFallback();
        const endpoint = isNativeOnChain
          ? `${baseUrl}/api/v2/addresses/${encodeURIComponent(evmAddr)}/transactions`
          : `${baseUrl}/api/v2/addresses/${encodeURIComponent(evmAddr)}/token-transfers`;
        const res = await requestJson(endpoint, {}, 6000);
        if (!res || !res.ok) {
          const status = (res && res.status) || 0;
          if (status === 403 || status === 429) { blockscoutBlockedUntil[evmChain] = now() + BLOCKSCOUT_COOLDOWN_MS; return tryLogsFallback(); }
          if (status === 0 || status >= 500) return tryLogsFallback();
          return [];
        }
        return normalizeBlockscoutItems(Array.isArray(res.data && res.data.items) ? res.data.items : [], evmChain, evmAddr, symUpper, isNativeOnChain, t, shortenAddr);
      })());
    }
  }

  if (targetChains.includes('btc') && wallet.btcAddress) {
    tasks.push((async () => {
      const txs = await fetchJsonOrNull(requestJson, `https://mempool.space/api/address/${encodeURIComponent(wallet.btcAddress)}/txs`);
      if (!Array.isArray(txs)) return [];
      const addr = wallet.btcAddress;
      return txs.slice(0, 12).map((tx) => {
        let receivedSats = 0, spentSats = 0;
        for (const vout of (tx.vout || [])) if (vout && vout.scriptpubkey_address === addr) receivedSats += Number(vout.value || 0);
        for (const vin of (tx.vin || [])) if (vin && vin.prevout && vin.prevout.scriptpubkey_address === addr) spentSats += Number(vin.prevout.value || 0);
        const netSats = receivedSats - spentSats;
        return {
          id: `btc_${tx.txid}`, type: netSats >= 0 ? 'receive' : 'send', symbol: 'BTC', chain: 'btc',
          amount: Math.abs(netSats) / 1e8, txHash: tx.txid || '',
          title: tx.status && tx.status.confirmed ? t('已确认', 'Confirmed') : t('内存池待确认', 'Unconfirmed'),
          timestamp: tx.status && tx.status.block_time ? tx.status.block_time : null
        };
      });
    })());
  }

  const chunks = await Promise.all(tasks.map((p) => p.catch(() => [])));
  return { items: chunks.flat().filter(Boolean), partialUnavailable };
}
