import { describe, expect, it, vi } from 'vitest';
import {
  getContractsDomainPorts,
  installBootContractsDomainPorts
} from '../../src/app/composition/contracts-ports-boot.mjs';
import { registerFeature as registerSwapFeature } from '../../src/app/composition/features/swap.mjs';
import {
  executeNearDclPoolSwap,
  executeNearRefFinanceSwap
} from '../../src/chains/shared/contracts-surface.ts';
import { createIntentsApiWithHostFactory } from '../../src/domain/swap/intents-api-boot.ts';
import { createBootIntentsHosts } from '../../src/domain/swap/intents-hosts-boot.ts';

describe('延迟分包冷启动端口回归', () => {
  it('只加载 Swap 分包、未打开 Limit 分包时，NEAR Ref/DCL 兑换不因缺少 limit 端口失败', async () => {
    installBootContractsDomainPorts();
    registerSwapFeature();

    const ports = getContractsDomainPorts();
    expect(typeof ports?.limit?.executeNearDclSwap).toBe('function');
    expect(typeof ports?.limit?.executeNearRefSwap).toBe('function');

    const wallet = {
      id: 'w-cold-start',
      nearAddress: 'alice.near',
      nearPublicKey: 'ed25519:test',
      nearPrivateKey: 'ed25519:test'
    };

    let dclErr = null;
    try {
      await executeNearDclPoolSwap({ wallet });
    } catch (err) {
      dclErr = err;
    }
    expect(dclErr).not.toBeNull();
    expect(dclErr?.code).not.toBe('LIMIT_EXECUTION_PORT_REQUIRED');
    expect(String(dclErr?.message || dclErr)).not.toContain('LIMIT_EXECUTION_PORT_REQUIRED');

    let refErr = null;
    try {
      await executeNearRefFinanceSwap({ wallet });
    } catch (err) {
      refErr = err;
    }
    expect(refErr).not.toBeNull();
    expect(refErr?.code).not.toBe('LIMIT_EXECUTION_PORT_REQUIRED');
    expect(String(refErr?.message || refErr)).not.toContain('LIMIT_EXECUTION_PORT_REQUIRED');
  });

  it('未挂载 Swap 扩展宿主时，首屏 intents 仍可直接查询 1Click 订单状态并提交充值哈希', async () => {
    const fetchStatus = vi.fn(async (addr) => ({
      ok: true,
      status: 'PENDING_DEPOSIT',
      depositAddress: addr,
      data: { status: 'PENDING_DEPOSIT' }
    }));
    const submitDeposit = vi.fn(async ({ depositAddress, txHash }) => ({
      ok: true,
      data: { depositAddress, txHash }
    }));
    const createOneClickService = vi.fn(() => ({ fetchStatus, submitDeposit }));

    const api = createIntentsApiWithHostFactory(
      {
        root: {},
        getInfra: () => ({ createOneClickService })
      },
      createBootIntentsHosts
    );

    const statusRes = await api.fetchSwapOrderStatus('dep-addr');
    expect(fetchStatus).toHaveBeenCalledWith('dep-addr');
    expect(statusRes).toMatchObject({ ok: true, status: 'PENDING_DEPOSIT' });

    const submitRes = await api.submitExternalDepositTxHash({
      depositAddress: 'dep-addr',
      txHash: 'tx-1'
    });
    expect(submitDeposit).toHaveBeenCalledWith({
      depositAddress: 'dep-addr',
      txHash: 'tx-1',
      nearSenderAccount: undefined
    });
    expect(submitRes).toMatchObject({ ok: true, data: { depositAddress: 'dep-addr', txHash: 'tx-1' } });
  });
});
