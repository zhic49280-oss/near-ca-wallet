// 真实行为测试：事件委派路由表与执行器（表驱动 + 真实 DOM 事件对象形状）。
// 覆盖：data-action 发射点 ↔ 路由双向无孤儿、参数解码已知答案、click/change/error 分发顺序。
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLICK_ROUTES, CHANGE_ROUTES, LEGACY_ONLY_ACTIONS, CLICK_ROUTE_BY_ACTION, CHANGE_ROUTE_BY_ACTION,
  readArg, readArgs, resolveRoute, routeActionNames
} from '../../src/app/lifecycle/route-table.mjs';
import {
  dispatchClick, dispatchChange, handleTokenImageError, runRoute
} from '../../src/app/lifecycle/delegated-events.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** 扫描真实发射点（静态 HTML / Preact 组件 / 旧分片模板），动态拼接值不算（无法静态断言）。 */
function collectEmittedActions() {
  const roots = ['src/parts/index-html', 'src/app', 'src/parts/ui-controller', 'src/parts/state', 'src/parts/chain-contracts'];
  const found = new Set();
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(html|jsx|js|mjs)$/.test(entry.name)) continue;
      if (full.includes(path.join('ui-controller', '24'))) continue;
      const content = fs.readFileSync(full, 'utf8');
      const re = /data-action="([^"]*)"/g;
      let match;
      while ((match = re.exec(content))) {
        if (!/[$\\{]/.test(match[1])) found.add(match[1]);
      }
    }
  };
  for (const rel of roots) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) walk(abs);
  }
  return found;
}

const target = (dataset = {}, extra = {}) => ({ dataset, ...extra });

describe('路由表 ↔ data-action 发射点（无孤儿）', () => {
  const emitted = collectEmittedActions();
  const clickActions = routeActionNames(CLICK_ROUTES);
  const changeActions = routeActionNames(CHANGE_ROUTES);

  it('每个静态 data-action 都有 click / change 路由', () => {
    const orphans = [...emitted].filter((action) => !clickActions.includes(action) && !changeActions.includes(action));
    expect(orphans).toEqual([]);
    expect(emitted.size).toBeGreaterThanOrEqual(40);
  });

  it('反向无漂移：路由里多出来的只能是显式登记的 legacy action', () => {
    const routed = [...clickActions, ...changeActions];
    const notEmitted = routed.filter((action) => !emitted.has(action)).sort();
    expect(notEmitted).toEqual([...LEGACY_ONLY_ACTIONS].sort());
  });

  it('action 唯一，索引表与列表一致', () => {
    const all = [...clickActions, ...changeActions];
    expect(new Set(all).size).toBe(all.length);
    expect(CLICK_ROUTE_BY_ACTION.size).toBe(CLICK_ROUTES.length);
    expect(CHANGE_ROUTE_BY_ACTION.size).toBe(CHANGE_ROUTES.length);
    for (const route of CLICK_ROUTES) expect(CLICK_ROUTE_BY_ACTION.get(route.action)).toBe(route);
  });
});

describe('参数解码（已知答案）', () => {
  it('string：取 dataset 原值，缺省回落到 dflt', () => {
    const chain = CLICK_ROUTE_BY_ACTION.get('set-token-detail-chain').calls[0].args[0];
    expect(readArg(target({ chain: 'eth' }), chain)).toBe('eth');
    expect(readArg(target({}), chain)).toBe('all');
    expect(readArg(target({ chain: '' }), chain)).toBe('all');
  });

  it('string 无缺省：缺 dataset 得到空串（不伪造）', () => {
    const walletId = CLICK_ROUTE_BY_ACTION.get('switch-wallet').calls[0].args[0];
    expect(readArg(target({ walletId: 'w1' }), walletId)).toBe('w1');
    expect(readArg(target({}), walletId)).toBe('');
    expect(readArg(null, walletId)).toBe('');
  });

  it('number：Number(dataset)，缺值是 NaN（与旧实现一致）', () => {
    const candleIdx = CLICK_ROUTE_BY_ACTION.get('inspect-perp-candle').calls[0].args[0];
    expect(readArg(target({ candleIdx: '7' }), candleIdx)).toBe(7);
    expect(Number.isNaN(readArg(target({}), candleIdx))).toBe(true);
  });

  it('number + 缺省：0 / 缺值都回落缺省（旧实现 Number(x) || 181）', () => {
    const days = CLICK_ROUTE_BY_ACTION.get('select-earn-lock').calls[0].args[0];
    expect(readArg(target({ days: '30' }), days)).toBe(30);
    expect(readArg(target({ days: '0' }), days)).toBe(181);
    expect(readArg(target({}), days)).toBe(181);
  });

  it('checked：读触发元素自身 checked；dataset：整包透传', () => {
    const route = CHANGE_ROUTE_BY_ACTION.get('toggle-sol-rent');
    expect(readArgs(target({ ata: 'ATA' }, { checked: true }), route.calls[0].args)).toEqual(['ATA', true]);
    expect(readArgs(target({ ata: 'ATA' }, { checked: false }), route.calls[0].args)).toEqual(['ATA', false]);
    const ds = { txSource: 'swap', txHash: '0xabc' };
    expect(readArg(target(ds), CLICK_ROUTE_BY_ACTION.get('open-tx-detail').calls[0].args[0])).toBe(ds);
  });
});

describe('分发执行（真实事件形状 + spy 处理器）', () => {
  const makeDoc = () => {
    const listeners = {};
    return {
      listeners,
      addEventListener: vi.fn((type, fn, capture) => { listeners[type] = { fn, capture }; })
    };
  };

  it('click：detail-swap 先关弹窗再带参跳转（调用顺序 + 参数）', () => {
    const calls = [];
    const resolve = (name) => (...args) => calls.push([name, ...args]);
    const event = {
      target: { closest: () => target({ action: 'detail-swap', assetId: 'near', chain: 'NEAR', contract: 'wrap.near' }) },
      stopPropagation: vi.fn()
    };
    expect(dispatchClick(event, resolve)).toBe(true);
    expect(calls).toEqual([
      ['closeAllSheets'],
      ['quickActionSwapFromEntry', 'near', 'NEAR', 'wrap.near']
    ]);
  });

  it('click：cancel-limit-order 五参数顺序与 chain 缺省 near', () => {
    const calls = [];
    const resolve = (name) => (...args) => calls.push([name, ...args]);
    dispatchClick({ target: { closest: () => target({ action: 'cancel-limit-order', orderId: 'o1', remain: '5', sellToken: 'A', buyToken: 'B' }) } }, resolve);
    expect(calls).toEqual([['cancelLimitOrderUI', 'near', 'o1', '5', 'A', 'B']]);
  });

  it('click：data-stop=1 先阻止冒泡；未知 action 不调用任何处理器', () => {
    const stop = vi.fn();
    const resolve = vi.fn(() => () => {});
    dispatchClick({ target: { closest: () => target({ action: 'toggle-home-dust', stop: '1' }) }, stopPropagation: stop }, resolve);
    expect(stop).toHaveBeenCalledTimes(1);
    const miss = vi.fn();
    expect(dispatchClick({ target: { closest: () => target({ action: 'not-a-real-action' }) } }, resolve, miss)).toBe(false);
    expect(miss).not.toHaveBeenCalled();
  });

  it('click：命中路由但处理器缺失 → onMissing 报名字，不静默', () => {
    const onMissing = vi.fn();
    const event = { target: { closest: () => target({ action: 'toggle-home-dust' }) } };
    expect(dispatchClick(event, () => null, onMissing)).toBe(true);
    expect(onMissing).toHaveBeenCalledWith('toggleHomeDustAssets');
  });

  it('change：toggle-near-storage 传合约地址与 checked', () => {
    const calls = [];
    const resolve = (name) => (...args) => calls.push([name, ...args]);
    dispatchChange({ target: { closest: () => target({ action: 'toggle-near-storage', contract: 'c.near' }, { checked: true }) } }, resolve);
    expect(calls).toEqual([['toggleNearStorageItem', 'c.near', true]]);
  });

  it('runRoute：多步路由按表顺序执行，参数逐个解码', () => {
    const calls = [];
    const resolve = (name) => (...args) => calls.push([name, ...args]);
    runRoute(resolveRoute(CLICK_ROUTES, 'copy-text'), target({ val: 'abc', label: 'addr' }), resolve);
    expect(calls).toEqual([['copyTextValue', 'abc', 'addr']]);
  });
});

describe('图片三级兜底', () => {
  const img = (dataset = {}) => {
    const node = { tagName: 'IMG', dataset: { ...dataset }, style: {}, classList: { contains: (c) => c === 'token-img-fb' }, src: '' };
    node.nextElementSibling = { style: {} };
    return node;
  };

  it('data-fb → data-fb2 → 隐藏并显示占位节点', () => {
    const a = img({ fb: 'a.png', fb2: 'b.png' });
    expect(handleTokenImageError(a)).toBe(true);
    expect(a.src).toBe('a.png');
    expect(handleTokenImageError(a)).toBe(true);
    expect(a.src).toBe('b.png');
    expect(handleTokenImageError(a)).toBe(false);
    expect(a.style.display).toBe('none');
    expect(a.nextElementSibling.style.display).toBe('block');
  });

  it('非 token-img-fb 图片不处理', () => {
    const other = img({ fb: 'a.png' });
    other.classList.contains = () => false;
    expect(handleTokenImageError(other)).toBe(false);
    expect(other.src).toBe('');
  });
});
