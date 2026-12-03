// Domain 层 · 限价单换币（选择器）状态补丁（纯函数）
// 依赖规则：不得依赖 UI / Chains / Infra；DOM 清空由调用方用返回的 domIds 走既有 resetFormFields。
// 红线（AGENTS §4）：换币必须清掉金额与旧目标价，禁止跨币种残留；行情/授权等派生缓存一并作废。

/** 换币后必须作废的派生字段（保持旧层 null / false / '' 语义，不引入新默认值）。 */
export interface LimitTokenSelectClearedPatch {
  priceInverted: null;
  snappedPoint: null;
  liveMarketRate: null;
  poolInfo: null;
  evmAllowanceRaw: null;
  evmAllowanceFailed: false;
  solUnavailable: false;
  errorMsg: '';
}

/** 换币计划入参（limitState 只读取 sellContract / buyContract 两个字段）。 */
export interface PlanLimitTokenSelectParams {
  side?: string;
  assetId?: unknown;
  limitState?: LimitTokenSelectState | null;
}

/** 换币计划读取的限价表单状态子集（其余字段原样忽略）。 */
export interface LimitTokenSelectState {
  sellContract?: string | null;
  buyContract?: string | null;
  [field: string]: unknown;
}

/** 换币后要写入表单状态的默认值（只含被清空的字段）。 */
export interface LimitTokenSelectDefaults {
  amountIn?: string;
  targetRate?: string;
  priceInverted?: null;
  snappedPoint?: null;
  liveMarketRate?: null;
  poolInfo?: null;
  evmAllowanceRaw?: null;
  evmAllowanceFailed?: false;
  solUnavailable?: false;
  errorMsg?: '';
}

/** 换币计划结果：ok=false 时不动任何字段，只回带当前合约对。 */
export interface PlanLimitTokenSelectResult {
  ok: boolean;
  code: string;
  sellContract: string;
  buyContract: string;
  domIds: string[];
  defaults: LimitTokenSelectDefaults;
}

/** 每次换币都要作废的派生缓存（价格方向、池、授权、链可用性、错误）。 */
export function buildLimitTokenSelectClearedPatch(): LimitTokenSelectClearedPatch {
  return {
    priceInverted: null,
    snappedPoint: null,
    liveMarketRate: null,
    poolInfo: null,
    evmAllowanceRaw: null,
    evmAllowanceFailed: false,
    solUnavailable: false,
    errorMsg: ''
  };
}

/**
 * 计算换币后的合约对与需要清空/重置的字段。
 *
 * - 切卖出币：若所选正是当前买入币 → 买入币回退为旧卖出币；随后卖出币=所选；清金额 + 目标价；
 * - 切买入币：若所选正是当前卖出币 → 卖出币回退为旧买入币，并清金额 + 目标价；否则只清目标价；
 * - 两端都作废派生缓存。
 */
export function planLimitTokenSelect({ side = 'from', assetId = '', limitState = {} }: PlanLimitTokenSelectParams = {}): PlanLimitTokenSelectResult {
  const st = limitState || {};
  const nextId = String(assetId === undefined || assetId === null ? '' : assetId);
  if (!nextId) {
    return {
      ok: false,
      code: 'LIMIT_TOKEN_SELECT_EMPTY',
      sellContract: st.sellContract || '',
      buyContract: st.buyContract || '',
      domIds: [],
      defaults: {}
    };
  }

  if (side === 'from') {
    const buyContract = nextId === st.buyContract ? (st.sellContract || '') : (st.buyContract || '');
    return {
      ok: true,
      code: 'LIMIT_TOKEN_SELECT_FROM',
      sellContract: nextId,
      buyContract,
      domIds: ['limit-amount-in', 'limit-target-rate'],
      defaults: Object.assign({ amountIn: '', targetRate: '' }, buildLimitTokenSelectClearedPatch())
    };
  }

  const sameAsSell = nextId === st.sellContract;
  return {
    ok: true,
    code: sameAsSell ? 'LIMIT_TOKEN_SELECT_TO_SWAP' : 'LIMIT_TOKEN_SELECT_TO',
    sellContract: sameAsSell ? (st.buyContract || '') : (st.sellContract || ''),
    buyContract: nextId,
    domIds: sameAsSell ? ['limit-amount-in', 'limit-target-rate'] : ['limit-target-rate'],
    defaults: sameAsSell
      ? Object.assign({ amountIn: '', targetRate: '' }, buildLimitTokenSelectClearedPatch())
      : Object.assign({ targetRate: '' }, buildLimitTokenSelectClearedPatch())
  };
}
