// UI 组合根 · Infra 平台端口预注册：在 nearca-ui.mjs 展开 NearCAIntents 常量 getter 之前
// 把 Infra 命名空间登记到 host-ports，避免 ESM import 提升导致首次求值拿到空表。
import { registerLegacyHostPorts } from '../store/host-ports.mjs';
import * as infraNamespace from '../../infra/index.mjs';

registerLegacyHostPorts({
  'platform.infra': infraNamespace
});
