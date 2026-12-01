// Solana 租金回收：Chains 选择计划 + Domain 确认视图（已知答案 + 不伪造缺值）。
import { describe, expect, it } from 'vitest';
import {
  defaultRentSelection,
  selectReclaimAccounts,
  summarizeReclaimResult
} from '../../src/chains/solana/rent.mjs';
import {
  buildBurnSummary,
  buildRentExecuteLabel,
  buildRentReclaimView,
  buildRentSummaryText
} from '../../src/domain/tools/solana-rent.mjs';

const zh = (zhText) => zhText;
const formatAmount = (value, digits) => Number(value).toFixed(digits);

const RENT = 0.00203928;
const WSOL = 'So11111111111111111111111111111111111111112';

const ACCOUNTS = [
  { ataAddress: 'ATA_EMPTY', mint: 'MINT_AAA', symbol: 'AAA', isEmpty: true, isDust: false, rentSol: RENT, uiAmount: 0, rawAmount: '0' },
  { ataAddress: 'ATA_DUST', mint: 'MINT_BBB', symbol: 'BBB', isEmpty: false, isDust: true, rentSol: RENT, uiAmount: 0.01, rawAmount: '10000' },
  { ataAddress: 'ATA_WSOL', mint: WSOL, symbol: 'WSOL', isEmpty: false, isDust: false, rentSol: RENT, uiAmount: 0.5, rawAmount: '500000000' },
  { ataAddress: 'ATA_TOKEN', mint: 'MINT_CCC', symbol: 'CCC', isEmpty: false, isDust: false, rentSol: RENT, uiAmount: 2, rawAmount: '2000000' }
];

describe('selectReclaimAccounts（链语义已知答案）', () => {
  it('空账户/粉尘计数、选中集合、可回收 SOL 汇总', () => {
    const plan = selectReclaimAccounts({ accounts: ACCOUNTS, selectedAtas: ['ATA_EMPTY', 'ATA_DUST', 'ATA_WSOL', 'ATA_TOKEN'] });
    expect(plan.emptyCount).toBe(1);
    expect(plan.dustCount).toBe(1);
    expect(plan.selectedCount).toBe(4);
    expect(plan.totalSol).toBeCloseTo(RENT * 4, 10);
    expect(plan.burnTargets.map((item) => item.ataAddress)).toEqual(['ATA_DUST', 'ATA_TOKEN']);
    expect(plan.burnCount).toBe(2);
  });

  it('只保留有效账户（无 mint / 无 ata 的条目被剔除），未选中的不参与金额', () => {
    const plan = selectReclaimAccounts({
      accounts: [...ACCOUNTS, { ataAddress: '', mint: 'X' }, { ataAddress: 'ATA_NO_MINT', mint: '' }],
      selectedAtas: new Set(['ATA_EMPTY', 'GHOST'])
    });
    expect(plan.accounts).toHaveLength(4);
    expect(plan.selectedCount).toBe(1);
    expect(plan.totalSol).toBe(RENT);
    expect(plan.burnTargets).toEqual([]);
  });

  it('WSOL 永远不进销毁清单（关账户即解包）', () => {
    const plan = selectReclaimAccounts({ accounts: ACCOUNTS, selectedAtas: ['ATA_WSOL'] });
    expect(plan.selectedCount).toBe(1);
    expect(plan.burnCount).toBe(0);
    expect(plan.totalSol).toBe(RENT);
  });

  it('默认勾选只含空账户', () => {
    expect(defaultRentSelection(ACCOUNTS)).toEqual(['ATA_EMPTY']);
  });

  it('结果汇总复用同一套归一（closed/burned/reclaimed）', () => {
    const plan = selectReclaimAccounts({ accounts: ACCOUNTS, selectedAtas: ['ATA_EMPTY', 'ATA_DUST', 'ATA_TOKEN'] });
    const result = summarizeReclaimResult({ accounts: plan.selected, txHashes: ['sig1', '', null, 'sig2'] });
    expect(result.closedCount).toBe(3);
    expect(result.burnedCount).toBe(2);
    expect(result.reclaimedSol).toBeCloseTo(RENT * 3, 10);
    expect(result.txHashes).toEqual(['sig1', 'sig2']);
  });
});

describe('Domain 确认视图（文案与结构）', () => {
  const burnSelection = selectReclaimAccounts({ accounts: ACCOUNTS, selectedAtas: ['ATA_EMPTY', 'ATA_DUST', 'ATA_TOKEN'] });

  it('含销毁项：提示/预览/二次确认都带销毁清单与金额', () => {
    const view = buildRentReclaimView({ selection: burnSelection, t: zh, formatAmount });
    expect(view.hasBurn).toBe(true);
    expect(view.totalSolText).toBe('+0.0061 SOL');
    expect(view.burnSummary).toBe('BBB(0.0100), CCC(2.0000)');
    expect(view.promptText).toBe('⚠️ 危险：将永久销毁有余额代币 [BBB(0.0100), CCC(2.0000)] 以回收 +0.0061 SOL');
    expect(view.preview.title).toBe('确认销毁代币并回收租金');
    expect(view.preview.subtitle).toBe('3 个账户 · +0.0061 SOL');
    expect(view.preview.detailRows).toEqual([
      { label: '选中账户数', value: '3', mono: true },
      { label: '预计回收', value: '+0.0061 SOL', mono: true, tone: 'emerald' },
      { label: '销毁含余额代币', value: 'BBB(0.0100), CCC(2.0000)', mono: true, tone: 'rose' }
    ]);
    expect(view.burnConfirmMessage).toContain('[BBB(0.0100), CCC(2.0000)]');
    expect(view.burnConfirmMessage).toContain('+0.0061 SOL');
    expect(view.preview.steps).toEqual([{ title: '关闭 Solana 空账户并回收租金', chain: 'sol' }]);
  });

  it('纯空账户：没有销毁行，提示为普通回收', () => {
    const emptyOnly = selectReclaimAccounts({ accounts: ACCOUNTS, selectedAtas: ['ATA_EMPTY'] });
    const view = buildRentReclaimView({ selection: emptyOnly, t: zh, formatAmount });
    expect(view.hasBurn).toBe(false);
    expect(view.promptText).toBe('回收 1 个空账户/WSOL 租金 (+0.0020 SOL)');
    expect(view.preview.title).toBe('确认回收 Solana 租金');
    expect(view.preview.detailRows).toHaveLength(2);
    expect(view.burnConfirmMessage).toBe('');
  });

  it('销毁清单超过 3 项折叠为 +N', () => {
    const list = [1, 2, 3, 4, 5].map((n) => ({ ataAddress: `A${n}`, mint: `M${n}`, symbol: `T${n}`, isEmpty: false, uiAmount: n }));
    expect(buildBurnSummary({ burnTargets: list, formatAmount })).toBe('T1(1.0000), T2(2.0000), T3(3.0000) +2');
  });

  it('汇总行 / 执行按钮文案：无选中时明确不可回收', () => {
    expect(buildRentSummaryText({ emptyCount: 1, dustCount: 2, t: zh })).toBe('空账户: 1 · 粉尘: 2');
    expect(buildRentExecuteLabel({ selection: { selectedCount: 0, selectedSol: 0 }, t: zh })).toBe('无可回收账户');
    expect(buildRentExecuteLabel({ selection: burnSelection, t: zh })).toBe('一键回收并领取 (+0.0061 SOL)');
  });
});
