// Domain 层 · 旧分片 near-intents 的宿主编排（C-SHELL 收口）。
// 依赖规则：只组装 domain/swap 内的宿主；宿主能力由 opts（旧分片壳注入）提供，不 import UI/infra。
import { createIntentsRuntime } from './intents-runtime.mjs';
import { createIntentsTokensHost } from './intents-tokens-host.mjs';
import { createIntentsRefDexHost } from './intents-refdex-host.mjs';
import { createIntentsOneClickHost } from './intents-oneclick-host.mjs';
import { createIntentsConfidentialHost } from './intents-confidential-host.mjs';
import { createIntentsPairHost } from './intents-pair-host.mjs';
import { createIntentsBridgeHost } from './intents-bridge-host.mjs';
import { createIntentsSmartHubHost } from './intents-smarthub-host.mjs';
import { createIntentsRelayHost } from './intents-relay-host.mjs';

/**
 * 组装旧分片需要的全部 near-intents 宿主。
 * 顺序即依赖顺序：后面的宿主只通过 peers 引用前面宿主（peers 逐步填充，调用期解析，可容忍 070↔080 互引）。
 * @param {{root:object, safeRequire:Function, getInfra:Function, consts?:object}} opts
 */
export function createIntentsHosts(opts = {}) {
  const peers = Object.create(null);
  const rt = createIntentsRuntime(opts, peers);
  const hosts = { rt, peers };
  // 顺序即依赖顺序：每个宿主的返回值并入 peers，后续宿主的跨宿主调用在调用期解析。
  const add = (key, factory) => {
    const host = factory({ rt, consts: opts.consts || {} }, peers);
    hosts[key] = host;
    Object.assign(peers, host);
    return host;
  };
  add('tokens', createIntentsTokensHost);
  add('refdex', createIntentsRefDexHost);
  add('oneclick', createIntentsOneClickHost);
  add('confidential', createIntentsConfidentialHost);
  add('pair', createIntentsPairHost);
  add('bridges', createIntentsBridgeHost);
  add('smarthub', createIntentsSmartHubHost);
  add('relay', createIntentsRelayHost);
  return hosts;
}
