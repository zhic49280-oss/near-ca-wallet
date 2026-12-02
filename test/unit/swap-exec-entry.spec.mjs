// 真实行为测试：120 分片把入口准入 / 可用余额口径 / Gas 判定 / 端口装配全部下沉到 Domain 后的行为。
// 断言点：① 余额不足在本地拦截（0 网络、文案含「余额不足 (当前可用:」）；② 原生币实时余额与钱包缓存取小；
// ③ 阶段中止后拒绝继续下一段；④ 入口四类阻断码与双语文案；⑤ Domain 桥暴露同一实现。
import { describe, expect, it, vi } from 'vitest';
import {
  SWAP_ENTRY_CODES,
  planSwapExecutionEntry,
  describeSwapEntryError,
  resolveSwapEntryAvailability,
  planSwapEntryGas
} from '../../src/domain/swap/exec-guard.mjs';
import { buildSwapExecBasePorts } from '../../src/domain/swap/exec-ports.mjs';
import { planSwapExecSequence, createSwapExecJournal } from '../../src/domain/swap/exec-sequence.mjs';
import { scaleLiveGasUnits } from '../../src/domain/swap/amounts.mjs';
import { validateSufficientChainBalance } from '../../src/domain/amounts/balance-guard.mjs';
import { runSwapExecutionCore } from '../../src/domain/swap/exec-runner-core.mjs';
import { SWAP_EXEC_DOMAIN } from '../../src/domain/swap/exec-bridge.mjs';
import * as swapIndex from '../../src/domain/swap/index.mjs';

const tEn = (zh, en) => en || zh;
const tZh = (zh) => zh;

const NEAR = { symbol: 'NEAR', blockchain: 'near', decimals: 24, contractAddress: 'wrap.near', assetId: 'nep141:wrap.near' };
const USDC = { symbol: 'USDC', blockchain: 'near', decimals: 6, contractAddress: 'usdc.near', assetId: 'nep141:usdc.near' };

function catchError(fn) {
  try { fn(); } catch (err) { return err; }
  throw new Error('expected the call to throw');
}

describe('执行入口准入（四类阻断码，顺序短路）', () => {
  const base = { walletId: 'w1', amountIn: 1, fromToken: NEAR, toToken: USDC, isOriginSupported: true };

  it('多段在途优先于其它判定', () => {
    const entry = planSwapExecutionEntry({
      ...base,
      activeOrder: { walletId: 'w1', status: 'PENDING_DEPOSIT', followUpBridgeOut: { recipient: 'alice.near' } }
    });
    expect(entry).toMatchObject({ blocked: true, code: SWAP_ENTRY_CODES.PENDING_MULTI_STAGE });
    expect(entry.code).toBe('SWAP_ENTRY_PENDING_MULTI_STAGE');
  });

  it('金额为零/非法 → 金额阻断；同币对 → 币对阻断；源链不支持 → 链路阻断', () => {
    expect(planSwapExecutionEntry({ ...base, amountIn: 0 })).toMatchObject({ blocked: true, code: 'SWAP_ENTRY_AMOUNT_EMPTY' });
    expect(planSwapExecutionEntry({ ...base, amountIn: 'abc' })).toMatchObject({ blocked: true, code: 'SWAP_ENTRY_AMOUNT_EMPTY' });
    expect(planSwapExecutionEntry({ ...base, toToken: NEAR })).toMatchObject({ blocked: true, code: 'SWAP_ENTRY_PAIR_INVALID' });
    expect(planSwapExecutionEntry({ ...base, toToken: null })).toMatchObject({ blocked: true, code: 'SWAP_ENTRY_PAIR_INVALID' });
    const unsupported = planSwapExecutionEntry({ ...base, isOriginSupported: false });
    expect(unsupported).toMatchObject({ blocked: true, code: 'SWAP_ENTRY_ORIGIN_UNSUPPORTED', params: { chain: 'NEAR' } });
  });

  it('全部通过时不阻断；文案中英跟随注入 t', () => {
    expect(planSwapExecutionEntry(base)).toEqual({ blocked: false, code: '', params: {} });
    expect(describeSwapEntryError({ code: 'SWAP_ENTRY_AMOUNT_EMPTY' }, tZh)).toBe('请输入兑换数量');
    expect(describeSwapEntryError({ code: 'SWAP_ENTRY_AMOUNT_EMPTY' }, tEn)).toBe('Enter swap amount');
    expect(describeSwapEntryError({ code: 'SWAP_ENTRY_ORIGIN_UNSUPPORTED', params: { chain: 'SOL' } }, tEn))
      .toBe('Swaps from SOL are not supported yet');
    expect(describeSwapEntryError({ code: 'SWAP_ENTRY_PENDING_MULTI_STAGE' }, tEn)).toContain('multi-step swap is in progress');
    expect(describeSwapEntryError({ code: '' }, tEn)).toBe('');
  });
});

describe('可用余额口径：实时链上余额与缓存取小', () => {
  it('实时余额小于缓存 → 采用实时；大于缓存 → 保留缓存（不放大）', () => {
    const fromBase = (raw, dec) => String(Number(raw) / 10 ** dec);
    const smaller = resolveSwapEntryAvailability({
      avail: 1, isNative: true, liveGas: { liveBalanceBaseUnits: '500000000000000000' },
      token: { blockchain: 'base', decimals: 18 }, fromBaseUnits: fromBase, scaleLiveGasUnits
    });
    expect(smaller).toMatchObject({ available: 0.5, liveApplied: true });

    const larger = resolveSwapEntryAvailability({
      avail: 1, isNative: true, liveGas: { liveBalanceBaseUnits: '3000000000000000000' },
      token: { blockchain: 'base', decimals: 18 }, fromBaseUnits: fromBase, scaleLiveGasUnits
    });
    expect(larger).toMatchObject({ available: 1, liveApplied: false });
  });

  it('无实时余额 / 非原生币 / 余额未知 → 回落缓存值（未知按 0），绝不伪造', () => {
    expect(resolveSwapEntryAvailability({ avail: 2, isNative: true })).toMatchObject({ available: 2, liveApplied: false });
    expect(resolveSwapEntryAvailability({ avail: 2, isNative: false, liveGas: { liveBalanceBaseUnits: '1' } })).toMatchObject({ available: 2 });
    expect(resolveSwapEntryAvailability({ avail: null })).toMatchObject({ available: 0 });
  });
});

describe('入口 Gas 判定（推迟过期检查 / 主链 Gas 预留）', () => {
  it('Max 扫单或同键实时缓存 → 推迟过期检查；其它缓存键 → 不推迟', () => {
    expect(planSwapEntryGas({ isNative: true, isMaxSweep: true }).deferExpiredLiveGasCheck).toBe(true);
    expect(planSwapEntryGas({
      isNative: true,
      liveGas: { key: 'w:near:dex_swap', data: { gasReserve: 0.01 } },
      expectedLiveGasKey: 'w:near:dex_swap'
    }).deferExpiredLiveGasCheck).toBe(true);
    expect(planSwapEntryGas({
      isNative: true,
      liveGas: { key: 'w:near:transfer', data: { gasReserve: 0.01 } },
      expectedLiveGasKey: 'w:near:dex_swap'
    }).deferExpiredLiveGasCheck).toBe(false);
    expect(planSwapEntryGas({ isNative: false, isMaxSweep: true }).deferExpiredLiveGasCheck).toBe(false);
  });

  it('非原生币取链默认 Gas 预留（注入优先级高于缓冲区表）；原生币为 0', () => {
    expect(planSwapEntryGas({ isNative: false, chain: 'base', getNativeGasReserve: () => 0.004, defaultGasBuffers: { base: 0.001 } }).minNativeGas).toBe(0.004);
    expect(planSwapEntryGas({ isNative: false, chain: 'sol', defaultGasBuffers: { sol: 0.000005 } }).minNativeGas).toBe(0.000005);
    expect(planSwapEntryGas({ isNative: true, chain: 'near' }).minNativeGas).toBe(0);
  });
});

describe('余额不足在执行前本地拦截（0 网络 + 文案）', () => {
  it('runSwapExecutionCore 用真实 balance-guard 拦截：无报价请求、无可执行阶段', async () => {
    const calls = [];
    const fetchLiveQuote = vi.fn(async () => { throw new Error('network must not be touched'); });
    const input = {
      wallet: { id: 'w_entry_1', nearNamedAccount: 'alice.near' },
      fromToken: NEAR, toToken: USDC,
      amt: 2, amtStr: '2', avail: 1, effectiveAvail: 1,
      isNative: true, gasBuf: 0.002, originGasOverride: null,
      deferExpiredLiveGasCheck: false, minNativeGas: 0, nativeGasBal: 10, baseEthBal: 0,
      slippageBps: 100, gasReserveMode: 'auto', recipientInput: '',
      defaultToRecipient: 'alice.near', defaultFromRecipient: 'alice.near',
      isThirdParty: false, sameChainDex: true, originIsPrl: false, destIsPrl: false,
      constants: {}
    };
    const ports = {
      t: tZh,
      now: () => 1_000,
      getQuoteData: () => ({ quotedAt: 1_000, amountOut: '1' }),
      toUserFriendlyError: (err, _zh, en) => (err && err.message) || en,
      setSwapError: (msg) => calls.push(['error', msg]),
      showToast: (msg) => calls.push(['toast', msg]),
      validateSufficientChainBalance: (args) => validateSufficientChainBalance(args, {
        translate: (zh) => zh,
        lang: 'zh',
        gasReserve: () => 0.002
      }),
      validateNearGasRequirement: () => { throw new Error('gas check must not run after balance failure'); },
      fetchLiveQuote,
      setExecuting: () => calls.push(['executing'])
    };
    const res = await runSwapExecutionCore({ input, ports });
    expect(res).toEqual({ executed: false, reason: 'preflight_failed' });
    expect(fetchLiveQuote).toHaveBeenCalledTimes(0);
    expect(calls.some(([kind]) => kind === 'executing')).toBe(false);
    const errorText = calls.find(([kind]) => kind === 'error')[1];
    const toastText = calls.find(([kind]) => kind === 'toast')[1];
    expect(errorText).toContain('余额不足 (当前可用:');
    expect(errorText).toContain('NEAR');
    expect(toastText).toBe(errorText);
  });
});

describe('阶段中止后不得继续下一段', () => {
  it('第 2 段失败后，第 3 段被 SWAP_STAGE_BLOCKED_AFTER_ABORT 拒绝且不触发链上调用', () => {
    const plan = planSwapExecSequence({
      quote: { compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_IN' }, { type: 'NEAR_SWAP' }, { type: 'BRIDGE_OUT' }] }
    });
    const journal = createSwapExecJournal({ stages: plan.stages.map((s) => s.key), minStages: 1 });
    const stageRunner = vi.fn((index) => {
      journal.mark(index, 'active');
      return plan.stages[index].key;
    });

    expect(stageRunner(0)).toBe('bridge_in');
    journal.mark(0, 'done');
    journal.fail(1, 'stage2 boom');
    const blocked = catchError(() => stageRunner(2));
    expect(blocked.code).toBe('SWAP_STAGE_BLOCKED_AFTER_ABORT');
    expect(stageRunner).toHaveBeenCalledTimes(2);
    expect(journal.snapshot().aborted).toMatchObject({ key: 'near_swap' });
  });
});

describe('端口装配与 Domain 桥接线', () => {
  it('buildSwapExecBasePorts 绑定钱包/状态/链客户端，且不暴露私钥', () => {
    const wallet = { id: 'w1', nearNamedAccount: 'alice.near', nearAddress: '1'.repeat(64) };
    const st = { swap: { quoteData: null, _executing: false, activeOrder: null }, getActiveWallet: () => wallet, saveActiveSwapOrder: () => {} };
    const contracts = { EVM_CHAINS: { base: { chainId: 8453 } }, getNativeGasReserve: () => 0.002, validateSufficientChainBalance: (a) => a };
    const intents = { toBaseUnits: (v, d) => String(Number(v) * 10 ** d), fromBaseUnits: (r, d) => String(Number(r) / 10 ** d), DEFAULT_REFERRAL_ACCOUNT: 'ref.near' };
    const ports = buildSwapExecBasePorts({ wallet, st, contracts, intents, fromToken: NEAR, toToken: USDC, isThirdParty: false, fx: { t: tEn } });
    expect(ports.getEvmChainId('base')).toBe(8453);
    expect(ports.getEvmChainId('unknown')).toBe(8453);
    expect(ports.setExecuting(true)).toBeUndefined();
    expect(st.swap._executing).toBe(true);
    expect(portKeysWithSecret(ports)).toEqual([]);
    expect(typeof ports.broadcastOriginDepositTx).toBe('function');
  });

  it('SWAP_EXEC_DOMAIN 与 domain/swap/index.mjs 暴露同一批函数引用', () => {
    expect(SWAP_EXEC_DOMAIN).toBeTruthy();
    expect(SWAP_EXEC_DOMAIN.planSwapExecutionEntry).toBe(planSwapExecutionEntry);
    expect(SWAP_EXEC_DOMAIN.buildSwapExecBasePorts).toBe(buildSwapExecBasePorts);
    expect(swapIndex.planSwapExecutionEntry).toBe(planSwapExecutionEntry);
    expect(swapIndex.buildSwapExecBasePorts).toBe(buildSwapExecBasePorts);
  });
});

function portKeysWithSecret(ports) {
  return Object.keys(ports).filter((key) => /private|mnemonic|seed/i.test(key));
}
