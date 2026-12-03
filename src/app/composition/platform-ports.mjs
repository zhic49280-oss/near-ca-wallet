// UI 组合根 · 平台端口预注册：在状态与业务宿主求值前
// 把 Infra / Crypto / Tokens / Contracts 登记到 host-ports，避免首次求值拿到空表。
import { registerLegacyHostPorts } from '../store/host-ports.mjs';
import { state } from '../store/state-surface.mjs';
import * as infraNamespace from '../../infra/boot.mjs';
import { crypto } from '../../infra/crypto/index.mjs';
import { TOKEN_REGISTRY } from '../../infra/tokens/index.mjs';
import { api as contractsApi } from '../../chains/shared/contracts-surface.mjs';

registerLegacyHostPorts({
  'platform.state': state,
  'platform.infra': infraNamespace,
  'platform.storage': infraNamespace,
  'platform.crypto': crypto,
  'platform.tokens': TOKEN_REGISTRY,
  'platform.contracts': contractsApi
});
