// UI 层 · 全局事件委派（click / change / 图片兜底 error）。
// 只做「找出 data-action → 按路由表取参数 → 调用旧层注入的处理器」，不持有任何业务状态。
// 处理器由调用方注入（旧层 IIFE 末尾把全部 handler 挂到 root），因此这里不 import 旧分片。
import { CLICK_ROUTES, CHANGE_ROUTES, resolveRoute, readArgs } from './route-table.mjs';

function emitMissing(fnName, onMissing) {
  if (typeof onMissing === 'function') onMissing(fnName);
}

/** 执行命中的路由：每一步按序调用，缺处理器跳过并告警（不静默、不伪造参数）。 */
export function runRoute(route, target, resolve, onMissing) {
  if (!route) return false;
  for (const step of route.calls) {
    const fn = typeof resolve === 'function' ? resolve(step.fn) : null;
    if (typeof fn !== 'function') {
      emitMissing(step.fn, onMissing);
      continue;
    }
    fn(...readArgs(target, step.args));
  }
  return true;
}

export function dispatchClick(event, resolve, onMissing) {
  const target = event && event.target && typeof event.target.closest === 'function'
    ? event.target.closest('[data-action]')
    : null;
  if (!target) return false;
  if (target.dataset && target.dataset.stop === '1') event.stopPropagation();
  const action = target.dataset ? target.dataset.action : '';
  return runRoute(resolveRoute(CLICK_ROUTES, action), target, resolve, onMissing);
}

export function dispatchChange(event, resolve, onMissing) {
  const target = event && event.target && typeof event.target.closest === 'function'
    ? event.target.closest('[data-action]')
    : null;
  if (!target || !target.dataset) return false;
  return runRoute(resolveRoute(CHANGE_ROUTES, target.dataset.action), target, resolve, onMissing);
}

/** 代币图标三级兜底：data-fb → data-fb2 → 隐藏图片并显示相邻占位节点。 */
export function handleTokenImageError(img) {
  if (!img || img.tagName !== 'IMG' || !img.classList || !img.classList.contains('token-img-fb')) return false;
  const fb = img.dataset ? img.dataset.fb : '';
  if (fb && !img.dataset.fbTried) {
    img.dataset.fbTried = '1';
    img.src = fb;
    return true;
  }
  const fb2 = img.dataset ? img.dataset.fb2 : '';
  if (fb2 && !img.dataset.fb2Tried) {
    img.dataset.fb2Tried = '1';
    img.src = fb2;
    return true;
  }
  img.style.display = 'none';
  if (img.nextElementSibling) img.nextElementSibling.style.display = 'block';
  return false;
}

/**
 * 绑定三类委派监听器。绑定闸门（是否已绑定 / 有没有 document）由调用方判定，
 * 这里不做全局状态，重复调用会重复绑定，必须由调用方用 boot-plan 的闸门兜住。
 */
export function attachDelegatedEvents({ doc, resolve, onMissing } = {}) {
  if (!doc || typeof doc.addEventListener !== 'function') return false;
  doc.addEventListener('click', (event) => { dispatchClick(event, resolve, onMissing); });
  doc.addEventListener('change', (event) => { dispatchChange(event, resolve, onMissing); });
  doc.addEventListener('error', (event) => { handleTokenImageError(event && event.target); }, true);
  return true;
}
