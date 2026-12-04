// Perps 跨链充值 · 询价入口真实行为测试。
// 复现缺陷：选中项不是下拉列表第一项时，询价请求被本地闸门静默跳过（不报价、不报错），
// 按钮永久停在「等待跨链报价」；以及 1Click 上游原因被兜底文案吞掉。
import { describe, it, expect } from 'vitest';
import { createPerpsFundingFeature } from '../../src/app/store/perps-funding.mjs';
import * as perpsDomain from '../../src/domain/perps/index.ts';
import { runPerpOneClickQuote, planPerpOneClickMaxAmount } from '../../src/domain/perps/funding-transfer.ts';
import { buildPerpFundingSheetView } from '../../src/domain/perps/funding-view.ts';

const NEAR_ENTRY = {
  key: 'near:near', blockchain: 'near', symbol: 'NEAR', decimals: 24, balance: 2,
  assetId: 'nep141:wrap.near', contractAddress: 'wrap.near'
};
const USDC_ENTRY = {
  key: 'near:usdc', blockchain: 'near', symbol: 'USDC', decimals: 6, balance: 100,
  assetId: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
  contractAddress: '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1'
};

function buildFeature({ entries, selectedKey, amount, quoteImpl, arbUsdc = null, arbEth = 0 }) {
  const els = {
    'perp-oc-origin-select': { value: selectedKey },
    'perp-oc-amount': { value: amount },
    'perp-arb-amount': { value: '' }
  };
  const st = {
    perp: {
      fundingMode: 'deposit', fundingTab: 'oneclick', fundingQuote: null,
      fundingQuoteError: '', fundingQuoting: false, fundingOriginAssetId: selectedKey
    },
    getActiveWallet: () => ({ id: 'w1' }),
    getWalletErc20Balance: () => arbUsdc
  };
  const views = [];
  globalThis.__NEARCA_PERP_FUNDING_PANEL__ = { apply: (v) => views.push(v) };
  const calls = [];
  const hl = {
    quoteOneClickDepositToHlSpot: async ({ originToken, amount: amt }) => {
      calls.push({ key: originToken.key, amount: amt });
      return quoteImpl ? quoteImpl(originToken, amt) : { ok: true, amountOut: '9900000', amountOutFormatted: '9.9' };
    },
    isDirectOneClickOriginForHl: () => true,
    HL_ARB_USDC_ADDRESS: '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
  };
  const feature = createPerpsFundingFeature({
    $: (id) => els[id] || null,
    getState: () => st,
    t: (zh) => zh,
    formatBal: (v, d) => String(Number(v).toFixed(d || 2)),
    showToast: () => {},
    getHyperliquid: () => hl,
    getContracts: () => ({
      resolveWalletEvmSender: () => '0x1111111111111111111111111111111111111111',
      resolveWalletChainBalance: () => arbEth
    }),
    getIntents: () => ({}),
    getSendSourceEntriesForWallet: () => entries,
    isNativeSendAsset: (e) => e.symbol === 'NEAR',
    getWalletTokenRawBaseUnits: () => null,
    resolveDomainFn: (name) => perpsDomain[name],
    peer: () => null,
    openSheet: () => {},
    resetFormFields: (ids) => { for (const id of ids) if (els[id]) els[id].value = ''; }
  });
  return { feature, st, els, views, calls };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('schedulePerpOneClickQuote（选中资产必须参与本地闸门与询价）', () => {
  it('选中 USDC（列表第 2 项）时按 USDC 余额放行并发起询价', async () => {
    const { feature, st, els, calls } = buildFeature({
      entries: [NEAR_ENTRY, USDC_ENTRY], selectedKey: 'near:usdc', amount: '50'
    });
    feature.openPerpFundingSheet('deposit');
    els['perp-oc-amount'].value = '50'; // 打开面板会清空输入框（表单双清红线），随后模拟用户输入
    feature.schedulePerpOneClickQuote();
    await wait(900);

    expect(calls).toEqual([{ key: 'near:usdc', amount: 50 }]);
    expect(st.perp.fundingQuoteError).toBe('');
    expect(st.perp.fundingQuote && st.perp.fundingQuote.amountOutFormatted).toBe('9.9');
    expect(st.perp.fundingQuoting).toBe(false);
  });

  it('选中资产数量超过其自身余额时静默跳过，且不会被误判成第一项余额充足', async () => {
    const { feature, st, els, calls } = buildFeature({
      entries: [NEAR_ENTRY, USDC_ENTRY], selectedKey: 'near:near', amount: '50'
    });
    feature.openPerpFundingSheet('deposit');
    els['perp-oc-amount'].value = '50';
    feature.schedulePerpOneClickQuote();
    await wait(900);

    expect(calls).toEqual([]);
    expect(st.perp.fundingQuote).toBe(null);
    expect(st.perp.fundingQuoting).toBe(false);
  });
});

describe('runPerpOneClickQuote（1Click 上游原因不得被兜底文案吞掉）', () => {
  it('「该币对无路由」这类已知原因要显示可读原因，而不是统一「暂无跨链报价」', async () => {
    const res = await runPerpOneClickQuote({
      quoteDeposit: async () => ({ ok: false, error: 'Quoting for this pair is not available' }),
      wallet: { id: 'w1' },
      entry: NEAR_ENTRY,
      amount: 1,
      tr: (zh) => zh,
      formatError: (_err, zh) => zh
    });
    expect(res.status).toBe('failed');
    expect(res.error).not.toBe('暂无跨链报价');
    expect(String(res.error)).toContain('跨链路由');
  });

  it('已知最低额原因也翻成中文可读文案（不显示上游英文原文）', async () => {
    const res = await runPerpOneClickQuote({
      quoteDeposit: async () => ({ ok: false, error: 'Amount is too low for bridge, try at least 2000000' }),
      wallet: { id: 'w1' },
      entry: USDC_ENTRY,
      amount: 1,
      tr: (zh) => zh,
      formatError: (_err, zh) => `友好:${zh}`
    });
    expect(res.status).toBe('failed');
    expect(String(res.error)).toContain('充值金额低于跨链最低额');
  });

  it('未知上游原文不直接抛给用户（保持通用兜底文案）', async () => {
    const res = await runPerpOneClickQuote({
      quoteDeposit: async () => ({ ok: false, error: 'route not found' }),
      wallet: { id: 'w1' },
      entry: USDC_ENTRY,
      amount: 1,
      tr: (zh) => zh,
      formatError: (_err, zh) => zh
    });
    expect(res).toEqual({ status: 'failed', code: 'perp_funding_quote_failed', error: '暂无跨链报价' });
  });
});

describe('setPerpArbMax（Arbitrum USDC 全部不留零头）', () => {
  it('USDC 6 位精度全额填入，不按 2 位取整留下 dust', () => {
    const { feature, els } = buildFeature({
      entries: [USDC_ENTRY], selectedKey: 'near:usdc', amount: '', arbUsdc: 100.123456, arbEth: 0.01
    });
    feature.setPerpArbMax();
    expect(els['perp-arb-amount'].value).toBe('100.123456');
  });

  it('整数余额不补无意义的尾零', () => {
    const { feature, els } = buildFeature({
      entries: [USDC_ENTRY], selectedKey: 'near:usdc', amount: '', arbUsdc: 50, arbEth: 0.01
    });
    feature.setPerpArbMax();
    expect(els['perp-arb-amount'].value).toBe('50');
  });
});

describe('跨链充值「全部」与可用余额显示一致（不留零头假象）', () => {
  const usdcReal = { ...USDC_ENTRY, balance: 2.287094 };

  it('可用余额按 USDC 6 位精度显示，不再四舍五入成 2.2871', () => {
    const view = buildPerpFundingSheetView({
      entries: [usdcReal], entry: usdcReal,
      formatBal: (v, d) => Number(v).toFixed(d || 2)
    });
    expect(view.originAvailText).toBe('2.287094 USDC');
  });

  it('「全部」按原始最小单位精确填入，与显示值逐位一致', () => {
    const contracts = {
      fromBaseUnits: (raw, dec) => { const s = String(raw); const d = Number(dec) || 0; const p = s.padStart(d + 1, '0'); return `${p.slice(0, -d)}.${p.slice(-d)}`.replace(/\.?0+$/, ''); },
      toBaseUnits: (a, dec) => String(Math.round(Number(a) * 10 ** Number(dec)))
    };
    const plan = planPerpOneClickMaxAmount({ entry: usdcReal, isNative: false, rawBaseUnits: '2287094', contracts });
    expect(plan.text).toBe('2.287094');
    expect(Number(plan.text)).toBe(2.287094);
    expect(plan.gasReserve).toBe(0);
  });
});
