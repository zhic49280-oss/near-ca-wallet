// Domain 层 · near-intents 首屏最小宿主集（tokens + refdex 存款地址 + oneclick 报价）。
import { createIntentsRuntime } from './intents-runtime.mjs';
import { createIntentsTokensHost } from './intents-tokens-host.mjs';
import { createIntentsRefDexHost } from './intents-refdex-host.mjs';
import { createIntentsOneClickHost } from './intents-oneclick-host.mjs';

export function createBootIntentsHosts(opts = {}) {
  const peers = Object.create(null);
  const rt = createIntentsRuntime(opts, peers);
  const hosts = { rt, peers };
  const add = (key, factory) => {
    const host = factory({ rt, consts: opts.consts || {} }, peers);
    hosts[key] = host;
    Object.assign(peers, host);
    return host;
  };
  add('tokens', createIntentsTokensHost);
  add('refdex', createIntentsRefDexHost);
  add('oneclick', createIntentsOneClickHost);
  return hosts;
}
