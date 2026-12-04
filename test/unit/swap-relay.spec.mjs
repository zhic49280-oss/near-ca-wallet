// 真实行为测试：src/domain/swap/relay.ts（阶段判定 / 候选选择 / 金额与手续费对账 /
// 状态机与超时恢复 / 幂等去重 / NEP-413 发布决策）+ 跨链中继接线。
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as realInfra from '../../src/infra/index.ts';
import { createIntentsApi } from '../../src/domain/swap/intents-api.ts';
import * as relay from '../../src/domain/swap/relay.ts';
import {
  RELAY_STAGE,
  RELAY_STATE,
  classifyRelayStages,
  isSelfOnlyRelayRoute,
  isNearGasRelayRoute,
  analyzeRelayQuoteContext,
  selectRelayQuote,
  reconcileRelayAmounts,
  createRelayOrder,
  advanceRelayState,
  canAdvanceRelayState,
  evaluateRelayStageTimeout,
  planRelayStageRecovery,
  createRelayDeduper,
  buildRelayIdempotencyKey,
  decideRelayOrderPoll,
  planIntentPublish,
  publishIntentWithFallback,
  buildNep413SignedData,
  buildIntentMessage,
  nextRelayCooldownUntil
} from '../../src/domain/swap/relay.ts';

vi.mock('../../src/domain/swap/relay.ts', { spy: true });
const SOL_NATIVE = 'So11111111111111111111111111111111111111112';
const EVM_SENTINEL = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const RESOLVE = (token) => (token && token.assetId) || '';

describe('阶段判定（表驱动）', () => {
  const cases = [
    ['quote.stages 优先', { stages: [{ type: 'ORIGIN_DEX' }, { type: 'BRIDGE_OUT' }], compositeType: 'PRL_TO_EXTERNAL' }, ['ORIGIN_DEX', 'BRIDGE_OUT']],
    ['PRL 桥入 + NEAR 换', { compositeType: 'PRL_TO_NEAR_REF' }, ['BRIDGE_IN', 'NEAR_SWAP']],
    ['PRL 桥入 + NEAR 换 + 桥出', { compositeType: 'PRL_TO_EXTERNAL' }, ['BRIDGE_IN', 'NEAR_SWAP', 'BRIDGE_OUT']],
    ['跨链到 SOL DEX', { compositeType: 'CROSS_CHAIN_TO_SOL_DEX' }, ['BRIDGE_IN', 'DEST_DEX']],
    ['跨链到 EVM DEX', { compositeType: 'CROSS_CHAIN_TO_EVM_DEX' }, ['BRIDGE_IN', 'DEST_DEX']],
    ['SOL DEX 出跨链', { compositeType: 'SOL_DEX_TO_CROSS_CHAIN' }, ['ORIGIN_DEX', 'BRIDGE_OUT']],
    ['Arc 两段', { compositeType: 'CROSS_CHAIN_TO_ARC_MAINNET' }, ['BRIDGE_IN', 'BRIDGE_OUT']],
    ['未知类型', { compositeType: 'WHATEVER' }, []],
    ['空对象', null, []]
  ];
  it.each(cases)('%s', (_name, quote, expected) => {
    expect(classifyRelayStages(quote)).toEqual(expected);
  });

  it('未知 stage.type 被忽略，不混进阶段序列', () => {
    expect(classifyRelayStages({ stages: [{ type: 'BRIDGE_IN' }, { type: 'WEIRD' }] })).toEqual(['BRIDGE_IN']);
  });
});

describe('自成交 / NEAR Gas 路由判定', () => {
  const selfOnly = ['PRL_TO_NEAR_REF', 'PRL_TO_NEAR_DCL', 'NEAR_TO_PRL_REF', 'CROSS_CHAIN_TO_SOL_DEX', 'CROSS_CHAIN_TO_EVM_DEX'];
  it.each(selfOnly)('%s 只交付到自己钱包', (type) => {
    expect(isSelfOnlyRelayRoute({ compositeType: type })).toBe(true);
  });

  it('Smart Hub 末段是 NEAR_SWAP/DEST_DEX 也算自成交，末段 BRIDGE_OUT 不算', () => {
    expect(isSelfOnlyRelayRoute({ compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_IN' }, { type: 'NEAR_SWAP' }] })).toBe(true);
    expect(isSelfOnlyRelayRoute({ compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_IN' }, { type: 'DEST_DEX' }] })).toBe(true);
    expect(isSelfOnlyRelayRoute({ compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_IN' }, { type: 'BRIDGE_OUT' }] })).toBe(false);
    expect(isSelfOnlyRelayRoute({})).toBe(false);
  });

  it('NEAR Gas 路由：含 NEAR_SWAP/BRIDGE_OUT 阶段，Confidential 除外', () => {
    expect(isNearGasRelayRoute({ compositeType: 'PRL_TO_EXTERNAL' })).toBe(true);
    expect(isNearGasRelayRoute({ compositeType: 'NEARCOM_CONFIDENTIAL_SWAP' })).toBe(false);
    expect(isNearGasRelayRoute({ compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'BRIDGE_OUT' }] })).toBe(true);
    expect(isNearGasRelayRoute({ compositeType: 'SMART_HUB_ROUTE', stages: [{ type: 'DEST_DEX' }] })).toBe(false);
  });
});

describe('报价上下文分析', () => {
  const base = { resolveAssetId: RESOLVE, isPrlAssetId: (id) => /prl/i.test(String(id)), solNativeMint: SOL_NATIVE };

  it('直连对：两条链都在 1Click 目录内 → fastDirectPair，有凭据时 near.com 也参与竞速', () => {
    const ctx = analyzeRelayQuoteContext({
      ...base,
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near' },
      toToken: { blockchain: 'sol', assetId: 'nep141:usdc.test' },
      hasConfidentialCreds: true
    });
    expect(ctx.fastDirectPair).toBe(true);
    // 1Click 对 wrap.near 没有任何跨链报价；普通跨链也必须让 near.com 参与，
    // 否则 1Click 失败后只能掉到「NEAR 内换 + 桥」的两段路由。
    expect(ctx.tryConfidential).toBe(true);
  });

  it('无凭据时 near.com 不参与（不伪造报价）', () => {
    const ctx = analyzeRelayQuoteContext({
      ...base,
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near' },
      toToken: { blockchain: 'sol', assetId: 'nep141:usdc.test' }
    });
    expect(ctx.tryConfidential).toBe(false);
  });

  it('SOL DEX-only 目标不是直连对，且不可走 Confidential', () => {
    const ctx = analyzeRelayQuoteContext({
      ...base,
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near' },
      toToken: { blockchain: 'sol', assetId: 'sol:mint1', contractAddress: 'mint1' },
      hasConfidentialCreds: true,
      requireThirdPartyRecipient: true
    });
    expect(ctx.fastDirectPair).toBe(false);
    expect(ctx.isDexOnlySol).toBe(true);
    expect(ctx.tryConfidential).toBe(false);
  });

  it('NEAR Gas 偏低 + 有凭据 → 尝试 Confidential', () => {
    const ctx = analyzeRelayQuoteContext({
      ...base,
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near' },
      toToken: { blockchain: 'nep141', assetId: 'nep141:usdc.test' },
      hasConfidentialCreds: true,
      availNearBalance: 0.001
    });
    expect(ctx.lowNearGas).toBe(true);
    expect(ctx.tryConfidential).toBe(true);
  });

  it('缺代币参数返回 null', () => {
    expect(analyzeRelayQuoteContext({ fromToken: null, toToken: null })).toBeNull();
  });
});

describe('候选选择（表驱动）', () => {
  const smart = (amountOut, stages = [{ type: 'BRIDGE_IN' }, { type: 'NEAR_SWAP' }]) => ({ ok: true, amountOut, stages, compositeType: 'SMART_HUB_ROUTE' });
  const legacy = (amountOut, extra = {}) => ({ ok: true, amountOut, ...extra });
  const conf = (amountOut) => ({ ok: true, amountOut, compositeType: 'NEARCOM_CONFIDENTIAL_SWAP' });

  it('少一跳优先：smart 3 跳 vs legacy 1 跳，输出差 0.1% → 选 legacy', () => {
    const r = selectRelayQuote({
      smart: smart('1000', [{ type: 'BRIDGE_IN' }, { type: 'NEAR_SWAP' }, { type: 'BRIDGE_OUT' }]),
      legacy: legacy('999'),
      conf: { ok: false, error: 'skipped' }
    });
    expect(r.picked).toBe('legacy');
    expect(r.quote.amountOut).toBe('999');
  });

  it('输出差超过 0.3% → 选输出更高者（即使多一跳）', () => {
    const r = selectRelayQuote({
      smart: smart('1010', [{ type: 'BRIDGE_IN' }, { type: 'NEAR_SWAP' }, { type: 'BRIDGE_OUT' }]),
      legacy: legacy('1000'),
      conf: { ok: false, error: 'skipped' }
    });
    expect(r.picked).toBe('smart');
  });

  it('PRL 关联且 legacy 是组合路由 → 优先 Smart Hub', () => {
    const r = selectRelayQuote({
      smart: smart('900'),
      legacy: legacy('1000', { compositeType: 'PRL_TO_EXTERNAL' }),
      conf: { ok: false, error: 'skipped' },
      prlInvolved: true
    });
    expect(r.picked).toBe('smart');
  });

  it('第三方收款时排除自成交路由（回落 Confidential）', () => {
    const r = selectRelayQuote({
      smart: smart('1000', [{ type: 'BRIDGE_IN' }, { type: 'DEST_DEX' }]),
      legacy: legacy('1000', { compositeType: 'CROSS_CHAIN_TO_SOL_DEX' }),
      conf: conf('990'),
      requireThirdPartyRecipient: true
    });
    expect(r.picked).toBe('confidential');
  });

  it('NEAR Gas 偏低且最佳路由吃 NEAR Gas → 直接选 Confidential', () => {
    const r = selectRelayQuote({
      smart: smart('1000', [{ type: 'BRIDGE_IN' }, { type: 'NEAR_SWAP' }, { type: 'BRIDGE_OUT' }]),
      legacy: legacy('1000', { compositeType: 'PRL_TO_EXTERNAL' }),
      conf: conf('100'),
      lowNearGas: true
    });
    expect(r.picked).toBe('confidential');
    expect(r.reason).toBe('low_near_gas');
  });

  it('Confidential 更高或持平（0.3% 内）选 Confidential，差超过 0.3% 保留最佳路由', () => {
    const one = [{ type: 'BRIDGE_IN' }];
    const tie = selectRelayQuote({ smart: smart('1000', one), legacy: legacy('999'), conf: conf('999') });
    expect(tie.picked).toBe('confidential');
    const higher = selectRelayQuote({ smart: smart('1000', one), legacy: legacy('999'), conf: conf('1010') });
    expect(higher.picked).toBe('confidential');
    const lower = selectRelayQuote({ smart: smart('1000', one), legacy: legacy('999'), conf: conf('990') });
    expect(lower.picked).toBe('smart');
  });

  it('全失败 → 优先返回 smart 的错误（same-chain 例外回落 legacy）', () => {
    const smartErr = selectRelayQuote({ smart: { ok: false, error: 'boom' }, legacy: { ok: false, error: 'legacy boom' }, conf: null });
    expect(smartErr.quote.error).toBe('boom');
    const sameChain = selectRelayQuote({ smart: { ok: false, error: 'same-chain' }, legacy: { ok: false, error: 'legacy boom' }, conf: null });
    expect(sameChain.quote.error).toBe('legacy boom');
  });

  it('额度为 0 或非数字的候选不参与比较（不当作 0 成交）', () => {
    const r = selectRelayQuote({ smart: smart('0'), legacy: { ok: true, amountOut: '' }, conf: null });
    expect(r.quote).toBeNull();
    expect(r.picked).toBeNull();
    expect(r.reason).toBe('no_positive_quote');
  });
});

describe('阶段金额与手续费对账', () => {
  it('相邻阶段连续 + 末段等于声明 amountOut → ok', () => {
    const r = reconcileRelayAmounts({
      serviceFeeBps: 25,
      amountOut: '80',
      stages: [
        { type: 'BRIDGE_IN', expectedIn: '100', expectedOut: '90' },
        { type: 'NEAR_SWAP', expectedIn: '90', expectedOut: '80' }
      ]
    });
    expect(r.ok).toBe(true);
    expect(r.stageCount).toBe(2);
    expect(r.serviceFeeBps).toBe(25);
  });

  it('阶段断链 → RELAY_STAGE_AMOUNT_MISMATCH', () => {
    const r = reconcileRelayAmounts({
      serviceFeeBps: 25,
      stages: [
        { type: 'BRIDGE_IN', expectedIn: '100', expectedOut: '90' },
        { type: 'NEAR_SWAP', expectedIn: '89', expectedOut: '80' }
      ]
    });
    expect(r.ok).toBe(false);
    expect(r.mismatches[0]).toMatchObject({ code: 'RELAY_STAGE_AMOUNT_MISMATCH', index: 1, expectedIn: '89', previousOut: '90' });
  });

  it('声明 amountOut 与末段不一致 → RELAY_AMOUNT_OUT_MISMATCH', () => {
    const r = reconcileRelayAmounts({
      serviceFeeBps: 25,
      amountOut: '81',
      stages: [{ type: 'BRIDGE_IN', expectedIn: '100', expectedOut: '80' }]
    });
    expect(r.mismatches.some((m) => m.code === 'RELAY_AMOUNT_OUT_MISMATCH')).toBe(true);
  });

  it('费率越界 → RELAY_FEE_OUT_OF_RANGE；缺失费率按无法对账处理（不写 0）', () => {
    expect(reconcileRelayAmounts({ serviceFeeBps: 1500, stages: [] }).mismatches[0].code).toBe('RELAY_FEE_OUT_OF_RANGE');
    const missing = reconcileRelayAmounts({ stages: [] });
    expect(missing.serviceFeeBps).toBeNull();
    expect(missing.mismatches[0].code).toBe('RELAY_FEE_OUT_OF_RANGE');
  });

  it('阶段金额缺失时跳过比较（不把缺失当 0）', () => {
    const r = reconcileRelayAmounts({
      serviceFeeBps: 0,
      stages: [{ type: 'BRIDGE_IN', expectedOut: '90' }, { type: 'NEAR_SWAP', expectedOut: '80' }]
    });
    expect(r.ok).toBe(true);
  });
});

describe('中继状态机', () => {
  const quote = { compositeType: 'PRL_TO_EXTERNAL', amountOut: '80' };

  it('合法路径 PENDING→QUOTED→SIGNING→BROADCAST→CONFIRMED，阶段索引随之推进', () => {
    let order = createRelayOrder({ id: 'o1', quote });
    expect(order.state).toBe(RELAY_STATE.PENDING);
    expect(order.stages).toEqual(['BRIDGE_IN', 'NEAR_SWAP', 'BRIDGE_OUT']);
    for (const next of [RELAY_STATE.QUOTED, RELAY_STATE.SIGNING, RELAY_STATE.BROADCAST]) {
      order = advanceRelayState(order, next).order;
    }
    expect(order.stageIndex).toBe(0);
    const done = advanceRelayState(order, RELAY_STATE.CONFIRMED, { txHash: '0xabc' });
    expect(done.order.state).toBe(RELAY_STATE.CONFIRMED);
    expect(done.order.stageIndex).toBe(1);
    expect(done.order.txHashes).toEqual(['0xabc']);
  });

  it('同态重入是幂等的（不重复记交易哈希）', () => {
    const order = advanceRelayState(createRelayOrder({ quote }), RELAY_STATE.QUOTED).order;
    const again = advanceRelayState(order, RELAY_STATE.QUOTED, { txHash: '0xabc' });
    expect(again.idempotent).toBe(true);
    expect(again.order.txHashes).toEqual([]);
  });

  it('非法迁移抛 RELAY_ILLEGAL_TRANSITION（含 code）', () => {
    const order = createRelayOrder({ quote });
    expect(canAdvanceRelayState('PENDING', 'CONFIRMED')).toBe(false);
    try {
      advanceRelayState(order, RELAY_STATE.CONFIRMED);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('RELAY_ILLEGAL_TRANSITION');
      expect(String(err.message)).toContain('PENDING -> CONFIRMED');
    }
    expect(() => advanceRelayState(order, 'WHATEVER')).toThrow(/RELAY_UNKNOWN_STATE/);
  });

  it('失败后可退款，已确认不可再失败', () => {
    const failed = advanceRelayState(createRelayOrder({ quote }), RELAY_STATE.FAILED).order;
    expect(advanceRelayState(failed, RELAY_STATE.REFUNDED).order.state).toBe(RELAY_STATE.REFUNDED);
    const confirmed = { ...failed, state: RELAY_STATE.CONFIRMED };
    expect(() => advanceRelayState(confirmed, RELAY_STATE.FAILED)).toThrow(/RELAY_ILLEGAL_TRANSITION/);
  });

  it('未知阶段类型拒绝建单', () => {
    expect(() => createRelayOrder({ id: 'x', stages: ['WEIRD'] })).toThrow(/RELAY_UNKNOWN_STAGE/);
  });
});

describe('阶段超时与失败恢复', () => {
  it('未到超时等待；到超时首次重试；超过 2× 判失败', () => {
    expect(evaluateRelayStageTimeout({ stage: RELAY_STAGE.BRIDGE_IN, startedAt: 0, now: 1_000 })).toMatchObject({ action: 'wait' });
    expect(evaluateRelayStageTimeout({ stage: RELAY_STAGE.BRIDGE_IN, startedAt: 0, now: 90_000 })).toMatchObject({ action: 'retry', code: 'RELAY_STAGE_TIMEOUT_RETRY' });
    expect(evaluateRelayStageTimeout({ stage: RELAY_STAGE.BRIDGE_IN, startedAt: 0, now: 90_000, retries: 1 })).toMatchObject({ action: 'fail', code: 'RELAY_STAGE_TIMEOUT' });
    expect(evaluateRelayStageTimeout({ stage: RELAY_STAGE.BRIDGE_IN, startedAt: 0, now: 200_000 })).toMatchObject({ action: 'fail' });
  });

  it('恢复判定表：余额未变一律中止；限流先重试；未知错误失败', () => {
    expect(planRelayStageRecovery({ code: 'SWAP_STAGE_BALANCE_UNCHANGED' })).toMatchObject({ action: 'abort', reason: 'balance_or_amount_mismatch' });
    expect(planRelayStageRecovery({ code: 'RELAY_STAGE_AMOUNT_MISMATCH' })).toMatchObject({ action: 'abort' });
    expect(planRelayStageRecovery({ code: 'HTTP_429' })).toMatchObject({ action: 'retry', delayMs: 2000 });
    expect(planRelayStageRecovery({ code: 'HTTP_429', retries: 1 })).toMatchObject({ action: 'fail' });
    expect(planRelayStageRecovery({ code: 'RELAY_STAGE_TIMEOUT' })).toMatchObject({ action: 'fail' });
    expect(planRelayStageRecovery({ code: '' })).toMatchObject({ action: 'fail', reason: 'unknown_error' });
  });
});

describe('幂等去重', () => {
  it('同键窗口内只处理一次，过期后可再处理', () => {
    let nowMs = 1_000;
    const deduper = createRelayDeduper({ ttlMs: 10_000, now: () => nowMs });
    const key = buildRelayIdempotencyKey({ depositAddress: 'DEP-1', txHash: '0xAB', stage: 'deposit_submit' });
    expect(key).toBe('dep-1|0xab|DEPOSIT_SUBMIT');
    expect(deduper.shouldProcess(key)).toBe(true);
    deduper.remember(key);
    expect(deduper.shouldProcess(key)).toBe(false);
    nowMs += 10_000;
    expect(deduper.shouldProcess(key)).toBe(true);
  });

  it('空地址与空哈希不产生去重键（拒绝无意义提交）', () => {
    expect(buildRelayIdempotencyKey({ depositAddress: '', txHash: '' })).toBe('');
  });
});

describe('订单轮询判定', () => {
  it('终态停止；超窗停止并交回用户；进行中按 interval 继续', () => {
    expect(decideRelayOrderPoll({ status: 'completed' })).toMatchObject({ terminal: true, shouldPoll: false });
    expect(decideRelayOrderPoll({ status: 'PENDING', elapsedMs: 180_000 })).toMatchObject({ shouldPoll: false, reason: 'timeout' });
    expect(decideRelayOrderPoll({ status: 'pending', elapsedMs: 10 })).toMatchObject({ status: 'PENDING', shouldPoll: true, nextDelayMs: 3_000 });
  });
});

describe('NEP-413 发布决策与编排', () => {
  it('显式链上执行需要私钥；冷却期内有私钥才回落链上', () => {
    expect(planIntentPublish({ executionMode: 'onchain', hasPrivateKey: false })).toMatchObject({ mode: 'onchain', allowed: false });
    expect(planIntentPublish({ executionMode: 'onchain', hasPrivateKey: true })).toMatchObject({ allowed: true });
    expect(planIntentPublish({ cooldownUntil: 5_000, now: 1_000, hasPrivateKey: false })).toMatchObject({ mode: 'reject', reason: 'solver_relay_cooldown' });
    expect(planIntentPublish({ cooldownUntil: 5_000, now: 1_000, hasPrivateKey: true, fallbackOnChain: true }))
      .toMatchObject({ mode: 'onchain', reason: 'cooldown_fallback' });
    expect(planIntentPublish({ now: 1_000 })).toMatchObject({ mode: 'relay', allowed: true });
  });

  it('403 更新冷却（10 分钟），nextRelayCooldownUntil 已知答案', () => {
    expect(nextRelayCooldownUntil({ status: 403, now: 1_000 })).toBe(1_000 + 10 * 60 * 1000);
    expect(nextRelayCooldownUntil({ status: 200, now: 1_000 })).toBe(0);
  });

  it('发布成功返回 relay 结果；403 且无私钥 → ok:false（不假成功）', async () => {
    const publishIntent = vi.fn(async () => ({ ok: true, status: 200, data: { result: { accepted: true } } }));
    const ok = await publishIntentWithFallback({ signedData: {}, ports: { publishIntent } });
    expect(ok).toMatchObject({ ok: true, mode: 'relay', reason: 'published' });
    expect(ok.relayResult).toEqual({ accepted: true });

    const blocked = vi.fn(async () => ({ ok: false, status: 403, data: { error: { message: 'forbidden' } } }));
    const rejected = await publishIntentWithFallback({ signedData: {}, now: () => 2_000, ports: { publishIntent: blocked } });
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toBe('forbidden');
    expect(rejected.cooldownUntil).toBe(2_000 + 10 * 60 * 1000);
  });

  it('发布失败但有私钥 + 允许回落 → 走链上并标记 error_fallback', async () => {
    const executeOnChain = vi.fn(async () => ({ status: 'ONCHAIN_EXECUTED', txHash: 'h1' }));
    const outcome = await publishIntentWithFallback({
      signedData: {},
      hasPrivateKey: true,
      fallbackOnChain: true,
      ports: { publishIntent: async () => ({ ok: false, status: 500, data: null }), executeOnChain }
    });
    expect(executeOnChain).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ ok: true, mode: 'onchain', reason: 'error_fallback' });
    expect(outcome.relayResult.txHash).toBe('h1');
  });

  it('网络异常 + 无回落 → 原样抛出（不吞错）', async () => {
    await expect(publishIntentWithFallback({
      signedData: {},
      ports: { publishIntent: async () => { throw new Error('network down'); } }
    })).rejects.toThrow('network down');
  });

  it('签名归一：补 ed25519: 前缀、bytes nonce 走注入的 base64', () => {
    const data = buildNep413SignedData({
      message: 'm',
      signed: { signature: 'abc', nonce: new Uint8Array([1, 2, 3]) },
      publicKey: 'ed25519:pk',
      recipient: 'intents.near',
      toBase64: (bytes) => Buffer.from(bytes).toString('base64')
    });
    expect(data.signature).toBe('ed25519:abc');
    expect(data.payload).toEqual({ message: 'm', nonce: 'AQID', recipient: 'intents.near' });
    expect(data.standard).toBe('nep413');
    expect(data.public_key).toBe('ed25519:pk');
    const prefixed = buildNep413SignedData({ message: 'm', signed: { signature: 'ed25519:zzz', nonceBase64: 'NQ==' }, publicKey: 'pk', recipient: 'r' });
    expect(prefixed.signature).toBe('ed25519:zzz');
    expect(prefixed.payload.nonce).toBe('NQ==');
  });

  it('消息体字段顺序固定（signer_id → deadline → intents）', () => {
    const message = buildIntentMessage({
      nearAccountId: 'alice.near',
      intentActions: [{ intent: 'transfer' }],
      deadlineIso: '2030-01-01T00:00:00.000Z'
    });
    expect(message).toBe('{"signer_id":"alice.near","deadline":"2030-01-01T00:00:00.000Z","intents":[{"intent":"transfer"}]}');
  });
});

describe('跨链中继接线：必须调用 Domain 决策', () => {
  const origFetch = globalThis.fetch;

  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = origFetch;
  });

  function loadIntents(fetchImpl) {
    globalThis.fetch = fetchImpl;
    return createIntentsApi({
      root: {},
      getInfra: () => realInfra
    });
  }

  const jsonResponse = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

  it('selectRelayQuote 的决定被直接返回；分析收到真实代币参数', async () => {
    const analyzeSpy = vi.spyOn(relay, 'analyzeRelayQuoteContext').mockImplementation(() => ({
      fastDirectPair: false,
      tryConfidential: false,
      prlInvolved: false,
      lowNearGas: false
    }));
    const selectSpy = vi.spyOn(relay, 'selectRelayQuote').mockImplementation(() => ({
      quote: { ok: true, amountOut: '777', compositeType: 'SMART_HUB_ROUTE' },
      picked: 'smart',
      reason: 'best'
    }));
    const intents = loadIntents(async () => jsonResponse({}, 404));
    const fromToken = { blockchain: 'sol', assetId: 'nep141:origin.test', contractAddress: null };
    const toToken = { blockchain: 'eth', assetId: 'nep141:dest.test', contractAddress: null };
    const res = await intents.quoteCrossChainWithDexRelay({
      fromToken,
      toToken,
      amountRaw: '1000',
      slippageBps: 100,
      recipient: '0xabc'
    });
    expect(analyzeSpy).toHaveBeenCalledTimes(1);
    expect(analyzeSpy.mock.calls[0][0]).toMatchObject({ fromToken, toToken, requireThirdPartyRecipient: false });
    expect(selectSpy).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ ok: true, amountOut: '777', compositeType: 'SMART_HUB_ROUTE' });
  });

  it('订单状态轮询判定来自 Domain（终态不再轮询）', async () => {
    const intents = loadIntents(async (url) => {
      if (String(url).includes('/status')) return jsonResponse({ status: 'SUCCESS' });
      return jsonResponse({}, 404);
    });
    const res = await intents.fetchSwapOrderStatus('dep-123');
    expect(res.ok).toBe(true);
    expect(res.status).toBe('SUCCESS');
    expect(res.poll).toMatchObject({ terminal: true, shouldPoll: false, reason: 'terminal' });
  });

  it('同一充值 txHash 重复提交只打一次接口（幂等去重）', async () => {
    const posts = [];
    const intents = loadIntents(async (url, opts) => {
      posts.push({ url: String(url), body: opts && opts.body });
      if (String(url).includes('/deposit/submit')) return jsonResponse({ ok: true });
      return jsonResponse({}, 404);
    });
    const first = await intents.submitExternalDepositTxHash({ depositAddress: 'dep-x', txHash: '0xHASH1' });
    const second = await intents.submitExternalDepositTxHash({ depositAddress: 'dep-x', txHash: '0xhash1' });
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: true, deduped: true });
    expect(posts.filter((p) => p.url.includes('/deposit/submit'))).toHaveLength(1);
  });
});
