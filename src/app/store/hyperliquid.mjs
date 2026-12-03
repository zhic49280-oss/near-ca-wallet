// Domain 装配的 Hyperliquid 服务：唯一实现位于 src/chains/hyperliquid + src/domain/perps。
import { createHyperliquidApi } from '../../domain/perps/hl-service.mjs';
import { legacyHostPort } from './host-ports.mjs';

const api = createHyperliquidApi({
  getState: () => legacyHostPort('platform.state') || (typeof globalThis !== 'undefined' ? globalThis.state : null),
  getContracts: () => legacyHostPort('platform.contracts'),
  getIntents: () => legacyHostPort('platform.intents')
});

export default api;
