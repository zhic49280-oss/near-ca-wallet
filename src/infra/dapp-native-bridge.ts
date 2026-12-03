// Infra 层 · 原生 DApp 浏览器壳桥（Capacitor NativeDAppBrowser 插件适配）。
// 边界：只做「能力探测 + 调用 + 失败降级」，不认识钱包、不签名、不解析业务载荷。
// 所有方法在插件缺失时安静返回（Web/PWA 下没有原生壳是正常状态）。
//
// 类型口径：能力探测顺序（host → globalThis → window）、返回值 true/false/null 逐字不变。

/** 单个 <script> 之外的原生插件方法入参（payload 一律字符串化后交给原生侧）。 */
export interface NativeDappResponsePayload {
  id: string;
  errorJson?: string;
  resultJson?: string;
}

/** Capacitor NativeDAppBrowser 插件最小可读面（方法可缺省）。 */
export interface NativeDappPlugin {
  setOverlayVisible?(args: { visible: boolean }): Promise<unknown> | unknown;
  emitProviderEvent?(args: { namespace: string; eventName: string; payload: string }): Promise<unknown> | unknown;
  sendResponse?(args: NativeDappResponsePayload): Promise<unknown> | unknown;
  openUrl?(args: { url: string; injectedScript: string }): Promise<unknown> | unknown;
  addListener?(eventName: string, handler: (...args: unknown[]) => unknown): unknown;
}

/** 宿主 Capacitor 全局最小可读面。 */
export interface NativeCapacitorHost {
  Capacitor?: { Plugins?: Record<string, unknown> | null } | null;
}

/** createNativeDappBridge 选项（测试可直接注入 plugin）。 */
export interface NativeDappBridgeOptions {
  host?: unknown;
  plugin?: NativeDappPlugin | null;
}

/** sendResponse 入参。 */
export interface NativeDappSendResponseInput {
  id?: unknown;
  result?: unknown;
  error?: unknown;
}

/** openUrl 入参。 */
export interface NativeDappOpenUrlInput {
  url?: unknown;
  injectedScript?: unknown;
}

/** 原生 DApp 浏览器桥对外表面（插件缺失时各方法安静降级）。 */
export interface NativeDappBridge {
  available(): boolean;
  plugin(): NativeDappPlugin | null;
  setOverlayVisible(visible: unknown): Promise<boolean>;
  emitProviderEvent(namespace: unknown, eventName: unknown, payload: unknown): Promise<boolean>;
  sendResponse(response?: NativeDappSendResponseInput): Promise<boolean>;
  openUrl(target?: NativeDappOpenUrlInput): Promise<boolean>;
  addListener(eventName: unknown, handler: (...args: unknown[]) => unknown): unknown | null;
  on(eventName: unknown, handler: (...args: unknown[]) => unknown): unknown | null;
}

function getPlugin(host: unknown): NativeDappPlugin | null {
  if (!host || !(host as NativeCapacitorHost).Capacitor) return null;
  const cap = (host as NativeCapacitorHost).Capacitor as { Plugins?: Record<string, unknown> | null };
  const plugin = cap.Plugins && cap.Plugins.NativeDAppBrowser;
  return plugin && typeof plugin === 'object' ? (plugin as NativeDappPlugin) : null;
}

function resolvePlugin(host: unknown, explicit: NativeDappPlugin | null): NativeDappPlugin | null {
  if (explicit) return explicit;
  // 浏览器里 Capacitor 可能挂在 window 或 globalThis（旧分片两者都判断过），都要认。
  const hosts: unknown[] = [host, (typeof globalThis !== 'undefined' ? globalThis : null), (typeof window !== 'undefined' ? window : null)];
  for (const candidate of hosts) {
    const plugin = getPlugin(candidate);
    if (plugin) return plugin;
  }
  return null;
}

/**
 * 创建原生壳桥。
 * @param options 测试可直接注入 plugin。
 */
export function createNativeDappBridge({ host = (typeof globalThis !== 'undefined' ? globalThis : null), plugin = null }: NativeDappBridgeOptions = {}): NativeDappBridge {
  const resolve = () => resolvePlugin(host, plugin);
  return {
    available() {
      return Boolean(resolve());
    },
    plugin() {
      return resolve();
    },
    async setOverlayVisible(visible: unknown): Promise<boolean> {
      const p = resolve();
      if (!p || typeof p.setOverlayVisible !== 'function') return false;
      try {
        await p.setOverlayVisible({ visible: Boolean(visible) });
        return true;
      } catch (_) {
        return false;
      }
    },
    async emitProviderEvent(namespace: unknown, eventName: unknown, payload: unknown): Promise<boolean> {
      const p = resolve();
      if (!p || typeof p.emitProviderEvent !== 'function') return false;
      try {
        await p.emitProviderEvent({ namespace: String(namespace), eventName: String(eventName), payload: String(payload) });
        return true;
      } catch (_) {
        return false;
      }
    },
    async sendResponse({ id, result, error }: NativeDappSendResponseInput = {}): Promise<boolean> {
      const p = resolve();
      if (!p || typeof p.sendResponse !== 'function') return false;
      const payload: NativeDappResponsePayload = { id: String(id) };
      if (error !== undefined) payload.errorJson = JSON.stringify(error);
      else payload.resultJson = JSON.stringify(result === undefined ? null : result);
      try {
        await p.sendResponse(payload);
        return true;
      } catch (_) {
        return false;
      }
    },
    async openUrl({ url, injectedScript }: NativeDappOpenUrlInput = {}): Promise<boolean> {
      const p = resolve();
      if (!p || typeof p.openUrl !== 'function') return false;
      await p.openUrl({ url: String(url), injectedScript: String(injectedScript || '') });
      return true;
    },
    /** 注册原生壳事件；插件缺失或事件名非法时返回 null（调用方按「无监听」处理）。 */
    addListener(eventName: unknown, handler: (...args: unknown[]) => unknown): unknown | null {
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
    on(eventName: unknown, handler: (...args: unknown[]) => unknown): unknown | null {
      return this.addListener(eventName, handler);
    }
  };
}
