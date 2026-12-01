import { describe, expect, it } from 'vitest';
import {
  resolveCanonicalChainKey,
  resolveWalletChainBalance,
  validateSufficientChainBalance
} from '../../src/domain/amounts/balance-guard.mjs';

const ALIASES = { ethereum: 'eth', bnb: 'bsc', matic: 'pol', solana: 'sol', pearl: 'prl' };
const GAS = { eth: 0.0015, bsc: 0.0005, pol: 0.05, sol: 0.002, prl: 0.003, near: 0.002 };
const deps = {
  aliases: ALIASES,
  gasReserve: (key) => GAS[key] || 0,
  translate: (zh, en) => en || zh,
  lang: 'en'
};

const wallet = {
  nearBalance: 2,
  balance: 3,
  nativeBalances: { near: 2, prl: 3, eth: 1, bsc: 1, pol: 1, sol: 1, btc: 1 },
  multiBalances: { eth: 1, bsc: 1, pol: 1, sol: 1, btc: 1 }
};

describe('链别名归一', () => {
  it('去空格/小写 + 别名表，未知链保留原值', () => {
    expect(resolveCanonicalChainKey('  ETHEREUM  ', ALIASES)).toBe('eth');
    expect(resolveCanonicalChainKey('MATIC', ALIASES)).toBe('pol');
    expect(resolveCanonicalChainKey('doge', ALIASES)).toBe('doge');
    expect(resolveCanonicalChainKey(null, ALIASES)).toBe('');
  });
});

describe('钱包链余额解析（数值口径）', () => {
  it('near 优先 nearBalance，prl 优先 balance，其余读 multiBalances/nativeBalances', () => {
    expect(resolveWalletChainBalance(wallet, 'near', { aliases: ALIASES })).toBe(2);
    expect(resolveWalletChainBalance(wallet, 'pearl', { aliases: ALIASES })).toBe(3);
    expect(resolveWalletChainBalance(wallet, 'ETH', { aliases: ALIASES })).toBe(1);
    expect(resolveWalletChainBalance(wallet, 'solana', { aliases: ALIASES })).toBe(1);
  });

  it('bsc 兼容 bnb 键；multiBalances 优先于 nativeBalances', () => {
    expect(resolveWalletChainBalance({ multiBalances: { bnb: 7 } }, 'bsc', { aliases: ALIASES })).toBe(7);
    expect(resolveWalletChainBalance({ nativeBalances: { bsc: 8 } }, 'bsc', { aliases: ALIASES })).toBe(8);
    expect(resolveWalletChainBalance({ multiBalances: { eth: 4 }, nativeBalances: { eth: 9 } }, 'eth', { aliases: ALIASES })).toBe(4);
  });

  it('空钱包/非法值/原型键按 0（不抛出、不读原型链）', () => {
    expect(resolveWalletChainBalance(null, 'eth')).toBe(0);
    expect(resolveWalletChainBalance({ nativeBalances: { eth: 'abc' } }, 'eth')).toBe(0);
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(resolveWalletChainBalance(wallet, key, { aliases: ALIASES })).toBe(0);
    }
  });
});

describe('发送前置余额校验：本地判定 + 已知答案文案', () => {
  it('原生币含 Gas 预留：2 NEAR 余额、0.5 转账、0.002 预留 → 通过', () => {
    const res = validateSufficientChainBalance({
      wallet, chain: 'near', tokenSymbol: 'NEAR', amount: 0.5, isNative: true
    }, deps);
    expect(res).toEqual({ ok: true, available: 2, required: 0.502, gasBuffer: 0.002 });
  });

  it('刚好吃掉 Gas 预留 → 拒绝，文案 4 位小数且双语齐全', () => {
    let error = null;
    try {
      validateSufficientChainBalance({ wallet, chain: 'ethereum', tokenSymbol: 'ETH', amount: 0.999, isNative: true }, deps);
    } catch (err) {
      error = err;
    }
    expect(error.code).toBe('INSUFFICIENT_BALANCE');
    expect(error.message).toBe('Insufficient ETH (Available: 1.0000 ETH)');
    expect(error.zhMessage).toBe('ETH 余额不足 (当前可用: 1.0000 ETH)');
    expect(error.available).toBe(1);
    expect(error.required).toBe(0.999 + 0.0015);
  });

  it('zh 语言下裸 message 用中文；tokenBalance 显式覆盖钱包快照', () => {
    expect(() => validateSufficientChainBalance({
      wallet: { nativeBalances: { sol: 0 } }, chain: 'solana', tokenSymbol: 'SOL', amount: 0.5, tokenBalance: 0.1
    }, { ...deps, lang: 'zh' })).toThrowError('SOL 余额不足 (当前可用: 0.1000 SOL)');
  });

  it('原型链键不穿透：tokenBalance 给定可放行，isNative 无余额时按 0 拒绝', () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
      const res = validateSufficientChainBalance({ wallet, chain: key, tokenSymbol: 'TEST', amount: 0.5, tokenBalance: 10 }, deps);
      expect(res.ok).toBe(true);
      expect(res.gasBuffer).toBe(0);
      expect(() => validateSufficientChainBalance({ wallet, chain: key, tokenSymbol: 'TEST', amount: 0.5, isNative: true }, deps))
        .toThrowError(/0\.0000\s+TEST/);
    }
  });

  it('allowZeroAmount：0 放行、负数拒绝；非法金额走 translate', () => {
    const zero = validateSufficientChainBalance({ wallet, chain: 'eth', tokenSymbol: 'ETH', amount: 0, tokenBalance: 1, allowZeroAmount: true }, deps);
    expect(zero.ok).toBe(true);
    expect(() => validateSufficientChainBalance({ wallet, chain: 'eth', amount: -1, allowZeroAmount: true }, deps))
      .toThrowError('Enter a valid positive amount');
    expect(() => validateSufficientChainBalance({ wallet, chain: 'eth', amount: 'abc', tokenBalance: 1 }, deps))
      .toThrowError('Enter a valid positive amount');
  });

  it('gasBuffer 显式覆盖优先于链默认预留', () => {
    const res = validateSufficientChainBalance({
      wallet, chain: 'pol', tokenSymbol: 'POL', amount: 0.9, isNative: true, gasBuffer: 0.05
    }, deps);
    expect(res.gasBuffer).toBe(0.05);
    expect(res.required).toBeCloseTo(0.95, 12);
  });
});
