/**
 * 过渡期旧全局读取的唯一边界（Transitional Legacy Bridge）。
 *
 * 背景：迁移到四层后，生产代码已不再需要通过 `globalThis.NearCA*` 通信；但有一批 Node 旧单测与
 * 浏览器 E2E 仍以「注入全局」的方式替换实现（spy）。为了既保留这些测试契约、又不让各处 store 模块
 * 散落读全局，这里把读取集中成唯一的、可整体删除的边界。
 *
 * 规则：
 *  - 只允许读，不允许写；写入（发布）在 `src/app/composition/nearca-ui.mjs` 与 `main.jsx` 组合根。
 *  - 新增业务代码禁止 import 本文件；应直接 import 目标层的 ESM 模块。
 *  - 旧全局退役时，本文件随之删除，调用方改为静态 import。
 */

/** 执行层聚合桥（Domain 控制器 + Chains 适配器的运行时门面）。 */
export function legacyExecution() {
  return globalThis.NearCAExecution || null;
}

/** Preact 挂载门面（页面/弹窗的 mount* 函数集合）。 */
export function legacyFramework() {
  return (typeof window !== 'undefined' && window.NearCAFramework) || globalThis.NearCAFramework || null;
}

/** 旧 UI 处理器表（事件委托按名解析）。 */
export function legacyUI() {
  return globalThis.NearCAUI || null;
}

/** 基础设施聚合（RPC/存储/网络）。 */
export function legacyInfra() {
  return globalThis.NearCAInfra || null;
}
