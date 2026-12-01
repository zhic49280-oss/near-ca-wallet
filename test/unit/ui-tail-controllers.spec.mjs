import { describe, it, expect, vi } from 'vitest';
import { createEarnController, buildEarnActionAuthLabel, buildEarnPoolViewModel } from '../../src/domain/earn/index.mjs';
import { createPerpCoreController } from '../../src/domain/perps/index.mjs';
import { createTokenPickerController, createQrScannerController } from '../../src/domain/wallet/index.mjs';
import { createSolRentController, createMiningController, createTxFlowUiController } from '../../src/domain/tools/index.mjs';

const t = (zh) => zh;
const formatBal = (v, d = 4) => (Number.isFinite(Number(v)) ? Number(Number(v).toFixed(d)).toString() : '--');

describe('Earn controller (src/domain/earn/earn-controller.mjs)', () => {
  it('syncPoolsSwr merges cached snapshot and buildRenderPlan produces real pool views without fake APY', () => {
    const wallet = { id: 'w1', nearAddress: 'a'.repeat(64), nativeBalances: { near: 4.5 } };
    const st = { staking: { pools: null, filter: 'all', search: '', selectedPoolId: '', lockDays: 181, amountIn: '' }, getActiveWallet: () => wallet };
    const poolsDef = [
      { id: 'metapool_stnear', name: 'Meta Pool', chain: 'near', chainLabel: 'NEAR', inSymbol: 'NEAR', outSymbol: 'stNEAR', apy: null, rate: 0.85, minStake: 0.1 },
      { id: 'rhea_orhea_convert', name: 'RHEA', chain: 'near', chainLabel: 'NEAR', inSymbol: 'RHEA', outSymbol: 'oRHEA', isLockConvert: true, apy: 12.5, rate: 1 }
    ];
    let savedSnap = null;
    const ctrl = createEarnController({
      getState: () => st,
      getContracts: () => ({ STAKING_POOLS: poolsDef, findStakingPool: (id) => poolsDef.find((p) => p.id === id) || null }),
      t,
      formatBal,
      readSwrSnapshot: () => ({ updatedAt: Date.now() - 1000, pools: { metapool_stnear: { apy: 8.2, rate: 0.86, tvlUsd: 1200000 } } }),
      writeSwrSnapshot: (s) => { savedSnap = s; }
    });
    const plan = ctrl.buildRenderPlan();
    expect(plan.filteredPools).toHaveLength(2);
    expect(plan.activePool.id).toBe('metapool_stnear');
    expect(plan.poolViews[0].apyText).toBe('8.20%');
    expect(Object.keys(savedSnap?.pools || {}).length).toBe(2);

    const missingView = buildEarnPoolViewModel({ pool: { id: 'x', inSymbol: 'NEAR', outSymbol: 'stNEAR', chain: 'near', apy: null }, wallet, t });
    expect(missingView.apyText).toBe('--');
    expect(missingView.tvlText).toBe('--');
  });

  it('selectPool clears amountIn, updates lockup notice, and setMaxAmount floors spendable', () => {
    const wallet = { id: 'w1', nearAddress: 'a'.repeat(64), nativeBalances: { near: 1.28456789 } };
    const st = { staking: { pools: null, filter: 'featured', search: '', selectedPoolId: 'metapool_stnear', lockDays: 181, amountIn: '9' }, getActiveWallet: () => wallet };
    const poolsDef = [
      { id: 'metapool_stnear', name: 'Meta Pool', chain: 'near', chainLabel: 'NEAR', inSymbol: 'NEAR', outSymbol: 'stNEAR', rate: 0.8, minStake: 0.1 },
      { id: 'rhea_orhea_convert', name: 'RHEA', chain: 'near', chainLabel: 'NEAR', inSymbol: 'RHEA', outSymbol: 'oRHEA', isLockConvert: true, rate: 1 }
    ];
    let domAmt = '9';
    let domEst = '7.2';
    let notice = '';
    let receiptArg = 'dirty';
    let opened = false;
    const ctrl = createEarnController({
      getState: () => st,
      getContracts: () => ({ STAKING_POOLS: poolsDef, findStakingPool: (id) => poolsDef.find((p) => p.id === id) }),
      t,
      formatBal,
      readAmountInputUi: () => domAmt,
      setAmountInputUi: (v) => { domAmt = v; },
      setEstOutUi: (v) => { domEst = v; },
      setLockupNoticeUi: (v) => { notice = v; },
      setReceiptUi: (v) => { receiptArg = v; },
      openEarnSheet: () => { opened = true; }
    });
    ctrl.selectPool('rhea_orhea_convert');
    expect(opened).toBe(true);
    expect(st.staking.amountIn).toBe('');
    expect(domAmt).toBe('');
    expect(domEst).toBe('--');
    expect(receiptArg).toBe(null);
    expect(notice).toMatch(/15~181/);

    st.staking.selectedPoolId = 'metapool_stnear';
    const maxVal = ctrl.setMaxAmount();
    expect(maxVal).toBe('1.234567');
    expect(domAmt).toBe('1.234567');
  });

  it('executeStake validates preconditions before auth, records activity, and executes position action', async () => {
    const wallet = { id: 'w1', nearAddress: 'a'.repeat(64), nativeBalances: { near: 5 } };
    const st = { staking: { pools: null, selectedPoolId: 'metapool_stnear', lockDays: 181, amountIn: '2' }, getActiveWallet: () => wallet };
    const pool = { id: 'metapool_stnear', name: 'Meta Pool', chain: 'near', chainLabel: 'NEAR', inSymbol: 'NEAR', outSymbol: 'stNEAR', minStake: 0.5, rate: 0.9 };
    const activities = [];
    const toasts = [];
    let receipt = null;
    const ctrl = createEarnController({
      getState: () => st,
      getContracts: () => ({
        DEFAULT_GAS_BUFFERS: { near: 0.05 },
        STAKING_POOLS: [pool],
        findStakingPool: () => pool,
        validateSufficientChainBalance: () => true,
        executeOnChainStaking: async () => ({ txHash: '0xstakehash123456', explorerUrl: 'https://nearblocks.io/txns/1' }),
        unstakeFromNearValidator: async () => ({ txHash: '0xunstakehash999' })
      }),
      t,
      formatBal,
      readAmountInputUi: () => '2',
      setAmountInputUi: (v) => { st.staking.amountIn = v; },
      setReceiptUi: (r) => { receipt = r; },
      recordActivity: (_w, rec) => activities.push(rec),
      showToast: (m) => toasts.push(m)
    });
    expect(await ctrl.executeStake()).toBe(true);
    expect(st.staking.amountIn).toBe('');
    expect(receipt?.txHash).toBe('0xstakehash123456');
    expect(activities[0]?.type).toBe('stake');

    expect(buildEarnActionAuthLabel({ actionType: 'near_unstake', actionTarget: 'v1.poolv1.near', customAmount: 1.5, t, formatBal }))
      .toBe('解质押 NEAR (v1.poolv1.near) · 1.5');
    expect(await ctrl.executePositionAction('near_unstake', 'v1.poolv1.near')).toBe(true);
    expect(activities[1]?.type).toBe('unstake');
    expect(toasts.some((m) => m.includes('已提交解质押'))).toBe(true);
  });
});

describe('Perps core controller (src/domain/perps/core-controller.mjs)', () => {
  it('manages interval prefs, input unit toggle double-clear, order evaluation, and TP/SL tooltip', () => {
    const storage = new Map();
    const st = {
      lang: 'zh',
      i18nDict: { zh: { 'perp.iv15m': '15分' }, en: { 'perp.iv15m': '15m' } },
      perp: {
        selectedCoin: 'BTC',
        side: 'long',
        orderType: 'market',
        leverage: 10,
        inputUnit: 'margin',
        marginInput: '100',
        limitPriceInput: '',
        tpInput: '70000',
        slInput: '',
        pinnedIntervals: ['5m', '15m'],
        editingIntervals: false,
        markets: [{ name: 'BTC', markPx: 60000, szDecimals: 4, maxLeverage: 40, onlyIsolated: false }],
        account: { availableMargin: 500, makerFeeRate: 0.0001, takerFeeRate: 0.00035 }
      }
    };
    let cleared = false;
    const ctrl = createPerpCoreController({
      getState: () => st,
      getHyperliquid: () => ({ HL_MIN_ORDER_USD: 10, formatHlSize: (v, d) => Number(v).toFixed(d), formatHlPrice: (v) => String(v) }),
      t,
      readStorage: (k) => storage.get(k) || null,
      writeStorage: (k, v) => storage.set(k, v),
      clearMarginInputUi: () => { cleared = true; },
      readTpSlInputUi: (kind) => (kind === 'tp' ? '70000' : '')
    });

    ctrl.loadIntervalPrefs();
    expect(ctrl.getIntervalLabel('15m')).toBe('15分');
    ctrl.toggleIntervalEditMode();
    ctrl.handleIntervalPick('1h');
    expect(st.perp.pinnedIntervals).toContain('1h');
    expect(JSON.parse(storage.get('near_ca_perp_intervals_v1')).pinned).toContain('1h');

    const evalOk = ctrl.evaluateOrderState();
    expect(evalOk.disabled).toBe(false);
    expect(evalOk.sizeNum).toBeGreaterThan(0);

    const tip = ctrl.buildTpSlTooltipView('tp', true);
    expect(tip.visible).toBe(true);
    expect(tip.rows).toHaveLength(2);
    expect(tip.rows[0].cls).toBe('is-profit');
    expect(tip.rows[1].cls).toBe('muted');

    ctrl.toggleInputUnit();
    expect(st.perp.inputUnit).toBe('coin');
    expect(st.perp.marginInput).toBe('');
    expect(cleared).toBe(true);

    const insufficient = ctrl.evaluateOrderState({ marginInput: '500' });
    expect(insufficient.disabled).toBe(true);
    expect(insufficient.error).toMatch(/可用保证金不足/);
  });
});

describe('Token picker & QR scanner controllers (src/domain/wallet/picker-qr-controller.mjs)', () => {
  it('renders swap picker rows, switches token with double-clear, and supports limit picker', () => {
    const st = {
      lang: 'zh',
      favoriteTokenIds: ['near:native'],
      dynamicSolTokens: [],
      getActiveWallet: () => ({ id: 'w1' }),
      swap: { pickerSide: 'from', pickerChainFilter: 'all', pickerShowMoreChains: false, pickerSearch: '', fromAssetId: 'near:native', toAssetId: 'eth:usdc', amountIn: '5', amountOut: '10', quoteData: { ok: true }, _isMaxSweep: true },
      limit: { pickerSide: null, chain: 'near', sellContract: 'wrap.near', buyContract: 'usdc.near', amountIn: '3', targetRate: '2' }
    };
    const catalog = [
      { assetId: 'near:native', symbol: 'NEAR', blockchain: 'near', decimals: 24, price: 2 },
      { assetId: 'eth:usdc', symbol: 'USDC', blockchain: 'eth', decimals: 6, price: 1 },
      { assetId: 'sol:usdc', symbol: 'USDC', blockchain: 'sol', decimals: 6, price: 1 }
    ];
    let swapRendered = 0;
    let quoteCleared = 0;
    let searchValue = '';
    const ctrl = createTokenPickerController({
      getState: () => st,
      getTokens: () => ({ getChainMeta: (c) => ({ shortName: String(c).toUpperCase() }) }),
      getIntents: () => ({}),
      getSwapDomain: () => ({
        planSwapTokenSelect: ({ assetId }) => ({
          ok: true,
          nextFromAssetId: assetId,
          nextToAssetId: 'eth:usdc',
          patch: { quoteData: null, amountOut: '', _isMaxSweep: false },
          domIds: ['swap-amount-in'],
          amountCleared: true
        })
      }),
      getLimitTokenSelectDomain: () => ({
        planLimitTokenSelect: ({ side, assetId }) => ({
          ok: true,
          sellContract: side === 'from' ? assetId : st.limit.sellContract,
          buyContract: side === 'to' ? assetId : st.limit.buyContract,
          domIds: ['limit-amount-in', 'limit-target-rate'],
          defaults: { amountIn: '', targetRate: '' }
        })
      }),
      t,
      readSearchInput: () => searchValue,
      clearSearchInput: () => { searchValue = ''; },
      getSwapTokenCatalog: () => catalog,
      getSwapTokenAvailableBalance: () => 10,
      getLimitPickerCatalog: () => [{ contractAddress: 'wrap.near', symbol: 'wNEAR', blockchain: 'near' }],
      resetFormFields: (ids, target, defaults) => { if (defaults) Object.assign(target, defaults); },
      resetSwapQuoteDisplay: () => { quoteCleared += 1; },
      renderSwapView: () => { swapRendered += 1; }
    });

    ctrl.openSwapPicker('from');
    searchValue = 'usdc';
    const res = ctrl.renderList();
    expect(res.kind).toBe('swap');
    expect(res.rows.length).toBeGreaterThan(0);
    expect(res.rows.every((r) => r.tok.symbol === 'USDC')).toBe(true);

    expect(ctrl.selectToken('sol:usdc')).toBe(true);
    expect(st.swap.fromAssetId).toBe('sol:usdc');
    expect(st.swap.amountIn).toBe('');
    expect(st.swap.quoteData).toBe(null);
    expect(quoteCleared).toBe(1);
    expect(swapRendered).toBe(1);

    ctrl.openLimitPicker('from');
    const limitRes = ctrl.renderList();
    expect(limitRes.kind).toBe('limit');
    expect(ctrl.selectToken('usdt.near')).toBe(true);
    expect(st.limit.sellContract).toBe('usdt.near');
    expect(st.limit.amountIn).toBe('');
  });

  it('routes wc: URI and send address QR payloads and handles album image decoding', async () => {
    const sheets = [];
    const paired = [];
    const sent = [];
    const toasts = [];
    const qrCtrl = createQrScannerController({
      t,
      openSheet: (id) => sheets.push(id),
      fillWcUriAndPair: async (uri) => { paired.push(uri); },
      fillSendRecipient: (addr) => { sent.push(addr); },
      decodeImageFile: async () => ({ supported: true, rawQr: 'wc:abc123@2?relay-protocol=irn&symKey=xyz' }),
      showToast: (m) => toasts.push(m)
    });

    expect(await qrCtrl.handleScanResult('0x70997970C51812dc3A010C7d01b50e0d17dc79C8')).toBe(false);
    expect(toasts[0]).toMatch(/WalletConnect/);

    await qrCtrl.openScanner('send');
    expect(await qrCtrl.handleScanResult('ethereum:0x70997970C51812dc3A010C7d01b50e0d17dc79C8')).toBe(true);
    expect(sent[0]).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    expect(sheets).toContain('sheet-send');

    expect(await qrCtrl.handleFileSelect({ name: 'qr.png' })).toBe(true);
    expect(paired[0]).toBe('wc:abc123@2?relay-protocol=irn&symKey=xyz');
  });
});

describe('Tools UI & TxFlow controllers (src/domain/tools/tools-ui-controller.mjs)', () => {
  it('SolRentController handles scan, burn confirmation, and executeReclaim', async () => {
    const toasts = [];
    let confirmedBurn = false;
    const ctrl = createSolRentController({
      getState: () => ({ getActiveWallet: () => ({ id: 'w1', solAddress: 'SolAddr1' }) }),
      getContracts: () => ({
        scanSolanaReclaimableAccounts: async () => ({ accounts: [{ ata: 'ata1', mint: 'mint1', category: 'dust', lamports: 2039280, reclaimSol: 0.002039 }] }),
        executeSolanaRentReclaim: async () => ({ reclaimedSol: 0.002039, closedCount: 1, txHashes: ['solhash1234'] })
      }),
      getChains: () => ({
        defaultRentSelection: () => ['ata1'],
        selectReclaimAccounts: ({ accounts, selectedAtas }) => {
          const sel = accounts.filter((a) => selectedAtas.has(a.ata));
          return {
            selectedCount: sel.length, emptyCount: 0, dustCount: sel.length,
            totalSol: 0.002039, burnTargets: sel.map((a) => ({ symbol: a.symbol || 'BONK', uiAmount: 100 })), selected: sel
          };
        }
      }),
      t,
      formatBal,
      showConfirm: async () => { confirmedBurn = true; return true; },
      showToast: (m) => toasts.push(m)
    });

    expect(await ctrl.scan()).toBe(true);
    expect(ctrl.getSelectedAtas()).toEqual(['ata1']);
    expect(await ctrl.executeReclaim()).toBe(true);
    expect(confirmedBurn).toBe(true);
    expect(toasts.some((m) => m.includes('0.0020 SOL'))).toBe(true);
  });

  it('MiningController drops stale responses across concurrent queries', async () => {
    const st = { mining: { minerAddress: '', poolKey: 'auto', loading: false, telemetry: null, _boundWalletId: null }, getActiveWallet: () => ({ id: 'w1', address: 'prl1pw1' }) };
    let resolveFirst;
    let callIdx = 0;
    const ctrl = createMiningController({
      getState: () => st,
      getMining: () => ({
        queryMinerDeepStats: async () => {
          callIdx += 1;
          if (callIdx === 1) return new Promise((r) => { resolveFirst = r; });
          return { hashrateCurrent: 120, workersOnlineCount: 2, unpaidBalancePrl: 10, workers: [], payouts: [] };
        }
      }),
      readAddressInput: () => 'prl1pw1',
      t
    });
    const first = ctrl.runDeepQuery();
    const second = ctrl.runDeepQuery();
    expect(await second).toBe(true);
    resolveFirst({ hashrateCurrent: 1, workersOnlineCount: 0, unpaidBalancePrl: 0, workers: [], payouts: [] });
    expect(await first).toBe(false);
    expect(st.mining.telemetry.hashrateCurrent).toBe(120);
  });

  it('TxFlowUiController protects active stepper from concurrent preview takeover', async () => {
    const mounted = [];
    const txCtrl = createTxFlowUiController({
      getState: () => ({ swap: { amountOut: '10', slippageBps: 100 } }),
      t,
      hasMountTarget: () => true,
      mountModal: (p) => mounted.push(p)
    });
    const stepper = txCtrl.createStepper('Executing', [{ title: 'Step 1' }]);
    expect(txCtrl.isBusy()).toBe(true);
    expect(await txCtrl.openPreviewModal({ title: 'Steal' })).toBe(false);
    stepper.finish(true, 'Done');
    expect(txCtrl.isBusy()).toBe(false);
    expect(mounted[mounted.length - 1].stepper.finished).toBe(true);
  });
});
