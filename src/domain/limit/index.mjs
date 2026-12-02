// Domain 层 · Limit 模块出口。
// 过渡期：把 NEAR DCL/Ref 执行用例发布到 globalThis.NearCAExecution.limit，把价格/订单列表纯函数
// 发布到 .limitUi，供旧分片薄 delegate 调用（src/parts 是经典脚本，无法 import ESM）。
import * as limitExecution from './execute.mjs';
import * as limitPrice from './price.mjs';
import * as limitEligibility from './eligibility.mjs';
import * as limitTokenSelect from './token-select.mjs';
import * as limitSelection from './selection.mjs';
import * as limitFormModel from './form-model.mjs';
import * as limitDclTuning from './dcl-tuning.mjs';
import * as limitMarketContext from './market-context.mjs';
import * as limitActionRunner from './action-runner.mjs';
import * as limitSubmitView from './submit-view.mjs';
import * as limitPanelModel from './panel-model.mjs';
import * as limitErrors from './errors.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './price.mjs';
export * from './eligibility.mjs';
export * from './dcl.mjs';
export * from './errors.mjs';
export * from './execute.mjs';
export * from './token-select.mjs';
export * from './selection.mjs';
export * from './form-model.mjs';
export * from './dcl-tuning.mjs';
export * from './market-context.mjs';
export * from './action-runner.mjs';
export * from './submit-view.mjs';
export * from './panel-model.mjs';

publishExecutionBridge('limit', limitExecution);
publishExecutionBridge('limitUi', {
  ...limitPrice,
  ...limitEligibility,
  ...limitTokenSelect,
  ...limitSelection,
  ...limitFormModel,
  ...limitDclTuning,
  ...limitMarketContext,
  ...limitActionRunner,
  ...limitSubmitView,
  ...limitPanelModel,
  ...limitErrors
});
