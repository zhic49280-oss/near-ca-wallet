// Domain 层 · Solana 租金回收的确认视图（纯函数，唯一实现）。
//
// 归属这里：选中集合 → 确认弹窗/鉴权提示/销毁警告的**文案与结构**。
// 归属 Chains（src/chains/solana/rent.ts）：账户分类、批次、可回收 SOL 汇总等链语义。
// 不在这里：RPC、签名广播、DOM 写入。
// 依赖规则：不得依赖 UI / Chains / Infra；双语文案由调用方注入 t(zh, en)，金额格式化由调用方注入 formatAmount。

/** 双语文案端口。 */
export type RentTranslate = (zh: string, en?: string) => string;

/** 金额格式化端口。 */
export type RentFormatAmount = (value: number, digits?: number) => string;

/** 待销毁代币条目。 */
export interface BurnTarget {
  symbol?: unknown;
  uiAmount?: unknown;
  [field: string]: unknown;
}

/** 回收选中集合（链侧汇总）。 */
export interface RentSelection {
  selectedCount?: unknown;
  totalSol?: unknown;
  burnTargets?: unknown;
  [field: string]: unknown;
}

/** 预览弹窗明细行。 */
export interface RentPreviewRow {
  label: string;
  value: string;
  mono: boolean;
  tone?: string;
}

/** 回收确认视图。 */
export interface RentReclaimView {
  promptText: string;
  preview: {
    title: string;
    subtitle: string;
    networkPath: string;
    detailRows: RentPreviewRow[];
    confirmLabel: string;
    steps: Array<{ title: string; chain: string }>;
  };
  burnSummary: string;
  burnConfirmMessage: string;
  totalSolText: string;
  hasBurn: boolean;
}

const identityT: RentTranslate = (zh) => zh;

function fixed4(value: unknown): string {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(4) : '0.0000';
}

/** 销毁清单摘要：最多 3 项 `SYM(数量)`，其余折叠为 ` +N`。 */
export function buildBurnSummary({ burnTargets = [], formatAmount = null }: {
  burnTargets?: unknown;
  formatAmount?: RentFormatAmount | null;
} = {}): string {
  const list: BurnTarget[] = Array.isArray(burnTargets) ? burnTargets : [];
  if (list.length === 0) return '';
  const fmt: RentFormatAmount = typeof formatAmount === 'function' ? formatAmount : (value) => String(value);
  const head = list.slice(0, 3).map((item) => `${item.symbol as string}(${fmt(item.uiAmount as number, 4)})`).join(', ');
  return list.length > 3 ? `${head} +${list.length - 3}` : head;
}

/**
 * 回收确认视图：一次算出鉴权提示、预览弹窗结构与销毁二次确认文案。
 */
export function buildRentReclaimView({ selection = {}, t = identityT, formatAmount = null }: {
  selection?: RentSelection;
  t?: RentTranslate;
  formatAmount?: RentFormatAmount | null;
} = {}): RentReclaimView {
  const selectedCount = Number(selection.selectedCount) || 0;
  const totalSol = Number(selection.totalSol) || 0;
  const burnTargets: BurnTarget[] = Array.isArray(selection.burnTargets) ? selection.burnTargets : [];
  const totalText = `+${fixed4(totalSol)} SOL`;
  const burnSummary = buildBurnSummary({ burnTargets, formatAmount });

  const promptText = burnTargets.length > 0
    ? `${t('⚠️ 危险：将永久销毁有余额代币', '⚠️ WARNING: Permanently BURN')} [${burnSummary}] ${t('以回收', 'to reclaim')} ${totalText}`
    : `${t('回收', 'Reclaim')} ${selectedCount} ${t('个空账户/WSOL 租金', 'empty/WSOL accounts')} (${totalText})`;

  const detailRows: RentPreviewRow[] = [
    { label: t('选中账户数', 'Selected Accounts'), value: String(selectedCount), mono: true },
    { label: t('预计回收', 'Estimated Reclaim'), value: totalText, mono: true, tone: 'emerald' }
  ];
  if (burnTargets.length > 0) {
    detailRows.push({ label: t('销毁含余额代币', 'Tokens to Burn'), value: burnSummary, mono: true, tone: 'rose' });
  }

  const preview = {
    title: burnTargets.length > 0
      ? t('确认销毁代币并回收租金', 'Confirm Burn & Reclaim')
      : t('确认回收 Solana 租金', 'Confirm Solana Rent Reclaim'),
    subtitle: `${selectedCount} ${t('个账户', 'accounts')} · ${totalText}`,
    networkPath: 'Solana',
    detailRows,
    confirmLabel: t('确认回收', 'Reclaim Rent'),
    steps: [{ title: t('关闭 Solana 空账户并回收租金', 'Close Solana accounts & reclaim rent'), chain: 'sol' }]
  };

  const burnConfirmMessage = burnTargets.length > 0
    ? t(
      `所选账户包含仍有余额的代币 [${burnSummary}]，销毁后资产将永久丢失且无法找回！是否确认销毁并回收 ${totalText} 租金？`,
      `Selected accounts still hold tokens [${burnSummary}]. Burning them will permanently destroy those assets! Continue to burn and reclaim ${totalText}?`
    )
    : '';

  return { promptText, preview, burnSummary, burnConfirmMessage, totalSolText: totalText, hasBurn: burnTargets.length > 0 };
}

/** 汇总行文案（空账户 / 粉尘计数）。 */
export function buildRentSummaryText({ emptyCount = 0, dustCount = 0, t = identityT }: {
  emptyCount?: unknown;
  dustCount?: unknown;
  t?: RentTranslate;
} = {}): string {
  return `${t('空账户', 'Empty')}: ${Number(emptyCount) || 0} · ${t('粉尘', 'Dust')}: ${Number(dustCount) || 0}`;
}

/** 执行按钮文案：有选中显示可回收金额，否则明确「无可回收账户」。 */
export function buildRentExecuteLabel({ selection = {}, t = identityT }: {
  selection?: RentSelection;
  t?: RentTranslate;
} = {}): string {
  const selectedCount = Number(selection.selectedCount) || 0;
  const totalSol = Number(selection.totalSol) || 0;
  if (selectedCount === 0) return t('无可回收账户', 'Nothing Selected');
  return `${t('一键回收并领取', 'Reclaim Selected')} (+${fixed4(totalSol)} SOL)`;
}
