// Domain 层 · near-intents 纯函数与编排客户端过渡桥（浏览器可见面）。
// 旧分片（src/parts/near-intents/*）是经典脚本，无法 import ESM；main.jsx 的 NearCAFramework
// 在浏览器里最终是命名导出集合，挂在 index 上的新导出不会出现在 globalThis.NearCAFramework。
// 因此这里把唯一实现发布到 globalThis.NearCAExecution.nearIntents。
// 只发布函数与常量，不发布钱包、私钥、状态；删除 src/parts 后随 legacy-bridge 一起删除。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as relay from './relay.mjs';
import * as relayExec from './relay-exec.mjs';
import * as amounts from './amounts.mjs';
import * as intents from './intents.mjs';
import * as intentsConstants from './intents-constants.mjs';
import * as intentsTokens from './intents-tokens-utils.mjs';
import * as intentsTokensMeta from './intents-tokens-meta.mjs';
import * as intentsOneclick from './intents-oneclick-client.mjs';
import * as intentsPrl from './intents-prl-client.mjs';
import * as intentsNearPair from './intents-near-pair-client.mjs';
import * as intentsSmarthub from './intents-smarthub-client.mjs';
import * as intentsBridge from './intents-bridge-client.mjs';
import * as intentsRelay from './intents-relay-client.mjs';
import * as intentsRelayPublish from './intents-relay-publish.mjs';
import * as intentsConfidential from './intents-confidential-client.mjs';
import * as intentsConfidentialExec from './intents-confidential-exec.mjs';
import * as intentsHosts from './intents-hosts.mjs';

publishExecutionBridge('nearIntents', {
  ...relay,
  ...relayExec,
  ...amounts,
  ...intents,
  ...intentsConstants,
  ...intentsTokens,
  ...intentsTokensMeta,
  ...intentsOneclick,
  ...intentsPrl,
  ...intentsNearPair,
  ...intentsSmarthub,
  ...intentsBridge,
  ...intentsRelay,
  ...intentsRelayPublish,
  ...intentsConfidential,
  ...intentsConfidentialExec,
  ...intentsHosts
});
