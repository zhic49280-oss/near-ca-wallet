// Domain 层 · Earn 持仓动作（赎回 / 领取 / 解质押 / 退出）的判定与规划（纯函数）。
// 依赖规则：不读 DOM / 不读全局状态 / 不发请求 / 不接触私钥；
// 钱包快照、池表查表、代币余额读取、文案 `t`、格式化 `formatBal` / `shortenAddr` 全部注入。
// 本层决定「调哪个链适配器方法、传什么参数、成功后记什么流水与 toast」，不执行签名与广播：
// 真实 calldata/签名/广播仍在 Chains（经旧 contracts 薄封装）。
// 不伪造成功：没有 txHash 一律抛 EARN_TX_HASH_MISSING，绝不把空哈希当成已提交。
import { EarnExecuteError } from './execute.ts';
import type { EarnAddressShortener, EarnAmountFormatter, EarnPoolLike, EarnTranslator, JsonDict } from './types.ts';

const DEFAULT_T: EarnTranslator = (_zh, en) => en;
const DEFAULT_FORMAT: EarnAmountFormatter = (value) => String(value === undefined || value === null ? '--' : value);
const DEFAULT_SHORTEN: EarnAddressShortener = (addr) => String(addr === undefined || addr === null ? '' : addr);

/** Solana 侧动作：链固定 sol。 */
const SOL_ACTIONS = new Set(['sol_validator_deactivate', 'sol_validator_withdraw', 'jup_dao_toggle', 'jup_dao_withdraw']);
/** EVM 侧动作：链由池配置决定（缺配置回落 eth）。 */
const EVM_ACTIONS = new Set(['aave_withdraw', 'erc4626_redeem', 'erc4626_cooldown', 'erc4626_unstake']);

/**
 * 动作落在哪条链（预览/步进器/回执要用）：固定链动作直接给出，
 * 依赖池配置的动作按 `findPool(池或池 ID)` 解析，解析不到时沿用迁移前的默认链。
 */
export function resolveEarnActionChain({
  actionType,
  actionTarget,
  findPool = null
}: {
  actionType?: string;
  actionTarget?: string;
  findPool?: ((poolId: string) => EarnPoolLike | null) | null;
} = {}): string {
  const lookup = typeof findPool === 'function' ? findPool : () => null;
  if (SOL_ACTIONS.has(actionType as string)) return 'sol';
  if (actionType === 'lst_exit') {
    const [poolId] = String(actionTarget || '').split('|');
    const cfg = lookup(poolId);
    return (cfg && cfg.chain) || 'sol';
  }
  if (EVM_ACTIONS.has(actionType as string)) {
    const cfg = lookup(actionTarget as string);
    return (cfg && cfg.chain) || 'eth';
  }
  return 'near';
}

/** 赎回 / 领取预览弹窗视图模型。 */
export interface EarnRedeemPreviewView {
  title: string;
  subtitle: string;
  networkPath: string;
  feeText: string;
  detailRows: Array<{ label: string; value: string; mono: boolean }>;
  confirmLabel: string;
  steps: Array<{ title: string; chain: string }>;
}

/** 赎回 / 领取预览弹窗视图模型（唯一实现，分片只负责交给 TxPreview）。 */
export function buildEarnRedeemPreviewView({
  chain = 'near',
  authLabel = '',
  amount = null,
  chainName = '',
  t = DEFAULT_T,
  formatBal = DEFAULT_FORMAT
}: {
  chain?: string;
  authLabel?: string;
  amount?: unknown;
  chainName?: string;
  t?: EarnTranslator;
  formatBal?: EarnAmountFormatter;
} = {}): EarnRedeemPreviewView {
  const feeText = chain === 'near'
    ? '< 0.01 NEAR'
    : (chain === 'sol' ? '≈ 0.0005 SOL' : t('由网络自动扣除', 'Network auto-calculated'));
  const amountNum = Number(amount);
  const hasAmount = amount !== null && amount !== undefined && Number.isFinite(amountNum) && amountNum > 0;
  return {
    title: t('确认赎回 / 领取', 'Confirm Redeem / Claim'),
    subtitle: authLabel,
    networkPath: chainName,
    feeText,
    detailRows: hasAmount ? [{ label: t('操作数量', 'Amount'), value: formatBal(amountNum, 6), mono: true }] : [],
    confirmLabel: t('确认执行', 'Confirm'),
    steps: [{ title: authLabel, chain }]
  };
}

/** 一次动作要调用的链端口方法。 */
export interface EarnActionCall {
  method: string;
  args: Record<string, unknown>;
}

/** 动作成功后写入的流水（由调用方补 type / txHash）。 */
export interface EarnActionRecord {
  symbol: string;
  chain: string;
  amount: number;
  title: string;
  toSymbol?: string;
}

/** 持仓动作计划。 */
export interface EarnActionPlan {
  chain: string;
  needsEthers: boolean;
  calls: EarnActionCall[];
  record: (res?: JsonDict | null) => EarnActionRecord;
  toastZh: string;
  toastEn: string;
}

function splitTarget(actionTarget: unknown): string[] {
  return String(actionTarget === undefined || actionTarget === null ? '' : actionTarget).split('|');
}

function nearValidatorAmount(wallet: JsonDict | null | undefined, validatorId: string, isUnstake: boolean): number {
  const rawPositions = wallet ? wallet.nearStakingPositions : null;
  const positions = Array.isArray(rawPositions) ? (rawPositions as JsonDict[]) : [];
  const pos = positions.find((x) => x && x.poolId === validatorId);
  const near = isUnstake ? pos && pos.stakedNear : pos && pos.unstakedNear;
  return Number(near || (pos && pos.totalNear) || 0);
}

function burrowTokenSymbol(tokenContract: unknown): string {
  if (tokenContract === 'wrap.near') return 'NEAR';
  if (String(tokenContract).includes('usdt')) return 'USDT';
  if (String(tokenContract).includes('17208628')) return 'USDC';
  return 'NEAR';
}

/**
 * 规划一次持仓动作。
 *
 * @param args.actionType    持仓行的 actionType（near_unstake / aave_withdraw / erc4626_cooldown …）
 * @param args.actionTarget  持仓行的 actionTarget（`池ID|金额` / `账户|lamports|金额` …）
 * @param args.customAmount  用户显式输入的数量（null 表示用持仓全额/合约 max）
 * @param args.wallet        钱包快照（只读持仓/余额字段，不含私钥用途）
 * @param args.findPool      池表查询（注入）
 * @param args.readPoolTokenBalance 池代币余额读取（注入，缺省 0）
 *   未知动作返回 null（调用方提示不可用，绝不静默走成功分支）。
 */
export function planEarnPositionAction({
  actionType,
  actionTarget,
  customAmount = null,
  wallet = null,
  findPool = null,
  readPoolTokenBalance = null,
  t = DEFAULT_T,
  formatBal = DEFAULT_FORMAT,
  shortenAddr = DEFAULT_SHORTEN
}: {
  actionType?: string;
  actionTarget?: string;
  customAmount?: unknown;
  wallet?: JsonDict | null;
  findPool?: ((poolId: string) => EarnPoolLike | null) | null;
  readPoolTokenBalance?: ((pool: EarnPoolLike | null) => unknown) | null;
  t?: EarnTranslator;
  formatBal?: EarnAmountFormatter;
  shortenAddr?: EarnAddressShortener;
} = {}): EarnActionPlan | null {
  const lookup = typeof findPool === 'function' ? findPool : () => null;
  const readPoolBalance = typeof readPoolTokenBalance === 'function' ? readPoolTokenBalance : () => 0;
  const chain = resolveEarnActionChain({ actionType, actionTarget, findPool: lookup });
  const parsedCustom = customAmount !== null && customAmount !== undefined && Number.isFinite(Number(customAmount)) && Number(customAmount) > 0
    ? Number(customAmount)
    : null;
  const numeric = (value: unknown): number => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
  };

  switch (actionType) {
    case 'sol_validator_deactivate': {
      const [stakeAccount] = splitTarget(actionTarget);
      return {
        chain,
        needsEthers: false,
        calls: [{ method: 'deactivateSolanaStakeAccount', args: { stakeAccount } }],
        record: () => ({
          symbol: 'SOL',
          chain: 'sol',
          amount: numeric(splitTarget(actionTarget)[1]),
          title: `${t('SOL 验证节点解押', 'Deactivate SOL Stake')} · ${shortenAddr(stakeAccount)}`
        }),
        toastZh: '已提交 SOL 质押解押 (冷却约 1 Epoch)',
        toastEn: 'SOL stake deactivation submitted'
      };
    }
    case 'sol_validator_withdraw': {
      const [stakeAccount, lamports, amountStr] = splitTarget(actionTarget);
      return {
        chain,
        needsEthers: false,
        calls: [{ method: 'withdrawSolanaStakeAccount', args: { stakeAccount, lamports } }],
        record: () => ({
          symbol: 'SOL',
          chain: 'sol',
          amount: numeric(amountStr),
          title: `${t('SOL 验证节点提取', 'Withdraw SOL Stake')} · ${shortenAddr(stakeAccount)}`
        }),
        toastZh: 'SOL 已提取至钱包余额',
        toastEn: 'SOL withdrawn to wallet'
      };
    }
    case 'near_unstake':
    case 'near_withdraw': {
      const isUnstake = actionType === 'near_unstake';
      return {
        chain,
        needsEthers: false,
        calls: [{
          method: isUnstake ? 'unstakeFromNearValidator' : 'withdrawFromNearValidator',
          args: { validatorId: actionTarget }
        }],
        record: () => ({
          symbol: 'NEAR',
          chain: 'near',
          amount: nearValidatorAmount(wallet, actionTarget as string, isUnstake),
          title: `${isUnstake ? t('解质押', 'Unstake') : t('提取质押', 'Withdraw')} · ${String(actionTarget)}`
        }),
        toastZh: isUnstake ? '已提交解质押 (冷却约 4 Epochs)' : '已提取至 NEAR 余额',
        toastEn: isUnstake ? 'Unstake submitted' : 'Withdrawn to NEAR balance'
      };
    }
    case 'aave_withdraw': {
      const poolCfg = lookup(actionTarget as string);
      const positionAmount = parsedCustom || numeric(readPoolBalance(poolCfg));
      return {
        chain,
        needsEthers: true,
        calls: [{ method: 'withdrawFromAaveV3', args: { poolId: actionTarget, amount: parsedCustom ? String(parsedCustom) : 'max' } }],
        record: () => ({
          symbol: (poolCfg && poolCfg.inSymbol) || 'USDC',
          chain: (poolCfg && poolCfg.chain) || 'eth',
          amount: positionAmount,
          title: `${t('Aave V3 提取', 'Aave V3 Withdraw')} · ${String(actionTarget)}`
        }),
        toastZh: 'Aave 本息提取已提交',
        toastEn: 'Aave V3 withdraw submitted'
      };
    }
    case 'burrow_withdraw': {
      const [tokenContract, decimalsStr] = splitTarget(actionTarget);
      const symbol = burrowTokenSymbol(tokenContract);
      return {
        chain,
        needsEthers: false,
        calls: [{
          method: 'withdrawFromBurrow',
          args: { tokenContract, amount: parsedCustom ? String(parsedCustom) : 'max', decimals: Number(decimalsStr) || 24 }
        }],
        record: (res) => ({
          symbol,
          chain: 'near',
          amount: parsedCustom || numeric(res && res.amount),
          title: `${t('Burrow 提取', 'Burrow Withdraw')} · ${symbol}`
        }),
        toastZh: 'Burrow 存款提取已提交',
        toastEn: 'Burrow withdraw submitted'
      };
    }
    case 'orhea_claim': {
      const ids = splitTarget(actionTarget).join('|').split(',').map((s) => s.trim()).filter(Boolean);
      return {
        chain,
        needsEthers: false,
        calls: [{ method: 'claimRheaOrheaConversion', args: { conversionIds: ids } }],
        record: (res) => ({
          symbol: 'RHEA',
          chain: 'near',
          amount: numeric(res && res.amount),
          title: t('领取 oRHEA 到期兑换', 'Claim Matured RHEA')
        }),
        toastZh: 'RHEA 领取已提交',
        toastEn: 'RHEA claim submitted'
      };
    }
    case 'xrhea_unstake': {
      const [contractId, amountStr] = splitTarget(actionTarget);
      const unstakeAmount = parsedCustom || numeric(amountStr);
      return {
        chain,
        needsEthers: false,
        calls: [{
          method: 'unstakeFromNearLst',
          args: { contractId: contractId || 'xtoken.rhealab.near', amount: unstakeAmount, action: 'unstake' }
        }],
        record: () => ({
          symbol: 'RHEA',
          chain: 'near',
          amount: unstakeAmount || 0,
          title: t('xRHEA 解质押', 'xRHEA Unstake')
        }),
        toastZh: '已提交 xRHEA 解质押请求',
        toastEn: 'xRHEA unstake requested'
      };
    }
    case 'xrhea_claim':
      return {
        chain,
        needsEthers: false,
        calls: [{
          method: 'unstakeFromNearLst',
          args: { contractId: 'xtoken.rhealab.near', action: 'claim_unstake', requestId: actionTarget }
        }],
        record: (res) => ({
          symbol: 'RHEA',
          chain: 'near',
          amount: numeric(res && res.amount),
          title: t('领取已解锁 RHEA', 'Claim xRHEA Unstake')
        }),
        toastZh: 'RHEA 领取已提交',
        toastEn: 'RHEA claim submitted'
      };
    case 'near_lst_unstake': {
      const [contractId, amountStr] = splitTarget(actionTarget);
      const unstakeAmount = parsedCustom || numeric(amountStr);
      return {
        chain,
        needsEthers: false,
        calls: [{ method: 'unstakeFromNearLst', args: { contractId, amount: unstakeAmount, action: 'unstake' } }],
        record: () => ({
          symbol: 'NEAR',
          chain: 'near',
          amount: unstakeAmount || 0,
          title: `${t('解质押', 'Unstake')} · ${String(contractId)}`
        }),
        toastZh: '已提交 NEAR LST 解质押 (冷却约 2-3 天)',
        toastEn: 'NEAR LST unstake submitted'
      };
    }
    case 'near_lst_withdraw':
      return {
        chain,
        needsEthers: false,
        calls: [{ method: 'unstakeFromNearLst', args: { contractId: actionTarget, action: 'withdraw_all' } }],
        record: (res) => ({
          symbol: 'NEAR',
          chain: 'near',
          amount: numeric(res && res.amount),
          title: `${t('提取已解质押 NEAR', 'Withdraw NEAR LST')} · ${String(actionTarget)}`
        }),
        toastZh: 'NEAR 提取已提交',
        toastEn: 'NEAR withdraw submitted'
      };
    case 'jup_dao_toggle':
    case 'jup_dao_withdraw': {
      const isToggle = actionType === 'jup_dao_toggle';
      const rawPositions = wallet ? wallet.solStakingPositions : null;
      const positions = Array.isArray(rawPositions) ? (rawPositions as JsonDict[]) : [];
      const jupPos = positions.find((x) => x && x.type === 'jupiter_dao');
      return {
        chain,
        needsEthers: false,
        calls: [{ method: 'unstakeJupiterDao', args: { action: isToggle ? 'toggle_max_lock' : 'withdraw' } }],
        record: () => ({
          symbol: 'JUP',
          chain: 'sol',
          amount: numeric(jupPos && jupPos.amount),
          title: isToggle ? t('开启 JUP 30天解锁', 'Start JUP 30d Unlock') : t('提取已解锁 JUP', 'Withdraw JUP')
        }),
        toastZh: isToggle ? '已关闭永久锁仓，30天解锁倒计时开始' : 'JUP 提取已提交',
        toastEn: isToggle ? 'JUP 30d unlock started' : 'JUP withdraw submitted'
      };
    }
    case 'lst_exit': {
      const [poolId, amountStr] = splitTarget(actionTarget);
      const exitAmount = parsedCustom || numeric(amountStr);
      const poolCfg = lookup(poolId);
      const poolChain = (poolCfg && poolCfg.chain) || 'sol';
      return {
        chain: poolChain,
        needsEthers: poolChain !== 'near' && poolChain !== 'sol',
        calls: [{ method: 'exitLiquidStakingToken', args: { poolId, amount: exitAmount } }],
        record: () => ({
          symbol: (poolCfg && poolCfg.outSymbol) || 'LST',
          toSymbol: (poolCfg && poolCfg.inSymbol) || '',
          chain: poolChain,
          amount: exitAmount || 0,
          title: `${t('流动性质押换回', 'Exit LST')} · ${(poolCfg && poolCfg.name) || poolId}`
        }),
        toastZh: 'LST 换回已提交',
        toastEn: 'LST exit swap submitted'
      };
    }
    case 'erc4626_redeem':
    case 'erc4626_cooldown':
    case 'erc4626_unstake': {
      const mode = actionType === 'erc4626_cooldown' ? 'cooldown' : (actionType === 'erc4626_unstake' ? 'unstake' : 'auto');
      const poolCfg = lookup(actionTarget as string);
      return {
        chain,
        needsEthers: true,
        calls: [{
          method: 'redeemErc4626Vault',
          args: { poolId: actionTarget, shares: parsedCustom ? String(parsedCustom) : 'max', mode }
        }],
        record: (res) => ({
          symbol: (poolCfg && poolCfg.inSymbol) || 'USDC',
          chain: (poolCfg && poolCfg.chain) || 'eth',
          amount: parsedCustom || numeric(res && res.amount),
          title: `${(poolCfg && poolCfg.name) || String(actionTarget)} (${mode})`
        }),
        toastZh: actionType === 'erc4626_cooldown' ? '已发起 sUSDe 冷却解锁期' : '金库赎回已提交',
        toastEn: actionType === 'erc4626_cooldown' ? 'sUSDe cooldown initiated' : 'Vault redeem submitted'
      };
    }
    default:
      return null;
  }
}

/**
 * 广播结果必须有真实 txHash：空/缺失一律抛稳定错误码（调用方 toast，绝不当成成功）。
 * @returns 规范化后的 txHash
 */
export function assertEarnTxHash(res: JsonDict | null | undefined, { actionType = '' }: { actionType?: string } = {}): string {
  const hash = res && typeof res.txHash === 'string' ? res.txHash.trim() : '';
  if (!hash) {
    throw new EarnExecuteError('EARN_TX_HASH_MISSING', `Earn action returned no tx hash: ${actionType}`, { actionType });
  }
  return hash;
}
