import { describe, expect, it } from 'vitest';
import {
  SWAP_ORDER_STATES,
  classifySwapOrderState,
  isSwapOrderTerminal,
  advanceSwapOrderStatus,
  decideSwapOrderPolling
} from '../../src/domain/swap/exec-order.mjs';

function catchError(fn) {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('expected the call to throw');
}

describe('swap 订单状态机（pending → sending → done / failed / refund）', () => {
  it('旧状态字符串归类为内部状态；未知状态按 pending 处理，不假装成功', () => {
    expect(classifySwapOrderState('PENDING_DEPOSIT')).toBe('pending');
    expect(classifySwapOrderState('PENDING_ARC_BRIDGE')).toBe('pending');
    expect(classifySwapOrderState('PROCESSING')).toBe('sending');
    expect(classifySwapOrderState('COMPLETED')).toBe('done');
    expect(classifySwapOrderState('SUCCESS')).toBe('done');
    expect(classifySwapOrderState('FAILED')).toBe('failed');
    expect(classifySwapOrderState('REFUNDED')).toBe('refund');
    expect(classifySwapOrderState('WEIRD_NEW_STATUS')).toBe('pending');
    expect(classifySwapOrderState('')).toBe('pending');
    expect(isSwapOrderTerminal('SUCCESS')).toBe(true);
    expect(isSwapOrderTerminal('PROCESSING')).toBe(false);
    expect(isSwapOrderTerminal('PENDING_DEPOSIT')).toBe(false);
  });

  it('合法推进：充值到账 → 处理中 → 完成；失败可退款，终态不可回退', () => {
    const detected = advanceSwapOrderStatus({ status: 'PENDING_DEPOSIT', event: 'deposit_detected' });
    expect(detected).toMatchObject({ from: 'pending', state: 'sending', status: 'PROCESSING', terminal: false, changed: true });

    const delivered = advanceSwapOrderStatus({ status: 'PROCESSING', event: 'delivered' });
    expect(delivered).toMatchObject({ from: 'sending', state: 'done', status: 'SUCCESS', terminal: true });

    const failedThenRefund = advanceSwapOrderStatus({ status: 'FAILED', event: 'refunded' });
    expect(failedThenRefund).toMatchObject({ state: 'refund', status: 'REFUNDED', terminal: true });

    const pendingFailed = advanceSwapOrderStatus({ status: 'PENDING_DEPOSIT', event: 'failed' });
    expect(pendingFailed).toMatchObject({ state: 'failed', status: 'FAILED', terminal: true });
  });

  it('终态再前进或未知事件抛 SWAP_ORDER_ILLEGAL_TRANSITION（带 from/event，不静默改写）', () => {
    const fromDone = catchError(() => advanceSwapOrderStatus({ status: 'SUCCESS', event: 'deposit_detected' }));
    expect(fromDone).toMatchObject({ code: 'SWAP_ORDER_ILLEGAL_TRANSITION', from: 'done', event: 'deposit_detected' });

    const refundedTwice = catchError(() => advanceSwapOrderStatus({ status: 'REFUNDED', event: 'refunded' }));
    expect(refundedTwice.code).toBe('SWAP_ORDER_ILLEGAL_TRANSITION');

    const unknownEvent = catchError(() => advanceSwapOrderStatus({ status: 'PROCESSING', event: 'teleported' }));
    expect(unknownEvent).toMatchObject({ code: 'SWAP_ORDER_ILLEGAL_TRANSITION', from: 'sending', event: 'teleported' });

    expect(SWAP_ORDER_STATES.DONE).toBe('done');
  });
});

describe('swap 订单轮询停止条件', () => {
  const base = { walletId: 'w1', depositAddress: '0xdeposit', fromSymbol: 'ETH', toSymbol: 'USDC' };

  it('在途订单继续轮询；终态且无后续交付则停止', () => {
    expect(decideSwapOrderPolling({ ...base, status: 'PENDING_DEPOSIT' }))
      .toMatchObject({ poll: true, reason: 'in_flight', state: 'pending', terminal: false });
    expect(decideSwapOrderPolling({ ...base, status: 'PROCESSING' }))
      .toMatchObject({ poll: true, reason: 'in_flight', state: 'sending' });
    expect(decideSwapOrderPolling({ ...base, status: 'SUCCESS' }))
      .toMatchObject({ poll: false, reason: 'terminal', state: 'done', terminal: true });
    expect(decideSwapOrderPolling({ ...base, status: 'REFUNDED' }))
      .toMatchObject({ poll: false, reason: 'terminal', state: 'refund' });
  });

  it('终态但还有后续交付（followUpRefSwap）→ 继续轮询，直到后续执行完毕', () => {
    const pendingFollow = {
      ...base,
      status: 'SUCCESS',
      followUpRefSwap: { tokenIn: 'prl', tokenOut: 'usdc', amountUsdcRaw: '100' }
    };
    expect(decideSwapOrderPolling(pendingFollow))
      .toMatchObject({ poll: true, reason: 'pending_follow_up', state: 'done', terminal: true });
    expect(decideSwapOrderPolling({ ...pendingFollow, followUpExecuted: true }))
      .toMatchObject({ poll: false, reason: 'terminal' });
  });

  it('后续交付失败（followUpFailed）→ 停止自动轮询，交给用户手动续跑', () => {
    const failedFollow = {
      ...base,
      status: 'SUCCESS',
      followUpFailed: true,
      followUpBridgeOut: { recipient: 'alice.near', expectedInRaw: '1' }
    };
    expect(decideSwapOrderPolling(failedFollow))
      .toMatchObject({ poll: false, reason: 'terminal', state: 'done' });
  });

  it('没有充值地址 / 非法订单不轮询（不是本应用创建的订单）', () => {
    expect(decideSwapOrderPolling(null)).toMatchObject({ poll: false, reason: 'invalid_order' });
    expect(decideSwapOrderPolling({ ...base, depositAddress: '   ' }))
      .toMatchObject({ poll: false, reason: 'no_deposit_address', state: 'pending' });
    expect(decideSwapOrderPolling({ ...base, status: 'SUCCESS', depositAddress: '' }))
      .toMatchObject({ poll: false, reason: 'no_deposit_address' });
  });

  it('未知状态按在途处理（宁可多查一次，不假装完成）', () => {
    expect(decideSwapOrderPolling({ ...base, status: 'SOMETHING_NEW' }))
      .toMatchObject({ poll: true, reason: 'in_flight', state: 'pending', terminal: false });
  });
});
