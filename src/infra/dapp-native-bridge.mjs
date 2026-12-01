// Infra 层 · 原生 DApp 浏览器壳桥（Capacitor NativeDAppBrowser 插件适配）。
// 边界：只做「能力探测 + 调用 + 失败降级」，不认识钱包、不签名、不解析业务载荷。
// 所有方法在插件缺失时安静返回（Web/PWA 下没有原生壳是正常状态）。

function getPlugin(host) {
  if (!host || !host.Capacitor) return null;
  const cap = host.Capacitor;
  const plugin = cap.Plugins && cap.Plugins.NativeDAppBrowser;
  return plugin && typeof plugin === 'object' ? plugin : null;
}

function resolvePlugin(host, explicit) {
  if (explicit) return explicit;
  // 浏览器里 Capacitor 可能挂在 window 或 globalThis（旧分片两者都判断过），都要认。
  const hosts = [host, (typeof globalThis !== 'undefined' ? globalThis : null), (typeof window !== 'undefined' ? window : null)];
  for (const candidate of hosts) {
    const plugin = getPlugin(candidate);
    if (plugin) return plugin;
  }
  return null;
}

/**
 * @param {{ host?: object, plugin?: object }} options 测试可直接注入 plugin。
 */
export function createNativeDappBridge({ host = (typeof globalThis !== 'undefined' ? globalThis : null), plugin = null } = {}) {
  const resolve = () => resolvePlugin(host, plugin);
  return {
    available() {
      return Boolean(resolve());
    },
    plugin() {
      return resolve();
    },
    async setOverlayVisible(visible) {
      const p = resolve();
      if (!p || typeof p.setOverlayVisible !== 'function') return false;
      try {
        await p.setOverlayVisible({ visible: Boolean(visible) });
        return true;
      } catch (_) {
        return false;
      }
    },
    async emitProviderEvent(namespace, eventName, payload) {
      const p = resolve();
      if (!p || typeof p.emitProviderEvent !== 'function') return false;
      try {
        await p.emitProviderEvent({ namespace: String(namespace), eventName: String(eventName), payload: String(payload) });
        return true;
      } catch (_) {
        return false;
      }
    },
    async sendResponse({ id, result, error } = {}) {
      const p = resolve();
      if (!p || typeof p.sendResponse !== 'function') return false;
      const payload = { id: String(id) };
      if (error !== undefined) payload.errorJson = JSON.stringify(error);
      else payload.resultJson = JSON.stringify(result === undefined ? null : result);
      try {
        await p.sendResponse(payload);
        return true;
      } catch (_) {
        return false;
      }
    },
    async openUrl({ url, injectedScript } = {}) {
      const p = resolve();
      if (!p || typeof p.openUrl !== 'function') return false;
      await p.openUrl({ url: String(url), injectedScript: String(injectedScript || '') });
      return true;
    },
    /** 注册原生壳事件；插件缺失或事件名非法时返回 null（调用方按「无监听」处理）。 */
    addListener(eventName, handler) {
      const p = resolve();
      if (!p || typeof p.addListener !== 'function' || typeof handler !== 'function') return null;
      const name = String(eventName || '').trim();
      if (!name) return null;
      try {
        const handle = p.addListener(name, handler);
        return handle || null;
      } catch (_) {
        return null;
      }
    },
    /** addListener 的别名（语义相同）。 */
    on(eventName, handler) {
      return this.addListener(eventName, handler);
    }
  };
}
