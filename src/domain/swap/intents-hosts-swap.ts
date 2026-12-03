// Domain 层 · near-intents Swap 延迟宿主与客户端扩展（随 feature-swap 按需加载）。
import { registerIntentsRuntimeModules } from './intents-runtime.ts';
import * as intentsBridgeClientModule from './intents-bridge-client.ts';
import * as intentsConfidentialClientModule from './intents-confidential-client.ts';
import * as intentsNearPairClientModule from './intents-near-pair-client.ts';
import * as intentsRelayClientModule from './intents-relay-client.ts';
import * as intentsRelayPublishModule from './intents-relay-publish.ts';
import * as intentsSmartHubClientModule from './intents-smarthub-client.ts';
import * as nearPairModule from './near-pair.ts';
import * as nearSmartRouterModule from './near-smart-router.ts';
import * as refDexModule from '../../chains/near/ref-dex.mjs';
import { createIntentsConfidentialHost } from './intents-confidential-host.ts';
import { createIntentsPairHost } from './intents-pair-host.ts';
import { createIntentsBridgeHost } from './intents-bridge-host.ts';
import { createIntentsSmartHubHost } from './intents-smarthub-host.ts';
import { createIntentsRelayHost } from './intents-relay-host.ts';

export function registerSwapIntentsRuntime() {
  registerIntentsRuntimeModules({
    shared: {
      nearPair: nearPairModule,
      nearRefDex: refDexModule,
      nearSmartRouter: nearSmartRouterModule
    },
    clients: {
      './domain/swap/intents-bridge-client.ts': intentsBridgeClientModule,
      './domain/swap/intents-confidential-client.ts': intentsConfidentialClientModule,
      './domain/swap/intents-near-pair-client.mjs': intentsNearPairClientModule,
      './domain/swap/intents-relay-client.ts': intentsRelayClientModule,
      './domain/swap/intents-relay-publish.mjs': intentsRelayPublishModule,
      './domain/swap/intents-smarthub-client.ts': intentsSmartHubClientModule
    }
  });
}

import type { HostBag, IntentsHostFactory } from './intents-host-types.ts';

export function attachSwapIntentsHosts(
  hosts: Record<string, unknown> | null,
  consts: Record<string, unknown> = {},
  extra: { bridges?: Record<string, unknown> } | null = null
): Record<string, unknown> | null {
  registerSwapIntentsRuntime();
  if (!hosts || hosts._swapHostsAttached) return hosts;
  const bridges = (extra && extra.bridges) || null;
  if (bridges) {
    Object.assign(consts, {
      ARC_BRIDGE_EVM_CHAINS: bridges.ARC_BRIDGE_EVM_CHAINS,
      ARC_USDC_CONTRACT: bridges.ARC_USDC_CONTRACT,
      BASE_USDC_1CLICK_ID: bridges.BASE_USDC_1CLICK_ID,
      BASE_USDC_EVM: bridges.BASE_USDC_EVM
    });
  }
  const { rt, peers } = hosts as unknown as { rt: HostBag; peers: HostBag };
  const add = (key: string, factory: IntentsHostFactory) => {
    const host = factory({ rt, consts }, peers);
    hosts[key] = host;
    Object.assign(peers, host);
    return host;
  };
  add('confidential', createIntentsConfidentialHost);
  add('pair', createIntentsPairHost);
  add('bridges', createIntentsBridgeHost);
  add('smarthub', createIntentsSmartHubHost);
  add('relay', createIntentsRelayHost);
  hosts._swapHostsAttached = true;
  return hosts;
}
