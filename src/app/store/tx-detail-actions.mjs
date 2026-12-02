// UI 层 · 交易详情弹窗入口的接线点（Preact 面板 ↔ 弹窗实现）。
//
// 为什么需要这一层：`openTxDetailSheet` 的唯一实现是 surface 持有的 token-detail 单例
// （`src/app/store/token-detail.mjs` 的 factory 由 store/wallet-host.mjs 装配）。面板原先直接读
// 旧 UI 全局去拿它：既是 UI 层对宿主的隐式依赖，也让「组件 → wallet-host」形成循环 import。
// 现在改成组合根（`src/app/main.jsx`）求值时注册一次，面板只 import 本模块：
// - 未注册（Node 单测、面板单独加载、弹窗体系尚未启动）时调用是 no-op，不抛错、不伪造结果；
// - 已注册时按引用透传同一份实现，行为与迁移前逐字一致（含默认回退 sheet id）。

let _opener = null;

/** 注册唯一实现（幂等；传非函数等于清除）。返回当前注册值。 */
export function registerTxDetailOpener(fn) {
  _opener = typeof fn === 'function' ? fn : null;
  return _opener;
}

/** 单测用：恢复未注册状态。 */
export function clearTxDetailOpener() {
  _opener = null;
}

/** 当前注册的实现（诊断/单测断言接线用，未注册时为 null）。 */
export function getTxDetailOpener() {
  return _opener;
}

/** 打开交易详情弹窗；未注册时返回 undefined（no-op）。 */
export function openTxDetailSheet(txItem, backSheetId = 'sheet-token-detail') {
  return _opener ? _opener(txItem, backSheetId) : undefined;
}
