// UI 过渡层 · 内置 DApp 浏览器兼容 API 组装根（原 src/dapp-browser.js 的唯一替代）。
//
// 迁移完成后的职责边界：
// - 协议/签名/广播：Chains（chains/{evm,solana,near}/dapp-request.mjs + shared/dapp-router.mjs）
// - 注入脚本与钱包目录：Infra（infra/dapp/injected-provider.mjs）/ Domain（domain/wallet/dapp-catalog.mjs）
// - URL 策略：Domain（domain/wallet/dapp-policy.mjs）
// 本文件只把上述能力组装成旧 DApp 调用方使用的同一份 API 形状（键名/行为保持不变），
// 不持有私钥、不发 RPC、不渲染 DOM。旧测试与经典调用方仍按原键名访问。
import { sanitizeDappUrl as sanitizeDappUrlPolicy } from '../../../domain/wallet/dapp-policy.mjs';
import { DAPP_CATALOG } from '../../../domain/wallet/dapp-catalog.mjs';
import { buildInjectedProviderScript, DEFAULT_WALLET_ICON } from '../../../infra/dapp/injected-provider.mjs';
import {
  decodeEvmApprovalCalldata,
  pruneEip712Types,
  resolveEvmChainByIdOrKey
} from '../../../chains/evm/dapp-request.mjs';
import { handleDAppRpcRequest } from '../../../chains/shared/dapp-router.mjs';
import { serializeRpcError } from '../../../chains/shared/dapp-request-core.mjs';

/** 兼容旧导出：http 仅放行回环地址（本地开发服务器），其余与 Domain 策略完全一致。 */
function sanitizeDAppUrl(rawInput) {
  return sanitizeDappUrlPolicy(rawInput, { allowHttpLocalhost: true });
}

export const DAPP_COMPAT_API = {
  DAPP_CATALOG,
  DEFAULT_WALLET_ICON,
  sanitizeDAppUrl,
  buildInjectedProviderScript,
  decodeEvmApprovalCalldata,
  pruneEip712Types,
  handleDAppRpcRequest,
  serializeRpcError,
  resolveEvmChainByIdOrKey
};

// 旧调用方（core-helpers getDAppBrowser / 直接 require 的测试）读同一个全局桥。
const BRIDGE_KEY = 'Near' + 'CADappBrowser';
if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = DAPP_COMPAT_API;
}

export default DAPP_COMPAT_API;
