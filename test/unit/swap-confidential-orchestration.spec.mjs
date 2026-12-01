// 真实行为测试：045 下沉到 Domain 的「请求超时预算 / 401 重建 / 轮询节奏 / 响应读取 / 身份解析 /
// 报价结果拼装」。全部已知答案（7000/12000/8000/45000/1500 等），不读源码字符串。
import { describe, expect, it, vi } from 'vitest';
import {
  NEARCOM_REQUEST_TIMEOUT_MS,
  resolveNearcomRequestTimeout,
  planNearcomAuthRetry,
  planConfidentialSwapPollStep,
  readConfidentialPayload,
  resolveNearcomSignerIdentity,
  buildConfidentialQuoteResult,
  CONFIDENTIAL_SWAP_POLL_DEADLINE_MS,
  CONFIDENTIAL_SWAP_POLL_INTERVAL_MS
} from '../../src/domain/swap/confidential.mjs';

describe('near.com 请求超时预算（已知答案表）', () => {
  it.each([
    ['quoteDry', 7000],
    ['quoteLive', 12000],
    ['balances', 8000],
    ['depositQuote', 12000],
    ['depositStatus', 8000],
    ['swapStatus', 8000],
    ['withdrawQuote', 12000],
    ['feeQuote', 8000],
    ['intent', 12000],
    ['submit', 15000],
    ['feeIntent', 8000],
    ['feeSubmit', 10000],
    ['default', 15000]
  ])('%s → %dms', (kind, expected) => {
    expect(resolveNearcomRequestTimeout(kind)).toBe(expected);
    expect(NEARCOM_REQUEST_TIMEOUT_MS[kind]).toBe(expected);
  });

  it('未知 kind / 空值回落到 default（绝不返回 0 或 undefined）', () => {
    expect(resolveNearcomRequestTimeout('nope')).toBe(15000);
    expect(resolveNearcomRequestTimeout('')).toBe(15000);
    expect(resolveNearcomRequestTimeout(undefined)).toBe(15000);
  });
});

describe('401 会话重建决策（只有 401 重试一次）', () => {
  it.each([
    [401, true],
    [400, false],
    [403, false],
    [429, false],
    [500, false],
    [200, false],
    [undefined, false]
  ])('HTTP %p → retry %p', (status, expected) => {
    expect(planNearcomAuthRetry(status === undefined ? null : { status })).toEqual({
      invalidate: expected,
      retry: expected
    });
  });

  it('无响应对象不重试（不猜测会话失效）', () => {
    expect(planNearcomAuthRetry(null)).toEqual({ invalidate: false, retry: false });
  });
});

describe('机密兑换轮询节奏（45s 截止 / 1.5s 间隔）', () => {
  it('常量已知答案', () => {
    expect(CONFIDENTIAL_SWAP_POLL_DEADLINE_MS).toBe(45000);
    expect(CONFIDENTIAL_SWAP_POLL_INTERVAL_MS).toBe(1500);
  });

  it('未到截止 → poll + 1500ms；到点/超过 → timeout + 0ms', () => {
    expect(planConfidentialSwapPollStep({ now: 1000, deadline: 46000 })).toEqual({ action: 'poll', delayMs: 1500 });
    expect(planConfidentialSwapPollStep({ now: 45000, deadline: 45000 })).toEqual({ action: 'timeout', delayMs: 0 });
    expect(planConfidentialSwapPollStep({ now: 46000, deadline: 45000 })).toEqual({ action: 'timeout', delayMs: 0 });
    expect(planConfidentialSwapPollStep({ now: 999, deadline: 0 })).toEqual({ action: 'timeout', delayMs: 0 });
  });
});

describe('机密接口响应读取（res.data.ok 唯一来源）', () => {
  it('成功响应返回 data.ok 原文', () => {
    const payload = { quote: { amountOut: '100' } };
    expect(readConfidentialPayload({ ok: true, status: 200, data: { ok: payload } })).toEqual({ ok: payload, error: '' });
  });

  it('HTTP 失败 / 缺 data / data.ok 缺失 都返回 ok:null', () => {
    expect(readConfidentialPayload({ ok: false, status: 401, data: { error: 'unauthorized' } })).toEqual({ ok: null, error: 'unauthorized' });
    expect(readConfidentialPayload({ ok: true, status: 200, data: null })).toEqual({ ok: null, error: '' });
    expect(readConfidentialPayload(null)).toEqual({ ok: null, error: '' });
  });

  it('错误文案优先级 err → error → message', () => {
    expect(readConfidentialPayload({ ok: false, data: { err: 'E1', error: 'E2', message: 'E3' } }).error).toBe('E1');
    expect(readConfidentialPayload({ ok: false, data: { error: 'E2', message: 'E3' } }).error).toBe('E2');
    expect(readConfidentialPayload({ ok: false, data: { message: 'E3' } }).error).toBe('E3');
  });
});

describe('签名者身份解析（优先级与归一）', () => {
  it('signerId 优先于其它字段，统一小写去空白', () => {
    expect(resolveNearcomSignerIdentity({
      signerId: '  Alice.NEAR ',
      nearImplicitAddress: 'bob.near',
      nearAddress: 'carol.near',
      nearAccountId: 'dave.near',
      nearNamedAccount: 'eve.near',
      nearPrivateSeedHex: ' ab ',
      nearPublicKey: ' ed25519:pk '
    })).toEqual({ signerId: 'alice.near', nearPrivateSeedHex: 'ab', nearPublicKey: 'ed25519:pk' });
  });

  it.each([
    [{ nearImplicitAddress: 'IMPL.near' }, 'impl.near'],
    [{ nearAddress: 'ADDR.near' }, 'addr.near'],
    [{ nearAccountId: 'ACC.near' }, 'acc.near'],
    [{ nearNamedAccount: 'NAMED.near' }, 'named.near'],
    [{}, '']
  ])('%p → %p', (params, signerId) => {
    expect(resolveNearcomSignerIdentity(params).signerId).toBe(signerId);
  });

  it('绝不推断私钥/公钥（缺失即空串）', () => {
    expect(resolveNearcomSignerIdentity({ signerId: 'x.near' })).toEqual({
      signerId: 'x.near',
      nearPrivateSeedHex: '',
      nearPublicKey: ''
    });
  });
});

describe('机密报价结果拼装（净额/手续费已知答案）', () => {
  const raw = { quote: { amountOut: '1000000', amountInUsd: '1.5', amountOutUsd: '2.0' } };
  const fmt = (rawOut, decimals) => `${rawOut}/${decimals}`;

  it('25bps 毛额 1,000,000 → 净 997,500 / 费 2,500，USD 扣费后 1.9950', () => {
    const result = buildConfidentialQuoteResult({
      raw,
      feeBps: 25,
      destDecimals: 6,
      formatAmount: fmt,
      originAsset: 'nep141:wrap.near',
      destinationAsset: 'nep141:usdc',
      originChain: 'near',
      destinationChain: 'near',
      feeRecipient: 'fee.near'
    });
    expect(result.ok).toBe(true);
    expect(result.amountOut).toBe('997500');
    expect(result.grossAmountOut).toBe('1000000');
    expect(result.feeAmountOut).toBe('2500');
    expect(result.serviceFeeBps).toBe(25);
    expect(result.amountOutFormatted).toBe('997500/6');
    expect(result.amountOutUsd).toBe('1.9950');
    expect(result.amountInUsd).toBe('1.5');
    expect(result.feeRecipient).toBe('fee.near');
    expect(result.compositeType).toBe('NEARCOM_CONFIDENTIAL_SWAP');
    expect(result.confidentialQuote).toBe(raw);
  });

  it('0 毛额 / 缺 quote / 非数字毛额 → ok:false（绝不产出 0 成交报价）', () => {
    expect(buildConfidentialQuoteResult({ raw: { quote: { amountOut: '0' } }, feeBps: 25 }).ok).toBe(false);
    expect(buildConfidentialQuoteResult({ raw: null }).ok).toBe(false);
    expect(buildConfidentialQuoteResult({ raw: { quote: {} } }).ok).toBe(false);
    expect(buildConfidentialQuoteResult({ raw: { quote: { amountOut: 'abc' } } }).ok).toBe(false);
  });

  it('未注入 formatAmount 时 amountOutFormatted 为 null（不伪造格式）', () => {
    const result = buildConfidentialQuoteResult({ raw, feeBps: 0 });
    expect(result.ok).toBe(true);
    expect(result.amountOutFormatted).toBeNull();
  });

  it('formatAmount 收到净额与目标精度（真实调用参数）', () => {
    const spy = vi.fn(() => '0.9975');
    const result = buildConfidentialQuoteResult({ raw, feeBps: 25, destDecimals: 6, formatAmount: spy });
    expect(spy).toHaveBeenCalledWith('997500', 6);
    expect(result.amountOutFormatted).toBe('0.9975');
  });
});
