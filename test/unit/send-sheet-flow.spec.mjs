// 真实行为测试：Send Sheet 编排下沉后的两个 Domain 决策 ——
// ① 何时重算实时 Gas（链变 / 金额变 / TTL / 强制）必须只由 domain/send/gas-reconcile.mjs 判定，
//    并用 spy 断言真实估算（contracts.estimateLiveNativeGasAsync）的调用次数与 chain 参数；
// ② 「设为最大可花」的落值不得超过可用余额（最大可花取小）。
import { describe, expect, it, vi } from 'vitest';
import { createSendSheetFlow } from '../../src/domain/send/sheet-flow.mjs';
import * as gasReconcile from '../../src/domain/send/gas-reconcile.mjs';
import * as availability from '../../src/domain/send/availability.mjs';
import * as sendAsset from '../../src/domain/send/send-asset.mjs';
import * as sheet from '../../src/domain/send/sheet.mjs';
import * as input from '../../src/domain/send/input.mjs';
import * as errors from '../../src/domain/send/errors.mjs';
import * as flowDomain from '../../src/domain/send/flow.mjs';
import * as preflight from '../../src/domain/send/preflight.mjs';
import * as route from '../../src/domain/send/route.mjs';
import * as routePreview from '../../src/domain/send/route-preview.mjs';
import * as preview from '../../src/domain/send/preview.mjs';
import * as receipt from '../../src/domain/send/receipt.mjs';
import * as submission from '../../src/domain/send/submission.mjs';
import * as execute from '../../src/domain/send/execute.mjs';
import * as activity from '../../src/domain/send/activity.mjs';
import * as crossQuote from '../../src/domain/send/cross-quote.mjs';

const DOMAIN = {
  ...gasReconcile, ...availability, ...sendAsset, ...sheet, ...input, ...errors, ...flowDomain,
  ...preflight, ...route, ...routePreview, ...preview, ...receipt, ...submission, ...execute,
  ...activity, ...crossQuote
};

const NEAR_ASSET = {
  key: 'near|nep141:wrap.near|', symbol: 'NEAR', symbolKey: 'NEAR', blockchain: 'near',
  assetId: 'nep141:wrap.near', decimals: 24, kind: 'native'
};
const SOL_ASSET = {
  key: 'sol|sol:native|', symbol: 'SOL', symbolKey: 'SOL', blockchain: 'sol',
  assetId: 'sol:native', decimals: 9, kind: 'native'
};

function makeHarness({ asset = NEAR_ASSET, balance = 10, nowRef = { t: 1_000_000 } } = {}) {
  const state = {
    send: {},
    swap: {},
    lang: 'en',
    getActiveWallet: () => ({ id: 'w_flow_1', nearNamedAccount: 'alice.near', nativeBalances: { near: balance, sol: balance } }),
    getWalletErc20Balance: () => null
  };
  const formVm = { symbol: asset.symbolKey, sourceKey: asset.key };
  const patches = [];
  const panels = [];
  const fields = { amount: '', recipient: '' };
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        value: '',
        classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c), toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); } }
      });
    }
    return elements.get(id);
  };
  const toasts = [];
  const estimate = vi.fn(async ({ chain }) => ({
    chain, kind: 'transfer', gasReserve: 0.002, exactFeeBaseUnits: '2000000000000000000000', liveBalanceBaseUnits: String(10n * 10n ** 24n), meta: {}
  }));
  const contracts = {
    fromBaseUnits: (raw, dec) => String(Number(raw) / (10 ** dec)),
    toBaseUnits: (v, dec) => String(Math.round(Number(v) * (10 ** dec))),
    getNativeGasReserve: () => 0.002,
    DEFAULT_GAS_BUFFERS: { near: 0.002, sol: 0.000005 },
    estimateLiveNativeGasAsync: estimate
  };
  const host = {
    t: (zh, en) => en || zh,
    toast: (msg) => toasts.push(String(msg)),
    formatBal: (v, d) => (v === null || v === undefined ? '--' : Number(v).toFixed(d || 4)),
    shortenAddr: (a) => String(a || '').slice(0, 6),
    toUserFriendlyError: (err, _zh, en) => (err && err.message) || en,
    now: () => Date.now(),
    $: el,
    getState: () => state,
    getTokens: () => ({ getChainMeta: (c) => ({ shortName: String(c).toUpperCase() }) }),
    getContracts: () => contracts,
    getIntents: () => ({ toBaseUnits: contracts.toBaseUnits, fromBaseUnits: contracts.fromBaseUnits }),
    getCrypto: () => ({ detectAddressNetwork: () => 'near', validateChainAddress: () => ({ valid: true, error: '' }) }),
    getFramework: () => null,
    getFormVm: () => formVm,
    pushFormVm: (patch, replace) => {
      if (replace) Object.keys(formVm).forEach((k) => delete formVm[k]);
      Object.assign(formVm, patch);
      patches.push(patch);
    },
    pushPanelProps: (slot, props) => panels.push({ slot, props }),
    setFieldValue: (id, field, value) => {
      fields[field] = String(value);
      state.send[field] = String(value);
      el(id).value = String(value);
    },
    setFieldState: (field, value) => { fields[field] = String(value); state.send[field] = String(value); },
    clearField: (id, field) => { fields[field] = ''; el(id).value = ''; },
    readFieldText: (field) => fields[field] || '',
    openSheet: () => {},
    resetFormFields: (ids) => ids.forEach((id) => { el(id).value = ''; }),
    getWalletTokenRawBaseUnits: () => null,
    buildAllOnChainAssetGroups: () => [{
      symbolKey: asset.symbolKey,
      symbol: asset.symbol,
      entries: [{
        blockchain: asset.blockchain, assetId: asset.assetId, contractAddress: asset.contractAddress || '',
        decimals: asset.decimals, kind: 'native', balance
      }]
    }],
    getWalletDefaultRecipientForChain: () => 'bob.near',
    isOneClickAsset: () => false,
    resolveDestinationAssetForNetwork: () => null,
    getTargetEvmChain: () => 'eth',
    setTargetEvmChain: () => {},
    resetCrossQuoteState: () => {},
    crossQuote: { plan: () => null, isCached: () => false, cachedQuote: () => null }
  };
  const flow = createSendSheetFlow({ host, getDomain: () => DOMAIN, evmChainKeys: ['eth', 'sol'], defaultVisibleSymbols: ['NEAR'] });
  return { flow, state, estimate, contracts, toasts, nowRef, patches, asset };
}

describe('Send 实时 Gas 重算触发（Domain 唯一判定 + 真实估算 spy）', () => {
  it('首次无缓存 → 估一次；TTL 内 → 不重复；金额变但缓存新鲜 → 不重复', async () => {
    const { flow, state, estimate } = makeHarness();
    await flow.prefetchLiveGas(false);
    expect(estimate).toHaveBeenCalledTimes(1);
    expect(estimate.mock.calls[0][0].chain).toBe('near');
    // 缓存已写入钱包状态（key/ts/data）。
    expect(state.send._liveGas).toMatchObject({ key: 'w_flow_1:near:transfer' });
    expect(state.send._liveGas.data.gasReserve).toBe(0.002);

    await flow.prefetchLiveGas(false);
    expect(estimate).toHaveBeenCalledTimes(1);

    // 金额变化 + 缓存仍新鲜 → 只重算提示条，不打网络（避免每次按键打 RPC）。
    flow.onAmountInput({ value: '0.5' });
    await flow.prefetchLiveGas(false);
    expect(estimate).toHaveBeenCalledTimes(1);
  });

  it('金额变 + 缓存过期（>15s）→ 重算一次', async () => {
    const { flow, state: harnessState, estimate } = makeHarness();
    await flow.prefetchLiveGas(false);
    expect(estimate).toHaveBeenCalledTimes(1);

    // 16s 后金额变化 → TTL 过期，必须重算。
    harnessState.send._liveGas.ts = Date.now() - 16_000;
    flow.onAmountInput({ value: '0.4' });
    await flow.prefetchLiveGas(false);
    expect(estimate).toHaveBeenCalledTimes(2);
    expect(estimate.mock.calls[1][0].chain).toBe('near');
    expect(flow.getLastGasAmountStr()).toBe('0.4');
  });

  it('切链：同一份 near 缓存下切到 SOL → chain_changed，估算参数用新链', async () => {
    const nearHarness = makeHarness();
    await nearHarness.flow.prefetchLiveGas(false);
    expect(nearHarness.estimate).toHaveBeenCalledTimes(1);

    const nearCache = nearHarness.state.send._liveGas;
    const solHarness = makeHarness({ asset: SOL_ASSET });
    solHarness.state.send = nearHarness.state.send; // 缓存仍属于 near 链
    await solHarness.flow.prefetchLiveGas(false);
    expect(solHarness.estimate).toHaveBeenCalledTimes(1);
    expect(solHarness.estimate.mock.calls[0][0].chain).toBe('sol');
    expect(solHarness.state.send._liveGas.key).toBe('w_flow_1:sol:transfer');

    // Domain 判定原因：链变优先于 TTL（即使刚估过也不能复用别条链的 Gas）。
    const decision = gasReconcile.planSendGasRecompute({
      asset: SOL_ASSET,
      walletKey: 'w_flow_1',
      liveGasCache: nearCache,
      now: Date.now()
    });
    expect(decision).toMatchObject({ shouldFetch: true, reason: 'chain_changed', chain: 'sol' });
  });

  it('Max 扫单与强制刷新直接重算；非原生币不触发', () => {
    const cached = { key: 'w:near:transfer', ts: 1_000_000, data: { gasReserve: 0.002 } };
    expect(gasReconcile.planSendGasRecompute({ asset: NEAR_ASSET, walletKey: 'w', liveGasCache: cached, isMaxSweep: true, now: 1_000_500 }))
      .toMatchObject({ shouldFetch: true, reason: 'max_sweep' });
    expect(gasReconcile.planSendGasRecompute({ asset: NEAR_ASSET, walletKey: 'w', liveGasCache: cached, force: true, now: 1_000_500 }))
      .toMatchObject({ shouldFetch: true, reason: 'forced' });
    expect(gasReconcile.planSendGasRecompute({ asset: { ...NEAR_ASSET, kind: 'token', assetId: 'nep141:usdc', contractAddress: 'usdc.near' }, walletKey: 'w', liveGasCache: cached, force: true, now: 1_000_500 }))
      .toMatchObject({ shouldFetch: false, reason: 'not_native' });
    expect(gasReconcile.planSendGasRecompute({ asset: NEAR_ASSET, walletKey: 'w', liveGasCache: cached, now: 1_000_500 }))
      .toMatchObject({ shouldFetch: false, reason: 'fresh' });
  });
});

describe('最大可花取小（落值不超过可用余额）', () => {
  it('feePlan 超过可用余额时拒绝落值，等额/更小时落值', () => {
    expect(gasReconcile.planSendMaxFixAmount({ feePlan: { maxSpendableStr: '12' }, avail: 10 }))
      .toMatchObject({ apply: false, reason: 'exceeds_available' });
    expect(gasReconcile.planSendMaxFixAmount({ feePlan: { maxSpendableStr: '9.5' }, avail: 10 }))
      .toMatchObject({ apply: true, amountStr: '9.5' });
    expect(gasReconcile.planSendMaxFixAmount({ feePlan: { maxSpendableStr: '0' }, avail: 10 }))
      .toMatchObject({ apply: false, reason: 'empty' });
    expect(gasReconcile.planSendMaxFixAmount({ feePlan: null, avail: 10 })).toMatchObject({ apply: false });
  });

  it('applyMaxFix 把 Domain 判定的金额同时写进 DOM 与 State，并打上 Max 快照', () => {
    const { flow, state } = makeHarness({ balance: 1 });
    flow.onAmountInput({ value: '0.9' });
    flow.applyMaxFix();
    // 1 NEAR − 0.002 Gas = 0.998 → 提示条给的 maxSpendable，未超余额 → 落值。
    expect(state.send.amount).toBeTruthy();
    expect(Number(state.send.amount)).toBeLessThanOrEqual(1);
    expect(state.send._isMaxSweep).toBe(true);
  });
});
