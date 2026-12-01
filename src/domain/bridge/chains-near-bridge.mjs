// 过渡期桥接发布器：把 NEAR 执行 / 密钥 / 质押 / Ref DEX / 存储与退出 Chains 模块发布到
// globalThis.NearCAExecution，供经典脚本旧分片（080/090/100/110/120/130/135）在浏览器内解析。
// 只发布函数引用，绝不发布钱包、私钥或状态。删除 src/parts 后与 legacy-bridge.mjs 一并移除。
import * as nearTxExec from '../../chains/near/tx-exec.mjs';
import * as nearKeysExec from '../../chains/near/keys-exec.mjs';
import * as nearStakingMetrics from '../../chains/near/staking-metrics.mjs';
import * as nearStakingExec from '../../chains/near/staking-exec.mjs';
import * as nearRefDexExec from '../../chains/near/ref-dex-exec.mjs';
import * as nearStorageMisc from '../../chains/near/storage-misc.mjs';
import * as nearEarnMultichainExit from '../../chains/near/earn-multichain-exit.mjs';
import { publishExecutionBridge } from './legacy-bridge.mjs';

publishExecutionBridge('nearTxExec', nearTxExec);
publishExecutionBridge('nearKeysExec', nearKeysExec);
publishExecutionBridge('nearStakingMetrics', nearStakingMetrics);
publishExecutionBridge('nearStakingExec', nearStakingExec);
publishExecutionBridge('nearRefDexExec', nearRefDexExec);
publishExecutionBridge('nearStorageMisc', nearStorageMisc);
publishExecutionBridge('nearEarnMultichainExit', nearEarnMultichainExit);
