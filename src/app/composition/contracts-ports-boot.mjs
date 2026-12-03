// 组合根辅助（首屏最小集）：仅注入启动/首页/发送所需的 Domain 与平台端口，
// Earn / Limit / NEAR 存储工具端口在各自功能分包加载时再经 patchContractsDomainPorts 并入。
import {
  attachContractsSubHosts,
  getContractsDomainPorts,
  registerContractsDomainPorts
} from '../../chains/shared/contracts-surface.mjs';
import * as amountsBalanceGuard from '../../domain/amounts/balance-guard.mjs';
import * as amountsBaseUnits from '../../domain/amounts/base-units.mjs';
import * as amountsGasPlan from '../../domain/amounts/gas-plan.mjs';
import * as amountsGasService from '../../domain/amounts/gas-estimate-service.mjs';
import * as sendDomain from '../../domain/send/index.mjs';
import * as infraNamespace from '../../infra/boot.mjs';
import { crypto } from '../../infra/crypto/index.mjs';
import { TOKEN_REGISTRY } from '../../infra/tokens/index.mjs';
import { NearCAIntents as intents } from '../store/intents.mjs';
import { state } from '../store/state-surface.mjs';

export function buildBootContractsDomainPorts(overrides = null) {
  return {
    amounts: { ...amountsBalanceGuard, ...amountsBaseUnits },
    gas: { ...amountsGasPlan, ...amountsGasService },
    send: sendDomain,
    infra: infraNamespace,
    crypto,
    tokens: TOKEN_REGISTRY,
    intents,
    state,
    ui: (overrides && overrides.ui) || {}
  };
}

export function installBootContractsDomainPorts(overrides = null) {
  const base = buildBootContractsDomainPorts(overrides);
  const next = overrides && typeof overrides === 'object' ? { ...base, ...overrides } : base;
  return registerContractsDomainPorts(next);
}

export function patchContractsDomainPorts(partial = null) {
  if (!partial || typeof partial !== 'object') return getContractsDomainPorts();
  const current = getContractsDomainPorts() || {};
  const nextUi = partial.ui && typeof partial.ui === 'object'
    ? { ...(current.ui || {}), ...partial.ui }
    : current.ui;
  return registerContractsDomainPorts({
    ...current,
    ...partial,
    ...(nextUi ? { ui: nextUi } : {})
  });
}

export { attachContractsSubHosts, getContractsDomainPorts, registerContractsDomainPorts };

installBootContractsDomainPorts();
