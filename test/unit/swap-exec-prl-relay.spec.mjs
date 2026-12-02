import { describe, expect, it } from 'vitest';
import * as swapIndex from '../../src/domain/swap/index.mjs';
import { SWAP_EXEC_DOMAIN } from '../../src/domain/swap/exec-bridge.mjs';
import {
  SWAP_EXEC_CODES,
  requireSwapTxHash,
  requireBridgeDeposit
} from '../../src/domain/swap/exec-guard.mjs';
import {
  resolveRelayRecipient,
  planArcDestSwap,
  planNep141DepositAmount,
  buildSwapActivityRecord
} from '../../src/domain/swap/execution.mjs';
import {
  classifyPearlOriginFollowUp,
  createSwapExecJournal,
  planSwapExecSequence
} from '../../src/domain/swap/exec-sequence.mjs';
import {
  buildSwapOrder,
  buildDestDexFollowUp,
  buildPearlBridgeFollowUp,
  buildPearlCrossChainFollowUp
} from '../../src/domain/swap/recovery.mjs';
import {
  classifySwapOrderState,
  isSwapOrderTerminal,
  decideSwapOrderPolling
} from '../../src/domain/swap/exec-order.mjs';

// 真实行为测试：121/122（PRL 与中继执行两片）下沉到 Domain 的判定与载荷。
// 断言的是运行结果与已知答案，不读源码文本。

function catchError(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected the call to throw');
}

const tEn = (zh, en) => en;
const tZh = (zh) => zh;

const PRL = 'nep141:prl.near';
const USDC_NEAR = 'usdc.near';
const USDC_ASSET = 'nep141:usdc.near';

describe('桥订单准入（121/122 共用 requireBridgeDeposit）', () => {
  it('拿到充值地址且报价未判失败时返回地址与 memo', () => {
    expect(requireBridgeDeposit({ ok: true, depositAddress: ' 0xdep ', memo: 'm1' }))
      .toEqual({ depositAddress: '0xdep', memo: 'm1' });
    expect(requireBridgeDeposit({ depositAddress: 'near-dep' }))
      .toEqual({ depositAddress: 'near-dep', memo: null });
  });

  it('上游 ok:false 时即使带地址也不放行（失败报价不得当可充值订单）', () => {
    const err = catchError(() => requireBridgeDeposit({ ok: false, depositAddress: '0xdep', error: 'quote 400' }, { t: tEn }));
    expect(err.code).toBe(SWAP_EXEC_CODES.BRIDGE_DEPOSIT_MISSING);
    expect(err.message).toBe('quote 400');
    expect(err.depositAddress).toBe('');
  });

  it('缺地址时用调用方注入的中英文案与阶段 key', () => {
    const err = catchError(() => requireBridgeDeposit({ ok: false }, {
      t: tZh, stageKey: 'sol_bridge_out', zhMessage: '第二阶段跨链下单失败', enMessage: 'Stage 2 cross-chain order failed'
    }));
    expect(err.code).toBe('SWAP_BRIDGE_DEPOSIT_MISSING');
    expect(err.message).toBe('第二阶段跨链下单失败');
    expect(err.stageKey).toBe('sol_bridge_out');
    expect(catchError(() => requireBridgeDeposit({ depositAddress: '   ' })).code).toBe('SWAP_BRIDGE_DEPOSIT_MISSING');
  });
});

describe('中继收款地址（resolveRelayRecipient）', () => {
  const SELF = '0x1111111111111111111111111111111111111111';
  const USER = '0x2222222222222222222222222222222222222222';

  it('不需要自持且地址合法 → 用用户地址', () => {
    expect(resolveRelayRecipient({ recipient: USER, selfAddress: SELF, needsSelfRecipient: false }))
      .toEqual({ recipient: USER, selfUsed: false, validRecipient: true });
  });

  it('还要在本链做 DEX 后续段 → 一律收进自己地址', () => {
    expect(resolveRelayRecipient({ recipient: USER, selfAddress: SELF, needsSelfRecipient: true }))
      .toEqual({ recipient: SELF, selfUsed: true, validRecipient: true });
  });

  it('用户地址非法/为空 → 退回自己地址，并标记地址不合法', () => {
    expect(resolveRelayRecipient({ recipient: 'near-account.near', selfAddress: SELF }))
      .toMatchObject({ recipient: SELF, selfUsed: true, validRecipient: false });
    expect(resolveRelayRecipient({ recipient: '', selfAddress: SELF }))
      .toMatchObject({ recipient: SELF, selfUsed: true, validRecipient: false });
    expect(resolveRelayRecipient({ recipient: `0x${'a'.repeat(39)}`, selfAddress: SELF }).recipient).toBe(SELF);
  });
});

describe('Arc 目标是否要链内 DEX（planArcDestSwap）', () => {
  const ARC_USDC = '0x3600000000000000000000000000000000000000';

  it('Arc USDC / 原生哨兵 / 空合约都不需要换出', () => {
    expect(planArcDestSwap({ destContract: ARC_USDC, arcUsdcContract: ARC_USDC }).needsDexSwap).toBe(false);
    expect(planArcDestSwap({ destContract: '0x3600000000000000000000000000000000000000'.toUpperCase().replace('0X', '0x'), arcUsdcContract: ARC_USDC }).needsDexSwap).toBe(false);
    expect(planArcDestSwap({ destContract: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', arcUsdcContract: ARC_USDC }).needsDexSwap).toBe(false);
    expect(planArcDestSwap({ destContract: '', arcUsdcContract: ARC_USDC }).needsDexSwap).toBe(false);
  });

  it('其他代币需要换出，并把空合约归一成 Arc USDC', () => {
    const plan = planArcDestSwap({ destContract: '0xAbCdEf0000000000000000000000000000000001', arcUsdcContract: ARC_USDC });
    expect(plan.needsDexSwap).toBe(true);
    expect(plan.destContract).toBe('0xabcdef0000000000000000000000000000000001');
    expect(planArcDestSwap({ destContract: '', arcUsdcContract: ARC_USDC }).destContract).toBe(ARC_USDC.toLowerCase());
  });
});

describe('PRL / NEP-141 转出金额与最小到账（planNep141DepositAmount）', () => {
  it('raw → 十进制字符串精确换算（8 位 / 6 位）', () => {
    expect(planNep141DepositAmount({ amountRaw: '150000000', decimals: 8 }).amountHuman).toBe('1.5');
    expect(planNep141DepositAmount({ amountRaw: '1', decimals: 8 }).amountHuman).toBe('0.00000001');
    expect(planNep141DepositAmount({ amountRaw: '2500000', decimals: 6 }).amountHuman).toBe('2.5');
    expect(planNep141DepositAmount({ amountRaw: '123456789012', decimals: 8 }).amountHuman).toBe('1234.56789012');
  });

  it('金额缺失/为 0 → SWAP_DEPOSIT_AMOUNT_MISSING，不拿 0 发出去', () => {
    ['', '0', '000', null, undefined, 'abc', '1.5'].forEach((amountRaw) => {
      const plan = planNep141DepositAmount({ amountRaw, decimals: 8 });
      expect(plan.ok).toBe(false);
      expect(plan.code).toBe('SWAP_DEPOSIT_AMOUNT_MISSING');
      expect(plan.amountHuman).toBe('0');
    });
  });

  it('已知余额不足以转账 → SWAP_DEPOSIT_BALANCE_SHORT；余额未知则放行（不伪造余额）', () => {
    const short = planNep141DepositAmount({ amountRaw: '200000000', decimals: 8, availableHuman: 1.5 });
    expect(short.ok).toBe(false);
    expect(short.code).toBe('SWAP_DEPOSIT_BALANCE_SHORT');
    expect(short.amountHuman).toBe('2');
    expect(short.availableHuman).toBe(1.5);

    expect(planNep141DepositAmount({ amountRaw: '200000000', decimals: 8, availableHuman: 2 }).ok).toBe(true);
    expect(planNep141DepositAmount({ amountRaw: '200000000', decimals: 8, availableHuman: null }))
      .toMatchObject({ ok: true, code: null, availableHuman: null });
  });
});

describe('PRL 源链后续段分类（classifyPearlOriginFollowUp）', () => {
  const QTC = 'near:qtc';
  const base = {
    originIsPrl: true,
    destIsPrl: false,
    fromBlockchain: 'prl',
    toBlockchain: 'near',
    qtcNearAssetId: QTC,
    prlNearContract: PRL,
    isDirect1Click: false
  };

  it('PRL → QTC 走 near_dcl，PRL → 其他 NEP-141 走 near_ref', () => {
    const dcl = classifyPearlOriginFollowUp({ ...base, toAssetId: QTC, toContractAddress: 'qtc.near' });
    expect(dcl).toMatchObject({ followUp: true, kind: 'near_dcl', nearDcl: true, nearRef: false, external: false });
    expect(dcl.destAssetMode).toBe('prl_near');
    expect(dcl.recipientMode).toBe('near');

    const ref = classifyPearlOriginFollowUp({ ...base, toAssetId: 'near:orhea', toContractAddress: 'orhea.near' });
    expect(ref).toMatchObject({ followUp: true, kind: 'near_ref', nearDcl: false, nearRef: true, external: false });
  });

  it('PRL → 外部链走 external；PRL 合约本身不当作 near_ref', () => {
    expect(classifyPearlOriginFollowUp({ ...base, toBlockchain: 'sol', toAssetId: 'nep141:sol', toContractAddress: 'Mint' }))
      .toMatchObject({ followUp: true, kind: 'external', external: true, nearRef: false });
    expect(classifyPearlOriginFollowUp({ ...base, toAssetId: 'near:prl', toContractAddress: PRL }))
      .toMatchObject({ followUp: true, kind: 'unknown' });
  });

  it('直连 1Click / 源链不是 PRL / 目标仍是 PRL 时不走本分支', () => {
    expect(classifyPearlOriginFollowUp({ ...base, toBlockchain: 'sol', isDirect1Click: true }))
      .toMatchObject({ followUp: false, kind: 'none', destAssetMode: 'token', recipientMode: 'quote' });
    expect(classifyPearlOriginFollowUp({ ...base, originIsPrl: false, fromBlockchain: 'near', toBlockchain: 'sol' }))
      .toMatchObject({ followUp: false, kind: 'none' });
    expect(classifyPearlOriginFollowUp({ ...base, destIsPrl: true }))
      .toMatchObject({ followUp: false, kind: 'none' });
  });
});

describe('PRL 后续段订单载荷（buildPearlCrossChainFollowUp，122 落盘形状）', () => {
  const SOL_TOKEN = { assetId: 'nep141:sol', blockchain: 'sol', contractAddress: 'SoLmint1111', decimals: 9, symbol: 'SOL' };

  it('near_ref 载荷：PRL → 目标 NEP-141 金额与精度', () => {
    expect(buildPearlCrossChainFollowUp({
      kind: 'near_ref', prlNearContract: PRL, nearUsdcContract: USDC_NEAR,
      toToken: { contractAddress: 'orhea.near', decimals: 24 }, amountOut: '150000000', slippageBps: 100
    })).toEqual({
      tokenIn: PRL,
      tokenOut: 'orhea.near',
      amountUsdcRaw: '150000000',
      slippageBps: 100,
      inputDecimals: 8,
      tokenSymbol: 'PRL'
    });
  });

  it('near_dcl 载荷：先换 NEAR USDC 再 DCL 换 QTC', () => {
    expect(buildPearlCrossChainFollowUp({
      kind: 'near_dcl', prlNearContract: PRL, nearUsdcContract: USDC_NEAR, qtcNearContract: 'qtc.near',
      toToken: { contractAddress: 'qtc.near', decimals: 18 }, amountOut: '90000000', slippageBps: 250
    })).toEqual({
      tokenIn: PRL,
      tokenOut: USDC_NEAR,
      amountUsdcRaw: '90000000',
      slippageBps: 250,
      inputDecimals: 8,
      tokenSymbol: 'PRL',
      followUpDclSwap: { tokenIn: USDC_NEAR, tokenOut: 'qtc.near', toSymbol: 'QTC', slippageBps: 250 }
    });
  });

  it('external + SOL DEX：中转资产/收款人取 Solana 地址，并带 Gas 预留快照', () => {
    expect(buildPearlCrossChainFollowUp({
      kind: 'external', prlNearContract: PRL, nearUsdcContract: USDC_NEAR, nearUsdcAssetId: USDC_ASSET,
      toToken: SOL_TOKEN, amountOut: '150000000', slippageBps: 100,
      recipient: '0xUser', solAddress: 'SoLaddr', evmAddress: '0xEvm',
      isRelaySolDex: true, isRelayEvmDex: false,
      intermediaryAssetId: 'nep141:sol.omft.near', reserve: 0.002,
      preSolLamports: 5000000, intermediaryRaw: '200000000'
    })).toEqual({
      tokenIn: PRL,
      tokenOut: USDC_NEAR,
      amountUsdcRaw: '150000000',
      slippageBps: 100,
      inputDecimals: 8,
      tokenSymbol: 'PRL',
      followUpBridgeOut: {
        originAsset: USDC_ASSET,
        destinationAsset: 'nep141:sol.omft.near',
        hubContract: USDC_NEAR,
        hubDecimals: 6,
        hubSymbol: 'USDC',
        recipient: 'SoLaddr',
        expectedInRaw: '200000000',
        followUpSolDexSwap: {
          outputMint: 'SoLmint1111',
          outputDecimals: 9,
          toSymbol: 'SOL',
          expectedSolRaw: '200000000',
          reserveSol: 0.002,
          slippageBps: 100,
          preSolLamports: '5000000'
        }
      }
    });
  });

  it('external + EVM DEX：收款人取 EVM 地址，原生快照转字符串 wei；非中继路由用目标资产与用户地址', () => {
    const evm = buildPearlCrossChainFollowUp({
      kind: 'external', prlNearContract: PRL, nearUsdcContract: USDC_NEAR, nearUsdcAssetId: USDC_ASSET,
      toToken: { assetId: 'erc20:pons', blockchain: 'BASE', contractAddress: '0xPons' },
      amountOut: '1000000', slippageBps: 100,
      recipient: '0xUser', solAddress: 'SoLaddr', evmAddress: '0xEvm',
      isRelayEvmDex: true, intermediaryAssetId: 'nep141:eth.omft.near', reserve: 0.0003,
      preNativeWei: '123', intermediaryRaw: '777'
    });
    expect(evm.followUpBridgeOut).toEqual({
      originAsset: USDC_ASSET,
      destinationAsset: 'nep141:eth.omft.near',
      hubContract: USDC_NEAR,
      hubDecimals: 6,
      hubSymbol: 'USDC',
      recipient: '0xEvm',
      expectedInRaw: '777',
      followUpEvmDexSwap: {
        chainKey: 'base',
        destToken: '0xPons',
        destDecimals: 18,
        toSymbol: '',
        expectedInRaw: '777',
        reserveNative: 0.0003,
        slippageBps: 100,
        preNativeWei: '123'
      }
    });

    const direct = buildPearlCrossChainFollowUp({
      kind: 'external', prlNearContract: PRL, nearUsdcContract: USDC_NEAR, nearUsdcAssetId: USDC_ASSET,
      toToken: SOL_TOKEN, amountOut: '5', slippageBps: 100, recipient: 'SoLdest', solAddress: 'SoLaddr',
      intermediaryRaw: '5'
    });
    expect(direct.followUpBridgeOut).toEqual({
      originAsset: USDC_ASSET,
      destinationAsset: 'nep141:sol',
      hubContract: USDC_NEAR,
      hubDecimals: 6,
      hubSymbol: 'USDC',
      recipient: 'SoLdest',
      expectedInRaw: '5'
    });
  });
});

describe('121/122 直接复用的订单/后续载荷（recovery.mjs）', () => {
  it('buildSwapOrder 固定 PENDING_DEPOSIT + autoBroadcasted 基底，followUp 平铺', () => {
    const order = buildSwapOrder({
      walletId: 'w1', depositAddress: 'dep', fromSymbol: 'PRL', toSymbol: 'SOL', originTxHash: '0xorigin',
      followUp: { followUpRefSwap: { tokenIn: PRL } }, nowMs: 1700
    });
    expect(order).toEqual({
      walletId: 'w1',
      depositAddress: 'dep',
      memo: null,
      status: 'PENDING_DEPOSIT',
      fromSymbol: 'PRL',
      toSymbol: 'SOL',
      originTxHash: '0xorigin',
      autoBroadcasted: true,
      createdAt: 1700,
      followUpRefSwap: { tokenIn: PRL }
    });
  });

  it('buildDestDexFollowUp：SOL 带 lamports 快照，EVM 带 wei，缺值不落字段', () => {
    const sol = buildDestDexFollowUp({ chain: 'SOL', toToken: { contractAddress: 'Mint', symbol: 'JUP', decimals: 6 }, expectedInRaw: '42', reserve: 0.01, preSolLamports: '0', slippageBps: 100 });
    expect(sol).toEqual({
      followUpSolDexSwap: {
        outputMint: 'Mint', outputDecimals: 6, toSymbol: 'JUP',
        expectedSolRaw: '42', reserveSol: 0.01, slippageBps: 100, preSolLamports: '0'
      }
    });
    const evm = buildDestDexFollowUp({ chain: 'base', toToken: { contractAddress: '0xTok', symbol: 'UNI' }, expectedInRaw: '9', reserve: 0.0003, slippageBps: 100 });
    expect(evm).toEqual({
      followUpEvmDexSwap: {
        chainKey: 'base', destToken: '0xTok', destDecimals: 18, toSymbol: 'UNI',
        expectedInRaw: '9', reserveNative: 0.0003, slippageBps: 100
      }
    });
  });

  it('buildPearlBridgeFollowUp：hub 精度 8、目标 Pearl 资产与收款人', () => {
    expect(buildPearlBridgeFollowUp({
      originAsset: PRL, hubContract: PRL, destinationAsset: 'prl:pearl', recipient: 'pearl-recip',
      expectedInRaw: '150000000', slippageBps: 100, toSymbol: 'PRL'
    })).toEqual({
      followUpBridgeOut: {
        originAsset: PRL, hubContract: PRL, hubDecimals: 8, hubSymbol: 'PRL',
        destinationAsset: 'prl:pearl', recipient: 'pearl-recip',
        expectedInRaw: '150000000', slippageBps: 100, toSymbol: 'PRL'
      }
    });
  });

  it('buildSwapActivityRecord 仍对 121/122 的链路结果做归一（金额缺失给 null）', () => {
    expect(buildSwapActivityRecord({ fromSymbol: 'PRL', toSymbol: 'USDC', chain: 'NEAR', amount: 2, txHash: ' h ', stageLabel: 'Stage 1' }))
      .toEqual({ type: 'swap', symbol: 'PRL', toSymbol: 'USDC', chain: 'near', amount: 2, txHash: 'h', title: 'PRL ➔ USDC (Stage 1)' });
  });
});

describe('中继订单终态映射（PENDING / DONE / FAILED → 状态）', () => {
  it('已知状态字符串 → 内部状态（大小写与空白归一）', () => {
    expect(classifySwapOrderState('PENDING')).toBe('pending');
    expect(classifySwapOrderState(' done ')).toBe('done');
    expect(classifySwapOrderState('FAILED')).toBe('failed');
    expect(classifySwapOrderState('PENDING_DEPOSIT')).toBe('pending');
    expect(classifySwapOrderState('PENDING_ARC_BRIDGE')).toBe('pending');
    expect(classifySwapOrderState('PENDING_BASE_BRIDGE')).toBe('pending');
    expect(classifySwapOrderState('REFUNDED')).toBe('refund');
    expect(classifySwapOrderState('SOMETHING_NEW')).toBe('pending');
  });

  it('终态判定：done / failed / refund 为终态，pending 继续查', () => {
    expect(isSwapOrderTerminal('DONE')).toBe(true);
    expect(isSwapOrderTerminal('FAILED')).toBe(true);
    expect(isSwapOrderTerminal('REFUNDED')).toBe(true);
    expect(isSwapOrderTerminal('PENDING')).toBe(false);
    expect(isSwapOrderTerminal('PROCESSING')).toBe(false);
  });

  it('轮询停止判定：终态停止、在途继续、无充值地址不轮询', () => {
    expect(decideSwapOrderPolling({ depositAddress: 'dep', status: 'DONE' }))
      .toMatchObject({ poll: false, reason: 'terminal', state: 'done', terminal: true });
    expect(decideSwapOrderPolling({ depositAddress: 'dep', status: 'FAILED' }))
      .toMatchObject({ poll: false, reason: 'terminal', state: 'failed', terminal: true });
    expect(decideSwapOrderPolling({ depositAddress: 'dep', status: 'PENDING' }))
      .toMatchObject({ poll: true, reason: 'in_flight', state: 'pending', terminal: false });
    expect(decideSwapOrderPolling({ depositAddress: '', status: 'PENDING' }))
      .toMatchObject({ poll: false, reason: 'no_deposit_address' });
  });
});

describe('中继多段执行：第 2 段失败后第 3 段被阻断', () => {
  it('第 3 段缺 txHash → 记录中止点，不再自动推进', () => {
    const stages = ['origin_deposit', 'sol_dex_swap', 'sol_bridge_out'];
    const journal = createSwapExecJournal({ stages });
    const executed = [];
    const runStage = (index, call) => {
      journal.mark(index, 'active');
      executed.push(stages[index]);
      let result;
      try {
        result = call();
      } catch (err) {
        journal.fail(index, err.message);
        throw err;
      }
      journal.mark(index, 'done', { txHash: result });
      return result;
    };

    expect(runStage(0, () => requireSwapTxHash({ txHash: '0xorigin' }, { t: tEn }))).toBe('0xorigin');
    expect(runStage(1, () => requireSwapTxHash({ txHash: 'sol-sig-1' }, { t: tEn }))).toBe('sol-sig-1');

    const stage3Error = catchError(() => runStage(2, () => requireSwapTxHash({ ok: false }, { t: tEn, stageKey: 'sol_bridge_out' })));
    expect(stage3Error.code).toBe(SWAP_EXEC_CODES.TX_HASH_MISSING);
    expect(stage3Error.stageKey).toBe('sol_bridge_out');
    expect(stage3Error.message).toBe('Transfer failed. Please check balance and network.');

    expect(executed).toEqual(['origin_deposit', 'sol_dex_swap', 'sol_bridge_out']);
    const snapshot = journal.snapshot();
    expect(snapshot.aborted).toMatchObject({ index: 2, key: 'sol_bridge_out' });
    expect(snapshot.stages[0].status).toBe('done');
    expect(snapshot.stages[1].status).toBe('done');
    expect(snapshot.stages[2].status).toBe('error');

    // 中止后再标记任何阶段都被拒绝：不会出现「失败后继续下一步」。
    expect(journal.canRun(2)).toBe(false);
    expect(catchError(() => journal.mark(2, 'done', { txHash: 'late' })).code).toBe('SWAP_STAGE_BLOCKED_AFTER_ABORT');
  });

  it('第 2 段失败后第 3 段从未开始执行（执行序不越过失败段）', () => {
    const journal = createSwapExecJournal({ stages: ['origin_deposit', 'arc_dex_swap', 'arc_relay'] });
    const executed = [];
    journal.mark(0, 'active');
    executed.push('origin_deposit');
    journal.mark(0, 'done', { txHash: '0xa' });

    journal.mark(1, 'active');
    executed.push('arc_dex_swap');
    const err = catchError(() => requireSwapTxHash({ txHash: '  ' }, { t: tZh, stageKey: 'arc_dex_swap' }));
    journal.fail(1, err.message);
    expect(err.message).toBe('转出失败，请检查余额与网络后重试');

    expect(executed).toEqual(['origin_deposit', 'arc_dex_swap']);
    expect(journal.canRun(2)).toBe(false);
    expect(catchError(() => journal.mark(2, 'active')).code).toBe('SWAP_STAGE_BLOCKED_AFTER_ABORT');
  });
});

describe('Domain 出口引用一致性（ESM 模块表面）', () => {
  it('domain/swap/index.mjs 与 SWAP_EXEC_DOMAIN 暴露同一份实现', () => {
    expect(typeof swapIndex.planNep141DepositAmount).toBe('function');
    expect(typeof swapIndex.resolveRelayRecipient).toBe('function');
    expect(typeof swapIndex.planArcDestSwap).toBe('function');
    expect(typeof swapIndex.describeStageUnconfirmedError).toBe('function');
    expect(typeof swapIndex.buildSwapOrder).toBe('function');
    expect(typeof swapIndex.buildPearlCrossChainFollowUp).toBe('function');
    expect(typeof SWAP_EXEC_DOMAIN.classifyPearlOriginFollowUp).toBe('function');
    expect(swapIndex.planNep141DepositAmount).toBe(planNep141DepositAmount);
    expect(SWAP_EXEC_DOMAIN.classifyPearlOriginFollowUp).toBe(classifyPearlOriginFollowUp);
    expect(swapIndex.classifyPearlOriginFollowUp).toBe(classifyPearlOriginFollowUp);
  });
});

describe('PRL 执行阶段 key 与序列（121/122 阶段索引不越界）', () => {
  it('PRL 源链后续路由的阶段顺序：先源链充值，再 PRL 换出/桥出', () => {
    expect(planSwapExecSequence({ quote: { compositeType: 'EXTERNAL_TO_PRL' } }).stages.map((s) => s.key))
      .toEqual(['origin_deposit', 'ref_swap', 'prl_bridge']);
    expect(planSwapExecSequence({ quote: { compositeType: 'PRL_TO_NEAR_DCL' } }).stages.map((s) => s.key))
      .toEqual(['prl_swap_usdc', 'dcl_swap']);
  });
});
