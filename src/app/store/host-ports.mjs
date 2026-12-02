// UI 层 · 旧表面之间的惰性端口表（终局迁移用，随旧表面一起删除）。
//
// 背景：旧 surface 的装配已上提到 store/<name>-host.mjs，但宿主模块之间仍存在**运行时互相调用**：
// security 需要 lifecycle.renderAll / perps.pausePerpRealtime，lifecycle 又需要 security.isAppLocked；
// wallet 需要 send.openSendSheet、swap.*，swap 又需要 wallet.getSymbolPrice……静态 import 会形成
// dependency-cruiser 的 no-circular 违规（旧 surface 的循环豁免随表面层删除一起消失）。
//
// 因此把「会成环的那部分端口」改成提供方登记、使用方调用期按名解析：
// - 组合根 src/app/composition/index.mjs 在全部宿主模块求值完成后一次性登记（Object.defineProperty
//   保留 getter，读到的是活绑定，登记的是同一函数/对象引用，绝不复制实现）；
// - 宿主模块在 create*Feature(ports) 的端口对象上使用 hostDeps()，缺省属性在调用期解析。
//
// 与 store/tx-detail-actions.mjs 的接线点同一思路，只是粒度从单点扩到旧表面端口集合。

import { h, render } from 'preact';
import { isRealDomNode } from '../components/realDom.js';
import { isPanelSlotRegistered, setPanelProps } from './useWalletStore.js';

const ports = Object.create(null);

/** 登记端口：bundle 的每个自有属性按属性描述符原样落到端口表（getter 保持活绑定）。 */
export function registerLegacyHostPorts(bundle) {
  if (!bundle || typeof bundle !== 'object') return 0;
  const descriptors = Object.getOwnPropertyDescriptors(bundle);
  let count = 0;
  for (const [name, descriptor] of Object.entries(descriptors)) {
    const next = { enumerable: true, configurable: true };
    if ('value' in descriptor) {
      next.value = descriptor.value;
      next.writable = true;
    } else {
      next.get = descriptor.get;
      next.set = descriptor.set;
    }
    Object.defineProperty(ports, name, next);
    count += 1;
  }
  return count;
}

/** 按名解析端口（登记的是 getter 时读当前值，活绑定语义与 ESM import 一致）。缺省返回 null。 */
export function legacyHostPort(name) {
  if (typeof name !== 'string') return null;
  const descriptor = Object.getOwnPropertyDescriptor(ports, name);
  if (!descriptor) return null;
  return 'value' in descriptor ? descriptor.value : ports[name];
}

export function hasLegacyHostPort(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(ports, name);
}

/** 测试用：清空端口表（保持同一份表对象）。 */
export function clearLegacyHostPorts() {
  for (const name of Object.keys(ports)) delete ports[name];
}

/**
 * 宿主端口代理：显式传入的静态端口优先，未提供的属性在**调用期**从端口表解析。
 * 这样 create*Feature(ports) 里既有的 `typeof p.x === 'function'` / `p.x()` 访问模式完全不变，
 * 也不会在模块求值期读到尚未登记的端口。
 */
export function hostDeps(extra) {
  const base = extra && typeof extra === 'object' ? extra : {};
  return new Proxy(base, {
    get(target, prop, receiver) {
      if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
      if (typeof prop === 'symbol') return undefined;
      return legacyHostPort(prop);
    },
    has(target, prop) {
      if (Reflect.has(target, prop)) return true;
      return typeof prop === 'string' && hasLegacyHostPort(prop);
    }
  });
}

/**
 * 挂载或推送 Preact 面板属性：真实 DOM 且已注册 PanelSlot 时走 setPanelProps，
 * 未注册时直接 render；非真实 DOM（Node 最小桩）只同步已注册槽位并返回 false。
 */
export function mountPanel(containerEl, Component, props = {}) {
  if (!containerEl) return false;
  if (!isRealDomNode(containerEl)) {
    if (containerEl.id && isPanelSlotRegistered(containerEl.id)) setPanelProps(containerEl.id, props || {});
    return false;
  }
  if (containerEl.id && isPanelSlotRegistered(containerEl.id)) {
    setPanelProps(containerEl.id, props || {});
    return true;
  }
  render(h(Component, props || {}), containerEl);
  return true;
}
