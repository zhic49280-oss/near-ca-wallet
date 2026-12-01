// 真实行为测试：src/infra/near-rpc-errors.mjs（确定性错误不换节点 / 传输层错误冷却换节点）。
import { describe, expect, it } from 'vitest';
import {
  isUnknownNearAccountError,
  isDeterministicNearRpcError,
  classifyNearRpcResponse
} from '../../src/infra/near-rpc-errors.mjs';

describe('NEAR RPC 错误归类（已知答案表）', () => {
  it.each([
    [{ status: 429 }, 'retry', 90_000],
    [{ status: 500 }, 'retry', 90_000],
    [{ status: 403 }, 'retry', 90_000],
    [{ ok: false, status: 404 }, 'retry', 30_000],
    [{ ok: true, status: 200, data: null }, 'retry', 0],
    [{ ok: true, status: 200, data: { error: { cause: { name: 'UNKNOWN_ACCOUNT' } } } }, 'success', 0],
    [{ ok: true, status: 200, data: { error: { message: 'MethodNotFound' } } }, 'success', 0],
    [{ ok: true, status: 200, data: { error: { message: 'timeout while viewing' } } }, 'retry', 30_000],
    [{ ok: true, status: 200, data: { result: { amount: '1' } } }, 'success', 0]
  ])('%j → %s', (resp, action, cooldownMs) => {
    const decision = classifyNearRpcResponse(resp);
    expect(decision.action).toBe(action);
    expect(decision.cooldownMs).toBe(cooldownMs);
  });

  it('UNKNOWN_ACCOUNT 识别：cause.name 或序列化文本，null 安全', () => {
    expect(isUnknownNearAccountError({ cause: { name: 'UNKNOWN_ACCOUNT' } })).toBe(true);
    expect(isUnknownNearAccountError({ message: 'account does not exist while viewing' })).toBe(true);
    expect(isUnknownNearAccountError({ message: 'boom' })).toBe(false);
    expect(isUnknownNearAccountError(null)).toBe(false);
  });

  it('确定性错误包含执行/合约/账户/宿主错误，但不含传输层超时', () => {
    expect(isDeterministicNearRpcError({ message: 'ExecutionError' })).toBe(true);
    expect(isDeterministicNearRpcError({ message: 'ContractExecutionError' })).toBe(true);
    expect(isDeterministicNearRpcError({ message: 'HostError' })).toBe(true);
    expect(isDeterministicNearRpcError({ message: 'UNKNOWN_ACCOUNT' })).toBe(true);
    expect(isDeterministicNearRpcError({ message: 'timeout' })).toBe(false);
  });
});
