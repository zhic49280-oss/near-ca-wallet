// 过渡期旧全局出口：把 Domain 装配的 Hyperliquid 服务发布为 NearCAHyperliquid / NearCA.hyperliquid。
// 唯一实现位于 src/chains/hyperliquid + src/domain/perps；本文件只做端口注入与全局发布，随旧全局一起删除。
import { createHyperliquidApi } from '../../../domain/perps/hl-service.mjs';

const api = createHyperliquidApi();

function publish(root) {
  if (!root) return;
  root.NearCAHyperliquid = api;
  root.NearCA = root.NearCA || {};
  root.NearCA.hyperliquid = api;
}

if (typeof globalThis !== 'undefined') publish(globalThis);
if (typeof window !== 'undefined') publish(window);

export default api;
