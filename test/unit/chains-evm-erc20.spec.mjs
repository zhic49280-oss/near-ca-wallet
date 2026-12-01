// Chains 层 · ERC-20 ABI：真实调用 erc20.mjs，与 ethers Interface（标准库实现）逐字节对照。
// 选择器与 calldata 都是公开已知答案；同时钉住 transfer.mjs / call.mjs 的兼容出口不再自带第二份编码。
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import {
  ARC_USDC_PRECOMPILE,
  ERC20_APPROVE_SELECTOR,
  ERC20_TRANSFER_SELECTOR,
  EVM_NATIVE_TOKEN_SENTINEL,
  assertPositiveBaseUnits,
  encodeErc20ApproveCalldata,
  encodeErc20TransferCalldata,
  isNativeEvmToken,
  isValidEvmAddress,
  planEvmDexApproval
} from '../../src/chains/evm/erc20.mjs';
import {
  encodeErc20TransferData
} from '../../src/chains/evm/transfer.mjs';
import {
  encodeErc20ApproveData,
  planEvmApproval
} from '../../src/chains/evm/call.mjs';

const require = createRequire(import.meta.url);
const ethers = require('../../ethers.umd.min.js');

const RECIPIENT = '0x3535353535353535353535353535353535353535';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const ROUTER = '0x1111111254EEB25477B68fb85Ed929f73A960582';
const MAX_UINT256 = (1n << 256n) - 1n;

const transferIface = new ethers.Interface(['function transfer(address to, uint256 value) returns (bool)']);
const approveIface = new ethers.Interface(['function approve(address spender, uint256 amount) returns (bool)']);

describe('ERC-20 · 选择器与已知答案', () => {
  it('选择器是标准 ABI 值：transfer=0xa9059cbb / approve=0x095ea7b3', () => {
    expect(ERC20_TRANSFER_SELECTOR).toBe('0xa9059cbb');
    expect(ERC20_APPROVE_SELECTOR).toBe('0x095ea7b3');
    expect(encodeErc20TransferCalldata({ to: RECIPIENT, amountRaw: '1' }).slice(0, 10)).toBe('0xa9059cbb');
    expect(encodeErc20ApproveCalldata({ spender: ROUTER, amountRaw: '0' }).slice(0, 10)).toBe('0x095ea7b3');
  });

  it('transfer calldata：地址左补 12 字节、金额 32 字节大端', () => {
    const data = encodeErc20TransferCalldata({ to: RECIPIENT, amountRaw: '1000000' });
    expect(data).toBe(
      '0xa9059cbb' +
        '000000000000000000000000' + RECIPIENT.slice(2) +
        '00000000000000000000000000000000000000000000000000000000000f4240'
    );
    expect(data.length).toBe(2 + 8 + 64 + 64);
    expect(encodeErc20TransferCalldata({ to: RECIPIENT, amountRaw: MAX_UINT256.toString() }).slice(-64)).toBe('f'.repeat(64));
  });

  it('approve calldata：额度 0（USDT 归零）与 max uint256 都能编码', () => {
    const zero = encodeErc20ApproveCalldata({ spender: ROUTER, amountRaw: '0' });
    expect(zero.slice(10, 74)).toBe('000000000000000000000000' + ROUTER.slice(2).toLowerCase());
    expect(zero.slice(-64)).toBe('0'.repeat(64));
    expect(encodeErc20ApproveCalldata({ spender: ROUTER, amountRaw: MAX_UINT256 }).slice(-64)).toBe('f'.repeat(64));
  });
});

describe('ERC-20 · 与 ethers Interface 逐字节一致（重复实现一致性）', () => {
  it('transfer：3 个地址 × 3 个金额全部命中标准库输出', () => {
    const recipients = [RECIPIENT, USDC, '0x000000000000000000000000000000000000dEaD'];
    const amounts = ['1', '1000000', MAX_UINT256.toString()];
    for (const to of recipients) {
      for (const amountRaw of amounts) {
        const mine = encodeErc20TransferCalldata({ to, amountRaw });
        const library = transferIface.encodeFunctionData('transfer', [to, BigInt(amountRaw)]);
        expect(mine).toBe(library);
        // 兼容出口（旧 070/适配器调用）给出同一字节
        expect(encodeErc20TransferData({ ethers, to, amountRaw })).toBe(library);
      }
    }
  });

  it('approve：含 0 额度与大写校验和地址，与标准库输出一致', () => {
    for (const amountRaw of ['0', '1', '150000000']) {
      const mine = encodeErc20ApproveCalldata({ spender: USDC, amountRaw });
      expect(mine).toBe(approveIface.encodeFunctionData('approve', [USDC, BigInt(amountRaw)]));
      expect(encodeErc20ApproveData({ ethers, spender: USDC, amountRaw })).toBe(mine);
    }
  });

  it('planEvmApproval 生成的 approve 步骤 calldata 与标准库一致（USDT 归还零 + 授权两笔）', () => {
    const USDT_TOKEN = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
    const plan = planEvmApproval({ tokenAddress: USDT_TOKEN, spender: ROUTER, amountRaw: '500', currentAllowance: 7n });
    expect(plan.steps.map((step) => step.purpose)).toEqual(['approve-reset', 'approve']);
    expect(plan.steps[0].data).toBe(approveIface.encodeFunctionData('approve', [ROUTER, 0n]));
    expect(plan.steps[1].data).toBe(approveIface.encodeFunctionData('approve', [ROUTER, 500n]));
    // 不需要 ethers：纯编码路径不得再依赖签名库
    expect(planEvmApproval({ tokenAddress: USDC, spender: ROUTER, amountRaw: '5', currentAllowance: 0n }).steps[0].data)
      .toBe(approveIface.encodeFunctionData('approve', [ROUTER, 5n]));
  });
});

describe('ERC-20 · 输入校验（拒绝而不是猜）', () => {
  it('金额必须是正整数最小单位：0/负数/小数/非数字全部拒绝', () => {
    for (const bad of ['0', '0.5', '-1', 'abc', '']) {
      expect(() => encodeErc20TransferCalldata({ to: RECIPIENT, amountRaw: bad })).toThrowError(
        expect.objectContaining({ name: 'EvmTransferError' })
      );
    }
    expect(() => assertPositiveBaseUnits('0')).toThrowError(expect.objectContaining({ code: 'EVM_AMOUNT_TOO_SMALL' }));
    expect(assertPositiveBaseUnits('1')).toBe(1n);
    expect(() => assertPositiveBaseUnits((1n << 256n).toString())).toThrowError(
      expect.objectContaining({ code: 'EVM_AMOUNT_OUT_OF_RANGE' })
    );
  });

  it('地址必须是 0x + 40 hex：短地址/无前缀/非十六进制都拒绝', () => {
    for (const bad of ['0x1234', RECIPIENT.slice(2), `${RECIPIENT}00`, '0xzz']) {
      expect(isValidEvmAddress(bad)).toBe(false);
      expect(() => encodeErc20TransferCalldata({ to: bad, amountRaw: '1' })).toThrowError(
        expect.objectContaining({ code: 'EVM_TO_INVALID' })
      );
      expect(() => encodeErc20ApproveCalldata({ spender: bad, amountRaw: '1' })).toThrowError(
        expect.objectContaining({ code: 'EVM_SPENDER_INVALID' })
      );
    }
    expect(isValidEvmAddress(RECIPIENT)).toBe(true);
    expect(isValidEvmAddress(USDC)).toBe(true);
  });

  it('approve 允许 0 但不允许负数（归零授权是合法操作）', () => {
    expect(() => encodeErc20ApproveCalldata({ spender: ROUTER, amountRaw: '-1' })).toThrowError(
      expect.objectContaining({ code: 'EVM_APPROVAL_AMOUNT_INVALID' })
    );
    expect(encodeErc20ApproveCalldata({ spender: ROUTER, amountRaw: '0' }).slice(-64)).toBe('0'.repeat(64));
  });
});

describe('ERC-20 · 原生币判定与兑换授权规划', () => {
  it('原生哨兵 / Arc 预编译 / 空值都算原生，ERC-20 地址不算', () => {
    expect(isNativeEvmToken(null)).toBe(true);
    expect(isNativeEvmToken('')).toBe(true);
    expect(isNativeEvmToken(EVM_NATIVE_TOKEN_SENTINEL)).toBe(true);
    expect(isNativeEvmToken(ARC_USDC_PRECOMPILE.toUpperCase().replace('0X', '0x'))).toBe(true);
    expect(isNativeEvmToken(USDC)).toBe(false);
  });

  it('planEvmDexApproval：ERC-20 授权 srcToken+to；Arc 原生走预编译；其它原生不授权', () => {
    expect(planEvmDexApproval({ srcToken: USDC, isNative: false, to: ROUTER, amountRaw: '77' })).toEqual({
      approvalToken: USDC,
      spender: ROUTER,
      approvalAmount: '77'
    });
    expect(planEvmDexApproval({ srcToken: '', isNative: true, isArcMainnet: true, to: ROUTER, amountRaw: '77' })).toEqual({
      approvalToken: ARC_USDC_PRECOMPILE,
      spender: ROUTER,
      approvalAmount: '77'
    });
    expect(planEvmDexApproval({ srcToken: '', isNative: true, isArcMainnet: false, to: ROUTER, amountRaw: '77' })).toEqual({
      approvalToken: null,
      spender: null,
      approvalAmount: '77'
    });
    // spender 显式给出时优先于 to（LI.FI 的 approvalAddress）
    expect(planEvmDexApproval({ srcToken: USDC, spender: USDC, to: ROUTER, amountRaw: '1' }).spender).toBe(USDC);
  });
});
