// 真实行为测试：near.com 机密兑换（1CS）下沉后的 Domain/Chains 唯一实现 +
// 端到端接线（已知答案金额，禁止源码字符串断言）。
import { describe, expect, it, vi } from 'vitest';
import { createNearcomConfidentialClient } from '../../src/domain/swap/intents-confidential-client.ts';
import { resolveOneClickAssetId } from '../../src/domain/swap/intents-constants.ts';
import { fromBaseUnits } from '../../src/domain/swap/amounts.ts';
import * as nearConfidentialChains from '../../src/chains/near/confidential.ts';
import {
  CONFIDENTIAL_SWAP_COMPOSITE,
  CONFIDENTIAL_SWAP_PENDING,
  computeConfidentialQuoteSplit,
  computeConfidentialNetUsd,
  validateConfidentialQuoteSelection,
  resolveConfidentialSwapInputAmount,
  restoreConfidentialSwapProgress,
  classifyConfidentialSwapStatus,
  decideConfidentialSwapPoll,
  decideConfidentialFeeCollection,
  computeConfidentialWithdrawAmount,
  buildConfidentialSwapQuoteBody,
  buildConfidentialDepositQuoteBody,
  buildConfidentialWithdrawQuoteBody,
  buildConfidentialFeeWithdrawQuoteBody,
  buildConfidentialIntentBody,
  parseConfidentialBalancesResponse,
  parseConfidentialQuoteResponse,
  parseConfidentialDepositQuoteResponse,
  parseConfidentialDepositStatusResponse,
  validateNearcomAuthChallenge,
  decideNearcomSessionAction,
  buildNearcomSession,
  createNearcomSessionManager,
  normalizeConfidentialFeeBps
} from '../../src/domain/swap/confidential.ts';
import {
  CONFIDENTIAL_VERIFYING_CONTRACT,
  mapNearcomChainName,
  toConfidentialAssetId,
  toConfidentialRoutingAsset,
  generateConfidentialUuidV4,
  assertConfidentialIntentPayload,
  signConfidentialNep413Intent,
  ConfidentialIntentError
} from '../../src/chains/near/confidential.ts';

const NOW = 1_700_000_000_000;

describe('机密报价金额与费用（已知答案）', () => {
  it.each([
    ['25bps 毛额 1,000,000 (6dp) → 费 2500 / 净 997500', '1000000', 25, 2500n, 997500n],
    ['0bps 不收费', '1000000', 0, 0n, 1000000n],
    ['手续费向下取整后为 0 时不扣净额', '100', 25, 0n, 100n],
    ['微额 399bps 取整', '399', 25, 0n, 399n],
    ['大额 8dp PRL 25bps', '100000000', 25, 250000n, 99750000n]
  ])('%s', (_name, gross, bps, feeRaw, netOut) => {
    const split = computeConfidentialQuoteSplit({ grossOutRaw: gross, feeBps: bps });
    expect(split.ok).toBe(true);
    expect(split.feeRaw).toBe(feeRaw);
    expect(split.netOut).toBe(netOut);
  });

  it.each(['0', '-1', 'abc', '', null])('无效毛额 %p 直接失败（不编造净额）', (gross) => {
    const split = computeConfidentialQuoteSplit({ grossOutRaw: gross, feeBps: 25 });
    expect(split.ok).toBe(false);
    expect(split.error).toBe('invalid-gross-out');
    expect(split.netOut).toBeUndefined();
  });

  it('费率归一：非有限值回退默认 0、负数归零、四舍五入', () => {
    expect(normalizeConfidentialFeeBps(undefined)).toBe(0);
    expect(normalizeConfidentialFeeBps('abc')).toBe(0);
    expect(normalizeConfidentialFeeBps(-30)).toBe(0);
    expect(normalizeConfidentialFeeBps(24.6)).toBe(25);
  });

  it('USD 净额按费率折算，无报价时保持 null（不默认 0）', () => {
    expect(computeConfidentialNetUsd({ grossOutUsd: '100', feeBps: 25 })).toBe('99.7500');
    expect(computeConfidentialNetUsd({ grossOutUsd: null, feeBps: 25 })).toBe(null);
    expect(computeConfidentialNetUsd({ grossOutUsd: 0, feeBps: 25 })).toBe(null);
  });
});

describe('报价选择前置校验', () => {
  it.each([
    ['金额为 0', { amountRaw: '0', originAsset: 'nep141:a', destinationAsset: 'nep141:b' }, 'invalid-amount'],
    ['金额非数字', { amountRaw: '1.5', originAsset: 'nep141:a', destinationAsset: 'nep141:b' }, 'invalid-amount'],
    ['非 nep141/245 资产', { amountRaw: '1', originAsset: 'wrap.near', destinationAsset: 'nep141:b' }, 'unsupported-token'],
    ['同链同币', { amountRaw: '1', originAsset: 'nep141:a', destinationAsset: 'nep141:a', fromBlockchain: 'near', toBlockchain: 'near' }, 'same-asset']
  ])('%s → %s', (_name, input, error) => {
    const res = validateConfidentialQuoteSelection(input);
    expect(res.ok).toBe(false);
    expect(res.error).toBe(error);
  });

  it('合法输入保留原始金额字符串', () => {
    const res = validateConfidentialQuoteSelection({
      amountRaw: ' 1000000 ',
      originAsset: 'nep141:wrap.near',
      destinationAsset: 'nep141:usdc',
      fromBlockchain: 'near',
      toBlockchain: 'near'
    });
    expect(res).toEqual({ ok: true, amountRaw: '1000000' });
  });
});

describe('机密兑换入金前置校验（余额优先）', () => {
  const balances = [
    { tokenId: 'nep141:wrap.near', available: '300' },
    { tokenId: 'nep141:usdc', available: '0' }
  ];

  it('可用余额低于请求金额时按余额下单', () => {
    const res = resolveConfidentialSwapInputAmount({ amountRaw: '500', balances, originAsset: 'nep141:wrap.near' });
    expect(res.ok).toBe(true);
    expect(res.amountRaw).toBe(300n);
  });

  it('余额充足时保持请求金额', () => {
    const res = resolveConfidentialSwapInputAmount({ amountRaw: '100', balances, originAsset: 'nep141:wrap.near' });
    expect(res.amountRaw).toBe(100n);
  });

  it('余额为 0 或未知时保留请求金额（不擅自归零）', () => {
    expect(resolveConfidentialSwapInputAmount({ amountRaw: '100', balances, originAsset: 'nep141:usdc' }).amountRaw).toBe(100n);
    expect(resolveConfidentialSwapInputAmount({ amountRaw: '100', balances: null, originAsset: 'nep141:wrap.near' }).amountRaw).toBe(100n);
  });

  it('金额无效 / 余额不足时报错码（绝不发请求）', () => {
    expect(resolveConfidentialSwapInputAmount({ amountRaw: '0', balances }).error).toBe('invalid-amount');
    expect(resolveConfidentialSwapInputAmount({ amountRaw: '100', balances: [{ tokenId: 'x', available: '0' }], originAsset: 'x' }).ok).toBe(true);
    const zero = resolveConfidentialSwapInputAmount({ amountRaw: '0' });
    expect(zero.ok).toBe(false);
  });
});

describe('续跑进度与状态机', () => {
  it.each([
    ['', false, '0'],
    ['0', false, '0'],
    ['abc', false, '0'],
    ['12345', true, '12345']
  ])('settledOutRaw=%p → settled=%p / 归一=%p', (raw, settled, out) => {
    const progress = restoreConfidentialSwapProgress({ swapDepositAddress: ' dep ', swapIntentHash: ' h ', settledOutRaw: raw });
    expect(progress.settled).toBe(settled);
    expect(progress.settledOut).toBe(out);
    expect(progress.depositAddress).toBe('dep');
    expect(progress.intentHash).toBe('h');
  });

  it.each([
    ['SUCCESS', 'SETTLED', 'settled'],
    ['success', 'SETTLED', 'settled'],
    ['FAILED', 'FAILED', 'failed'],
    ['REFUNDED', 'REFUNDED', 'failed'],
    ['PROCESSING', 'PENDING', 'continue'],
    ['', 'PENDING', 'continue']
  ])('状态 %p → %s / %s', (status, kind, action) => {
    expect(classifyConfidentialSwapStatus(status)).toBe(kind);
    expect(decideConfidentialSwapPoll({ status, now: NOW, deadline: NOW + 1 }).action).toBe(action);
  });

  it('超过截止时间仍未终态 → timeout（不误报成交）', () => {
    expect(decideConfidentialSwapPoll({ status: 'PENDING', now: NOW, deadline: NOW }).action).toBe('timeout');
    expect(decideConfidentialSwapPoll({ status: 'PENDING', now: NOW, deadline: NOW + 1 }).action).toBe('continue');
  });

  it('待处理错误码是稳定常量', () => {
    expect(CONFIDENTIAL_SWAP_PENDING).toBe('CONFIDENTIAL_SWAP_PENDING');
    expect(CONFIDENTIAL_SWAP_COMPOSITE).toBe('NEARCOM_CONFIDENTIAL_SWAP');
  });
});

describe('手续费收取决策与提现金额', () => {
  it.each([
    ['USD 100 / 25bps → 收取 2500', { quoteOutUsd: '100', feeBps: 25, settledOutRaw: '1000000', feeRecipient: 'fees.near', signerId: 'alice.near' }, true, 2500n],
    ['USD 1 / 25bps 低于显式 0.01 下限 → 免收', { quoteOutUsd: '1', feeBps: 25, minFeeUsd: 0.01, settledOutRaw: '1000000', feeRecipient: 'fees.near', signerId: 'alice.near' }, false, 2500n],
    ['默认下限 0（1CS 免收）：USD 1 / 25bps → 收取 2500', { quoteOutUsd: '1', feeBps: 25, settledOutRaw: '1000000', feeRecipient: 'fees.near', signerId: 'alice.near' }, true, 2500n],
    ['无 USD 报价但费率 > 0 → 仍按比例收（无法判断下限）', { quoteOutUsd: null, feeBps: 25, settledOutRaw: '1000000', feeRecipient: 'fees.near', signerId: 'alice.near' }, true, 2500n],
    ['费率 0 → 不收', { quoteOutUsd: '100', feeBps: 0, settledOutRaw: '1000000', feeRecipient: 'fees.near', signerId: 'alice.near' }, false, 0n],
    ['收款人=签名人 → 不收', { quoteOutUsd: '100', feeBps: 25, settledOutRaw: '1000000', feeRecipient: 'Alice.NEAR', signerId: 'alice.near' }, false, 2500n],
    ['微尘金额取整为 0 → 不收', { quoteOutUsd: '100', feeBps: 25, settledOutRaw: '100', feeRecipient: 'fees.near', signerId: 'alice.near' }, false, 0n]
  ])('%s', (_name, input, shouldCollect, targetFee) => {
    const plan = decideConfidentialFeeCollection(input);
    expect(plan.shouldCollect).toBe(shouldCollect);
    expect(plan.targetFeeRaw).toBe(targetFee);
  });

  it('提现金额 = 已结算 − 已实收手续费（已知答案）', () => {
    expect(computeConfidentialWithdrawAmount({ settledOutRaw: '1000000', feeSentRaw: '2500' }))
      .toEqual({ ok: true, amountRaw: 997500n });
    expect(computeConfidentialWithdrawAmount({ settledOutRaw: '1000000' }).amountRaw).toBe(1000000n);
  });

  it('已结算金额无效或提现额非正 → 失败', () => {
    expect(computeConfidentialWithdrawAmount({ settledOutRaw: '0' }).error).toBe('invalid-settled-out');
    expect(computeConfidentialWithdrawAmount({ settledOutRaw: 'abc' }).error).toBe('invalid-settled-out');
    expect(computeConfidentialWithdrawAmount({ settledOutRaw: '100', feeSentRaw: '100' }).error).toBe('non-positive-withdraw');
  });
});

describe('near.com 请求体（确定性时间）', () => {
  it('dry 报价体不带幂等键，deadline = now + 5min', () => {
    const body = buildConfidentialSwapQuoteBody({
      dry: true,
      originAsset: 'nep141:a',
      destinationAsset: 'nep141:b',
      amountRaw: '1000',
      slippageBps: 0,
      userAddress: 'alice.near',
      now: NOW
    });
    expect(body).toEqual({
      dry: true,
      swapType: 'EXACT_INPUT',
      originAsset: 'nep141:a',
      destinationAsset: 'nep141:b',
      amount: '1000',
      slippageTolerance: 100,
      deadline: new Date(NOW + 5 * 60 * 1000).toISOString(),
      userAddress: 'alice.near',
      authMethod: 'near'
    });
  });

  it('真实下单体带幂等键', () => {
    const body = buildConfidentialSwapQuoteBody({ dry: false, idempotencyKey: 'uuid-1', now: NOW });
    expect(body.idempotencyKey).toBe('uuid-1');
    expect(buildConfidentialSwapQuoteBody({ dry: false, now: NOW }).idempotencyKey).toBeUndefined();
  });

  it('入金报价体：origin=destination=路由资产，deadline 72h', () => {
    const body = buildConfidentialDepositQuoteBody({
      routingAsset: '1cs_v1:near:nep141:prl.omft.near',
      originChain: 'near',
      accountId: 'alice.near',
      amountRaw: '42',
      now: NOW
    });
    expect(body.originAsset).toBe('1cs_v1:near:nep141:prl.omft.near');
    expect(body.destinationAsset).toBe(body.originAsset);
    expect(body.amount).toBe('42');
    expect(body.deadline).toBe(new Date(NOW + 72 * 3600 * 1000).toISOString());
  });

  it('提现体标记 DESTINATION_CHAIN 与目标链名', () => {
    const body = buildConfidentialWithdrawQuoteBody({
      originAsset: 'nep141:a',
      destinationAsset: 'nep141:b',
      amountRaw: '9',
      slippageBps: 250,
      userAddress: 'alice.near',
      recipient: '0xabc',
      destinationChainName: 'ethereum',
      now: NOW
    });
    expect(body.recipientType).toBe('DESTINATION_CHAIN');
    expect(body.displayRecipient).toBe('0xabc');
    expect(body.destinationChainName).toBe('ethereum');
    expect(body.slippageTolerance).toBe(250);
    expect(body.isConfidential).toBe(true);
  });

  it('手续费提现体：0 滑点 + CONFIDENTIAL_INTENTS + nearcom: 前缀', () => {
    const body = buildConfidentialFeeWithdrawQuoteBody({
      assetId: 'nep141:a',
      amountRaw: '2500',
      userAddress: 'alice.near',
      feeRecipient: 'fees.near',
      now: NOW
    });
    expect(body.slippageTolerance).toBe(0);
    expect(body.recipientType).toBe('CONFIDENTIAL_INTENTS');
    expect(body.displayRecipient).toBe('nearcom:fees.near');
    expect(body.originAsset).toBe('nep141:a');
  });

  it('意图体去掉 appFee，其余 quote 字段保留', () => {
    const body = buildConfidentialIntentBody({
      depositAddress: 'dep',
      signerId: 'alice.near',
      quote: { quote: { amountOut: '1000' }, appFee: { bps: 25 } }
    });
    expect(body.quote.appFee).toBeUndefined();
    expect(body.quote.quote.amountOut).toBe('1000');
    expect(buildConfidentialIntentBody({ depositAddress: 'dep', signerId: 'a' }).quote).toBeUndefined();
  });
});

describe('near.com 响应整形（失败即 ok:false，不造数据）', () => {
  it('余额响应', () => {
    expect(parseConfidentialBalancesResponse({ ok: true, data: { balances: [{ tokenId: 'x' }] } }).balances).toHaveLength(1);
    const bad = parseConfidentialBalancesResponse({ ok: true, data: { error: 'boom' } });
    expect(bad).toMatchObject({ ok: false, balances: [], error: 'boom' });
  });

  it('报价响应只认 data.ok.quote', () => {
    expect(parseConfidentialQuoteResponse({ ok: true, data: { ok: { quote: { amountOut: '1' } } } }).raw.quote.amountOut).toBe('1');
    expect(parseConfidentialQuoteResponse({ ok: true, data: { ok: {} } }).ok).toBe(false);
    expect(parseConfidentialQuoteResponse({ ok: false, status: 500, data: { err: 'rpc-500' } }).error).toBe('rpc-500');
  });

  it('入金报价必须有 depositAddress', () => {
    expect(parseConfidentialDepositQuoteResponse({ ok: true, data: { quote: { depositAddress: 'dep', depositMemo: 'm', amountOut: '5' } } }))
      .toMatchObject({ ok: true, depositAddress: 'dep', memo: 'm', amountOut: '5' });
    expect(parseConfidentialDepositQuoteResponse({ ok: true, data: { quote: {} } }).ok).toBe(false);
  });

  it('入金状态响应', () => {
    expect(parseConfidentialDepositStatusResponse({ ok: true, data: { status: 'COMPLETED' } })).toEqual({ ok: true, status: 'COMPLETED' });
    expect(parseConfidentialDepositStatusResponse({ ok: true, data: {} }).ok).toBe(false);
  });
});

describe('会话状态机', () => {
  const fetchRef = () => null;

  it.each([
    ['有效会话 → 复用', { cached: { accessToken: 't', expiresAt: NOW + 120_000, fetchRef: null }, now: NOW }, 'reuse'],
    ['即将过期但有 refreshToken → 刷新', { cached: { accessToken: 't', expiresAt: NOW + 1_000, refreshToken: 'r', fetchRef: null }, now: NOW }, 'refresh'],
    ['无缓存 → 重新认证', { cached: null, now: NOW }, 'authenticate'],
    ['fetch 已替换 → 重新认证', { cached: { accessToken: 't', expiresAt: NOW + 120_000, refreshToken: 'r', fetchRef: {} }, now: NOW }, 'authenticate'],
    ['强制刷新 → 走认证（不复用）', { cached: { accessToken: 't', expiresAt: NOW + 120_000, refreshToken: 'r', fetchRef: null }, now: NOW, forceRefresh: true }, 'authenticate']
  ])('%s', (_name, input, expected) => {
    const cached = input.cached && input.cached.fetchRef === null
      ? { ...input.cached, fetchRef: fetchRef() }
      : input.cached;
    expect(decideNearcomSessionAction({ fetchRef: fetchRef(), ...input, cached })).toBe(expected);
  });

  it('登录挑战必须 message + 32 字节 nonce', () => {
    expect(validateNearcomAuthChallenge({ message: { message: 'm', nonce: new Array(32).fill(1) } }).ok).toBe(true);
    expect(validateNearcomAuthChallenge({ message: { message: 'm', nonce: new Array(31).fill(1) } }).ok).toBe(false);
    expect(validateNearcomAuthChallenge({ message: { nonce: new Array(32).fill(1) } }).ok).toBe(false);
    expect(validateNearcomAuthChallenge(null).ok).toBe(false);
  });

  it('会话兜底 14 分钟', () => {
    expect(buildNearcomSession({ signerId: 'a.near', data: { accessToken: 't' }, now: NOW }).expiresAt).toBe(NOW + 14 * 60_000);
    expect(buildNearcomSession({ signerId: 'a.near', data: { accessToken: 't', expiresAt: 5, refreshToken: 'r' }, now: NOW }))
      .toEqual({ signerId: 'a.near', accessToken: 't', refreshToken: 'r', expiresAt: 5, fetchRef: null });
  });
});

describe('Chains：链名 / 资产归一 / 幂等键', () => {
  it.each([
    ['sol', 'solana'], ['pol', 'polygon'], ['xrp', 'xrpledger'], ['hood', 'hood'],
    [' NEAR ', 'near'], ['unknown-chain', 'unknown-chain'], ['', '']
  ])('mapNearcomChainName(%p) = %p', (input, expected) => {
    expect(mapNearcomChainName(input)).toBe(expected);
  });

  it('机密资产别名统一成 NEP-141 形式', () => {
    expect(toConfidentialAssetId('nep141:prl.omft.near')).toBe('nep141:prl.omft.near');
    expect(toConfidentialAssetId('1cs_v1:near:nep141:prl.omft.near')).toBe('nep141:prl.omft.near');
    expect(toConfidentialAssetId('prl.omft.near')).toBe('nep141:prl.omft.near');
    expect(toConfidentialAssetId('qtc.omft.near')).toBe('nep141:qtc.omft.near');
    expect(toConfidentialAssetId({ assetId: '1cs_v1:near:nep141:qtc.omft.near' })).toBe('nep141:qtc.omft.near');
  });

  it('注入的 1Click 解析结果同样剥掉 1cs_v1:near: 前缀', () => {
    const resolve = vi.fn(() => '1cs_v1:near:nep141:wrap.near');
    expect(toConfidentialAssetId({ assetId: 'wrap.near' }, 'near', resolve)).toBe('nep141:wrap.near');
    expect(resolve).toHaveBeenCalledWith({ assetId: 'wrap.near' }, 'near');
    expect(toConfidentialAssetId('nep141:usdc', 'near', () => 'nep141:usdc')).toBe('nep141:usdc');
  });

  it('NEAR 上的 PRL/QTC 入金路由走 1cs_v1 包裹形式', () => {
    expect(toConfidentialRoutingAsset('nep141:prl.omft.near', 'near')).toBe('1cs_v1:near:nep141:prl.omft.near');
    expect(toConfidentialRoutingAsset('nep141:qtc.omft.near', 'near')).toBe('1cs_v1:near:nep141:qtc.omft.near');
    expect(toConfidentialRoutingAsset('nep141:prl.omft.near', 'sol')).toBe('nep141:prl.omft.near');
  });

  it('幂等键是 v4 UUID（版本位与变体位正确）', () => {
    const uuid = generateConfidentialUuidV4();
    expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(generateConfidentialUuidV4()).not.toBe(uuid);
  });
});

describe('Chains：NEP-413 机密意图校验与签名', () => {
  const nonce = Array.from({ length: 32 }, (_, i) => i);
  const goodIntent = (receiver = 'dep') => ({
    standard: 'nep413',
    payload: {
      message: JSON.stringify({ signer_id: 'alice.near', intents: [{ intent: 'transfer', receiver_id: receiver, tokens: {} }] }),
      nonce,
      recipient: CONFIDENTIAL_VERIFYING_CONTRACT
    }
  });

  it('合法负载通过并原样返回 payload', () => {
    const payload = assertConfidentialIntentPayload({ generatedIntent: goodIntent(), expectedRecipient: 'dep' });
    expect(payload.recipient).toBe(CONFIDENTIAL_VERIFYING_CONTRACT);
  });

  it.each([
    ['非 nep413 标准', { standard: 'nep366', payload: {} }, 'CONFIDENTIAL_INTENT_INVALID'],
    ['缺 payload', null, 'CONFIDENTIAL_INTENT_INVALID'],
    ['缺 nonce', { standard: 'nep413', payload: { message: '{}', recipient: 'intents.far' } }, 'CONFIDENTIAL_INTENT_MISSING_FIELDS']
  ])('%s → %s', (_name, intent, code) => {
    try {
      assertConfidentialIntentPayload({ generatedIntent: intent });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ConfidentialIntentError);
      expect(err.code).toBe(code);
    }
  });

  it('校验合约不匹配 / 收款地址不匹配都拒绝（防中间人改地址）', () => {
    const wrongContract = goodIntent();
    wrongContract.payload.recipient = 'evil.near';
    expect(() => assertConfidentialIntentPayload({ generatedIntent: wrongContract })).toThrow(/mismatch/i);

    try {
      assertConfidentialIntentPayload({ generatedIntent: goodIntent('dep'), expectedRecipient: 'other' });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('CONFIDENTIAL_INTENT_RECEIVER_MISMATCH');
    }
  });

  it('签名端口收到原始 message/nonce/recipient，返回结构固定', async () => {
    const signNep413 = vi.fn(async () => ({ publicKey: 'ed25519:pk', signature: 'sig' }));
    const signed = await signConfidentialNep413Intent({
      generatedIntent: goodIntent(),
      expectedRecipient: 'dep',
      nearPrivateSeedHex: 'ab',
      nearPublicKey: 'ed25519:pk',
      signNep413
    });
    expect(signNep413).toHaveBeenCalledWith({
      message: goodIntent().payload.message,
      recipient: CONFIDENTIAL_VERIFYING_CONTRACT,
      nonceBytes: nonce,
      nearPrivateSeedHex: 'ab',
      nearPublicKey: 'ed25519:pk'
    });
    expect(signed).toEqual({
      standard: 'nep413',
      payload: { message: goodIntent().payload.message, nonce, recipient: CONFIDENTIAL_VERIFYING_CONTRACT },
      public_key: 'ed25519:pk',
      signature: 'sig'
    });
  });

  it('签名引擎缺失时显式失败并本地化', async () => {
    await expect(signConfidentialNep413Intent({ generatedIntent: goodIntent(), signNep413: null, translate: (zh) => zh }))
      .rejects.toThrow('NEP-413 签名引擎不可用');
  });
});

// ---- 机密意图客户端端到端接线（真实调用 Domain/Chains + 注入的 HTTP/Crypto 端口） ----
async function loadNearIntentsWithStubs({ quoteResponses }) {
  const calls = [];
  const fetchJson = vi.fn(async (url, options) => {
    calls.push({ url, options });
    const match = quoteResponses.find((r) => url.includes(r.match));
    if (match) return match.response;
    return { ok: false, status: 404, data: {} };
  });
  const cryptoEngine = {
    signNep413IntentMessageAsync: vi.fn(async () => ({ nonceBase64: 'bn', signature: 'sig', publicKey: 'ed25519:pk' }))
  };
  const client = createNearcomConfidentialClient({
    getChains: () => nearConfidentialChains,
    getCryptoEngine: () => cryptoEngine,
    fetchJson,
    resolveOneClickAssetId,
    resolveTokenDecimals: () => 6,
    fromBaseUnits
  });
  const nearIntents = {
    quoteNearcomConfidentialSwap: (params) => client.quoteSwap(params)
  };
  return { nearIntents, calls, cryptoEngine };
}

describe('045 薄 delegate 端到端（已知答案 + 请求体真实字段）', () => {
  it('机密报价：毛额 1,000,000 / 25bps → 净 997,500，请求体字段正确', async () => {
    const { nearIntents, calls } = await loadNearIntentsWithStubs({
      quoteResponses: [
        { match: '/api/auth/message', response: { ok: true, status: 200, data: { message: { message: 'login', nonce: new Array(32).fill(7), recipient: 'intents.far' } } } },
        { match: '/api/auth/authenticate', response: { ok: true, status: 200, data: { accessToken: 'tok', refreshToken: 'ref', expiresAt: Date.now() + 600_000 } } },
        { match: '/api/swap/quote', response: { ok: true, status: 200, data: { ok: { quote: { amountOut: '1000000', amountInUsd: '1.0', amountOutUsd: '1.0', depositAddress: 'dep' } } } } }
      ]
    });
    const res = await nearIntents.quoteNearcomConfidentialSwap({
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near', decimals: 24 },
      toToken: { blockchain: 'near', assetId: 'nep141:usdc', decimals: 6 },
      amountRaw: '1000000',
      nearImplicitAddress: 'alice.near',
      nearPrivateSeedHex: 'ab',
      nearPublicKey: 'ed25519:pk',
      appFeeBps: 25
    });
    expect(res.ok).toBe(true);
    expect(res.amountOut).toBe('997500');
    expect(res.grossAmountOut).toBe('1000000');
    expect(res.feeAmountOut).toBe('2500');
    expect(res.amountOutFormatted).toBe('0.9975');
    expect(res.compositeType).toBe('NEARCOM_CONFIDENTIAL_SWAP');
    expect(res.serviceFeeBps).toBe(25);

    const quoteCall = calls.find((c) => c.url.includes('/api/swap/quote'));
    const body = JSON.parse(quoteCall.options.body);
    expect(body).toMatchObject({
      dry: true,
      swapType: 'EXACT_INPUT',
      originAsset: 'nep141:wrap.near',
      destinationAsset: 'nep141:usdc',
      amount: '1000000',
      userAddress: 'alice.near',
      authMethod: 'near'
    });
    expect(body.idempotencyKey).toBeUndefined();
  });

  it('服务端没有报价时返回 ok:false（不伪造金额）', async () => {
    const { nearIntents } = await loadNearIntentsWithStubs({
      quoteResponses: [
        { match: '/api/auth/message', response: { ok: true, status: 200, data: { message: { message: 'login', nonce: new Array(32).fill(7) } } } },
        { match: '/api/auth/authenticate', response: { ok: true, status: 200, data: { accessToken: 'tok', expiresAt: Date.now() + 600_000 } } },
        { match: '/api/swap/quote', response: { ok: true, status: 200, data: { ok: { quote: { amountOut: '0' } } } } }
      ]
    });
    const res = await nearIntents.quoteNearcomConfidentialSwap({
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near' },
      toToken: { blockchain: 'near', assetId: 'nep141:usdc' },
      amountRaw: '1000',
      nearImplicitAddress: 'bob.near',
      nearPrivateSeedHex: 'cd',
      nearPublicKey: 'ed25519:pk'
    });
    expect(res.ok).toBe(false);
    expect(res.amountOut).toBeUndefined();
    expect(res.error).toBeTruthy();
  });

  it('无效金额在发起任何网络请求前拦截', async () => {
    const { nearIntents, calls } = await loadNearIntentsWithStubs({ quoteResponses: [] });
    const res = await nearIntents.quoteNearcomConfidentialSwap({
      fromToken: { blockchain: 'near', assetId: 'nep141:wrap.near' },
      toToken: { blockchain: 'near', assetId: 'nep141:usdc' },
      amountRaw: '0',
      nearImplicitAddress: 'carol.near',
      nearPrivateSeedHex: 'ef',
      nearPublicKey: 'ed25519:pk'
    });
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('会话状态机（Domain 管理器 + 注入端口）', () => {
  const challengeResponse = {
    ok: true,
    status: 200,
    data: { message: { message: 'login-msg', nonce: new Array(32).fill(3), recipient: 'intents.far' } }
  };

  function makeManager({ nowRef = { value: NOW }, challenge = challengeResponse, authOk = true, refreshOk = true } = {}) {
    const calls = [];
    const request = vi.fn(async (path, opts) => {
      calls.push({ path, body: opts && opts.body });
      if (path === '/api/auth/refresh') {
        return refreshOk
          ? { ok: true, status: 200, data: { accessToken: 't-refreshed', expiresAt: nowRef.value + 600_000 } }
          : { ok: false, status: 400, data: { error: 'refresh-failed' } };
      }
      if (path === '/api/auth/message') return challenge;
      if (path === '/api/auth/authenticate') {
        return authOk
          ? { ok: true, status: 200, data: { accessToken: 't-auth', refreshToken: 'r-auth', expiresAt: nowRef.value + 600_000 } }
          : { ok: false, status: 401, data: { error: 'auth-failed' } };
      }
      return { ok: false, status: 404, data: {} };
    });
    const signChallenge = vi.fn(async () => ({ nonceBase64: 'bm9uY2U=', signature: 'sig', publicKey: 'ed25519:pk' }));
    const manager = createNearcomSessionManager({ request, signChallenge, now: () => nowRef.value, translate: (zh) => zh });
    return { manager, request, signChallenge, calls, nowRef };
  }

  const creds = { signerId: 'alice.near', nearPrivateSeedHex: 'ab', nearPublicKey: 'ed25519:pk' };

  it('首次认证：挑战 → 签名 → 认证，签名载荷字段正确', async () => {
    const { manager, calls, signChallenge } = makeManager();
    const session = await manager.authenticate(creds);
    expect(session).toMatchObject({ signerId: 'alice.near', accessToken: 't-auth', refreshToken: 'r-auth' });
    expect(calls.map((c) => c.path)).toEqual(['/api/auth/message', '/api/auth/authenticate']);
    expect(signChallenge).toHaveBeenCalledWith({
      message: 'login-msg',
      recipient: 'intents.far',
      nonce: new Array(32).fill(3),
      nearPrivateSeedHex: 'ab',
      nearPublicKey: 'ed25519:pk'
    });
    const authBody = calls[1].body;
    expect(authBody.signedData).toEqual({
      standard: 'nep413',
      payload: { message: 'login-msg', nonce: 'bm9uY2U=', recipient: 'intents.far' },
      signature: 'sig',
      public_key: 'ed25519:pk'
    });
  });

  it('有效会话直接复用，不再发请求', async () => {
    const { manager, request } = makeManager();
    const first = await manager.authenticate(creds, { fetchRef: null });
    const second = await manager.authenticate(creds, { fetchRef: null });
    expect(second).toBe(first);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('即将过期且有 refreshToken → 只走刷新，保留旧 refreshToken', async () => {
    const { manager, calls, nowRef } = makeManager();
    await manager.authenticate(creds);
    nowRef.value += 600_000 - 30_000;
    calls.length = 0;
    const session = await manager.authenticate(creds, { fetchRef: null });
    expect(calls.map((c) => c.path)).toEqual(['/api/auth/refresh']);
    expect(session.accessToken).toBe('t-refreshed');
    expect(session.refreshToken).toBe('r-auth');
  });

  it('刷新失败回落完整认证（不吞错也不复用过期会话）', async () => {
    const { manager, calls, nowRef } = makeManager({ refreshOk: false });
    await manager.authenticate(creds);
    nowRef.value += 600_000 - 30_000;
    calls.length = 0;
    const session = await manager.authenticate(creds, { fetchRef: null });
    expect(calls.map((c) => c.path)).toEqual(['/api/auth/refresh', '/api/auth/message', '/api/auth/authenticate']);
    expect(session.accessToken).toBe('t-auth');
  });

  it('forceRefresh 跳过复用', async () => {
    const { manager, calls } = makeManager();
    await manager.authenticate(creds);
    calls.length = 0;
    await manager.authenticate(creds, { forceRefresh: true });
    expect(calls.map((c) => c.path)).toEqual(['/api/auth/message', '/api/auth/authenticate']);
  });

  it('并发认证去重（同一 fetchRef 只打一轮）', async () => {
    const { manager, request } = makeManager();
    const [a, b] = await Promise.all([
      manager.authenticate(creds, { fetchRef: null }),
      manager.authenticate(creds, { fetchRef: null })
    ]);
    expect(a).toBe(b);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('挑战无效 → 抛服务端错误且不签名', async () => {
    const { manager, signChallenge } = makeManager({ challenge: { ok: true, status: 200, data: { error: 'challenge-broken' } } });
    await expect(manager.authenticate(creds)).rejects.toThrow('challenge-broken');
    expect(signChallenge).not.toHaveBeenCalled();
  });

  it('认证失败 → 抛服务端错误', async () => {
    const { manager } = makeManager({ authOk: false });
    await expect(manager.authenticate(creds)).rejects.toThrow('auth-failed');
  });

  it('invalidate 后必须重新认证', async () => {
    const { manager, calls } = makeManager();
    await manager.authenticate(creds);
    manager.invalidate('alice.near');
    calls.length = 0;
    await manager.authenticate(creds);
    expect(calls.map((c) => c.path)).toEqual(['/api/auth/message', '/api/auth/authenticate']);
  });

  it('缺凭据时立即失败（不发请求）', async () => {
    const { manager, request } = makeManager();
    await expect(manager.authenticate({ signerId: 'alice.near' })).rejects.toThrow(/签名凭据/);
    expect(request).not.toHaveBeenCalled();
  });
});
