// 组合根辅助：把 Chains 合约宿主所需的 Domain 端口显式注入 contracts-surface。
// 依赖规则：src/app/composition/** 允许同时 import Chains 表面与 Domain 实现，
// 替代 src/chains/** 内部原来的 loadSrcModule('./domain/...') 兜底。
import {
  getContractsDomainPorts,
  registerContractsDomainPorts
} from '../../chains/shared/contracts-surface.mjs';
import * as amountsBalanceGuard from '../../domain/amounts/balance-guard.mjs';
import * as amountsBaseUnits from '../../domain/amounts/base-units.mjs';
import * as amountsGasPlan from '../../domain/amounts/gas-plan.mjs';
import * as amountsGasService from '../../domain/amounts/gas-estimate-service.mjs';
import * as limitExecute from '../../domain/limit/execute.mjs';
import * as earnMetrics from '../../domain/earn/metrics.mjs';
import * as earnRedeem from '../../domain/earn/redeem.mjs';
import * as earnExit from '../../domain/earn/exit.mjs';
import * as earnPositions from '../../domain/earn/positions.mjs';
import * as earnErrors from '../../domain/earn/errors.mjs';

export function buildDefaultContractsDomainPorts() {
  return {
    amounts: { ...amountsBalanceGuard, ...amountsBaseUnits },
    gas: { ...amountsGasPlan, ...amountsGasService },
    limit: limitExecute,
    earnMetrics,
    earnRedeem,
    earnExit,
    earnPositions,
    earnErrors
  };
}

export function installContractsDomainPorts(overrides = null) {
  const base = buildDefaultContractsDomainPorts();
  const next = overrides && typeof overrides === 'object' ? { ...base, ...overrides } : base;
  return registerContractsDomainPorts(next);
}

export { getContractsDomainPorts, registerContractsDomainPorts };

installContractsDomainPorts();
