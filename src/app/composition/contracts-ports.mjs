// 组合根辅助：把 Chains 合约宿主所需的 Domain / 平台 / UI 端口显式注入 contracts-surface。
// 依赖规则：src/app/composition/** 允许同时 import Chains 表面、Infra 与 Domain 实现，
// 替代 src/chains/** 内部原来的运行期模块与全局兜底。
import {
  getContractsDomainPorts,
  registerContractsDomainPorts
} from '../../chains/shared/contracts-surface.mjs';
import * as amountsBalanceGuard from '../../domain/amounts/balance-guard.mjs';
import * as amountsBaseUnits from '../../domain/amounts/base-units.mjs';
import * as amountsGasPlan from '../../domain/amounts/gas-plan.mjs';
import * as amountsGasService from '../../domain/amounts/gas-estimate-service.mjs';
import * as limitExecute from '../../domain/limit/execute.mjs';
import * as earnExecute from '../../domain/earn/index.mjs';
import * as earnMetrics from '../../domain/earn/metrics.mjs';
import * as earnRedeem from '../../domain/earn/redeem.mjs';
import * as earnExit from '../../domain/earn/exit.mjs';
import * as earnPositions from '../../domain/earn/positions.mjs';
import * as earnErrors from '../../domain/earn/errors.mjs';
import * as sendDomain from '../../domain/send/index.mjs';
import * as nearStorageTools from '../../domain/tools/index.mjs';
import * as infraNamespace from '../../infra/index.mjs';
import { crypto } from '../../infra/crypto/index.mjs';
import { TOKEN_REGISTRY } from '../../infra/tokens/index.mjs';
import { NearCAIntents as intents } from '../store/intents.mjs';
import { state } from '../store/state-surface.mjs';

export function buildDefaultContractsDomainPorts(overrides = null) {
  const prev = getContractsDomainPorts();
  return {
    amounts: { ...amountsBalanceGuard, ...amountsBaseUnits },
    gas: { ...amountsGasPlan, ...amountsGasService },
    limit: limitExecute,
    earn: earnExecute,
    earnMetrics,
    earnRedeem,
    earnExit,
    earnPositions,
    earnErrors,
    send: sendDomain,
    nearStorageTools,
    infra: infraNamespace,
    crypto,
    tokens: TOKEN_REGISTRY,
    intents,
    state,
    ui: (overrides && overrides.ui) || (prev && prev.ui) || {}
  };
}

export function installContractsDomainPorts(overrides = null) {
  const base = buildDefaultContractsDomainPorts(overrides);
  const next = overrides && typeof overrides === 'object' ? { ...base, ...overrides } : base;
  return registerContractsDomainPorts(next);
}

export { getContractsDomainPorts, registerContractsDomainPorts };

installContractsDomainPorts();
