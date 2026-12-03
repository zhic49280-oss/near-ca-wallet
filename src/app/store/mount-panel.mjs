import { h, render } from 'preact';
import { isRealDomNode } from '../components/realDom.js';
import { isPanelSlotRegistered, setPanelProps } from './useWalletStore.js';

/**
 * 挂载或推送 Preact 面板属性：真实 DOM 且已注册 PanelSlot 时走 setPanelProps，
 * 未注册时直接 render；非真实 DOM（Node 最小桩）只同步已注册槽位并返回 false。
 */
export function mountPanel(containerEl, Component, props = {}) {
  if (!containerEl) return false;
  if (!isRealDomNode(containerEl)) {
    if (containerEl.id && isPanelSlotRegistered(containerEl.id)) setPanelProps(containerEl.id, props || {});
    return false;
  }
  if (containerEl.id && isPanelSlotRegistered(containerEl.id)) {
    setPanelProps(containerEl.id, props || {});
    return true;
  }
  render(h(Component, props || {}), containerEl);
  return true;
}
