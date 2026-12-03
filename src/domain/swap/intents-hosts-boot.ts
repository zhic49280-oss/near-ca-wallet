// Domain 层 · near-intents 首屏最小宿主集（tokens + refdex 存款地址 + oneclick 报价）。
import { createIntentsRuntime } from './intents-runtime.ts';
import { createIntentsTokensHost } from './intents-tokens-host.ts';
import { createIntentsRefDexHost } from './intents-refdex-host.ts';
import { createIntentsOneClickHost } from './intents-oneclick-host.ts';

import type { IntentsHostFactory, HostBag } from './intents-host-types.ts';

export function createBootIntentsHosts(opts: { consts?: Record<string, unknown>; [field: string]: unknown } = {}): Record<string, unknown> {
  const peers: HostBag = Object.create(null) as HostBag;
  const rt = createIntentsRuntime(opts, peers) as unknown as HostBag;
  const hosts: Record<string, unknown> = { rt, peers };
  const add = (key: string, factory: IntentsHostFactory) => {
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
