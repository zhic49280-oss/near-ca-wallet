// UI 层 · Toast 与剪贴板提示（原 legacy/modules/core-helpers.mjs 的 Toast 部分）。
//
// Toast 挂载唯一实现是 Preact `mountToastBanner`（src/app/main.jsx），经旧全局
// `NearCAFramework` 取到同一份；没有 Preact/真实 DOM 时回退到 `#toast` 文本节点，
// 两者都不可用则静默返回（无 DOM 无提示，绝不伪造成功）。

import { $ } from './dom.mjs';
import { t } from './core-host.mjs';
import { mountPanel } from './mount-panel.mjs';
import { ToastBanner } from '../components/ui/ToastBanner.jsx';
import { legacyHostPort } from './host-ports.mjs';

let _toastTimer = null;
let _toastRaf = 0;

/** 单测用：清空定时器/帧句柄。 */
export function resetToastState() {
  if (_toastTimer) {
    clearTimeout(_toastTimer);
    _toastTimer = null;
  }
  if (_toastRaf && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(_toastRaf);
    _toastRaf = 0;
  }
}

function mountToast(hostEl, props) {
  const customMount = legacyHostPort('testHooks.framework')?.mountToastBanner;
  if (typeof customMount === 'function') return Boolean(customMount(hostEl, props));
  return mountPanel(hostEl, ToastBanner, props);
}

export function showToast(msg, tone = 'neutral') {
  const text = String(msg || '');
  let hostEl = $('toast-host');
  if (_toastTimer) {
    clearTimeout(_toastTimer);
    _toastTimer = null;
  }
  if (_toastRaf && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(_toastRaf);
    _toastRaf = 0;
  }
  // Node 单测注入的 document 桩没有 createElement/appendChild；此时不创建 toast 宿主（无 DOM 无提示）。
  const canMountToast = typeof document !== 'undefined' && document
    && typeof document.createElement === 'function'
    && document.body && typeof document.body.appendChild === 'function';
  if (canMountToast) {
    if (!hostEl && document.body) {
      hostEl = document.createElement('div');
      hostEl.id = 'toast-host';
      document.body.appendChild(hostEl);
    }
    if (hostEl) {
      const dismiss = () => {
        if (_toastTimer) {
          clearTimeout(_toastTimer);
          _toastTimer = null;
        }
        if (_toastRaf && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(_toastRaf);
          _toastRaf = 0;
        }
        mountToast(hostEl, { id: 'toast', message: text, visible: false, tone });
      };
      if (mountToast(hostEl, { id: 'toast', message: text, visible: false, tone, onDismiss: dismiss })) {
        if (typeof requestAnimationFrame === 'function') {
          void hostEl.offsetWidth;
          _toastRaf = requestAnimationFrame(() => {
            _toastRaf = 0;
            mountToast(hostEl, { id: 'toast', message: text, visible: true, tone, onDismiss: dismiss });
          });
        } else {
          mountToast(hostEl, { id: 'toast', message: text, visible: true, tone, onDismiss: dismiss });
        }
        _toastTimer = setTimeout(dismiss, 3200);
        return;
      }
    }
  }
  const toastEl = $('toast');
  if (toastEl) {
    toastEl.textContent = text;
    toastEl.setAttribute('data-tone', tone);
    toastEl.classList.add('show');
    _toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }
}

/** 复制文本并给出本地化提示；失败提示用户手动复制。 */
export async function copyText(text, label = '') {
  const str = String(text || '').trim();
  if (!str) return;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(str);
    } else if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    showToast(label ? `${t('已复制', 'Copied')}: ${label}` : t('已复制到剪贴板', 'Copied to clipboard'));
  } catch (_) {
    showToast(t('复制失败，请手动复制', 'Copy failed'));
  }
}
