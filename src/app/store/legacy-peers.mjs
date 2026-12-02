// UI 层 · 迁移期跨簇端口登记表（循环依赖的唯一断点）。
//
// 为什么存在：swap / swap-exec / limit / perps 四个旧簇已把装配上提到 src/app/store/*-ui.mjs，
// 但它们与仍在 src/app/legacy/surface/ 的模块（send / wallet / lifecycle / navigation / security）
// 历史上是同一个 IIFE 作用域，互相静态 import 会形成环（迁移前只有 legacy/surface/** 享受
// depcruise `no-circular` 豁免）。现在由组合根（legacy/ui-surface.mjs）与各簇自己把能力登记进来，
// 迁移后的模块只按名字取用，静态依赖保持单向。
//
// 约束：
// - 只在模块求值完成后的运行期调用（工厂都是首次调用才创建，登记一定先于使用）；
// - 缺失时返回 undefined / null（fail-closed，绝不伪造返回值或兜底数据）；
// - 只登记函数引用，不登记状态；同一名字重复登记以最后一次为准（幂等）。

const peers = Object.create(null);

/** 登记一批端口（非函数值直接忽略）。返回登记表本身，便于测试断言。 */
export function registerLegacyPeers(map) {
  if (!map || typeof map !== 'object') return peers;
  for (const name of Object.keys(map)) {
    const fn = map[name];
    if (typeof fn === 'function') peers[name] = fn;
  }
  return peers;
}

/** 取端口原函数（未登记时 null）。 */
export function getLegacyPeer(name) {
  const fn = peers[String(name)];
  return typeof fn === 'function' ? fn : null;
}

/**
 * 取一个按名转发到端口的函数：端口在调用时才解析，因此可以在端口登记之前就把函数交出去
 * （旧代码大量把宿主函数直接塞进端口对象，工厂又在模块求值期创建）。
 * 端口缺失时返回 undefined，调用方按原语义视为「没有结果」，不做兜底。
 */
export function legacyPeerFn(name) {
  const key = String(name);
  return function legacyPeerCall(...args) {
    const fn = peers[key];
    return typeof fn === 'function' ? fn.apply(null, args) : undefined;
  };
}

/** 单测用：清空登记表（生产从不调用）。 */
export function resetLegacyPeers() {
  for (const name of Object.keys(peers)) delete peers[name];
  return peers;
}
