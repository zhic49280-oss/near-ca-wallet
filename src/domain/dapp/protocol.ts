// Domain 层 · DApp 协议能力聚合（业务服务 src/domain/dapp 的链侧出口）。
//
// 这里只把既有实现按旧调用方需要的方式组合成一份命名空间，**不重复实现**：
// - URL 策略 / 目录：Domain（wallet/dapp-policy.mjs、wallet/dapp-catalog.mjs）
// - EVM 请求解码与链解析：Chains（chains/evm/dapp-request.mjs）
// - 跨链 JSON-RPC 路由与错误整形：Chains（shared/dapp-router.mjs、shared/dapp-request-core.mjs）
// 注入脚本与钱包图标属于 Infra，仍由 UI 组合根（app/store/dapp-session.mjs）静态 import，
// 不放进本模块（Domain 不得依赖 Infra）。
//
// DAPP_PROTOCOL 用可变对象承载方法引用：UI 组合根按属性调用而不是解构成固定引用，
// 保留旧测试/宿主在运行时替换协议方法的语义（签名闸门计数等）。
import { sanitizeDappUrl as sanitizeDappUrlPolicy } from '../wallet/dapp-policy.mjs';
import { DAPP_CATALOG } from '../wallet/dapp-catalog.mjs';
import {
  decodeEvmApprovalCalldata,
  pruneEip712Types,
  resolveEvmChainByIdOrKey
} from '../../chains/evm/dapp-request.mjs';
import { handleDAppRpcRequest } from '../../chains/shared/dapp-router.mjs';
import { serializeRpcError } from '../../chains/shared/dapp-request-core.mjs';

/** 兼容旧入口：内置 DApp 浏览器允许 http 回环地址（本地开发服务器），其余规则与 Domain 策略完全一致。 */
export function sanitizeDAppUrlWithLocalhost(rawInput: unknown): unknown {
  return sanitizeDappUrlPolicy(rawInput, { allowHttpLocalhost: true });
}

export const DAPP_PROTOCOL = {
  DAPP_CATALOG,
  sanitizeDAppUrl: sanitizeDAppUrlWithLocalhost,
  decodeEvmApprovalCalldata,
  pruneEip712Types,
  handleDAppRpcRequest,
  serializeRpcError,
  resolveEvmChainByIdOrKey
};
