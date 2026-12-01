import { describe, expect, it } from 'vitest';
import { resolveSendConfirmView } from '../../src/app/components/SendFormPanelModel.jsx';

/**
 * 发送 sheet 确认按钮态（`resolveSendConfirmView`）的真实行为测试。
 *
 * 红线：先校验余额再发网络请求——金额超过「扣 Gas 预留后的可用余额」时按钮必须禁用，
 * 并把「币种 余额不足 (当前可用: X 币种)」作为按钮文案就地展示（不再依赖点击后的 toast）。
 * 未知余额（同步中）不得伪造"余额不足"，保持可点击（执行前的 planSendSubmission 仍会拦截）。
 */
const zh = (z) => z;
const en = (_z, e) => e;

describe('resolveSendConfirmView', () => {
  it('空表单保持可点击并使用默认文案（中/英）', () => {
    expect(resolveSendConfirmView({}, zh)).toEqual({ disabled: false, label: '确认发送' });
    expect(resolveSendConfirmView({}, en)).toEqual({ disabled: false, label: 'Confirm send' });
  });

  it('金额小于等于可用余额时可点击', () => {
    const vm = { amount: '5', available: 10, availableEffective: 10, availableText: '10', symbol: 'NEAR' };
    expect(resolveSendConfirmView(vm, zh)).toEqual({ disabled: false, label: '确认发送' });
    // 边界：等于余额不算不足
    expect(resolveSendConfirmView({ ...vm, amount: '10' }, zh).disabled).toBe(false);
  });

  it('金额超过可用余额时禁用并带「当前可用」中文文案', () => {
    const view = resolveSendConfirmView({ amount: '9.99', available: 9.5, availableEffective: 9.5, availableText: '9.5', symbol: 'NEAR' }, zh);
    expect(view.disabled).toBe(true);
    expect(view.label).toBe('NEAR 余额不足 (当前可用: 9.5 NEAR)');
    expect(view.label).toContain('余额不足 (当前可用:');
  });

  it('英文文案跟随语言函数', () => {
    const view = resolveSendConfirmView({ amount: '9.99', available: 9.5, availableEffective: 9.5, availableText: '9.5', symbol: 'NEAR' }, en);
    expect(view.disabled).toBe(true);
    expect(view.label).toBe('NEAR balance insufficient (available: 9.5 NEAR)');
  });

  it('原生币按扣 Gas 预留后的可用余额判定（availableEffective 优先于 available）', () => {
    const vm = { amount: '9.8', available: 10, availableEffective: 9.5, availableText: '9.5', symbol: 'NEAR' };
    expect(resolveSendConfirmView(vm, zh).disabled).toBe(true);
    // 同额但无 Gas 预留时放行，证明取的是 availableEffective
    expect(resolveSendConfirmView({ ...vm, availableEffective: 10 }, zh).disabled).toBe(false);
  });

  it('余额未知（同步中）不伪造余额不足', () => {
    const view = resolveSendConfirmView({ amount: '999999', available: null, availableEffective: null, availableText: '', symbol: 'PRL' }, zh);
    expect(view).toEqual({ disabled: false, label: '确认发送' });
  });

  it('金额非法/为零时不禁用（交由执行前校验给文案）', () => {
    for (const amount of ['', '0', '-1', 'abc', null, undefined]) {
      const view = resolveSendConfirmView({ amount, available: 0, availableEffective: 0, availableText: '0', symbol: 'NEAR' }, zh);
      expect(view.disabled).toBe(false);
    }
  });

  it('发送中：按钮禁用并显示发送中文案', () => {
    expect(resolveSendConfirmView({ busy: true }, zh)).toEqual({ disabled: true, label: '发送中...' });
    expect(resolveSendConfirmView({ busy: true }, en)).toEqual({ disabled: true, label: 'Sending...' });
    // 发送中优先于余额判定（金额不足也不能显示余额文案）
    const busyInsuff = resolveSendConfirmView({ busy: true, amount: '99', available: 1, availableEffective: 1, availableText: '1', symbol: 'NEAR' }, zh);
    expect(busyInsuff).toEqual({ disabled: true, label: '发送中...' });
  });
});
