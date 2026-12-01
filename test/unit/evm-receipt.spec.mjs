import { describe, it, expect } from 'vitest';
import {
  EVM_ERROR_STRING_SELECTOR,
  EVM_PANIC_SELECTOR,
  classifyEvmReceipt,
  confirmEvmTxOrThrow,
  decodeEvmRevertData,
  extractEvmRevertReason,
  settleEvmTxResponse,
  waitForEvmTxConfirmation
} from '../../src/chains/evm/receipt.mjs';

// 已知答案：abi.encodeWithSelector(Error(string), 'Insufficient balance')
const REVERT_INSUFFICIENT_BALANCE =
  '0x08c379a0' +
  '0000000000000000000000000000000000000000000000000000000000000020' +
  '0000000000000000000000000000000000000000000000000000000000000014' +
  '496e73756666696369656e742062616c616e6365000000000000000000000000';
// 已知答案：Panic(0x11) = arithmetic overflow/underflow
const REVERT_PANIC_OVERFLOW = '0x4e487b71' + '0000000000000000000000000000000000000000000000000000000000000011';

function asyncError(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

describe('EVM revert 数据解码（已知答案）', () => {
  it('Error(string) → 明文原因', () => {
    expect(decodeEvmRevertData(REVERT_INSUFFICIENT_BALANCE)).toEqual({
      kind: 'error',
      selector: EVM_ERROR_STRING_SELECTOR,
      message: 'Insufficient balance'
    });
  });

  it('Panic(uint256) → 语义化原因', () => {
    const decoded = decodeEvmRevertData(REVERT_PANIC_OVERFLOW);
    expect(decoded.kind).toBe('panic');
    expect(decoded.selector).toBe(EVM_PANIC_SELECTOR);
    expect(decoded.panicCode).toBe(0x11);
    expect(decoded.message).toBe('panic: arithmetic overflow/underflow');
  });

  it('自定义 error → 只报选择器（不编造原因）', () => {
    expect(decodeEvmRevertData('0xdeadbeef' + '00'.repeat(32))).toEqual({
      kind: 'custom',
      selector: '0xdeadbeef',
      message: 'custom error 0xdeadbeef'
    });
  });

  it('空/截断数据返回 null', () => {
    expect(decodeEvmRevertData('')).toBeNull();
    expect(decodeEvmRevertData('0x08c379a0')).toBeNull();
    expect(decodeEvmRevertData(null)).toBeNull();
  });

  it('从嵌套错误结构里挖出 revert 原因', () => {
    const wrapped = { code: 'CALL_EXCEPTION', info: { error: { data: REVERT_INSUFFICIENT_BALANCE } } };
    expect(extractEvmRevertReason(wrapped).message).toBe('Insufficient balance');
    expect(extractEvmRevertReason({ message: 'no data' })).toBeNull();
  });
});

describe('EVM 回执状态判定（已知答案）', () => {
  it('status 的四种写法与缺省字段', () => {
    expect(classifyEvmReceipt({ status: '0x1' })).toBe('success');
    expect(classifyEvmReceipt({ status: 1 })).toBe('success');
    expect(classifyEvmReceipt({ status: true })).toBe('success');
    expect(classifyEvmReceipt({ status: '0x0' })).toBe('reverted');
    expect(classifyEvmReceipt({ status: 0 })).toBe('reverted');
    expect(classifyEvmReceipt({ blockNumber: 123 })).toBe('success');
    expect(classifyEvmReceipt({})).toBe('pending');
    expect(classifyEvmReceipt(null)).toBe('unknown');
  });
});

describe('EVM 确认轮询与超时', () => {
  it('轮询到成功回执即返回（不睡满超时）', async () => {
    const seen = [];
    const receipts = [null, null, { status: '0x1', blockNumber: 5 }];
    const result = await waitForEvmTxConfirmation({
      txHash: '0xabc',
      getReceipt: async (hash) => {
        seen.push(hash);
        return receipts.shift() || null;
      },
      timeoutMs: 60_000,
      pollMs: 0,
      sleep: async () => {}
    });
    expect(result.status).toBe('0x1');
    expect(seen).toHaveLength(3);
    expect(seen.every((h) => h === '0xabc')).toBe(true);
  });

  it('revert 回执立即抛 EVM_TX_REVERTED', async () => {
    let caught = null;
    try {
      await waitForEvmTxConfirmation({
        txHash: '0xdead',
        getReceipt: async () => ({ status: '0x0', blockNumber: 7 }),
        timeoutMs: 60_000,
        pollMs: 0,
        sleep: async () => {}
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('EVM_TX_REVERTED');
    expect(caught.txHash).toBe('0xdead');
  });

  it('超时返回 null；confirm 则抛 EVM_RECEIPT_TIMEOUT', async () => {
    let now = 0;
    const clock = () => now;
    const sleep = async (ms) => {
      now += ms;
    };
    const timedOut = await waitForEvmTxConfirmation({
      txHash: '0x1',
      getReceipt: async () => null,
      timeoutMs: 5000,
      pollMs: 1800,
      sleep,
      now: clock
    });
    expect(timedOut).toBeNull();

    now = 0;
    let caught = null;
    try {
      await confirmEvmTxOrThrow({ txHash: '0x2', getReceipt: async () => null, timeoutMs: 3000, pollMs: 1000, sleep, now: clock });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('EVM_RECEIPT_TIMEOUT');
    expect(caught.txHash).toBe('0x2');
  });

  it('无交易哈希：wait 返回 null，confirm 抛 EVM_TX_HASH_MISSING', async () => {
    expect(await waitForEvmTxConfirmation({ txHash: '', getReceipt: async () => ({ status: '0x1' }) })).toBeNull();
    let caught = null;
    try {
      await confirmEvmTxOrThrow({ txHash: '', getReceipt: async () => ({ status: '0x1' }) });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('EVM_TX_HASH_MISSING');
  });
});

describe('EVM 授权响应落地（ethers txResponse）', () => {
  it('wait(1) 成功 → 直接返回回执，不再轮询', async () => {
    const receipt = { status: '0x1', blockNumber: 9 };
    const result = await settleEvmTxResponse({
      txResponse: { hash: '0xfeed', wait: async (n) => (n === 1 ? receipt : null) },
      getReceipt: async () => {
        throw new Error('should not poll');
      }
    });
    expect(result).toBe(receipt);
  });

  it('wait(1) 抛 CALL_EXCEPTION → EVM_TX_REVERTED 且带 revert 原因', async () => {
    const err = new Error('execution reverted');
    err.code = 'CALL_EXCEPTION';
    err.data = REVERT_INSUFFICIENT_BALANCE;
    let caught = null;
    try {
      await settleEvmTxResponse({ txResponse: { hash: '0xbeef', wait: async () => { throw err; } }, getReceipt: async () => null });
    } catch (e) {
      caught = e;
    }
    expect(caught.code).toBe('EVM_TX_REVERTED');
    expect(caught.revertReason.message).toBe('Insufficient balance');
  });

  it('wait(1) 网络失败 → 退回回执轮询；轮询也没结果则 EVM_RECEIPT_TIMEOUT', async () => {
    const polled = [{ status: '0x1', blockNumber: 11 }];
    const receipt = await settleEvmTxResponse({
      txResponse: { hash: '0xcafe', wait: async () => Promise.reject(asyncError('TIMEOUT')) },
      getReceipt: async () => polled.shift() || null,
      timeoutMs: 5000,
      pollMs: 0,
      sleep: async () => {}
    });
    expect(receipt.blockNumber).toBe(11);

    let caught = null;
    try {
      await settleEvmTxResponse({
        txResponse: { hash: '0xcafe' },
        getReceipt: async () => null,
        timeoutMs: 10,
        pollMs: 10,
        sleep: async () => {}
      });
    } catch (err) {
      caught = err;
    }
    expect(caught.code).toBe('EVM_RECEIPT_TIMEOUT');
  });
});
