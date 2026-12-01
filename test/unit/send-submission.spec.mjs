// Domain · Send 提交编排 / 多收款人去重 / 余额与 Gas 本地拦截 / 视图模型（真实调用）。
// 关键红线：余额不足必须在任何网络/解析端口被调用之前拒绝，文案必须带“当前可用”。
import { describe, expect, it, vi } from 'vitest';
import {
  SEND_SUBMISSION_ERRORS,
  normalizeSendRecipientList,
  planSendSubmission
} from '../../src/domain/send/submission.mjs';
import { SEND_PREFLIGHT_ERRORS, checkSolRentExemption } from '../../src/domain/send/preflight.mjs';
import { describeSendFailure, formatSendGasFixText } from '../../src/domain/send/errors.mjs';
import {
  buildSendSourceEntries,
  buildSendSheetPlan,
  planSendAssetChange,
  buildSendRecipientDetection
} from '../../src/domain/send/sheet.mjs';
import {
  planSendRoutePreview,
  buildSendRoutePreviewProps,
  SEND_ROUTE_WARNING
} from '../../src/domain/send/route-preview.mjs';
import {
  buildSendActivityItem,
  buildCrossChainSendActivityItem,
  buildSendAuthReason,
  buildCrossChainSendOrder
} from '../../src/domain/send/activity.mjs';

const EVM_KEYS = ['eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'];
const NEAR = { blockchain: 'near', symbol: 'NEAR', assetId: 'near:native', kind: 'native', decimals: 24 };
const USDC_BASE = { blockchain: 'base', symbol: 'USDC', assetId: 'base:0x8335', contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 };
const SOL = { blockchain: 'sol', symbol: 'SOL', assetId: 'sol:native', kind: 'native', decimals: 9 };
const EVM_ADDR = '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B';
const zh = (zhText) => zhText;
const en = (_zh, enText) => enText;

function planArgs(overrides = {}) {
  return {
    asset: NEAR,
    recipient: 'bob.near',
    rawAmount: '2',
    detectNetwork: () => 'near',
    validateAddress: () => ({ valid: true }),
    evmChainKeys: EVM_KEYS,
    targetEvmChain: 'eth',
    balance: 1,
    isNative: true,
    gasBuffer: 0.002,
    deferStaleGasCheck: false,
    decimals: 24,
    oneClickSupported: true,
    resolveDestAsset: vi.fn(() => ({ blockchain: 'base', symbol: 'USDC', assetId: 'base:usdc', decimals: 6 })),
    ...overrides
  };
}

describe('多收款人解析与去重', () => {
  it('同一收款人重复粘贴只保留一个，并统计重复次数', () => {
    const list = normalizeSendRecipientList('bob.near, bob.near,\n BOB.NEAR');
    expect(list.ok).toBe(true);
    expect(list.unique).toEqual(['bob.near']);
    expect(list.duplicates).toBe(2);
    expect(list.inputCount).toBe(3);
  });

  it('EVM 地址大小写不敏感去重；Solana base58 大小写敏感不去重', () => {
    expect(normalizeSendRecipientList(`${EVM_ADDR},${EVM_ADDR.toLowerCase()}`).unique).toHaveLength(1);
    expect(normalizeSendRecipientList('AbcDef111,abcdef111').unique).toHaveLength(2);
  });

  it('去重后只有一个收款人 → 正常提交；多个不同收款人 → 发网络前拒绝', () => {
    const resolved = vi.fn(() => ({ blockchain: 'base', symbol: 'USDC', assetId: 'base:usdc', decimals: 6 }));
    const ok = planSendSubmission(planArgs({ recipient: 'bob.near, bob.near', balance: 10, rawAmount: '1', resolveDestAsset: resolved }));
    expect(ok.ok).toBe(true);
    expect(ok.recipient).toBe('bob.near');

    const many = planSendSubmission(planArgs({ recipient: 'bob.near, alice.near', resolveDestAsset: resolved }));
    expect(many.ok).toBe(false);
    expect(many.code).toBe(SEND_SUBMISSION_ERRORS.RECIPIENT_MULTIPLE);
    expect(many.params.count).toBe(2);
    expect(resolved).not.toHaveBeenCalled();
  });
});

describe('余额不足 / Gas 预留：本地拒绝，零网络', () => {
  it('余额不足返回可展示的“当前可用”文案，且不触碰任何解析端口或 fetch', () => {
    const fetchSpy = vi.fn(() => { throw new Error('network must not be touched'); });
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy;
    const resolved = vi.fn();
    try {
      const res = planSendSubmission(planArgs({ balance: 1, rawAmount: '2', resolveDestAsset: resolved }));
      expect(res.ok).toBe(false);
      expect(res.code).toBe(SEND_PREFLIGHT_ERRORS.BALANCE_INSUFFICIENT);
      expect(res.params).toMatchObject({ symbol: 'NEAR', available: 1, required: 2 });
      const zhMsg = describeSendFailure(res, { t: zh, formatBalance: (v) => Number(v).toFixed(4) });
      const enMsg = describeSendFailure(res, { t: en, formatBalance: (v) => Number(v).toFixed(4) });
      expect(zhMsg).toBe('NEAR 余额不足 (当前可用: 1.0000 NEAR)');
      expect(enMsg).toBe('NEAR balance insufficient (available: 1.0000 NEAR)');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(resolved).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('原生币金额 + Gas 预留超过余额 → SEND_GAS_INSUFFICIENT', () => {
    const res = planSendSubmission(planArgs({ balance: 1, rawAmount: '0.999', gasBuffer: 0.002 }));
    expect(res.ok).toBe(false);
    expect(res.code).toBe(SEND_PREFLIGHT_ERRORS.GAS_INSUFFICIENT);
    expect(res.params).toMatchObject({ gasSymbol: 'NEAR', gasReserve: 0.002, required: 1.001 });
    expect(describeSendFailure(res, { t: zh })).toBe('NEAR 网络手续费余额不足');
  });

  it('ERC-20 余额够但主链 Gas 预留不够 → 在本地拒绝', () => {
    const res = planSendSubmission(planArgs({
      asset: USDC_BASE,
      recipient: '0x000000000000000000000000000000000000dEaD',
      detectNetwork: () => 'evm',
      balance: 50,
      isNative: false,
      gasBuffer: null,
      nativeGasReserve: 0.002,
      nativeBalance: 0.0005,
      decimals: 6
    }));
    expect(res.ok).toBe(false);
    expect(res.code).toBe(SEND_PREFLIGHT_ERRORS.NATIVE_GAS_INSUFFICIENT);
    expect(describeSendFailure(res, { t: zh })).toContain('ETH 网络手续费余额不足');
  });

  it('Solana 签名后剩余 SOL 低于免租阈值 → 拒绝；充足时放行', () => {
    const blocked = checkSolRentExemption({ chain: 'sol', isNative: true, available: 1, amount: 0.9995, gasBuffer: 0.000005 });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe(SEND_PREFLIGHT_ERRORS.SOL_RENT_EXEMPT);
    expect(blocked.params.remaining).toBeCloseTo(0.000495, 9);
    expect(checkSolRentExemption({ chain: 'sol', isNative: true, available: 1, amount: 0.99, gasBuffer: 0.000005 }).ok).toBe(true);
    expect(checkSolRentExemption({ chain: 'near', isNative: true, available: 1, amount: 0.999999, gasBuffer: 0 }).ok).toBe(true);
  });
});

describe('跨链能力与同链判定', () => {
  it('同链不发目标资产解析；跨链解析到目标资产后才放行', () => {
    const resolved = vi.fn(() => ({ blockchain: 'base', symbol: 'USDC', assetId: 'base:usdc', decimals: 6 }));
    const same = planSendSubmission(planArgs({ balance: 10, rawAmount: '1', resolveDestAsset: resolved }));
    expect(same.route.isSameChain).toBe(true);
    expect(same.destAsset).toBeNull();
    expect(resolved).not.toHaveBeenCalled();

    const cross = planSendSubmission(planArgs({
      asset: NEAR,
      recipient: EVM_ADDR,
      detectNetwork: () => 'evm',
      balance: 10,
      rawAmount: '1',
      resolveDestAsset: resolved
    }));
    expect(cross.ok).toBe(true);
    expect(cross.route.isSameChain).toBe(false);
    expect(cross.destAsset.symbol).toBe('USDC');
    expect(resolved).toHaveBeenCalledTimes(1);
  });

  it('多段闪兑仍在执行时，跨链发送在本地被阻断', () => {
    const pending = { walletId: 'w', status: 'PENDING', followUpRefSwap: true, followUpExecuted: false };
    const res = planSendSubmission(planArgs({
      walletId: 'w',
      pendingOrder: pending,
      recipient: EVM_ADDR,
      detectNetwork: () => 'evm',
      balance: 10,
      rawAmount: '1'
    }));
    expect(res.ok).toBe(false);
    expect(res.code).toBe(SEND_SUBMISSION_ERRORS.MULTI_STAGE_BLOCKED);
  });
});

describe('表单生命周期与视图模型', () => {
  it('切换币种计划必须清空金额 / Max / 旧报价 / 回执，并同步目标 EVM 链', () => {
    expect(planSendAssetChange({ asset: NEAR, evmChainKeys: EVM_KEYS })).toMatchObject({
      clearAmount: true, clearMaxSweep: true, clearCrossQuote: true, clearReceipt: true, targetEvmChain: ''
    });
    expect(planSendAssetChange({ asset: { blockchain: 'base' }, evmChainKeys: EVM_KEYS }).targetEvmChain).toBe('base');
  });

  it('来源条目按 symbol|chain|contract 去重，NEP-141 显示链名 + 合约缩略', () => {
    const entries = buildSendSourceEntries({
      groups: [
        {
          symbolKey: 'USDC',
          symbol: 'USDC',
          entries: [
            { blockchain: 'near', assetId: 'nep141:usdc.near', contractAddress: 'usdc.near', kind: 'nep141', decimals: 6, balance: 7, networkName: 'NEAR' },
            { blockchain: 'near', assetId: 'nep141:usdc.near', contractAddress: 'usdc.near', kind: 'nep141', decimals: 6, balance: 7, networkName: 'NEAR' },
            { blockchain: 'base', assetId: 'base:usdc', contractAddress: '', kind: 'native', decimals: 6, balance: 3, networkName: 'Base' }
          ]
        }
      ],
      resolveChainMeta: (chain) => ({ near: { name: 'NEAR' }, base: { name: 'Base' } }[chain] || { name: chain }),
      shortenAddress: (addr) => `${String(addr).slice(0, 4)}…${String(addr).slice(-4)}`
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ chainLabel: 'NEAR (usdc…near)', key: 'near|nep141:usdc.near|usdc.near' });
    expect(entries[1].key).toBe('base|base:usdc|');
  });

  it('sheet 初始币种按默认可见顺序 + 显式链选择，并给出目标 EVM 链', () => {
    const entries = [
      { symbolKey: 'NEAR', symbol: 'NEAR', blockchain: 'near', assetId: 'near:native', balance: 1, key: 'near|near:native|' },
      { symbolKey: 'USDC', symbol: 'USDC', blockchain: 'base', assetId: 'base:usdc', balance: 2, key: 'base|base:usdc|' }
    ];
    const plan = buildSendSheetPlan({
      entries,
      opts: { symbol: 'USDC', chainKey: 'base' },
      defaultVisibleSymbols: ['NEAR', 'USDC'],
      evmChainKeys: EVM_KEYS
    });
    expect(plan.symbolOptions).toEqual(['NEAR', 'USDC']);
    expect(plan.initialSymbol).toBe('USDC');
    expect(plan.targetEvmChain).toBe('base');
  });

  it('收款地址识别：EVM 显示链胶囊，校验和错误显示 rose 错误，不伪造识别结果', () => {
    expect(buildSendRecipientDetection({ network: 'evm', valid: true, chainName: 'Base', isEvm: true, t: zh }))
      .toMatchObject({ showEvmRow: true, text: '已识别目标网络: Base (EVM)', tone: 'var(--cyan-glow)' });
    expect(buildSendRecipientDetection({ network: 'evm', valid: false, errorText: 'bad checksum', isEvm: true, t: zh }))
      .toMatchObject({ showEvmRow: false, text: 'bad checksum', tone: 'var(--rose-alert)' });
    expect(buildSendRecipientDetection({ network: '', valid: false, t: zh }))
      .toMatchObject({ text: '无法识别地址格式，请核对' });
  });
});

describe('跨链路由预览与回执数据', () => {
  it('同链隐藏预览；Arc 源链与目标资产缺失给出明确警告', () => {
    expect(planSendRoutePreview({ asset: NEAR, network: 'near', evmChainKeys: EVM_KEYS }).hidden).toBe(true);
    expect(planSendRoutePreview({ asset: { blockchain: 'arc' }, network: 'evm', evmChainKeys: EVM_KEYS }))
      .toMatchObject({ hidden: false, warningCode: SEND_ROUTE_WARNING.NETWORK_UNSUPPORTED });
    expect(planSendRoutePreview({
      asset: NEAR,
      network: 'evm',
      evmChainKeys: EVM_KEYS,
      oneClickSupported: true,
      resolveDestAsset: () => null
    })).toMatchObject({ hidden: false, warningCode: SEND_ROUTE_WARNING.ASSET_UNSUPPORTED });
  });

  it('路由预览 props 使用 25bps=0.25% 与真实预估到账；缺失时不写假数字', () => {
    const view = buildSendRoutePreviewProps({
      fromChain: 'near', toChain: 'base', feeBps: 25, estOutNum: 9.875, destSymbol: 'USDC', t: zh, formatAmount: (v, d) => Number(v).toFixed(d)
    });
    expect(view.props.feePctText).toBe('0.25%');
    expect(view.props.estOutText).toBe('预估到账: ~9.875000 USDC');
    expect(view.fallbackText).toBe('NEAR ➔ BASE · 跨链服务费: 0.25% · 预估到账: ~9.875000 USDC');
    expect(buildSendRoutePreviewProps({ fromChain: 'near', toChain: 'base', feeBps: 25, estOutNum: null, t: zh }).props.estOutText).toBe('');
  });

  it('活动记录 / 授权文案 / 跨链订单为已知答案，UTXO 净额含手续费', () => {
    const prl = buildSendActivityItem({
      asset: { blockchain: 'prl', symbol: 'PRL' }, recipient: 'prl1pabc', txHash: 'tx1',
      amount: 10, fee: 0.1, netSent: 9.9, t: zh, shortenAddress: (a) => a
    });
    expect(prl).toMatchObject({ amount: 9.9, fee: 0.1, netAmount: -10, counterparty: 'prl1pabc', title: '转账至 prl1pabc' });
    const nearItem = buildSendActivityItem({
      asset: NEAR, recipient: 'bob.near', txHash: 'tx2', amount: 2, fee: null, netSent: null, t: zh, shortenAddress: (a) => a
    });
    expect(nearItem).toMatchObject({ amount: 2, fee: null, netAmount: null, counterparty: undefined });

    const crossItem = buildCrossChainSendActivityItem({
      asset: NEAR, recipient: '0xabc', txHash: 'tx3', amount: 2, fee: 0.01, t: zh, shortenAddress: (a) => a
    });
    expect(crossItem).toMatchObject({ amount: 2, fee: 0.01, netAmount: -2.01, counterparty: '0xabc', title: '跨链转账至 0xabc' });

    expect(buildSendAuthReason({ isCrossChain: false, amountText: '2', asset: NEAR, t: zh })).toBe('确认发送 2 NEAR');
    expect(buildSendAuthReason({
      isCrossChain: true, amountText: '2', asset: NEAR, destAsset: USDC_BASE, outHuman: 9.875, t: zh, formatAmount: (v, d) => Number(v).toFixed(d)
    })).toBe('确认跨链发送 2 NEAR → ~9.875000 USDC');

    const order = buildCrossChainSendOrder({
      wallet: { id: 'w1' }, asset: NEAR, destAsset: USDC_BASE,
      quote: { depositAddress: 'deposit-addr', memo: 'm' }, depositTxHash: 'tx3', now: 123
    });
    expect(order).toEqual({
      walletId: 'w1', depositAddress: 'deposit-addr', memo: 'm', status: 'PENDING_DEPOSIT',
      fromSymbol: 'NEAR', toSymbol: 'USDC', originTxHash: 'tx3', autoBroadcasted: true, createdAt: 123
    });
  });

  it('Gas 提示文案使用注入的 i18n 与格式化', () => {
    expect(formatSendGasFixText({ gasReserve: 0.05, gasSymbol: 'NEAR', maxSpendableStr: '0.95', symbol: 'NEAR', t: zh, formatBalance: (v) => Number(v).toFixed(6) }))
      .toBe('需预留约 0.050000 NEAR Gas，最大可转 0.95 NEAR');
    expect(formatSendGasFixText({ gasReserve: 0.05, gasSymbol: 'NEAR', maxSpendableStr: '0.95', symbol: 'NEAR', t: en, formatBalance: (v) => Number(v).toFixed(6) }))
      .toBe('Reserve ~0.050000 NEAR for gas. Max: 0.95 NEAR');
  });
});
