// 真实行为测试：src/domain/swap/relay-exec.mjs（跨链分支判定 / 候选比较 / 少一跳容差 /
// 费用拆分 / Arc/SOL/EVM 组合报价拼装）。全部已知答案，不读源码字符串。
import { describe, expect, it } from 'vitest';
import {
  RELAY_EXEC_BRANCH,
  classifyLegacyRelayRoute,
  pickBestBridgeQuote,
  pickPreferredCompositeQuote,
  splitCompositeFeeBps,
  resolveServiceFeeBps,
  buildRelayToArcQuote,
  buildRelayFromArcQuote,
  buildRelayToSolQuote,
  buildRelayFromSolQuote,
  buildRelayToEvmDexQuote
} from '../../src/domain/swap/relay-exec.mjs';

const SOL_NATIVE = 'So11111111111111111111111111111111111111112';
const EVM_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const token = (blockchain, assetId, contractAddress = null, decimals = 18) => ({ blockchain, assetId, contractAddress, decimals });
const fmt = (raw, dec) => `${raw}@${dec}`;

describe('跨链组合路由分支判定（表驱动）', () => {
  const cases = [
    ['PRL ↔ 1Click 资产', token('prl', '1cs_v1:near:nep141:prl.omft.near'), token('near', 'nep141:usdc.near'), RELAY_EXEC_BRANCH.PRL_PAIR, false],
    ['EVM → Arc', token('eth', 'nep141:eth.omft.near', EVM_SENTINEL), token('arc', 'nep141:arc-usdc.omft.near'), RELAY_EXEC_BRANCH.TO_ARC, false],
    ['Arc → Base', token('arc', 'nep141:arc-usdc.omft.near'), token('base', 'nep141:base.omft.near'), RELAY_EXEC_BRANCH.FROM_ARC, false],
    ['任意链 → SOL DEX 代币', token('near', 'nep141:wrap.near'), token('sol', 'sol-token', 'TokenMint111111111111111111111111111111111', 6), RELAY_EXEC_BRANCH.TO_SOL, true],
    ['SOL DEX 代币 → NEAR', token('sol', 'sol-token', 'TokenMint111111111111111111111111111111111', 6), token('near', 'nep141:wrap.near'), RELAY_EXEC_BRANCH.FROM_SOL, false],
    ['1Click 直连对', token('near', 'nep141:wrap.near'), token('eth', 'nep141:eth.omft.near'), RELAY_EXEC_BRANCH.DIRECT_OR_EVM, false]
  ];

  it.each(cases)('%s', (_name, fromToken, toToken, branch, targetSolDex) => {
    const route = classifyLegacyRelayRoute({
      fromToken,
      toToken,
      resolvedOriginAsset: fromToken.assetId,
      resolvedDestAsset: toToken.assetId,
      originIsPrl: String(fromToken.blockchain) === 'prl',
      destIsPrl: String(toToken.blockchain) === 'prl',
      solNativeMint: SOL_NATIVE,
      evmNativeSentinel: EVM_SENTINEL
    });
    expect(route.branch).toBe(branch);
    expect(route.targetSolDex).toBe(targetSolDex);
  });

  it('EVM 目标代币（非直连）标记 targetEvmDex，原生哨兵不算 DEX 腿', () => {
    const route = classifyLegacyRelayRoute({
      fromToken: token('near', 'nep141:wrap.near'),
      toToken: token('base', 'nep141:base-token.omft.near', '0xToken000000000000000000000000000000000001', 18),
      resolvedOriginAsset: 'nep141:wrap.near',
      resolvedDestAsset: '0xToken000000000000000000000000000000000001',
      solNativeMint: SOL_NATIVE,
      evmNativeSentinel: EVM_SENTINEL
    });
    expect(route.targetEvmDex).toBe(true);
    expect(route.branch).toBe(RELAY_EXEC_BRANCH.DIRECT_OR_EVM);
    expect(route.destDirect).toBe(false);

    const native = classifyLegacyRelayRoute({
      fromToken: token('near', 'nep141:wrap.near'),
      toToken: token('base', 'nep141:base.omft.near', EVM_SENTINEL, 18),
      resolvedOriginAsset: 'nep141:wrap.near',
      resolvedDestAsset: 'nep141:base.omft.near',
      solNativeMint: SOL_NATIVE,
      evmNativeSentinel: EVM_SENTINEL
    });
    expect(native.targetEvmToken).toBe(false);
    expect(native.targetEvmDex).toBe(false);
  });

  it('缺少代币参数返回 null（不猜分支）', () => {
    expect(classifyLegacyRelayRoute({ fromToken: null, toToken: null })).toBeNull();
  });
});

describe('候选比较（只认正数 amountOut）', () => {
  it('取输出最高者并记录比较数量；同额保留先出现者', () => {
    const r1 = { ok: true, amountOut: '100' };
    const r2 = { ok: true, amountOut: '200' };
    const picked = pickBestBridgeQuote([r1, r2]);
    expect(picked.quote).toBe(r2);
    expect(picked.amountOut).toBe('200');
    expect(picked.comparedCount).toBe(2);

    const tie = pickBestBridgeQuote([r1, { ok: true, amountOut: '100' }]);
    expect(tie.quote).toBe(r1);
  });

  it('0/非数字/失败候选不参与比较；全无效返回 null 而不是 0 成交', () => {
    const picked = pickBestBridgeQuote([
      { ok: false, amountOut: '900' },
      { ok: true, amountOut: '0' },
      { ok: true, amountOut: '' },
      { ok: true, amountOut: '12.5' }
    ]);
    expect(picked.quote).toBeNull();
    expect(picked.comparedCount).toBe(0);
  });

  it('支持自定义 amountOut 读取（Solana DEX 候选）', () => {
    const a = { payload: { amountOut: '50' } };
    const b = { payload: { amountOut: '80' } };
    const picked = pickBestBridgeQuote([a, b], { getAmountOut: (c) => c.payload.amountOut });
    expect(picked.quote).toBe(b);
  });
});

describe('少阶段偏好容差（0.3%）', () => {
  it('组合路由高出 0.2% → 取阶段更少的直连报价', () => {
    const primary = { ok: true, amountOut: '1000000' };
    const alternative = { ok: true, amountOut: '1002000' };
    const picked = pickPreferredCompositeQuote({ primary, alternative });
    expect(picked.choice).toBe('primary');
    expect(picked.quote).toBe(primary);
    expect(picked.reason).toBe('within_tolerance');
  });

  it('组合路由高出 0.31% → 取输出更高的组合报价', () => {
    const picked = pickPreferredCompositeQuote({
      primary: { ok: true, amountOut: '1000000' },
      alternative: { ok: true, amountOut: '1003100' }
    });
    expect(picked.choice).toBe('alternative');
    expect(picked.reason).toBe('alternative_better');
  });

  it('恰好 0.3% 边界仍取阶段更少者；自定义 100bps 时 0.5% 也算容差内', () => {
    expect(pickPreferredCompositeQuote({
      primary: { ok: true, amountOut: '1000000' },
      alternative: { ok: true, amountOut: '1003000' }
    }).choice).toBe('primary');

    expect(pickPreferredCompositeQuote({
      primary: { ok: true, amountOut: '1000000' },
      alternative: { ok: true, amountOut: '1005000' },
      toleranceBps: 100
    }).choice).toBe('primary');
  });

  it('一方无正数输出时直接用另一方；两边都无效返回 null', () => {
    const primary = { ok: true, amountOut: '100' };
    const alternative = { ok: true, amountOut: '0' };
    expect(pickPreferredCompositeQuote({ primary, alternative }).choice).toBe('primary');
    expect(pickPreferredCompositeQuote({ primary: alternative, alternative: primary }).choice).toBe('alternative');
    expect(pickPreferredCompositeQuote({ primary: alternative, alternative: alternative }).choice).toBeNull();
  });
});

describe('组合费用拆分', () => {
  it('入口未收费 → 出口 25bps；入口收 90/120bps → 出口 0 且总额等于入口费', () => {
    expect(splitCompositeFeeBps({ bridgeFeeBps: 0, appFeeBps: 25 })).toEqual({ bridgeFeeBps: 0, exitFeeBps: 25, totalFeeBps: 25 });
    expect(splitCompositeFeeBps({ bridgeFeeBps: 90, appFeeBps: 25 })).toEqual({ bridgeFeeBps: 90, exitFeeBps: 0, totalFeeBps: 90 });
    expect(splitCompositeFeeBps({ bridgeFeeBps: 120 })).toEqual({ bridgeFeeBps: 120, exitFeeBps: 0, totalFeeBps: 120 });
  });

  it('负数/缺失入口费按 0 处理，不会返回负费率', () => {
    expect(splitCompositeFeeBps({ bridgeFeeBps: -5, appFeeBps: 25 }).bridgeFeeBps).toBe(0);
    expect(splitCompositeFeeBps({}).exitFeeBps).toBe(25);
  });

  it('读阶段费率：缺省回落 25；null 默认保留，显式 nullAsMissing 回落 25', () => {
    expect(resolveServiceFeeBps(undefined)).toBe(25);
    expect(resolveServiceFeeBps({ serviceFeeBps: 90 })).toBe(90);
    expect(resolveServiceFeeBps({ serviceFeeBps: null })).toBeNull();
    expect(resolveServiceFeeBps({ serviceFeeBps: null }, 25, { nullAsMissing: true })).toBe(25);
  });
});

describe('组合报价拼装（金额守恒与费率传播）', () => {
  it('任意链 → Arc：入口费原样传播、末段 DEX 输出为准、阶段标签完整', () => {
    const quote = buildRelayToArcQuote({
      fromChain: 'eth',
      stage1: { amountOut: '1000000', serviceFeeBps: 90, amountInUsd: '5' },
      bridge: { provider: 'Relay', amountOut: '2000000', amountInUsd: '5', comparedBridgeCount: 2 },
      dexQuote: { amountOut: '1990000', amountOutUsd: '1.99', comparedPools: 3, bestSource: 'KyberSwap (Arc)' },
      toDecimals: 18,
      directOrigin: false,
      baseUsdcAssetId: 'base-usdc-id',
      arcUsdcContract: 'arc-usdc',
      formatAmount: fmt
    });
    expect(quote.ok).toBe(true);
    expect(quote.compositeType).toBe('CROSS_CHAIN_TO_ARC_MAINNET');
    expect(quote.serviceFeeBps).toBe(90);
    expect(quote.amountOut).toBe('1990000');
    expect(quote.amountOutFormatted).toBe('1990000@18');
    expect(quote.intermediaryRaw).toBe('2000000');
    expect(quote.baseBridgeRaw).toBe('1000000');
    expect(quote.baseBridgeAssetId).toBe('base-usdc-id');
    expect(quote.comparedPools).toBe(3);
    expect(quote.routeLabel).toBe('1Click (ETH➔Base) + Relay (Base➔Arc) + KyberSwap (Arc)');
  });

  it('Arc 直连 EVM 入口（无 stage1）不收入口费，也不带 Base 桥资产', () => {
    const quote = buildRelayToArcQuote({
      fromChain: 'base',
      stage1: null,
      bridge: { provider: 'LI.FI', amountOut: '500' },
      dexQuote: null,
      toDecimals: 6,
      directOrigin: true,
      baseUsdcAssetId: 'base-usdc-id',
      arcUsdcContract: 'arc-usdc',
      formatAmount: fmt
    });
    expect(quote.compositeType).toBe('EVM_TO_ARC_MAINNET');
    expect(quote.serviceFeeBps).toBe(0);
    expect(quote.baseBridgeAssetId).toBeNull();
    expect(quote.routeLabel).toBe('LI.FI (BASE➔Arc)');
  });

  it('Arc → Base USDC：止步于桥出、费率 0、输出用 6 位格式化', () => {
    const quote = buildRelayFromArcQuote({
      stage1Dex: { bestSource: 'KyberSwap' },
      bridge: { provider: 'Relay', amountOut: '2500000' },
      destIsBaseUsdc: true,
      arcUsdcRaw: '2400000',
      comparedBridgeCount: 2,
      formatAmount: fmt
    });
    expect(quote.stage3Quote).toBeNull();
    expect(quote.serviceFeeBps).toBe(0);
    expect(quote.amountOut).toBe('2500000');
    expect(quote.amountOutFormatted).toBe('2500000@6');
    expect(quote.comparedPools).toBe(2);
    expect(quote.routeLabel).toBe('KyberSwap + Relay (Arc➔Base)');
  });

  it('Arc → 目标链：stage3 费率原样传播；无费率但有充值地址回落 25；两者都无则 0', () => {
    const baseArgs = {
      stage1Dex: null,
      bridge: { provider: 'Relay', amountOut: '2500000', amountInUsd: '2.5' },
      stage3: { amountOut: '3000000', routeLabel: '1Click', serviceFeeBps: 90 },
      arcUsdcRaw: '2400000',
      toDecimals: 8,
      comparedBridgeCount: 1,
      formatAmount: fmt
    };
    expect(buildRelayFromArcQuote(baseArgs).serviceFeeBps).toBe(90);

    const noFeeWithDeposit = buildRelayFromArcQuote({
      ...baseArgs,
      stage3: { amountOut: '3000000', depositAddress: 'dep' }
    });
    expect(noFeeWithDeposit.serviceFeeBps).toBe(25);

    const noFeeNoDeposit = buildRelayFromArcQuote({
      ...baseArgs,
      stage3: { amountOut: '3000000' }
    });
    expect(noFeeNoDeposit.serviceFeeBps).toBe(0);
    expect(noFeeNoDeposit.routeLabel).toBe('Relay (Arc➔Base) + 1Click');
  });

  it('跨链 → SOL DEX：入口费 120bps 传播，桥入金额 = 中间资产', () => {
    const quote = buildRelayToSolQuote({
      stage1: { amountOut: '1000000', serviceFeeBps: 120, amountInUsd: '3' },
      stage2: { outAmount: '2500000', routeLabel: 'Jupiter V2', comparedPools: 4, bestSource: 'Jupiter V2' },
      solAssetId: 'nep141:sol.omft.near',
      toDecimals: 6,
      formatAmount: fmt
    });
    expect(quote.serviceFeeBps).toBe(120);
    expect(quote.intermediaryAssetId).toBe('nep141:sol.omft.near');
    expect(quote.intermediaryRaw).toBe('1000000');
    expect(quote.amountOut).toBe('2500000');
    expect(quote.amountOutFormatted).toBe('2500000@6');
    expect(quote.routeLabel).toBe('1Click (➔SOL) + Jupiter V2');
  });

  it('SOL DEX → 跨链：保留 stage2 字段，默认 25bps，输出 0 时拒绝拼装', () => {
    const quote = buildRelayFromSolQuote({
      stage1: { outAmount: '1000000', comparedPools: 2 },
      stage2: { amountOut: '2500000', routeLabel: '1Click', amountOutFormatted: '2.5', depositAddress: 'dep' },
      solAssetId: 'nep141:sol.omft.near'
    });
    expect(quote.serviceFeeBps).toBe(25);
    expect(quote.amountOutFormatted).toBe('2.5');
    expect(quote.intermediaryRaw).toBe('1000000');
    expect(quote.comparedPools).toBe(2);
    expect(quote.routeLabel).toBe('Jupiter V1 (➔SOL) + 1Click');
    expect(buildRelayFromSolQuote({ stage1: {}, stage2: { amountOut: '0' } })).toBeNull();
  });

  it('跨链 → EVM DEX：费率 90bps 传播，标签带目标链大写', () => {
    const quote = buildRelayToEvmDexQuote({
      toChain: 'base',
      intermediateAssetId: 'nep141:base.omft.near',
      stage1: { amountOut: '1000000', serviceFeeBps: 90 },
      stage2: { amountOut: '2500000', routeLabel: 'KyberSwap', amountOutFormatted: '0.0000000000025' }
    });
    expect(quote.serviceFeeBps).toBe(90);
    expect(quote.intermediaryAssetId).toBe('nep141:base.omft.near');
    expect(quote.amountOut).toBe('2500000');
    expect(quote.routeLabel).toBe('1Click (➔BASE) + KyberSwap');
  });
});
