import { describe, expect, it } from 'vitest';
import {
  buildPerpFundingSheetView,
  describePerpArbDepositState,
  describePerpOneClickState,
  describePerpWithdrawState,
  resolvePerpArbBalances,
  resolvePerpDepositFeeWarn
} from '../../src/domain/perps/funding-view.ts';

const tr = (zh, en) => en || zh;
const pair = (zh, en) => ({ zh, en });
const formatBal = (v, dp) => Number(v).toFixed(dp);

describe('perps funding view (Domain)', () => {
  it('一键充值：六种判定码逐条出对应文案，余额不足带可用额', () => {
    const entry = { symbol: 'NEAR', balance: 2 };
    expect(describePerpOneClickState({ entry: null, tr }).text).toBe('No eligible asset');
    expect(describePerpOneClickState({ entry, amount: 0, tr })).toMatchObject({ disabled: true, code: 'amount_required', text: 'Enter amount' });
    const insufficient = describePerpOneClickState({ entry, amount: 5, tr, formatBal });
    expect(insufficient).toMatchObject({ disabled: true, code: 'balance_insufficient', text: 'Insufficient NEAR' });
    expect(insufficient.error).toBe('Insufficient NEAR (avail: 2.0000)');
    expect(describePerpOneClickState({ entry, amount: 1, quoting: true, tr })).toMatchObject({ code: 'quoting', feeWarnText: null });
    expect(describePerpOneClickState({ entry, amount: 1, quoteError: 'rpc 500', tr })).toMatchObject({ code: 'quote_error', error: 'rpc 500' });
    expect(describePerpOneClickState({ entry, amount: 1, quote: null, tr }).code).toBe('quote_pending');
    const ready = describePerpOneClickState({ entry, amount: 1, quote: { ok: true, amountOutFormatted: '0.99' }, tr });
    expect(ready).toMatchObject({ disabled: false, code: 'ready', text: 'Confirm Cross-Chain Deposit', quoteOutText: '0.99 USDC', quoteOutClassName: 'meta-val text-emerald' });
  });

  it('一键充值：小额固定费提示来自 Domain 报价占比，无报价时不出现', () => {
    expect(describePerpOneClickState({ entry: { symbol: 'USDC', balance: 10 }, amount: 10, quote: { ok: true, amountInUsd: 10, amountOutUsd: 4.2, amountOutFormatted: '4.2' }, tr }).feeWarnText)
      .toContain('58.0%');
    expect(describePerpOneClickState({ entry: { symbol: 'USDC', balance: 10 }, amount: 10, quote: { ok: true, amountInUsd: 10, amountOutUsd: 9.9, amountOutFormatted: '9.9' }, tr }).feeWarnText).toBeNull();
    expect(resolvePerpDepositFeeWarn({ quote: { ok: true, amountInUsd: 100, amountOutUsd: 99.5, amountOutFormatted: '99.5' }, amount: 100, tr })).toBeNull();
  });

  it('Arbitrum 直充：最低额/ETH 门槛默认取链适配器常量，可被调用方覆盖', () => {
    const hl = { HL_ARB_BRIDGE_MIN_USDC: 8, HL_ARB_MIN_ETH_GAS: 0.001 };
    expect(describePerpArbDepositState({ amount: 10, arbUsdc: 0, arbEth: 1, hl, tr })).toMatchObject({ disabled: true, code: 'usdc_insufficient', text: 'Insufficient Arbitrum USDC' });
    expect(describePerpArbDepositState({ amount: 5, arbUsdc: 20, arbEth: 1, hl, tr }).error).toContain('Minimum deposit is 8 USDC');
    const noEth = describePerpArbDepositState({ amount: 10, arbUsdc: 20, arbEth: 0.00001, hl, tr });
    expect(noEth.code).toBe('eth_insufficient');
    expect(noEth.error).toContain('ETH');
    // 显式覆盖优先于适配器常量
    expect(describePerpArbDepositState({ amount: 5, arbUsdc: 20, arbEth: 1, minUsdc: 3, hl, tr }).code).toBe('ready');
    expect(describePerpArbDepositState({ amount: 10, arbUsdc: 20, arbEth: 1, hl, tr }).text).toBe('Confirm Arbitrum Deposit');
  });

  it('提现：净到账只在数量合法时给出，文案随成对端口产出', () => {
    expect(describePerpWithdrawState({ amount: 0, withdrawable: 50, tr }).code).toBe('amount_required');
    expect(describePerpWithdrawState({ amount: 1.5, withdrawable: 50, tr })).toMatchObject({ disabled: true, code: 'below_min', netReceive: null, netText: '--' });
    expect(describePerpWithdrawState({ amount: 10, withdrawable: 5, tr })).toMatchObject({ code: 'amount_exceeds', error: 'Exceeds withdrawable (5.00 USDC)' });
    expect(describePerpWithdrawState({ amount: 1, withdrawable: 1, tr }).error).toContain('Insufficient withdrawable ($1.00 avail, min 2 USDC)');
    const ok = describePerpWithdrawState({ amount: 12.3456, withdrawable: 50, tr });
    expect(ok).toMatchObject({ disabled: false, netReceive: 11.3456, netText: '11.35 USDC', text: 'Verify & Withdraw' });
    // 成对文案端口（legacy 旧层注入的就是它）
    expect(describePerpWithdrawState({ amount: 10, withdrawable: 50, tr: pair }).text).toEqual({ zh: '安全验证并提现', en: 'Verify & Withdraw' });
  });

  it('sheet 字段模型：hidden 逐键来自 Domain，余额缺失一律 --，不伪造 0', () => {
    const view = buildPerpFundingSheetView({
      mode: 'withdraw',
      tab: 'arbitrum',
      entries: [{ key: 'near:native', symbol: 'NEAR', balance: 1.23456 }],
      hlAddr: '0x1111111111111111111111111111111111111111',
      arbUsdcRaw: null,
      account: { spotUsdc: 0, withdrawable: 12.3456 },
      shortenAddr: (a) => `${a.slice(0, 6)}...${a.slice(-4)}`,
      formatBal
    });
    expect(view.hidden).toEqual({
      modeDeposit: true,
      modeWithdraw: false,
      oneclickPanel: true,
      arbitrumPanel: false,
      oneclickEmpty: true,
      oneclickForm: false,
      spotBanner: true
    });
    expect(view).toMatchObject({ tab: 'arbitrum', shortAddr: '0x1111...1111', arbUsdcText: '--', wdAvailText: '12.35 USDC', wdSpotText: '0.00 USDC', originAvailText: '1.23456 NEAR' });
    // 未提供 hidden 时必须自己用 resolvePerpFundingSheetView 算
    expect(buildPerpFundingSheetView({ mode: 'deposit', tab: 'oneclick', entries: [], account: null }).hidden.oneclickForm).toBe(true);
  });

  it('Arbitrum 余额：只读注入端口，端口缺失回落 0', () => {
    const st = { getWalletErc20Balance: () => '12.5' };
    const contracts = { resolveWalletChainBalance: () => 0.002 };
    const hl = { HL_ARB_USDC_ADDRESS: '0xusdc' };
    expect(resolvePerpArbBalances({ st, wallet: { id: 'w' }, hl, contracts })).toEqual({ arbUsdc: 12.5, arbEth: 0.002 });
    expect(resolvePerpArbBalances({ st: null, wallet: null, hl: null, contracts: null })).toEqual({ arbUsdc: 0, arbEth: 0 });
    expect(resolvePerpArbBalances({ st: { getWalletErc20Balance: () => null }, wallet: { id: 'w' }, hl, contracts })).toEqual({ arbUsdc: 0, arbEth: 0.002 });
  });
});
