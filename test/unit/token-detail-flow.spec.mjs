import { describe, it, expect, vi, afterEach } from 'vitest';
import * as tdFormatModule from '../../src/domain/wallet/token-detail-format.mjs';
import * as tdFlowModule from '../../src/domain/wallet/token-detail-flow.mjs';
import * as tokenListModule from '../../src/domain/wallet/token-list.mjs';
import { TOKEN_REGISTRY } from '../../src/infra/tokens/index.mjs';
import {
  getExplorerAddressUrl,
  getExplorerTxUrl,
  recordWalletActivity,
  formatActivityTime,
  formatFullActivityTime,
  formatRelativeActivityTime,
  formatTxConfirmBadgeText,
  resolveTxDisplayParts
} from '../../src/domain/wallet/token-detail-format.mjs';
import {
  getMergedTokenHistoryItems,
  fetchEvmTransferLogsFallback,
  fetchTokenDetailOnChainHistory,
  BLOCKSCOUT_COOLDOWN_MS
} from '../../src/domain/wallet/token-detail-history.mjs';
import {
  createTokenDetailState,
  resolveTokenDetailGroup,
  resolveTokenDetailActiveEntry,
  matchTokenDetailEarnPools,
  buildTokenDetailViewModel,
  planTokenDetailAction,
  resolveTokenDetailCopyAddress,
  runTokenDetailHistoryFetch,
  createTokenDetailController,
  createAutoPriceAndBalanceSyncController
} from '../../src/domain/wallet/token-detail-flow.mjs';

const zh = (z) => z;
const en = (_z, e) => e;

describe('token-detail-format: explorer URLs, activity recording & formatters', () => {
  it('builds explorer address & tx URLs for all supported chains and rejects unknown/empty', () => {
    expect(getExplorerAddressUrl('near', 'alice.near')).toBe('https://nearblocks.io/address/alice.near');
    expect(getExplorerAddressUrl('prl', 'prl1abc')).toBe('https://prlscan.com/address/prl1abc');
    expect(getExplorerAddressUrl('op', '0x123')).toBe('https://optimistic.etherscan.io/address/0x123');
    expect(getExplorerAddressUrl('arc', '0xabc')).toBe('https://explorer.arc.io/address/0xabc');
    expect(getExplorerAddressUrl('btc', 'bc1qxyz')).toBe('https://mempool.space/address/bc1qxyz');
    expect(getExplorerAddressUrl('unknown', '0x1')).toBe('');
    expect(getExplorerAddressUrl('eth', '   ')).toBe('');

    expect(getExplorerTxUrl('near', 'tx1')).toBe('https://nearblocks.io/txns/tx1');
    expect(getExplorerTxUrl('sol', 'sig/1')).toBe('https://solscan.io/tx/sig%2F1');
    expect(getExplorerTxUrl('avax', '0xdef')).toBe('https://snowtrace.io/tx/0xdef');
    expect(getExplorerTxUrl('hood', '0x9')).toBe('https://robinhoodchain.blockscout.com/tx/0x9');
    expect(getExplorerTxUrl('hype', '0x8')).toBe('https://purrsec.com/tx/0x8');
    expect(getExplorerTxUrl('', '0x1')).toBe('');
  });

  it('recordWalletActivity deduplicates same txHash+type, caps at 100, and invokes save/notify ports', () => {
    expect(recordWalletActivity(null, {})).toBeNull();
    const wallet = { activityHistory: [] };
    const saveWallets = vi.fn();
    const onRecorded = vi.fn();

    const first = recordWalletActivity(wallet, {
      type: 'swap', symbol: 'prl', toSymbol: 'usdc', chain: 'NEAR',
      amount: 10, txHash: 'hash_1', counterparty: 'pool.near', timestamp: 1700000000
    }, { saveWallets, onRecorded, now: () => 1700000000000 });
    expect(first.symbol).toBe('PRL');
    expect(first.toSymbol).toBe('USDC');
    expect(first.chain).toBe('near');
    expect(first.counterparty).toBe('pool.near');
    expect(saveWallets).toHaveBeenCalledTimes(1);
    expect(onRecorded).toHaveBeenCalledWith('swap', first);

    recordWalletActivity(wallet, { type: 'swap', symbol: 'PRL', chain: 'near', amount: 12, txHash: 'hash_1' });
    expect(wallet.activityHistory).toHaveLength(1);
    expect(wallet.activityHistory[0].amount).toBe(12);

    for (let i = 0; i < 105; i += 1) {
      recordWalletActivity(wallet, { type: 'send', symbol: 'NEAR', chain: 'near', amount: 1, txHash: `h_${i}` });
    }
    expect(wallet.activityHistory).toHaveLength(100);
    expect(wallet.activityHistory[0].txHash).toBe('h_104');
  });

  it('formats relative time, confirm badges, and resolveTxDisplayParts across tx types', () => {
    expect(formatActivityTime(null)).toBe('');
    expect(formatFullActivityTime(0)).toBe('--');
    expect(formatRelativeActivityTime(1000, { t: en, nowSec: 1020 })).toBe('Just now');
    expect(formatRelativeActivityTime(1000, { t: zh, nowSec: 1300 })).toBe('5分钟前');
    expect(formatRelativeActivityTime(1000, { t: en, nowSec: 8200 })).toBe('2h ago');

    expect(formatTxConfirmBadgeText({ status: 'pending' }, { t: en })).toBe('Pending');
    expect(formatTxConfirmBadgeText({ type: 'failed' }, { t: zh })).toBe('失败');
    expect(formatTxConfirmBadgeText({ status: 'confirmed' }, { t: en })).toBe('Confirmed');

    const swapOut = resolveTxDisplayParts({ type: 'swap', symbol: 'PRL', toSymbol: 'USDC', amount: 25 }, 'PRL', { t: en });
    expect(swapOut.actionTitle).toBe('Swap PRL ➔ USDC');
    expect(swapOut.amtText).toBe('-25 PRL');

    const swapInTo = resolveTxDisplayParts({ type: 'swap', symbol: 'PRL', toSymbol: 'USDC', amount: 25, toAmount: 10.5 }, 'USDC', { t: en });
    expect(swapInTo.amtText).toBe('+10.5 USDC');

    const swapInFallback = resolveTxDisplayParts({ type: 'swap', symbol: 'PRL', toSymbol: 'USDC', amount: 25 }, 'USDC', { t: en });
    expect(swapInFallback.amtText).toBe('25 PRL ➔ USDC');

    const stake = resolveTxDisplayParts({ type: 'stake', symbol: 'RHEA', amount: 100 }, 'RHEA', { t: en });
    expect(stake.amtText).toBe('-100 RHEA');
    const unstake = resolveTxDisplayParts({ type: 'unstake', symbol: 'RHEA', amount: 50 }, 'RHEA', { t: en });
    expect(unstake.amtText).toBe('+50 RHEA');

    const emptyAmt = resolveTxDisplayParts({ type: 'tx', symbol: 'SOL', amount: null }, 'SOL', { t: en });
    expect(emptyAmt.amtText).toBe('--');
  });
});

describe('token-detail-history: merge, eth_getLogs fallback & multi-chain normalization', () => {
  it('merges local and remote items, preserving local swap metadata while letting remote fields win', () => {
    const wallet = {
      activityHistory: [
        { id: 'l1', type: 'swap', symbol: 'PRL', toSymbol: 'USDC', toAmount: 42, chain: 'near', amount: 100, txHash: '0xAAA', timestamp: 100 },
        { id: 'l2', type: 'send', symbol: 'ETH', chain: 'eth', amount: 1, txHash: '0xBBB', timestamp: 300 }
      ]
    };
    const remote = [
      { id: 'r1', type: 'send', symbol: 'PRL', chain: 'near', amount: 100, fee: 0.001, txHash: '0xaaa', timestamp: 200, source: 'onchain' }
    ];
    const merged = getMergedTokenHistoryItems(wallet, 'PRL', 'all', remote);
    expect(merged).toHaveLength(1);
    expect(merged[0].type).toBe('swap');
    expect(merged[0].toSymbol).toBe('USDC');
    expect(merged[0].toAmount).toBe(42);
    expect(merged[0].fee).toBe(0.001);
    expect(merged[0].source).toBe('onchain');

    const byChain = getMergedTokenHistoryItems(wallet, 'ETH', 'arb', []);
    expect(byChain).toHaveLength(0);
  });

  it('fetchEvmTransferLogsFallback decodes Arc 6-dec logs and flags _partial when one direction fails', async () => {
    const evmAddr = '0x1111111111111111111111111111111111111111';
    const padded = '0x' + evmAddr.slice(2).padStart(64, '0');
    const paddedFrom = '0x' + '22'.repeat(20).padStart(64, '0');

    const okRes = await fetchEvmTransferLogsFallback({
      evmChain: 'arc',
      evmAddr,
      contractAddress: '0x3600000000000000000000000000000000000000',
      decimals: 6,
      symKey: 'USDC',
      t: en,
      requestJson: async (_url, opts) => {
        const b = JSON.parse(opts.body);
        if (b.method === 'eth_blockNumber') return { ok: true, status: 200, data: { result: '0x1000' } };
        if (b.method === 'eth_getLogs') {
          const isOut = b.params[0].topics[1] === padded;
          return {
            ok: true, status: 200,
            data: {
              result: isOut ? [] : [{
                transactionHash: '0x' + 'ab'.repeat(32),
                logIndex: '0x0',
                blockNumber: '0xf00',
                topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', paddedFrom, padded],
                data: '0x0000000000000000000000000000000000000000000000000000000000989680'
              }]
            }
          };
        }
        return { ok: true, status: 200, data: { result: { timestamp: '0x67000000' } } };
      }
    });
    expect(okRes).toHaveLength(1);
    expect(okRes[0].amount).toBe(10);
    expect(okRes[0].type).toBe('receive');
    expect(okRes._partial).toBeUndefined();

    const partialRes = await fetchEvmTransferLogsFallback({
      evmChain: 'arb',
      evmAddr,
      contractAddress: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      decimals: 6,
      symKey: 'USDC',
      t: en,
      requestJson: async (_url, opts) => {
        const b = JSON.parse(opts.body);
        if (b.method === 'eth_blockNumber') return { ok: true, status: 200, data: { result: '0x1000' } };
        if (b.method === 'eth_getLogs') {
          return b.params[0].topics[1] === padded ? { ok: true, status: 200, data: { result: [] } } : { ok: false, status: 500, data: null };
        }
        return { ok: false, status: 404, data: null };
      }
    });
    expect(partialRes).toEqual(expect.arrayContaining([]));
    expect(partialRes._partial).toBe(true);
  });

  it('fetchTokenDetailOnChainHistory normalizes NEAR, PRL, SOL, BTC and sets Blockscout 403 cooldown', async () => {
    const evmAddr = '0x1111111111111111111111111111111111111111';
    const wallet = {
      nearNamedAccount: 'alice.near',
      address: 'prl1test',
      solAddress: 'Sol111',
      btcAddress: 'bc1qtest',
      evmAddress: evmAddr
    };
    const group = {
      symbol: 'USDC',
      symbolKey: 'USDC',
      entries: [
        { blockchain: 'near', contractAddress: 'usdc.near', decimals: 6 },
        { blockchain: 'prl' },
        { blockchain: 'arb', contractAddress: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', decimals: 6 },
        { blockchain: 'btc' }
      ]
    };
    const blocked = {};
    const nowMs = 1_700_000_000_000;
    const res = await fetchTokenDetailOnChainHistory({
      wallet,
      group,
      symKey: 'USDC',
      chainFilter: 'all',
      blockscoutBlockedUntil: blocked,
      t: en,
      now: () => nowMs,
      requestJson: async (url) => {
        if (url.includes('ft-txns')) {
          return { ok: true, status: 200, data: { txns: [{ transaction_hash: 'nb1', delta_amount: '-2500000', contract: 'usdc.near', ft: { symbol: 'USDC', decimals: 6 }, block_timestamp: '1700000100000000000' }] } };
        }
        if (url.includes('api.prlscan.com')) {
          return { ok: true, status: 200, data: { items: [{ txid: 'prl1', delta_grains: -100100000, fee_grains: 100000, time: 1700000200 }] } };
        }
        if (url.includes('arbitrum.blockscout.com')) return { ok: false, status: 403, data: null };
        if (url.includes('arb1.arbitrum.io/rpc')) return { ok: false, status: 500, data: null };
        if (url.includes('mempool.space')) {
          return {
            ok: true, status: 200,
            data: [{ txid: 'btc1', vin: [], vout: [{ scriptpubkey_address: 'bc1qtest', value: 50000 }], status: { confirmed: true, block_time: 1700000300 } }]
          };
        }
        return { ok: true, status: 200, data: { txns: [] } };
      }
    });
    expect(blocked.arb).toBe(nowMs + BLOCKSCOUT_COOLDOWN_MS);
    expect(res.partialUnavailable).toBe(true);
    expect(res.items.find((i) => i.id === 'nb_ft_nb1').amount).toBe(2.5);
    expect(res.items.find((i) => i.id === 'prl_prl1').amount).toBeCloseTo(1, 12);
    expect(res.items.find((i) => i.id === 'btc_btc1').amount).toBe(0.0005);
  });
});

describe('token-detail-flow: ViewModel, actions, stale guards & controllers', () => {
  it('builds ViewModel with null->-- discipline, earn pool scoping, and chain breakdown sorting', () => {
    const ds = createTokenDetailState();
    ds.symbolKey = 'USDC';
    ds.chainFilter = 'invalid_chain';
    const wallet = {
      id: 'w1',
      evmAddress: '0x1111111111111111111111111111111111111111',
      nearNamedAccount: 'alice.near'
    };
    const group = {
      symbol: 'USDC',
      symbolKey: 'USDC',
      price: null,
      entries: [
        { blockchain: 'eth', balance: 10, assetId: 'eth:usdc', contractAddress: '0xa0b8' },
        { blockchain: 'arb', balance: 50, assetId: 'arb:usdc', contractAddress: '0xaf88' },
        { blockchain: 'near', balance: null, assetId: 'near:usdc', contractAddress: 'usdc.near' }
      ]
    };
    const pools = [
      { id: 'aave_eth_usdc', inSymbol: 'USDC', outSymbol: 'aEthUSDC', chain: 'eth', isAaveV3: true },
      { id: 'aave_arb_usdc', inSymbol: 'USDC', outSymbol: 'aArbUSDCn', chain: 'arb', isAaveV3: true }
    ];
    const vmRes = buildTokenDetailViewModel({
      detailState: ds,
      wallet,
      group,
      lang: 'en',
      pools,
      deps: {
        getChainMeta: (bc) => ({ shortName: bc.toUpperCase(), name: bc.toUpperCase() }),
        getRecipient: () => wallet.evmAddress,
        formatPoolApyText: () => '4.2% APY'
      }
    });
    expect(ds.chainFilter).toBe('all');
    expect(vmRes.viewModel.balanceText).toBe('60');
    expect(vmRes.viewModel.usdText).toBe('--');
    expect(vmRes.viewModel.priceText).toBe('--');
    expect(vmRes.viewModel.breakdown.entries.map((e) => e.blockchain)).toEqual(['arb', 'eth', 'near']);
    expect(vmRes.viewModel.earn.pools).toHaveLength(2);

    ds.chainFilter = 'eth';
    const ethVm = buildTokenDetailViewModel({
      detailState: ds, wallet, group, lang: 'en', pools,
      deps: { getChainMeta: (bc) => ({ shortName: bc.toUpperCase(), name: bc.toUpperCase() }), getRecipient: () => wallet.evmAddress }
    });
    expect(ethVm.viewModel.addrVisible).toBe(true);
    expect(ethVm.viewModel.explorerVisible).toBe(true);
    expect(ethVm.viewModel.breakdownVisible).toBe(false);
    expect(ethVm.viewModel.earn.pools.map((p) => p.id)).toEqual(['aave_eth_usdc']);

    // Zero loaded balances -> '--' (never '0')
    const unloadedGroup = { symbol: 'SOL', symbolKey: 'SOL', price: 100, entries: [{ blockchain: 'sol', balance: null }] };
    ds.symbolKey = 'SOL';
    ds.chainFilter = 'all';
    const unloadedVm = buildTokenDetailViewModel({ detailState: ds, wallet, group: unloadedGroup });
    expect(unloadedVm.viewModel.balanceText).toBe('--');
    expect(unloadedVm.viewModel.usdText).toBe('--');
  });

  it('plans actions & copy address and enforces stale-request guard on history fetch', async () => {
    const ds = createTokenDetailState();
    ds.symbolKey = 'PRL';
    ds.chainFilter = 'prl';
    const wallet = { id: 'w1', address: 'prl1abc' };
    const group = {
      symbol: 'PRL', symbolKey: 'PRL',
      entries: [
        { blockchain: 'prl', balance: 10, assetId: 'prl:native' },
        { blockchain: 'near', balance: 5, assetId: 'nep141:prl.omft.near', contractAddress: 'prl.omft.near' }
      ]
    };
    const bridgePlan = planTokenDetailAction({
      wallet, detailState: ds, actionType: 'bridge', group,
      swapCatalog: [
        { symbol: 'PRL', blockchain: 'prl', assetId: 'prl:native' },
        { symbol: 'PRL', blockchain: 'near', assetId: 'nep141:prl.omft.near' }
      ]
    });
    expect(bridgePlan).toEqual({
      kind: 'bridge', assetId: 'prl:native', blockchain: 'prl', contractAddress: '', bridgeToAssetId: 'nep141:prl.omft.near'
    });
    expect(planTokenDetailAction({ wallet, detailState: ds, actionType: 'receive', group: { symbolKey: 'USDC', entries: [{ blockchain: 'base' }] } }))
      .toEqual({ kind: 'receive', receiveNet: 'evm' });

    expect(resolveTokenDetailCopyAddress({
      wallet, detailState: ds, group,
      getRecipient: () => 'prl1abc',
      getChainMeta: () => ({ shortName: 'PRL' }),
      t: en
    })).toEqual({ addr: 'prl1abc', label: 'PRL Address' });

    // Stale guard: newer fetchSeq discards older response
    let resolveFirst;
    const firstPromise = runTokenDetailHistoryFetch({
      detailState: ds, wallet, group, getActiveWalletId: () => 'w1',
      fetchOnChainHistory: () => new Promise((r) => { resolveFirst = r; })
    });
    ds.fetchSeq += 1;
    resolveFirst({ items: [{ id: 'old' }], partialUnavailable: true });
    const firstOutcome = await firstPromise;
    expect(firstOutcome.stale).toBe(true);
    expect(ds.historyItems).toEqual([]);
  });

  it('token detail controller handles navigation & auto-sync controller enforces skip guards', () => {
    const ds = createTokenDetailState();
    const txModal = {};
    const opened = [];
    let closed = 0;
    const ctrl = createTokenDetailController({
      getDetailState: () => ds,
      getTxModal: () => txModal,
      getActiveWallet: () => ({ id: 'w1', activityHistory: [] }),
      openSheet: (id, opts) => opened.push({ id, opts }),
      closeAllSheets: () => { closed += 1; },
      saveSheetScrollPosition: () => {},
      clearSheetScrollPositions: () => {},
      renderTokenDetailSheet: () => {},
      renderTxHistorySheet: () => {},
      renderTxDetailSheet: () => {},
      fetchTokenDetailHistoryAsync: () => {},
      ensureStakingMetricsFresh: () => {},
      t: en
    });
    ctrl.openTokenDetailSheet('near', 'NEAR');
    expect(ds.symbolKey).toBe('NEAR');
    expect(ds.chainFilter).toBe('near');
    expect(opened[0].id).toBe('sheet-token-detail');

    ctrl.openTxDetailSheet({ id: 'x1' }, '');
    expect(txModal.detailBackSheetId).toBe('');
    ctrl.navigateBackFromTxDetail();
    expect(closed).toBe(1);

    let bg = false, sheetOpen = false, locked = false, tab = 'wallet', refreshing = false;
    const refreshes = [];
    const timers = new Map();
    let nextTimer = 1;
    const autoSync = createAutoPriceAndBalanceSyncController({
      isBackground: () => bg,
      hasOpenBottomSheet: () => sheetOpen,
      isLocked: () => locked,
      getActiveWallet: () => ({ id: 'w1' }),
      isRefreshing: () => refreshing,
      getActiveTab: () => tab,
      getPerpSubView: () => 'trade',
      refreshAllBalancesAsync: (fb) => refreshes.push(fb),
      setInterval: (fn) => { const id = nextTimer++; timers.set(id, fn); return id; },
      clearInterval: (id) => { timers.delete(id); },
      now: () => 5000
    });
    const tid = autoSync.start({ immediate: true });
    expect(tid).toBe(1);
    expect(refreshes).toEqual([false]);
    tab = 'hub';
    expect(autoSync.runTick()).toBe(false);
    tab = 'perp';
    expect(autoSync.runTick()).toBe(false);
    tab = 'wallet';
    sheetOpen = true;
    expect(autoSync.runTick()).toBe(false);
    sheetOpen = false;
    autoSync.stop({ fromBackground: true });
    expect(autoSync.resumeOnActive()).toBe(2);
    autoSync.stop();
    expect(autoSync.resumeOnActive()).toBeNull();
  });
});

describe('Wiring · store/token-detail delegates to Domain with zero innerHTML on #sheet-token-detail', () => {
  const saved = {};
  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete globalThis[k];
      else globalThis[k] = saved[k];
    }
  });

  it('createTokenDetailFeature delegates getExplorerTxUrl, recordWalletActivity, openTokenDetailSheet & renderTokenDetailSheet to Domain', async () => {
    for (const k of ['document', 'window', 'localStorage', '__NEARCA_TOKEN_DETAIL_SHEET__']) {
      saved[k] = globalThis[k];
    }
    const htmlWrites = [];
    const domMap = new Map();
    const mk = (id) => {
      const classes = new Set();
      let _html = '';
      const el = {
        id, textContent: '', value: '', href: '#',
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (f ? classes.add(c) : classes.delete(c))),
          contains: (c) => classes.has(c)
        },
        setAttribute() {}, getAttribute() { return null; }
      };
      Object.defineProperty(el, 'innerHTML', {
        get: () => _html,
        set: (v) => { htmlWrites.push(`${id}:${v}`); _html = v; }
      });
      domMap.set(id, el);
      return el;
    };
    ['sheet-backdrop', 'sheet-token-detail', 'token-detail-history-list'].forEach(mk);
    globalThis.document = {
      hidden: false,
      documentElement: { lang: 'en', classList: mk('docEl').classList },
      body: { classList: mk('body').classList },
      getElementById: (id) => domMap.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {}
    };
    globalThis.window = globalThis;
    globalThis.localStorage = {
      _m: new Map(),
      getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
      setItem(k, v) { this._m.set(k, String(v)); },
      removeItem(k) { this._m.delete(k); }
    };

    const explorerSpy = vi.spyOn(tdFormatModule, 'getExplorerTxUrl');
    const recordSpy = vi.spyOn(tdFormatModule, 'recordWalletActivity');
    const buildVmSpy = vi.spyOn(tdFlowModule, 'buildTokenDetailViewModel');

    const { createTokenDetailFeature } = await import('../../src/app/store/token-detail.mjs');

    const pushedViews = [];
    globalThis.__NEARCA_TOKEN_DETAIL_SHEET__ = { apply: (vm) => { pushedViews.push(vm); return true; } };

    const w = {
      id: 'w_wire', name: 'Wire', nearAddress: 'a'.repeat(64), address: 'prl1w',
      nativeBalances: { near: 2, prl: 5 }, nearNep141Balances: {}, splBalances: {}, erc20Balances: {},
      activityHistory: []
    };
    const st = {
      lang: 'en',
      wallets: [w],
      activeWalletId: w.id,
      liveTokens: [],
      staking: { pools: [] },
      txModal: { listTitle: '', items: [], sourceSheetId: 'sheet-token-detail', detailBackSheetId: 'sheet-token-detail', currentItem: null },
      getActiveWallet: () => w,
      saveWallets: () => true,
      getWalletErc20Balance: () => 0
    };
    const detailState = createTokenDetailState();
    let mergedItems = [];
    const td = createTokenDetailFeature({
      getState: () => st,
      getTokens: () => TOKEN_REGISTRY,
      getContracts: () => ({ STAKING_POOLS: [] }),
      getDetailState: () => detailState,
      getLastMergedItems: () => mergedItems,
      setLastMergedItems: (items) => { mergedItems = Array.isArray(items) ? items : []; },
      getLastMiningPayouts: () => [],
      $: (id) => domMap.get(id) || null,
      t: en,
      copyText: () => {},
      unmountPreactContainer: () => {},
      getWalletDefaultRecipientForChain: (wallet, bc) => (bc === 'prl' ? wallet.address : wallet.nearAddress),
      buildAllOnChainAssetGroups: (wallet) => tokenListModule.buildAllOnChainAssetGroups(wallet, {
        dexChainTokens: TOKEN_REGISTRY.DEX_CHAIN_TOKENS || {},
        unifiedCoreTokens: TOKEN_REGISTRY.UNIFIED_CORE_TOKENS || [],
        liveTokens: [],
        priceFor: () => null,
        chainNameFor: (bc) => TOKEN_REGISTRY.getChainMeta(bc)?.name || '',
        erc20BalanceFor: () => 0
      }),
      getSwapTokenCatalog: () => [],
      getPoolCategoryMeta: () => ({ label: '', cls: 'cat-staking' }),
      getPoolIconUrl: () => '',
      formatPoolApyText: () => '--',
      openSheet: () => {},
      closeAllSheets: () => {},
      switchTab: () => {},
      selectStakingPool: () => {},
      openReceiveSheet: () => {},
      quickActionSendFromEntry: () => {},
      quickActionSwapFromEntry: () => {},
      renderSwapView: () => {},
      refreshAllBalancesAsync: async () => {},
      ensureStakingMetricsFresh: () => {},
      isAppInBackground: () => false,
      isAppLocked: () => false,
      isRefreshing: () => false,
      setCapAppBackgrounded: () => {},
      clearSheetScrollPositions: () => {},
      saveSheetScrollPosition: () => {}
    });

    expect(td.getExplorerTxUrl('prl', 'tx99')).toBe('https://prlscan.com/tx/tx99');
    expect(explorerSpy).toHaveBeenCalledWith('prl', 'tx99');
    td.recordWalletActivity(w, { type: 'send', symbol: 'PRL', chain: 'prl', amount: 1, txHash: 'tx99' });
    expect(recordSpy).toHaveBeenCalledTimes(1);
    expect(w.activityHistory.length).toBe(1);
    expect(w.activityHistory[0]).toMatchObject({ type: 'send', symbol: 'PRL', txHash: 'tx99' });
    td.openTokenDetailSheet('PRL');
    expect(buildVmSpy).toHaveBeenCalled();
    expect(pushedViews.at(-1).symbol).toBe('PRL');
    expect(htmlWrites).toEqual([]);
  });
});
