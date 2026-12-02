// legacy surface module: tokens
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { TOKEN_REGISTRY } from '../../../infra/tokens/index.mjs';
const root = globalThis;

  // 代币注册表唯一实现 src/infra/tokens/index.mjs（目录 / 图标缓存 / 链别名 / DEX 索引）。
  // 本文件只把同一个注册表对象（活绑定 getter）发布到旧全局 NearCATokens；旧消费者与 Preact 组件共用同一引用，
  // setLiveDefuseTokens 原地回填价格立即可见。不再 require 构建产物、不再读 NearCAInfra 全局。
  const registry = TOKEN_REGISTRY;
  if (root) root.NearCATokens = registry;

export { registry };
