// Domain · WalletConnect 请求处理编排（传输侧闭环）：本地裁决 → 计划 → Chains 端口 → 回 DApp → 队列前移。
// 边界：只通过注入的 client（SDK 传输端口）/ 端口工厂 / ui 钩子动作；不读私钥、不发链上请求、
// 不做文案翻译（messages 为双语对，toastCode/toastError 由 UI 层给出最终文案）。
import { authorizeRequest, runWcRequest } from './wc-request.mjs';

/**
 * @param {object} opts
 * @param {() => object|null} [opts.getState]
 * @param {() => object|null} [opts.getClient] SDK 客户端（respondSessionRequest / _nexusShiftNextRequest）
 * @param {() => object|null} [opts.getWallet]
 * @param {(wallet: object) => object} [opts.getWalletRef] 钱包视图（地址/账户名）
 * @param {Function} [opts.getSessionWallets] 会话钱包 store 工厂（Infra 注入）
 * @param {(wallet: object) => { evmChains: Array, ports: object }} [opts.buildPorts] Chains 端口组合（Chains 层）
 * @param {(promise: Promise, ms: number, message: string) => Promise} [opts.timeout]
 * @param {number} [opts.timeoutMs]
 * @param {Record<string, [string, string]>} [opts.messages] cancelled / signed / respondTimeout
 * @param {() => 'zh'|'en'} [opts.lang]
 * @param {object} [opts.ui] { renderCards, toastText, toastCode, toastError }
 */
export function createWcRequestFlow({
  getState = () => null,
  getClient = () => null,
  getWallet = () => null,
  getWalletRef = () => ({}),
  getSessionWallets = null,
  buildPorts = null,
  timeout = (promise) => promise,
  timeoutMs = 12000,
  messages = {},
  lang = () => 'zh',
  ui = {}
} = {}) {
  const call = (name, ...args) => { if (typeof ui[name] === 'function') return ui[name](...args); return undefined; };
  const pairOf = (key) => (Array.isArray(messages[key])
    ? { zh: String(messages[key][0] || ''), en: String(messages[key][1] || '') }
    : { zh: '', en: '' });
  const textOf = (key) => (lang() === 'en' ? pairOf(key).en : pairOf(key).zh);

  /** 队列游标前移（唯一实现仍是 client 上的 Domain 队列适配器）；没有适配器时直接清空待处理请求。 */
  function advance(st, client) {
    if (client && typeof client._nexusShiftNextRequest === 'function') {
      client._nexusShiftNextRequest();
      return;
    }
    if (st && st.wc) {
      st.wc.pendingRequest = null;
      call('renderCards');
    }
  }

  function respond(client, ev, payload, ms, swallow = true) {
    const task = timeout(client.respondSessionRequest({ topic: ev.topic, response: payload }), ms, 'Timeout');
    return swallow ? Promise.resolve(task).catch(() => {}) : task;
  }

  /**
   * 批准请求：未授权一律本地回错误码（0 次签名调用）；设备验证取消不发响应（请求保持待处理）。
   * setBusy(true/false) 由调用方映射到 UI 的 approving 状态（按钮禁用 + 「处理中...」）。
   */
  async function approveRequest({ setBusy = null } = {}) {
    const st = getState();
    const client = getClient();
    const wallet = getWallet();
    const ev = st && st.wc ? st.wc.pendingRequest : null;
    if (!ev || !client || !wallet) return;

    const walletRef = getWalletRef(wallet);
    const store = typeof getSessionWallets === 'function' ? getSessionWallets() : null;
    const mapping = store ? store.sync() : {};
    const session = ev.topic && client.session && typeof client.session.get === 'function'
      ? client.session.get(ev.topic)
      : null;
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
      const { evmChains, ports } = buildPorts(wallet);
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
        await respond(client, ev, {
          id: ev.id,
          jsonrpc: '2.0',
          error: { code: outcome.error.code, message: outcome.error.message }
        }, 5000);
        call('toastCode', outcome.error);
      }
      advance(st, client);
    } catch (e) {
      if (ev.topic) {
        await respond(client, ev, {
          id: ev.id,
          jsonrpc: '2.0',
          error: { code: Number(e && e.code) || 4001, message: (e && e.message) || 'Execution failed' }
        }, 5000);
      }
      advance(st, client);
      call('toastError', e);
    } finally {
      if (typeof setBusy === 'function') setBusy(false);
    }
  }

  /** 拒绝请求：用户拒绝（4001）回给 DApp 后前移队列。 */
  async function rejectRequest() {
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
