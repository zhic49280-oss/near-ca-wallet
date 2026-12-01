// 挖矿收益展示整形（Domain 唯一实现）真实行为测试：已知答案 + 缺值不伪造。
import { describe, expect, it } from 'vitest';
import {
  MINING_EMPTY_TEXT,
  buildMiningPayoutHistory,
  buildMiningTelemetryView,
  buildMiningThresholdLabel,
  normalizeMiningPayout,
  resolveMiningMode
} from '../../src/domain/tools/mining.mjs';

const zh = (zhText) => zhText;
const en = (_zhText, enText) => enText;
const formatAmount = (value, digits) => Number(value).toFixed(digits);

const TELEMETRY = {
  address: 'prl1pminer',
  poolSource: 'kryptex',
  hashrateCurrentFormatted: '1.20 TH/s',
  hashrateAvg3hFormatted: '1.10 TH/s',
  hashrateAvg24hFormatted: '1.00 TH/s',
  unpaidBalancePrl: 2.5,
  payoutThresholdPrl: 10,
  payoutProgressPct: 25,
  totalPaidPrl: 7.5,
  shareAcceptRatePct: 99.5,
  sharesValid: 199,
  sharesInvalid: 1,
  workers: [{ name: 'rig-1', status: 'online' }],
  payoutHistory: [
    { txid: 'abc123', amountPrl: 1.25, timestamp: '2026-11-20T14:14:00Z', status: 'confirmed' }
  ]
};

describe('resolveMiningMode', () => {
  it('显式 onchain 池或 telemetry.poolSource=onchain 才判为链上口径', () => {
    expect(resolveMiningMode({ poolKey: 'onchain', telemetry: null })).toBe(true);
    expect(resolveMiningMode({ poolKey: 'auto', telemetry: { poolSource: 'onchain' } })).toBe(true);
    expect(resolveMiningMode({ poolKey: 'kryptex', telemetry: { poolSource: 'kryptex' } })).toBe(false);
    expect(resolveMiningMode({})).toBe(false);
  });
});

describe('buildMiningTelemetryView（已知答案）', () => {
  it('KPI / 阈值 / 份额 / 打款记录按矿池口径整形', () => {
    const view = buildMiningTelemetryView({ telemetry: TELEMETRY, poolKey: 'kryptex', t: zh, formatAmount });
    expect(view.isOnChainMode).toBe(false);
    expect(view.hashrateCurrentText).toBe('1.20 TH/s');
    expect(view.hashrate3hText).toBe('1.10 TH/s');
    expect(view.hashrate24hText).toBe('1.00 TH/s');
    expect(view.unpaidText).toBe('2.5000 PRL');
    expect(view.payoutProgressPct).toBe(25);
    expect(view.thresholdLabel).toBe('阈值: 10 PRL (25%)');
    expect(view.shareRateText).toBe('99.5%');
    expect(view.shareCountsText).toBe('有效: 199 / 无效: 1');
    expect(view.payoutsTitle).toBe('近期打款记录');
    expect(view.payouts).toHaveLength(1);
    // 2026-11-20T14:14:00Z = 1795184040（已知答案，不是回读公式）
    expect(view.payouts[0]).toMatchObject({
      id: 'mine_abc123',
      type: 'mine',
      symbol: 'PRL',
      chain: 'prl',
      amount: 1.25,
      netAmount: 1.25,
      txHash: 'abc123',
      status: 'confirmed',
      counterparty: 'prl1pminer',
      title: '矿池打款',
      timestamp: 1795184040
    });
  });

  it('链上口径：记录类型为 receive，标题/阈值行切换', () => {
    const view = buildMiningTelemetryView({
      telemetry: { ...TELEMETRY, poolSource: 'onchain', payoutThresholdPrl: null, payoutProgressPct: null },
      poolKey: 'onchain',
      t: en,
      formatAmount
    });
    expect(view.isOnChainMode).toBe(true);
    expect(view.payoutsTitle).toBe('On-Chain Transfers');
    expect(view.thresholdLabel).toBe('On-Chain In: 7.5 PRL');
    expect(view.payouts[0].type).toBe('receive');
    expect(view.payouts[0].title).toBe('On-Chain Transfer');
  });

  it('无 telemetry 时全部占位 --，不伪造 0 / 假收益', () => {
    const view = buildMiningTelemetryView({ telemetry: null, poolKey: 'auto', t: zh, formatAmount });
    expect(view.hasTelemetry).toBe(false);
    expect(view.hashrateCurrentText).toBe(MINING_EMPTY_TEXT);
    expect(view.unpaidText).toBe(MINING_EMPTY_TEXT);
    expect(view.shareRateText).toBe(MINING_EMPTY_TEXT);
    expect(view.shareCountsText).toBe(MINING_EMPTY_TEXT);
    expect(view.payoutProgressPct).toBe(0);
    expect(view.thresholdLabel).toBe('已支付: --');
    expect(view.payouts).toEqual([]);
  });

  it('金额缺失（null/NaN/空串）不回落成 0', () => {
    const view = buildMiningTelemetryView({
      telemetry: { unpaidBalancePrl: null, shareAcceptRatePct: 'n/a', payoutThresholdPrl: 10, payoutProgressPct: null },
      t: zh,
      formatAmount
    });
    expect(view.unpaidText).toBe('--');
    expect(view.shareRateText).toBe('--');
    // 阈值存在但进度缺失：括号里必须是 --，不能写成 0%
    expect(view.thresholdLabel).toBe('阈值: 10 PRL (--%)');
    expect(view.payoutProgressPct).toBe(0);
  });
});

describe('buildMiningThresholdLabel（分支口径）', () => {
  it('有阈值优先阈值，其次链上累计转入，最后已支付', () => {
    expect(buildMiningThresholdLabel({ thresholdPrl: 10, progressPct: 40, t: zh })).toBe('阈值: 10 PRL (40%)');
    expect(buildMiningThresholdLabel({ isOnChainMode: true, totalPaidPrl: 3, t: zh })).toBe('链上累计转入: 3 PRL');
    expect(buildMiningThresholdLabel({ isOnChainMode: false, totalPaidPrl: null, t: zh })).toBe('已支付: --');
  });
});

describe('打款记录归一', () => {
  it('缺 txid 用序号兜底，缺金额保留 null，非法时间戳为 null', () => {
    const record = normalizeMiningPayout({ payout: { amountPrl: undefined, timestamp: 'not-a-date' }, index: 2, t: zh });
    expect(record.id).toBe('mine_2');
    expect(record.amount).toBeNull();
    expect(record.netAmount).toBeNull();
    expect(record.timestamp).toBeNull();
    expect(record.status).toBe('confirmed');
    expect(record.counterparty).toBe('');
  });

  it('批量归一保序且金额 0 是真实值（不变成 null）', () => {
    const list = buildMiningPayoutHistory({
      payouts: [{ txid: 'a', amountPrl: 0 }, { txid: 'b', amountPrl: 2 }],
      isOnChainMode: false,
      address: 'prl1px',
      t: zh
    });
    expect(list.map((item) => item.amount)).toEqual([0, 2]);
    expect(list.map((item) => item.counterparty)).toEqual(['prl1px', 'prl1px']);
  });
});
