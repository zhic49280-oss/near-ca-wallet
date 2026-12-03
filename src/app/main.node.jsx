// Node CJS 测试入口：同步注册 5 个延迟分包 + 全量 Domain 出口 + 完整 contracts-ports，
// 确保 test/*.test.js（require('./src/app-bundle.js')）与迁移前逐项同步等价。
import './composition/node-features.mjs';
import {
  buildDefaultContractsDomainPorts,
  getContractsDomainPorts,
  installContractsDomainPorts,
  registerContractsDomainPorts
} from './composition/contracts-ports.mjs';
import * as mainExports from './main.jsx';
import * as fullDomainSurface from './domain-surface-full.mjs';

const existingContractsPorts = getContractsDomainPorts() || {};
registerContractsDomainPorts({
  ...buildDefaultContractsDomainPorts({ ui: existingContractsPorts.ui }),
  ...(existingContractsPorts.ui ? { ui: existingContractsPorts.ui } : {})
});

export * from './main.jsx';
export * from './domain-surface-full.mjs';
export { installContractsDomainPorts, registerContractsDomainPorts, getContractsDomainPorts };

const nodeSurface = globalThis.__NEARCA_NODE_SURFACE__;
if (nodeSurface) {
  Object.assign(nodeSurface, fullDomainSurface);
  nodeSurface.installContractsDomainPorts = installContractsDomainPorts;
  nodeSurface.registerContractsDomainPorts = registerContractsDomainPorts;
  nodeSurface.getContractsDomainPorts = getContractsDomainPorts;
}

export default mainExports.default;
