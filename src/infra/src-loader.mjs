// Infra 层 · Node 侧「按 src/ 根相对路径加载模块」的唯一入口。
//
// 迁移后静态可达的模块一律用顶部 `import * as`；本模块只服务架构上无法静态 import 的三类边：
// 1) Chains → Domain：depcruise 规则 chains-no-ui-or-domain 禁止静态依赖，只能在运行期取同一份实现；
// 2) UI → Chains：depcruise 规则 ui-no-chains-or-infra 同理（组合根注入端口优先，端口缺失时才走到这里）；
// 3) 仓库根 ethers.umd.min.js：经典 UMD 脚本，静态 import 会二次求值并让 bundle 体积翻倍。
// 路径基准是 src/（唯一产物 src/app-bundle.js 所在目录），与迁移前的解析基准逐字一致；
// 浏览器没有 require，因此这里恒返回 null（调用方各自的全局桥/端口优先逻辑不变）。
export function loadSrcModule(relPath) {
  if (typeof relPath !== 'string' || typeof require !== 'function') return null;
  try { return require(relPath); } catch (_) { return null; }
}

/** ethers UMD（经典脚本）在 Node 侧的取值入口：浏览器/App 走 window.ethers 或 script 标签加载。 */
export function loadEthersUmd() {
  return loadSrcModule('../ethers.umd.min.js');
}
