/**
 * 发送表单确认按钮态的唯一实现（纯函数：不碰 DOM、不发请求、不读全局）。
 *
 * 单独成文件的原因：`.jsx` 组件文件带 JSX 语法，Node/Vitest 侧需要 Preact JSX 运行时才能载入；
 * 把判定逻辑放在无 JSX 的模块里，旧层与面板都能直接引用，测试也能真实调用它而不是读源码字符串。
 *
 * 红线：先校验余额再发网络请求。金额超过「扣 Gas 预留后的可用余额」时按钮必须禁用，并把
 * 「币种 余额不足 (当前可用: X 币种)」直接作为按钮文案展示；余额未知（同步中）不得伪造不足。
 */

/**
 * @param {object} vm send-form props（amount / available / availableEffective / availableText / symbol / busy）
 * @param {Function} t 语言函数 `t(zh, en)`
 * @returns {{ disabled: boolean, label: string }}
 */
export function resolveSendConfirmView(vm = {}, t = (zh) => zh) {
  const view = vm || {};
  const tr = typeof t === 'function' ? t : (zh) => zh;
  if (view.busy) return { disabled: true, label: tr('发送中...', 'Sending...') };

  const raw = String(view.amount === undefined || view.amount === null ? '' : view.amount).trim();
  const amount = Number(raw || 0);
  const symbol = String(view.symbol || '');
  const hasEffective = view.availableEffective !== null && view.availableEffective !== undefined && Number.isFinite(Number(view.availableEffective));
  const hasAvailable = view.available !== null && view.available !== undefined && Number.isFinite(Number(view.available));
  const limit = hasEffective ? Number(view.availableEffective) : (hasAvailable ? Number(view.available) : null);
  const availableText = String(view.availableText || '');

  if (Number.isFinite(amount) && amount > 0 && limit !== null && amount > limit) {
    const bal = `${availableText || '0'}${symbol ? ` ${symbol}` : ''}`;
    return {
      disabled: true,
      label: `${symbol} ${tr('余额不足', 'balance insufficient')} (${tr('当前可用', 'available')}: ${bal})`.trim()
    };
  }
  return { disabled: false, label: tr('确认发送', 'Confirm send') };
}

export default { resolveSendConfirmView };
