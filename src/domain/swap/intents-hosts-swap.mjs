// Domain 层 · near-intents Swap 延迟宿主与客户端扩展（随 feature-swap 按需加载）。
import { registerIntentsRuntimeModules } from './intents-runtime.mjs';
import * as intentsBridgeClientModule from './intents-bridge-client.mjs';
import * as intentsConfidentialClientModule from './intents-confidential-client.mjs';
import * as intentsNearPairClientModule from './intents-near-pair-client.mjs';
import * as intentsRelayClientModule from './intents-relay-client.mjs';
import * as intentsRelayPublishModule from './intents-relay-publish.mjs';
import * as intentsSmartHubClientModule from './intents-smarthub-client.mjs';
import * as nearPairModule from './near-pair.mjs';
import * as nearSmartRouterModule from './near-smart-router.mjs';
import * as refDexModule from '../../chains/near/ref-dex.mjs';
import { createIntentsConfidentialHost } from './intents-confidential-host.mjs';
import { createIntentsPairHost } from './intents-pair-host.mjs';
import { createIntentsBridgeHost } from './intents-bridge-host.mjs';
import { createIntentsSmartHubHost } from './intents-smarthub-host.mjs';
import { createIntentsRelayHost } from './intents-relay-host.mjs';

export function registerSwapIntentsRuntime() {
  registerIntentsRuntimeModules({
    shared: {
      nearPair: nearPairModule,
      nearRefDex: refDexModule,
      nearSmartRouter: nearSmartRouterModule
    },
    clients: {
      './domain/swap/intents-bridge-client.mjs': intentsBridgeClientModule,
      './domain/swap/intents-confidential-client.mjs': intentsConfidentialClientModule,
      './domain/swap/intents-near-pair-client.mjs': intentsNearPairClientModule,
      './domain/swap/intents-relay-client.mjs': intentsRelayClientModule,
      './domain/swap/intents-relay-publish.mjs': intentsRelayPublishModule,
      './domain/swap/intents-smarthub-client.mjs': intentsSmartHubClientModule
    }
  });
}

export function attachSwapIntentsHosts(hosts, consts = {}, extra = null) {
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
  const { rt, peers } = hosts;
  const add = (key, factory) => {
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
