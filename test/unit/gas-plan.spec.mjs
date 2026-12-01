import { describe, expect, it } from 'vitest';
import {
  baseUnitsToNumber,
  medianPriorityFeeMicro,
  planSolanaDexFee,
  planEvmTransferFee,
  planEvmDexFee,
  planDestDexEvmFee,
  selectSpendableUtxos,
  sumUtxoValue,
  planBtcFee,
  planPearlFee,
  analyzeNearGasRoute,
  planNearGas,
  isCacheFresh,
  detectGasSpike,
  NEAR_USDC_CONTRACT,
  SOL_SWAP_FEE_MAX_LAMPORTS
} from '../../src/domain/amounts/gas-plan.mjs';

describe('Gas 计划纯函数：已知答案', () => {
  it('优先级费中位数：奇数取中位、偶数取中间均值、空/负数不计', () => {
    expect(medianPriorityFeeMicro([{ prioritizationFee: 500000 }, { prioritizationFee: 1000000 }, { prioritizationFee: 1500000 }])).toBe(1000000);
    expect(medianPriorityFeeMicro([{ prioritizationFee: 100 }, { prioritizationFee: 300 }])).toBe(200);
    expect(medianPriorityFeeMicro([{ prioritizationFee: 500 }, { prioritizationFee: -1 }, null, {}])).toBe(500);
    expect(medianPriorityFeeMicro([])).toBeNull();
    expect(medianPriorityFeeMicro(null)).toBeNull();
  });

  it('Solana DEX 费：中位 1M micro + 25% 缓冲 → 430000 lamports', () => {
    const plan = planSolanaDexFee({
      fees: [{ prioritizationFee: 500000 }, { prioritizationFee: 1000000 }, { prioritizationFee: 1500000 }]
    });
    expect(plan.isLive).toBe(true);
    expect(plan.medianPriorityFee).toBe(1000000);
    expect(plan.execLamports).toBe(430000n); // 5000 + floor(1.25M*300000/1e6)=375000 + 50000
  });

  it('Solana DEX 费：零中位走下限 0.0001 SOL，极端值封顶 0.003 SOL', () => {
    expect(planSolanaDexFee({ fees: [{ prioritizationFee: 0 }] }).execLamports).toBe(100000n);
    const capped = planSolanaDexFee({ fees: [{ prioritizationFee: 10_000_000 }] });
    expect(capped.execLamports).toBe(SOL_SWAP_FEE_MAX_LAMPORTS);
  });

  it('Solana DEX 费：RPC 无数据 → isLive=false + 调用方给的 fallback（不写 0）', () => {
    const plan = planSolanaDexFee({ fees: null, fallbackLamports: 1500000n });
    expect(plan.isLive).toBe(false);
    expect(plan.medianPriorityFee).toBeNull();
    expect(plan.execLamports).toBe(1500000n);
  });

  it('EVM 转账费：1 gwei + 21000 gas → 115% 价格 + L1 垫', () => {
    const plan = planEvmTransferFee({ gasPriceWei: '1000000000', estimateGas: '0x5208', l1PadWei: 0n });
    expect(plan.gasLimit).toBe(21000n);
    expect(plan.gasPriceWei).toBe(1150000001n);
    expect(plan.exactFeeWei).toBe(24150000021000n);
    const padded = planEvmTransferFee({ gasPriceWei: '1000000000', estimateGas: '0x5208', l1PadWei: 5000000000000n });
    expect(padded.exactFeeWei).toBe(24150000021000n + 5000000000000n);
  });

  it('EVM 转账费：estimateGas 更大时 ×115%，非法价格返回 null', () => {
    const plan = planEvmTransferFee({ gasPriceWei: '1000000000', estimateGas: '50000' });
    expect(plan.gasLimit).toBe(57500n);
    expect(planEvmTransferFee({ gasPriceWei: '0' })).toBeNull();
    expect(planEvmTransferFee({ gasPriceWei: 'not-a-number' })).toBeNull();
  });

  it('EVM DEX 费：0.1 gwei → 价格 ×1.25+1，本位 DEX 与目标链 DEX 公式各自可复核', () => {
    const local = planEvmDexFee({ gasPriceWei: '100000000', gasLimit: 280000n });
    expect(local.gasPriceWei).toBe(125000001n);
    expect(local.exactFeeWei).toBe(35000000280000n);
    const dest = planDestDexEvmFee({ gasPriceWei: '100000000', gasLimit: 280000n, l1PadWei: 5000000000000n });
    expect(dest.exactFeeWei).toBe(((100000000n * 280000n * 115n) / 100n) + 5000000000000n + 1n);
  });

  it('UTXO 选币：排除零值、缺字段与未达 100 确认的 coinbase', () => {
    const picked = selectSpendableUtxos([
      { txid: 'a', vout: 0, value: '1000', confirmations: 6 },
      { txid: 'b', vout: 1, value: '0', confirmations: 6 },
      { txid: '', vout: 2, value: '1000', confirmations: 6 },
      { txid: 'c', vout: 3, value: '1000', coinbase: true, confirmations: 99 },
      { txid: 'd', vout: 4, value: '1000', status: { coinbase: true }, confirmations: 100 }
    ]);
    expect(picked.map((u) => u.txid)).toEqual(['a', 'd']);
    expect(sumUtxoValue(picked)).toBe(2000n);
  });

  it('BTC 费：3 sat/vB × 113 vB = 339 sats；2 个输入 = 171 vB', () => {
    expect(planBtcFee({ satPerVbyte: 3, utxoCount: 1 }).exactFeeSats).toBe(339n);
    const two = planBtcFee({ satPerVbyte: 3, utxoCount: 2 });
    expect(two.vbytes).toBe(12 + 2 * 58 + 43);
    expect(two.exactFeeSats).toBe(BigInt(171 * 3));
    expect(planBtcFee({ satPerVbyte: 0, utxoCount: 1 })).toBeNull();
  });

  it('Pearl 费：0.002 PRL/kB × 113 vB = 22600 grains；费率缺失按 10000 最小费', () => {
    expect(planPearlFee({ feePerKbPrl: 0.002, utxoCount: 1 }).exactFeeGrains).toBe(22600n);
    expect(planPearlFee({ feePerKbPrl: 0, utxoCount: 1 }).exactFeeGrains).toBe(10000n);
    expect(planPearlFee({ feePerKbPrl: null, utxoCount: 1 })).toBeNull();
  });

  it('基础单位换算与旧层 fromBaseUnits + Number 一致', () => {
    expect(baseUnitsToNumber('2469280', 9)).toBe(0.00246928);
    expect(baseUnitsToNumber('1000000000000000000', 18)).toBe(1);
    expect(baseUnitsToNumber('1', 24)).toBe(1e-24);
    expect(baseUnitsToNumber('abc', 6)).toBeNull();
  });
});

describe('NEAR Gas 路由与组成', () => {
  const prl = { symbol: 'PRL', blockchain: 'prl', contractAddress: 'prl.omft.near' };
  const nearUsdc = { symbol: 'USDC', blockchain: 'near', contractAddress: 'usdc.near' };

  it('PRL→NEAR：需要 Hub 中转；PRL_TO_NEAR_DCL 追加 USDC 存储检查', () => {
    const route = analyzeNearGasRoute({
      mode: 'dex_swap',
      fromToken: prl,
      toToken: nearUsdc,
      quoteData: { compositeType: 'PRL_TO_NEAR_DCL' }
    });
    expect(route.needsNearHub).toBe(true);
    expect(route.needsMpcSign).toBe(false);
    expect(route.contractsToCheck).toContain('usdc.near');
    expect(route.contractsToCheck).toContain(NEAR_USDC_CONTRACT);
  });

  it('同链 NEAR 直兑：不加 wrap 合约（1Click 直连）；非直连才检查 wrap.near', () => {
    const wrap = { symbol: 'NEAR', blockchain: 'near', contractAddress: 'wrap.near' };
    const out = { symbol: 'USDC', blockchain: 'near', contractAddress: 'usdc.near' };
    const direct = analyzeNearGasRoute({
      mode: 'dex_swap', fromToken: wrap, toToken: out,
      quoteData: { routeSource: 'NEAR_INTENTS_1CLICK' }
    });
    expect(direct.isDirect1Click).toBe(true);
    expect(direct.contractsToCheck).not.toContain('wrap.near');
    const local = analyzeNearGasRoute({ mode: 'dex_swap', fromToken: wrap, toToken: out, quoteData: {} });
    expect(local.contractsToCheck[0]).toBe('wrap.near');
  });

  it('SMART_HUB 的 DEST_DEX 在无 EVM 私钥时需要 MPC Gas', () => {
    const route = analyzeNearGasRoute({
      mode: 'transfer',
      fromToken: { symbol: 'NEAR', blockchain: 'near' },
      toToken: { symbol: 'USDC', blockchain: 'eth' },
      quoteData: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'NEAR_SWAP' }, { type: 'DEST_DEX', chain: 'base' }] },
      isEvmChain: (bc) => bc === 'eth' || bc === 'base',
      hasEvmKey: false
    });
    expect(route.needsMpcSign).toBe(true);
    expect(route.needsNearHub).toBe(true);
  });

  it('NEAR Gas 组成：存储锁定 + 缺失押金 + 执行 + MPC，向上取整 0.001 NEAR', () => {
    const plan = planNearGas({
      storageUsage: '1000',
      storageChecks: [{ registered: false, minYocto: 1250000000000000000000n }, { registered: true, minYocto: 999n }],
      mode: 'dex_swap',
      needsNearHub: false,
      needsMpcSign: false
    });
    expect(plan.storageLockYocto).toBe(10n ** 22n);
    expect(plan.missingDepositsYocto).toBe(1250000000000000000000n);
    expect(plan.execYocto).toBe(5n * 10n ** 21n);
    expect(plan.mpcYocto).toBe(0n);
    expect(plan.exactYocto).toBe(10n ** 22n + 1250000000000000000000n + 5n * 10n ** 21n);
  });

  it('NEAR 普通转账保底 0.002 NEAR；Hub 路由执行 Gas 0.01 NEAR', () => {
    expect(planNearGas({ storageUsage: '0', mode: 'transfer' }).exactYocto).toBe(2n * 10n ** 21n);
    expect(planNearGas({ storageUsage: '0', mode: 'transfer', needsNearHub: true }).exactYocto).toBe(10n ** 22n);
  });
});

describe('Gas 缓存 TTL 与暴涨判定', () => {
  it('TTL 边界：14999ms 新鲜、15000ms 过期、ttl<=0 不新鲜、未来时间戳不新鲜', () => {
    const entry = { ts: 1000 };
    expect(isCacheFresh(entry, 15999, 15000)).toBe(true);
    expect(isCacheFresh(entry, 16000, 15000)).toBe(false);
    expect(isCacheFresh(entry, 1001, 0)).toBe(false);
    expect(isCacheFresh(entry, 500, 15000)).toBe(false);
    expect(isCacheFresh(null, 1001, 15000)).toBe(false);
  });

  it('暴涨阈值：≥3× 参考值才算，参考值缺失/为 0 时不下结论', () => {
    expect(detectGasSpike({ reserve: 3, reference: 1 })).toBe(true);
    expect(detectGasSpike({ reserve: 2.999, reference: 1 })).toBe(false);
    expect(detectGasSpike({ reserve: 5, reference: 0 })).toBe(false);
    expect(detectGasSpike({ reserve: 5, reference: null })).toBe(false);
    expect(detectGasSpike({ reserve: 0, reference: 1 })).toBe(false);
  });
});
