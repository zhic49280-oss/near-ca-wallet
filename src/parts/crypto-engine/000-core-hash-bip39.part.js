/**
 * 兼容薄 shim：密码学实现已整体迁入 Infra 层 `src/infra/crypto/*`（唯一实现，零依赖）。
 * 本文件不再包含任何算法：只把 `NearCAInfra.crypto` 挂回旧全局 `NearCACrypto`，
 * 供 17 处仍在读该全局的旧分片（state / ui-controller / near-intents / chain-contracts 等）使用。
 * 加载顺序：index.html 先加载 src/infra.js（第 3 行），再加载 src/crypto-engine.js（第 4 行）。
 * Node/CommonJS：直接 require 拼接产物时自动加载 src/infra.js，无需调用方先加载 Infra。
 * 删除 src/parts 后本文件一并删除。
 * 文件名说明：沿用历史分片名（scripts/check-legacy-freeze.js 禁止新增 .part.js 分片名），内容与旧名无关。
 */
(function (root) {
  'use strict';

  // 变量化说明符：分片单独巡航时无法解析，拼接后指向 src/infra.js 构建产物。
  var infraSpecifier = './infra.js';
  var infra = (root && root.NearCAInfra) || null;
  if (!infra && typeof require === 'function') {
    try {
      infra = require(infraSpecifier);
    } catch (_) {
      infra = null;
    }
  }

  var engine = (infra && infra.crypto) || null;
  if (!engine) {
    throw new Error('NearCAInfra.crypto unavailable: load src/infra.js before src/crypto-engine.js');
  }

  root.NearCACrypto = engine;
  if (typeof globalThis !== 'undefined') globalThis.NearCACrypto = engine;
  if (typeof window !== 'undefined') window.NearCACrypto = engine;
  if (typeof module !== 'undefined' && module.exports) module.exports = engine;

  // 旧 UI 分片（ui-controller 010/030）清理 PBKDF2 缓存时优先用后者，保持向后兼容。
  if (typeof infra.clearPbkdf2Cache === 'function') {
    root.__clearPbkdf2Cache = infra.clearPbkdf2Cache;
    if (typeof globalThis !== 'undefined') globalThis.__clearPbkdf2Cache = infra.clearPbkdf2Cache;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
