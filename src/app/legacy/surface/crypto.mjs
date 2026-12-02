// legacy surface module: crypto
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

import { shared } from './shared-state.mjs';
import { installCryptoGlobals } from '../../../infra/crypto/surface.mjs';
const root = globalThis;

  // 密码学唯一实现 src/infra/crypto/*（零依赖）；本文件只把同一份引擎装到旧全局
  // NearCACrypto / __clearPbkdf2Cache 上。不再 require 构建产物、不再读 NearCAInfra 全局。
  const engine = installCryptoGlobals({ root });

export { engine };
