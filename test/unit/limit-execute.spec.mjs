import { describe, expect, it } from 'vitest';
import {
  applyDclQuote,
  buildDclSwapCall,
  buildRefSwapCall,
  executeNearDclSwap,
  executeNearRefSwap,
  planNearDclSwap,
  refActionsFromRoute,
  resolveNearSwapGasBuffer
} from '../../src/domain/limit/execute.mjs';
import {
  DCL_CONTRACT_ID,
  REF_FINANCE_CONTRACT,
  clampDclPoint,
  computeDclPoint,
  computeDclRawPoint,
  dclPointToRate,
  isDuplicateDclCancel,
  normalizeNearTokenId,
  planDclCancel,
  planLimitOrderLegs,
  splitTwoTickPoints
} from '../../src/domain/limit/dcl.mjs';

function makeHarness({ overrides = {}, funding = { wrappedShortfallYocto: '0' } } = {}) {
  const calls = [];
  const wrapState = { balance: null };
  const ports = {
    t: (zh, en) => en || zh,
    explorerBase: 'https://nearblocks.io/txns/',
    validateBalance: (args) => { calls.push({ fn: 'validateBalance', args }); },
    ensureSigningKeys: async () => { calls.push({ fn: 'ensureSigningKeys' }); },
    getSender: () => 'alice.near',
    quoteDcl: async (args) => { calls.push({ fn: 'quoteDcl', args }); return { ok: true, poolIds: ['p1'], minAmountOut: '12', amountOut: '1234' }; },
    quoteRef: async (args) => { calls.push({ fn: 'quoteRef', args }); return { ok: true, actions: [{ pool_id: 1, token_in: 'a', token_out: 'b', min_amount_out: '5' }], amountOut: '77' }; },
    readWrapBalance: async () => { calls.push({ fn: 'readWrapBalance' }); return wrapState.balance; },
    prepareFunding: async (args) => { calls.push({ fn: 'prepareFunding', args }); return funding; },
    nearCall: async (call) => { calls.push({ fn: 'nearCall', args: call }); return 'TXHASH'; },
    unwrap: async (args) => { calls.push({ fn: 'unwrap', args }); },
    ...overrides
  };
  return { ports, calls, wrapState };
}

describe('limit dcl · price <-> point', () => {
  it('maps a doubled price to the known DCL raw point', () => {
    const raw = computeDclRawPoint({ rateOutPerIn: 2, sellIsX: true, sellDecimals: 18, buyDecimals: 18 });
    expect(raw.rawPoint).toBeCloseTo(6931.8184, 3);
    expect(raw.sellIsX).toBe(true);
    expect(raw.decX).toBe(18);
    expect(raw.decY).toBe(18);
    expect(computeDclPoint({ rateOutPerIn: 2, sellIsX: true, pointDelta: 1 }).point).toBe(6932);
    expect(computeDclPoint({ rateOutPerIn: 2, sellIsX: true, pointDelta: 40 }).point).toBe(6920);
  });

  it('inverts direction when selling token Y and honours token decimals', () => {
    const ySide = computeDclRawPoint({ rateOutPerIn: 2, sellIsX: false, sellDecimals: 6, buyDecimals: 18 });
    expect(ySide.rawPoint).toBeCloseTo(-283255.8448, 3);
    expect(computeDclPoint({ rateOutPerIn: 2, sellIsX: false, pointDelta: 1 }).point).toBe(-6932);
  });

  it('rejects non-positive prices and clamps points into the allowed band', () => {
    expect(() => computeDclRawPoint({ rateOutPerIn: 0 })).toThrowError(/valid target price/);
    expect(clampDclPoint(6931.8184, 40)).toBe(6920);
    expect(clampDclPoint(1e9, 1)).toBe(800000);
    expect(clampDclPoint(-1e9, 1)).toBe(-800000);
  });

  it('round-trips point back to price', () => {
    expect(dclPointToRate({ point: 6932, sellIsX: true, sellDecimals: 18, buyDecimals: 18 })).toBeCloseTo(2.0000363, 5);
    const raw = computeDclRawPoint({ rateOutPerIn: 1.5, sellIsX: true, sellDecimals: 6, buyDecimals: 24 });
    expect(dclPointToRate({ point: raw.rawPoint, sellIsX: true, sellDecimals: 6, buyDecimals: 24 })).toBeCloseTo(1.5, 9);
  });

  it('splits two ticks on the correct side of the target price', () => {
    expect(splitTwoTickPoints({ rateOutPerIn: 2, sellIsX: true, pointDelta: 40 }).points).toEqual([6920, 6960]);
    expect(splitTwoTickPoints({ rateOutPerIn: 2, sellIsX: false, pointDelta: 40 }).points).toEqual([-6920, -6960]);
  });
});

describe('limit dcl · order legs + cancel idempotency', () => {
  it('keeps the total amount when splitting into two legs', () => {
    const legs = planLimitOrderLegs({ amountRaw: '101', point: 6920, splitTwoTicks: true, pointDelta: 40 });
    expect(legs).toEqual([
      { point: 6920, amount: '50' },
      { point: 6920 + 40, amount: '51' }
    ]);
    const single = planLimitOrderLegs({ amountRaw: '101', point: 6920 });
    expect(single).toEqual([{ point: 6920, amount: '101' }]);
    const dust = planLimitOrderLegs({ amountRaw: '1', point: 6920, splitTwoTicks: true });
    expect(dust).toEqual([{ point: 6920, amount: '1' }]);
  });

  it('rejects invalid order amounts', () => {
    expect(() => planLimitOrderLegs({ amountRaw: '0', point: 0 })).toThrowError(/must be positive/);
    expect(() => planLimitOrderLegs({ amountRaw: '-5', point: 0 })).toThrowError(/must be positive/);
  });

  it('builds cancel args and detects duplicate submissions', () => {
    const full = planDclCancel({ orderId: 7, nearBalance: 1 });
    expect(full.args).toEqual({ order_id: '7' });
    expect(full.idempotencyKey).toBe('cancel:7:full');
    const partial = planDclCancel({ orderId: '7', remainAmount: '25', nearBalance: 1 });
    expect(partial.args).toEqual({ order_id: '7', amount: '25' });
    expect(partial.argsJson).toBe('{"order_id":"7","amount":"25"}');
    expect(isDuplicateDclCancel({ plan: full, submittedKeys: new Set(['cancel:7:full']) })).toBe(true);
    expect(isDuplicateDclCancel({ plan: full, submittedKeys: ['cancel:7:25'] })).toBe(false);
    expect(isDuplicateDclCancel({ plan: partial, submittedKeys: ['cancel:7:full'] })).toBe(false);
  });

  it('rejects cancel without order id or gas', () => {
    expect(() => planDclCancel({ orderId: '', nearBalance: 1 })).toThrowError(/Missing limit order id/);
    expect(() => planDclCancel({ orderId: '7', nearBalance: 0.005 })).toThrowError(/Insufficient NEAR for gas/);
    expect(() => planDclCancel({ orderId: '7', remainAmount: 'x', nearBalance: 1 })).toThrowError(/non-negative integer/);
  });
});

describe('limit execute · swap request planning', () => {
  it('normalizes token ids and validates amounts', () => {
    expect(normalizeNearTokenId('near')).toBe('wrap.near');
    expect(normalizeNearTokenId('nep141:usdt.tether-token.near')).toBe('usdt.tether-token.near');
    expect(normalizeNearTokenId('1cs_v1:near:nep141:abc.near')).toBe('abc.near');
    const plan = planNearDclSwap({ tokenIn: 'near', tokenOut: 'usdc.near', amountRaw: '1000000', inputDecimals: 24 });
    expect(plan.inId).toBe('wrap.near');
    expect(plan.outId).toBe('usdc.near');
    expect(plan.needsQuote).toBe(true);
    expect(plan.humanAmount).toBeCloseTo(1e-18, 27);
    expect(() => planNearDclSwap({ tokenIn: 'near', tokenOut: 'x', amountRaw: '0' })).toThrowError(/must be positive/);
  });

  it('builds the balance check for token vs native fallback', () => {
    const withToken = planNearDclSwap({ tokenIn: 'near', tokenOut: 'usdc.near', amountRaw: '1000000000000000000000000', inputDecimals: 24, tokenBalance: 5, tokenSymbol: 'NEAR' });
    expect(withToken.balance).toEqual({
      tokenSymbol: 'NEAR', amount: 1, isNative: true, gasBuffer: 0.01, tokenBalance: 5, useChainBalance: false
    });
    const nativeFallback = planNearDclSwap({ tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '5000000', inputDecimals: 6 });
    expect(nativeFallback.balance).toMatchObject({ tokenSymbol: 'NEAR', amount: 0.01, isNative: false, useChainBalance: true });
    expect(resolveNearSwapGasBuffer('0.03')).toBe(0.03);
    expect(resolveNearSwapGasBuffer(-1)).toBe(0.01);
  });

  it('applies quotes only when pool ids and min output are complete', () => {
    const plan = planNearDclSwap({ tokenIn: 'near', tokenOut: 'usdc.near', amountRaw: '7', inputDecimals: 24 });
    expect(applyDclQuote({ plan, quote: { ok: true, poolIds: ['p9'], minAmountOut: '12', amountOut: '99' } }))
      .toEqual({ poolIds: ['p9'], minOutput: '12', expectedOut: '99' });
    expect(() => applyDclQuote({ plan, quote: { ok: false, error: 'no route' } })).toThrowError(/no route/);
    expect(() => applyDclQuote({ plan, quote: { ok: true, poolIds: [] } })).toThrowError(/route unavailable/);
  });

  it('serializes the DCL mailbox message exactly', () => {
    const call = buildDclSwapCall({ inId: 'wrap.near', outId: 'usdc.near', amountRaw: '1000', poolIds: ['a', 'b'], minOutput: '25' });
    expect(call).toMatchObject({ receiverId: 'wrap.near', methodName: 'ft_transfer_call', gas: '180000000000000', depositYocto: '1' });
    expect(JSON.parse(call.argsJson)).toEqual({
      receiver_id: DCL_CONTRACT_ID,
      amount: '1000',
      msg: JSON.stringify({ Swap: { pool_ids: ['a', 'b'], output_token: 'usdc.near', min_output_amount: '25' } })
    });
  });

  it('flattens Ref routes into on-chain actions', () => {
    const route = refActionsFromRoute({
      routeData: {
        amount_out: '99',
        routes: [{ pools: [{ pool_id: 1, token_in: 'a', token_out: 'b', min_amount_out: '5', amount_in: '10' }] }]
      }
    });
    expect(route.actions).toEqual([{ pool_id: 1, token_in: 'a', token_out: 'b', min_amount_out: '5', amount_in: '10' }]);
    expect(route.expectedOut).toBe('99');
    expect(() => refActionsFromRoute({ routeData: { routes: [] } })).toThrowError(/route is empty/);
    const refCall = buildRefSwapCall({ inId: 'wrap.near', amountRaw: '10', actions: route.actions });
    expect(JSON.parse(refCall.argsJson)).toEqual({
      receiver_id: REF_FINANCE_CONTRACT,
      amount: '10',
      msg: JSON.stringify({ force: 0, actions: route.actions })
    });
  });
});

describe('limit execute · real orchestration', () => {
  it('rejects insufficient balance before quoting or sending', async () => {
    const { ports, calls } = makeHarness({
      overrides: {
        validateBalance: () => { calls.push({ fn: 'validateBalance' }); throw new Error('NEAR 余额不足'); }
      }
    });
    await expect(executeNearDclSwap({ request: { tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '1000' }, ports }))
      .rejects.toThrowError(/余额不足/);
    expect(calls.map((c) => c.fn)).toEqual(['validateBalance']);
  });

  it('quotes, then sends the DCL Swap mailbox with min output', async () => {
    const { ports, calls } = makeHarness();
    const res = await executeNearDclSwap({
      request: { tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '2500000', inputDecimals: 6, slippageBps: 50 },
      ports
    });
    const quote = calls.find((c) => c.fn === 'quoteDcl');
    expect(quote.args).toEqual({ tokenIn: 'usdc.near', tokenOut: 'wrap.near', amountRaw: '2500000', slippageBps: 50 });
    const send = calls.find((c) => c.fn === 'nearCall').args;
    expect(send.receiverId).toBe('usdc.near');
    expect(JSON.parse(send.argsJson)).toEqual({
      receiver_id: DCL_CONTRACT_ID,
      amount: '2500000',
      msg: JSON.stringify({ Swap: { pool_ids: ['p1'], output_token: 'wrap.near', min_output_amount: '12' } })
    });
    expect(res).toEqual({
      txHash: 'TXHASH',
      explorerUrl: 'https://nearblocks.io/txns/TXHASH',
      isDcl: true,
      routeSource: 'Ref DCL',
      label: 'Rhea CLMM (dclv2.ref-labs.near)',
      tokenIn: 'usdc.near',
      tokenOut: 'wrap.near',
      amountIn: '2500000',
      amountOut: '1234'
    });
  });

  it('skips quoting when pool ids and min output are supplied', async () => {
    const { ports, calls } = makeHarness();
    await executeNearDclSwap({
      request: { tokenIn: 'near', tokenOut: 'usdc.near', amountRaw: '10', poolIds: ['p7'], minAmountOut: '3', inputDecimals: 24 },
      ports
    });
    expect(calls.some((c) => c.fn === 'quoteDcl')).toBe(false);
    expect(JSON.parse(calls.find((c) => c.fn === 'nearCall').args.argsJson).msg)
      .toBe(JSON.stringify({ Swap: { pool_ids: ['p7'], output_token: 'usdc.near', min_output_amount: '3' } }));
  });

  it('rolls the wrap back when the swap transaction fails', async () => {
    const { ports, calls, wrapState } = makeHarness({
      funding: { wrappedShortfallYocto: '500' },
      overrides: { nearCall: async () => { throw new Error('expired'); } }
    });
    wrapState.balance = 800n;
    await expect(executeNearDclSwap({
      request: { tokenIn: 'near', tokenOut: 'wrap.near', amountRaw: '1000', poolIds: ['p1'], minAmountOut: '1', inputDecimals: 24 },
      ports
    })).rejects.toThrowError('expired');
    const unwrap = calls.filter((c) => c.fn === 'unwrap');
    expect(unwrap).toHaveLength(1);
    expect(unwrap[0].args).toEqual({ sender: 'alice.near', amountYocto: '500' });
  });

  it('unwraps the received wNEAR gain after a successful swap', async () => {
    const { ports, calls, wrapState } = makeHarness();
    let reads = 0;
    ports.readWrapBalance = async () => { reads += 1; return reads === 1 ? 100n : 350n; };
    await executeNearDclSwap({
      request: { tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '10', poolIds: ['p1'], minAmountOut: '1' },
      ports
    });
    const unwrap = calls.filter((c) => c.fn === 'unwrap');
    expect(unwrap).toHaveLength(1);
    expect(unwrap[0].args.amountYocto).toBe('250');
  });

  it('never fakes success without a tx hash', async () => {
    const { ports } = makeHarness({ overrides: { nearCall: async () => '' } });
    await expect(executeNearDclSwap({
      request: { tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '10', poolIds: ['p1'], minAmountOut: '1' },
      ports
    })).rejects.toThrowError(/no transaction hash/);
  });

  it('routes DCL ref requests straight to the DCL mailbox', async () => {
    const { ports, calls } = makeHarness();
    await executeNearRefSwap({
      request: {
        tokenIn: 'usdc.near', tokenOut: 'near', amountRaw: '10', inputDecimals: 6,
        routeData: { isDcl: true, poolIds: ['p3'], min_amount_out: '4' }
      },
      ports
    });
    expect(calls.some((c) => c.fn === 'quoteRef' || c.fn === 'quoteDcl')).toBe(false);
    expect(JSON.parse(calls.find((c) => c.fn === 'nearCall').args.argsJson).msg)
      .toBe(JSON.stringify({ Swap: { pool_ids: ['p3'], output_token: 'wrap.near', min_output_amount: '4' } }));
  });

  it('executes Ref V2 routes through the Ref mailbox', async () => {
    const { ports, calls } = makeHarness();
    const res = await executeNearRefSwap({
      request: {
        tokenIn: 'wrap.near', tokenOut: 'usdc.near', amountRaw: '10', inputDecimals: 24,
        routeData: { routes: [{ pools: [{ pool_id: 5, token_in: 'wrap.near', token_out: 'usdc.near', min_amount_out: '2' }] }], amount_out: '33' }
      },
      ports
    });
    expect(calls.some((c) => c.fn === 'quoteRef')).toBe(false);
    expect(JSON.parse(calls.find((c) => c.fn === 'nearCall').args.argsJson)).toEqual({
      receiver_id: REF_FINANCE_CONTRACT,
      amount: '10',
      msg: JSON.stringify({ force: 0, actions: [{ pool_id: 5, token_in: 'wrap.near', token_out: 'usdc.near', min_amount_out: '2' }] })
    });
    expect(res.routeSource).toBe('Ref Finance');
    expect(res.amountOut).toBe('33');
  });

  it('surfaces quote failures as stable codes', async () => {
    const { ports } = makeHarness({
      overrides: { quoteRef: async () => ({ ok: false, error: 'no ref path' }) }
    });
    try {
      await executeNearRefSwap({ request: { tokenIn: 'wrap.near', tokenOut: 'usdc.near', amountRaw: '10', inputDecimals: 24 }, ports });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err.code).toBe('LIMIT_REF_ROUTE_UNAVAILABLE');
      expect(err.message).toBe('no ref path');
    }
  });
});
