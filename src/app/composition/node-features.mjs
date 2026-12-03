// Node 测试组合根扩展：在构建 `src/app-bundle.js` 时同步装配 5 个懒加载功能，
// 确保现有 Node 集成测试与 legacySurface 契约无需修改即 100% 同步就绪。
import './node-intents-prime.mjs';
import './index.mjs';
import { registerLoadedFeature } from '../store/feature-loader.mjs';
import { registerLegacyHostPorts } from '../store/host-ports.mjs';
import * as infraNamespace from '../../infra/index.mjs';
import * as perpsFeature from './features/perps.mjs';
import * as earnFeature from './features/earn.mjs';
import * as limitFeature from './features/limit.mjs';
import * as hubFeature from './features/hub-tools.mjs';
import * as swapFeature from './features/swap.mjs';

export function registerAllNodeFeatures() {
  registerLegacyHostPorts({
    'platform.infra': infraNamespace,
    'platform.storage': infraNamespace
  });
  const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
  if (nodeSurface) {
    Object.assign(nodeSurface, infraNamespace);
    nodeSurface.infra = infraNamespace;
  }
  registerLoadedFeature('perps', perpsFeature.registerFeature());
  registerLoadedFeature('earn', earnFeature.registerFeature());
  registerLoadedFeature('limit', limitFeature.registerFeature());
  registerLoadedFeature('hub-tools', hubFeature.registerFeature());
  registerLoadedFeature('swap', swapFeature.registerFeature());
}

registerAllNodeFeatures();
