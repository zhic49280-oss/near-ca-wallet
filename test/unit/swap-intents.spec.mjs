// 真实行为测试：src/domain/swap/intents.mjs（意图载荷形状 / 字符串金额 / memo 仅在非空时写入）。
import { describe, expect, it } from 'vitest';
import {
  createTransferIntent,
  createTokenDiffIntent,
  createFtWithdrawIntent,
  createNativeWithdrawIntent
} from '../../src/domain/swap/intents.mjs';

describe('intents 载荷构造', () => {
  it('transfer：receiver_id + tokens 原样传递', () => {
    const tokens = { 'nep141:wrap.near': '1000' };
    expect(createTransferIntent({ receiverId: 'alice.near', tokens })).toEqual({
      intent: 'transfer',
      receiver_id: 'alice.near',
      tokens
    });
  });

  it('token_diff：diff 原样传递', () => {
    expect(createTokenDiffIntent({ diff: { 'nep141:usdc.near': '-5' } })).toEqual({
      intent: 'token_diff',
      diff: { 'nep141:usdc.near': '-5' }
    });
  });

  it('ft_withdraw：金额一律字符串化，memo 非空才写入', () => {
    expect(createFtWithdrawIntent({ token: 'usdc.near', receiverId: 'bob.near', amount: 123 })).toEqual({
      intent: 'ft_withdraw',
      token: 'usdc.near',
      receiver_id: 'bob.near',
      amount: '123'
    });
    expect(createFtWithdrawIntent({ token: 'usdc.near', receiverId: 'bob.near', amount: 1, memo: 'hi' }).memo).toBe('hi');
    expect('memo' in createFtWithdrawIntent({ token: 'usdc.near', receiverId: 'bob.near', amount: 1, memo: '' })).toBe(false);
  });

  it('native_withdraw：金额字符串化', () => {
    expect(createNativeWithdrawIntent({ receiverId: 'bob.near', amount: 10n })).toEqual({
      intent: 'native_withdraw',
      receiver_id: 'bob.near',
      amount: '10'
    });
  });
});
