// Domain · WalletConnect 请求处理编排（传输侧闭环）：本地裁决 → 计划 → Chains 端口 → 回 DApp → 队列前移。
// 边界：只通过注入的 client（SDK 传输端口）/ 端口工厂 / ui 钩子动作；不读私钥、不发链上请求、
// 不做文案翻译（messages 为双语对，toastCode/toastError 由 UI 层给出最终文案）。
import { authorizeRequest, runWcRequest } from './wc-request.ts';
import type { EvmChainEntry, WalletRefInput, WcErrorPayload, WcRequestPorts, WcSessionLike } from './wc-request.ts';
import type { WcPendingRequestLike, WcSessionWalletStoreLike, WcWalletStateLike } from './wc-session.ts';

/** SDK 传输端口（respondSessionRequest / 队列游标 / 会话查询）。 */
export interface WcRequestFlowClient {
  respondSessionRequest(args: { topic?: string; response: unknown }): Promise<unknown>;
  _nexusShiftNextRequest?(): void;
  session?: { get(topic: string): unknown };
  [key: string]: unknown;
}

/** UI 钩子集合（未实现的钩子静默忽略）。 */
export type WcRequestFlowUi = Record<string, unknown>;

/** 编排端口（宿主能力全部注入；缺省值保持旧行为）。 */
export interface WcRequestFlowPorts {
  getState?: () => WcWalletStateLike | null;
  getClient?: () => WcRequestFlowClient | null;
  getWallet?: () => unknown;
  getWalletRef?: (wallet: unknown) => WalletRefInput;
  getSessionWallets?: (() => WcSessionWalletStoreLike | null) | null;
  buildPorts?: ((wallet: unknown) => { evmChains: EvmChainEntry[]; ports: WcRequestPorts }) | null;
  timeout?: (promise: Promise<unknown>, ms: number, message: string) => Promise<unknown>;
  timeoutMs?: number;
  messages?: Record<string, unknown>;
  lang?: () => 'zh' | 'en';
  ui?: WcRequestFlowUi;
}

/**
 * @param opts
 * @param opts.getState 读取钱包状态（wc.pendingRequest）
 * @param opts.getClient SDK 客户端（respondSessionRequest / _nexusShiftNextRequest）
 * @param opts.getWallet
 * @param opts.getWalletRef 钱包视图（地址/账户名）
 * @param opts.getSessionWallets 会话钱包 store 工厂（Infra 注入）
 * @param opts.buildPorts Chains 端口组合（Chains 层）
 * @param opts.timeout
 * @param opts.timeoutMs
 * @param opts.messages cancelled / signed / respondTimeout
 * @param opts.lang
 * @param opts.ui { renderCards, toastText, toastCode, toastError }
 */
export function createWcRequestFlow({
  getState = () => null,
  getClient = () => null,
  getWallet = () => null,
  getWalletRef = () => ({}),
  getSessionWallets = null,
  buildPorts = null,
  timeout = (promise: Promise<unknown>) => promise,
  timeoutMs = 12000,
  messages = {},
  lang = () => 'zh',
  ui = {}
}: WcRequestFlowPorts = {}) {
  const call = (name: string, ...args: unknown[]): unknown => {
    const fn = ui[name];
    if (typeof fn === 'function') return (fn as (...a: unknown[]) => unknown)(...args);
    return undefined;
  };
  const pairOf = (key: string): { zh: string; en: string } => (Array.isArray(messages[key])
    ? { zh: String((messages[key] as unknown[])[0] || ''), en: String((messages[key] as unknown[])[1] || '') }
    : { zh: '', en: '' });
  const textOf = (key: string): string => (lang() === 'en' ? pairOf(key).en : pairOf(key).zh);

  /** 队列游标前移（唯一实现仍是 client 上的 Domain 队列适配器）；没有适配器时直接清空待处理请求。 */
  function advance(st: WcWalletStateLike | null, client: WcRequestFlowClient | null): void {
    if (client && typeof client._nexusShiftNextRequest === 'function') {
      client._nexusShiftNextRequest();
      return;
    }
    if (st && st.wc) {
      st.wc.pendingRequest = null;
      call('renderCards');
    }
  }

  function respond(client: WcRequestFlowClient, ev: WcPendingRequestLike, payload: unknown, ms: number, swallow = true): Promise<unknown> | undefined {
    const task = timeout(client.respondSessionRequest({ topic: ev.topic, response: payload }), ms, 'Timeout');
    return swallow ? Promise.resolve(task).catch(() => {}) : task;
  }

  /**
   * 批准请求：未授权一律本地回错误码（0 次签名调用）；设备验证取消不发响应（请求保持待处理）。
   * setBusy(true/false) 由调用方映射到 UI 的 approving 状态（按钮禁用 + 「处理中...」）。
   */
  async function approveRequest({ setBusy = null }: { setBusy?: ((busy: boolean) => void) | null } = {}): Promise<void> {
    const st = getState();
    const client = getClient();
    const wallet = getWallet();
    const ev = st && st.wc ? st.wc.pendingRequest : null;
    if (!ev || !client || !wallet) return;

    const walletRef = getWalletRef(wallet);
    const store = typeof getSessionWallets === 'function' ? getSessionWallets() : null;
    const mapping = (store ? store.sync() : {}) as Record<string, string>;
    const session = (ev.topic && client.session && typeof client.session.get === 'function'
      ? client.session.get(ev.topic)
      : null) as WcSessionLike | null;
    const mappedWalletId = ev.topic ? (mapping[ev.topic] || '') : '';

    // 本地权限裁决：未授权会话 / 未批准链 / 未授权账户 / 不支持方法 → 直接回错误码。
    const authorized = authorizeRequest({ session, event: ev, walletRef, mappedWalletId });
    if (!authorized.ok) {
      call('toastCode', authorized.error);
      await respond(client, ev, {
        id: ev.id,
        jsonrpc: '2.0',
        error: { code: authorized.error.code, message: authorized.error.message }
      }, timeoutMs);
      advance(st, client);
      return;
    }

    if (typeof setBusy === 'function') setBusy(true);
    try {
      const build = buildPorts as (w: unknown) => { evmChains: EvmChainEntry[]; ports: WcRequestPorts };
      const { evmChains, ports } = build(wallet);
      const outcome = await runWcRequest({ event: ev, session, walletRef, mappedWalletId, evmChains, ports });
      if (outcome.cancelled) {
        // 设备原生验证被取消：不发响应，请求保持待处理（可重试批准或拒绝）。
        call('toastText', pairOf('cancelled'));
        return;
      }
      if (outcome.ok) {
        await timeout(client.respondSessionRequest({
          topic: ev.topic,
          response: { id: ev.id, jsonrpc: '2.0', result: outcome.result }
        }), timeoutMs, textOf('respondTimeout'));
        call('toastText', pairOf('signed'));
      } else {
        const failure = outcome.error as WcErrorPayload;
        await respond(client, ev, {
          id: ev.id,
          jsonrpc: '2.0',
          error: { code: failure.code, message: failure.message }
        }, 5000);
        call('toastCode', outcome.error);
      }
      advance(st, client);
    } catch (e) {
      const errLike = e as { code?: unknown; message?: unknown };
      if (ev.topic) {
        await respond(client, ev, {
          id: ev.id,
          jsonrpc: '2.0',
          error: { code: Number(errLike && errLike.code) || 4001, message: (errLike && errLike.message) || 'Execution failed' }
        }, 5000);
      }
      advance(st, client);
      call('toastError', e);
    } finally {
      if (typeof setBusy === 'function') setBusy(false);
    }
  }

  /** 拒绝请求：用户拒绝（4001）回给 DApp 后前移队列。 */
  async function rejectRequest(): Promise<void> {
    const st = getState();
    const client = getClient();
    const ev = st && st.wc ? st.wc.pendingRequest : null;
    if (ev && client) {
      try {
        await client.respondSessionRequest({
          topic: ev.topic,
          response: { id: ev.id, jsonrpc: '2.0', error: { code: 4001, message: 'User rejected' } }
        });
      } catch (_) {}
    }
    advance(st, client);
  }

  return { approveRequest, rejectRequest };
}
