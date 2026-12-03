// Domain 层 · Limit 模块出口。
// 过渡期：把 NEAR DCL/Ref 执行用例发布到 legacy bridge 的 limit 面，把价格/订单列表纯函数
// 发布到 limitUi 面，供旧分片薄 delegate 调用。
import * as limitExecution from './execute.ts';
import * as limitPrice from './price.ts';
import * as limitEligibility from './eligibility.ts';
import * as limitTokenSelect from './token-select.ts';
import * as limitSelection from './selection.ts';
import * as limitFormModel from './form-model.ts';
import * as limitDclTuning from './dcl-tuning.ts';
import * as limitMarketContext from './market-context.ts';
import * as limitActionRunner from './action-runner.ts';
import * as limitSubmitView from './submit-view.ts';
import * as limitPanelModel from './panel-model.ts';
import * as limitErrors from './errors.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './price.ts';
export * from './eligibility.ts';
export * from './dcl.ts';
export * from './errors.ts';
export * from './execute.ts';
export * from './token-select.ts';
export * from './selection.ts';
export * from './form-model.ts';
export * from './dcl-tuning.ts';
export * from './market-context.ts';
export * from './action-runner.ts';
export * from './submit-view.ts';
export * from './panel-model.ts';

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
