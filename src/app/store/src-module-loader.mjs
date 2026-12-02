// UI 层 · Node 侧「按 src/ 根相对路径加载模块」的薄入口（浏览器没有 require，恒返回 null）。
//
// 为什么 UI 层自己留一份：depcruise 规则 ui-no-chains-or-infra 禁止 src/app（组合根除外）依赖
// infra/chains，所以 UI 不能 import src/infra/src-loader.mjs；两份实现都只有这一处 require 兜底，
// 语义与迁移前逐字一致（同一解析基准 src/、同样失败返回 null）。
//
// 只服务架构上无法静态 import 的边：
// 1) UI → Chains（NEAR keys-ops、solana/rent）：禁止静态依赖，组合根端口优先，端口缺失时才走到这里；
// 2) UI → Infra（balance-fanout）：同上；
// 3) 仓库根 ethers.umd.min.js：经典 UMD 脚本，静态 import 会二次求值并让 bundle 体积翻倍。
export function loadSrcModule(relPath) {
  if (typeof relPath !== 'string' || typeof require !== 'function') return null;
  try { return require(relPath); } catch (_) { return null; }
}

/** ethers UMD（经典脚本）在 Node 侧的取值入口：浏览器/App 走 window.ethers 或 script 标签加载。 */
export function loadEthersUmd() {
  return loadSrcModule('../ethers.umd.min.js');
}
