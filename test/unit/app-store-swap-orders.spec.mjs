// UI 层 · 兑换订单 API（src/app/store/swap-orders.mjs）真实行为测试。
// 覆盖：状态文案、历史过滤、面板挂载端口、复制充值地址、轮询生命周期（待签名→已广播→成功/失败）、
// 手动刷新无订单提示、凭证提交、强制关闭、后续交付入口委托。
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/app/store/useWalletStore.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    isPanelSlotRegistered: vi.fn(() => false),
    setPanelProps: vi.fn()
  };
});

const { isPanelSlotRegistered, setPanelProps } = await import('../../src/app/store/useWalletStore.js');
const { createSwapOrders } = await import('../../src/app/store/swap-orders.mjs');
const orderViewDomain = await import('../../src/domain/swap/order-view.mjs');

const WALLET = {
  id: 'w1',
  nearNamedAccount: 'alice.near',
  nearAddress: 'a'.repeat(64),
  solAddress: 'SolAlice1111',
  evmAddress: '0x1111111111111111111111111111111111111111'
};

const zhT = (zh) => zh;
const enT = (zh, en) => en || zh;

function makeElement(id, tag = 'div') {
  const classes = new Set();
  return {
    id,
    tagName: tag.toUpperCase(),
    value: '',
    textContent: '',
    disabled: false,
    _classes: classes,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, force) => {
        const on = force === undefined ? !classes.has(n) : Boolean(force);
        if (on) classes.add(n); else classes.delete(n);
        return on;
      }
    },
    setAttribute() {},
    getAttribute() { return null; }
  };
}

function makeHarness({ t = zhT, order = null, isBackground = false } = {}) {
  const dom = new Map();
  const state = {
    wallets: [WALLET],
    swap: { activeOrder: order, slippageBps: 100 },
    getActiveWallet: () => WALLET,
    saveSnapshots: [],
    saveActiveSwapOrder: vi.fn((o) => { state.saveSnapshots.push({ ...o }); }),
    clearSavedSwapOrder: vi.fn()
  };
  const statusFixtures = [];
  const intents = {
    toBaseUnits: (v, d) => String(Math.round(Number(v) * (10 ** d))),
    fromBaseUnits: (r, d) => String(Number(r) / (10 ** d)),
    fetchSwapOrderStatus: vi.fn(async () => statusFixtures.shift() || { ok: true, status: 'PENDING' }),
    submitExternalDepositTxHash: vi.fn(async () => ({ ok: true })),
    quoteIntentSwapOrWithdraw: vi.fn(async () => ({ ok: true, depositAddress: 'dep_stage2' })),
    fetchNearNep141Balances: vi.fn(async () => ({ 'prl.omft.near': { raw: '500000000', formatted: 5 } })),
    BASE_USDC_EVM: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
  };
  const contracts = { executeNearNep141Transfer: vi.fn(async () => ({ txHash: 'near_tx_2' })) };
  const events = { toasts: [], copies: [], renders: [] };
  const deps = {
    $: (id) => dom.get(id) || null,
    getState: () => state,
    getContracts: () => contracts,
    getIntents: () => intents,
    t,
    showToast: (m) => events.toasts.push(m),
    shortenAddr: (a) => String(a).slice(0, 6),
    copyText: (text, label) => events.copies.push([text, label]),
    toUserFriendlyError: (err, zh) => `${zh}: ${err && err.message ? err.message : err}`,
    refreshAllBalancesAsync: vi.fn(),
    isAppInBackground: () => isBackground,
    ensureEthersLoaded: vi.fn(async () => {}),
    resolveWalletEvmAddress: (w) => (w && w.evmAddress) || ''
  };
  const api = createSwapOrders(deps);
  return { api, deps, state, intents, contracts, events, dom, statusFixtures };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  isPanelSlotRegistered.mockReturnValue(false);
});

describe('状态文案与历史', () => {
  it('状态文案走 Domain 词条并接受注入的 t', () => {
    const { api } = makeHarness();
    expect(api.getSwapOrderStatusLabel('PENDING_DEPOSIT')).toBe('等待源链充值');
    expect(api.getSwapOrderStatusLabel('COMPLETED')).toBe('已完成');
    expect(api.getSwapOrderStatusLabel('WEIRD_STATE')).toBe('WEIRD_STATE');

    const en = makeHarness({ t: enT });
    expect(en.api.getSwapOrderStatusLabel('PENDING_DEPOSIT')).toBe('Awaiting Deposit');
    expect(en.api.getSwapOrderStatusLabel('failed')).toBe('Failed');
  });

  it('history 只保留 type=swap 的活动记录，顺序不变', () => {
    const { api } = makeHarness();
    const wallet = {
      activityHistory: [
        { type: 'swap', id: 's1' },
        { type: 'send', id: 'x1' },
        { type: 'swap', id: 's2' }
      ]
    };
    expect(api.getSwapHistoryItems(wallet).map((x) => x.id)).toEqual(['s1', 's2']);
    expect(api.getSwapHistoryItems(null)).toEqual([]);
  });

  it('getSwapOrderViewDomain 暴露与 Domain 同一份视图模型', () => {
    const { api } = makeHarness();
    const domain = api.getSwapOrderViewDomain();
    expect(domain.selectSwapHistoryItems).toBe(orderViewDomain.selectSwapHistoryItems);
    expect(domain.buildSwapActiveOrderView).toBe(orderViewDomain.buildSwapActiveOrderView);
  });
});

describe('面板挂载与复制', () => {
  it('历史列表是已注册 PanelSlot 时只推 props，不直接渲染', () => {
    const { api, dom, events } = makeHarness();
    const listEl = makeElement('swap-history-list');
    listEl.textContent = 'untouched';
    dom.set('swap-history-list', listEl);
    isPanelSlotRegistered.mockReturnValue(true);

    api.renderSwapHistoryCard();

    expect(setPanelProps).toHaveBeenCalledTimes(1);
    const [slotId, props] = setPanelProps.mock.calls[0];
    expect(slotId).toBe('swap-history-list');
    expect(props.getStatusLabel('SUCCESS')).toBe('已完成');
    expect(listEl.textContent).toBe('untouched');
    expect(events.renders).toEqual([]);
  });

  it('renderSwapOrderCard 推 nexus:state-updated(swap) 事件且不写卡片 DOM', () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    vi.stubGlobal('CustomEvent', class { constructor(type, init) { this.type = type; this.detail = init.detail; } });
    const { api, dom } = makeHarness();
    const cardEl = makeElement('swap-order-card');
    cardEl.textContent = 'original';
    dom.set('swap-order-card', cardEl);

    api.renderSwapOrderCard();

    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    const evt = dispatchEvent.mock.calls[0][0];
    expect(evt.type).toBe('nexus:state-updated');
    expect(evt.detail).toEqual({ topics: ['swap'] });
    expect(cardEl.textContent).toBe('original');
  });

  it('复制充值地址使用活跃订单的 depositAddress 与本地化标签', () => {
    const order = { depositAddress: 'intents_dep_1', status: 'PENDING_DEPOSIT' };
    const { api, events } = makeHarness({ order });
    api.copySwapOrderDeposit();
    expect(events.copies).toEqual([['intents_dep_1', '充值地址']]);

    const empty = makeHarness();
    empty.api.copySwapOrderDeposit();
    expect(empty.events.copies).toEqual([]);
  });
});

describe('轮询生命周期', () => {
  function stubIntervals() {
    const intervals = [];
    const cleared = [];
    vi.stubGlobal('setInterval', (fn, ms) => { const handle = { fn, ms }; intervals.push(handle); return handle; });
    vi.stubGlobal('clearInterval', (handle) => { cleared.push(handle); });
    return { intervals, cleared };
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('待签名 → 已广播 → 成功：逐步落盘，终态立即停止轮询并刷新余额', async () => {
    vi.useFakeTimers();
    const order = { depositAddress: 'intents_dep_2', status: 'PENDING_DEPOSIT' };
    const env = makeHarness({ order });
    env.statusFixtures.push({ ok: true, status: 'PENDING' }, { ok: true, status: 'SUCCESS' });

    env.api.startOrderStatusPolling(false);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(6000);
    expect(order.status).toBe('PENDING');

    await vi.advanceTimersByTimeAsync(6000);
    expect(order.status).toBe('SUCCESS');

    const savedStatuses = env.state.saveSnapshots.map((o) => o.status);
    expect(savedStatuses).toEqual(['PENDING', 'SUCCESS']);
    // 终态后定时器必须被清掉，不再续查
    expect(vi.getTimerCount()).toBe(0);
    expect(env.intents.fetchSwapOrderStatus).toHaveBeenCalledTimes(2);
    expect(env.deps.refreshAllBalancesAsync).toHaveBeenCalledWith(false);
  });

  it('失败终态同样终止轮询并落盘', async () => {
    const { cleared } = stubIntervals();
    const order = { depositAddress: 'intents_dep_3', status: 'PENDING' };
    const env = makeHarness({ order });
    env.api.startOrderStatusPolling(false);
    env.statusFixtures.push({ ok: true, status: 'FAILED' });

    await env.api.refreshActiveSwapOrderStatus(false);

    expect(order.status).toBe('FAILED');
    expect(env.state.saveActiveSwapOrder).toHaveBeenCalledTimes(1);
    expect(cleared).toHaveLength(1);
    expect(order.pollTimedOut).toBe(false);
  });

  it('后台不启动轮询；前台启动时立即刷新', async () => {
    const { intervals } = stubIntervals();
    const order = { depositAddress: 'intents_dep_4', status: 'PENDING' };
    const bg = makeHarness({ order, isBackground: true });
    expect(bg.api.startOrderStatusPolling(true).start).toBe(false);
    expect(intervals).toHaveLength(0);

    const fg = makeHarness({ order });
    fg.statusFixtures.push({ ok: true, status: 'PROCESSING' });
    fg.api.startOrderStatusPolling(true);
    await flush();
    expect(intervals).toHaveLength(1);
    expect(fg.intents.fetchSwapOrderStatus).toHaveBeenCalledTimes(1);
    expect(order.status).toBe('PROCESSING');
  });

  it('无在途订单时手动刷新只提示，不发网络请求', async () => {
    const env = makeHarness({ order: null });
    await env.api.refreshActiveSwapOrderStatus(true);
    expect(env.intents.fetchSwapOrderStatus).not.toHaveBeenCalled();
    expect(env.events.toasts).toContain('当前没有进行中的跨链订单');
  });

  it('订单归属其他钱包时不查询、不落盘', async () => {
    const order = { depositAddress: 'intents_dep_5', walletId: 'w_other', status: 'PENDING' };
    const env = makeHarness({ order });
    await env.api.refreshActiveSwapOrderStatus(true);
    expect(env.intents.fetchSwapOrderStatus).not.toHaveBeenCalled();
  });
});

describe('凭证提交 / 关闭 / 委托', () => {
  it('submitSwapOrderTxHash 读取输入框并提交凭证，然后立即刷新状态', async () => {
    const order = { depositAddress: 'intents_dep_6', walletId: 'w1', status: 'PENDING_DEPOSIT' };
    const env = makeHarness({ order });
    const input = makeElement('swap-order-txhash-input', 'input');
    input.value = '0xdeadbeef';
    env.dom.set('swap-order-txhash-input', input);
    env.statusFixtures.push({ ok: true, status: 'PENDING' });

    await env.api.submitSwapOrderTxHash();

    expect(env.intents.submitExternalDepositTxHash).toHaveBeenCalledWith({
      depositAddress: 'intents_dep_6',
      txHash: '0xdeadbeef',
      nearSenderAccount: 'alice.near'
    });
    expect(env.events.toasts).toContain('已提交充值凭证，加速确认中');
    expect(env.intents.fetchSwapOrderStatus).toHaveBeenCalledTimes(1);
  });

  it('submitSwapOrderTxHash 无哈希时提示且不发请求', async () => {
    const order = { depositAddress: 'intents_dep_7', status: 'PENDING_DEPOSIT' };
    const env = makeHarness({ order });
    await env.api.submitSwapOrderTxHash();
    expect(env.intents.submitExternalDepositTxHash).not.toHaveBeenCalled();
    expect(env.events.toasts).toContain('请输入有效的交易哈希');
  });

  it('clearActiveSwapOrder(force) 清空活跃订单与本地缓存', () => {
    const cleared = [];
    vi.stubGlobal('setInterval', (fn, ms) => ({ fn, ms }));
    vi.stubGlobal('clearInterval', (handle) => cleared.push(handle));
    const order = { depositAddress: 'intents_dep_8', walletId: 'w1', status: 'PENDING' };
    const env = makeHarness({ order });
    env.api.startOrderStatusPolling(false);

    const res = env.api.clearActiveSwapOrder(true);

    expect(res).toEqual({ dismissed: true, blocked: false });
    expect(env.state.swap.activeOrder).toBeNull();
    expect(env.state.clearSavedSwapOrder).toHaveBeenCalledWith('w1');
    expect(cleared).toHaveLength(1);
  });
});
