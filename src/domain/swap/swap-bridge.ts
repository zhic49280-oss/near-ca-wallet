// Domain 层 · Swap 出口的过渡期桥接（删除 src/parts 后随 legacy-bridge 一起删除）。
// 旧分片（src/parts/ui-controller/100-110）是拼接出来的经典脚本、无法 import ESM，
// 只能从 globalThis.NearCAExecution.swap 读取同一份 Domain 实现；只发布函数/常量引用。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as catalog from './catalog.ts';
import * as formState from './form-state.ts';
import * as buttonState from './button-state.ts';
import * as amounts from './amounts.ts';
import * as priceImpact from './price-impact.ts';
import * as quoteSelect from './quote-select.mjs';
import * as quoteView from './quote-view.ts';
import * as preflight from './preflight.mjs';
import * as routePlan from './route-plan.mjs';
import * as stageAmount from './stage-amount.mjs';
import * as recovery from './recovery.ts';
import * as originDeposit from './origin-deposit.mjs';
import * as execution from './execution.mjs';
import * as orderView from './order-view.ts';
import * as orderFollowup from './order-followup.ts';
import * as followupActions from './followup-actions.mjs';
import * as catalogController from './catalog-controller.ts';
import * as quoteController from './quote-controller.ts';
import * as orderController from './order-controller.ts';

const SWAP_DOMAIN_API = Object.assign(
  {},
  originDeposit,
  orderFollowup,
  followupActions,
  orderView,
  recovery,
  stageAmount,
  quoteView,
  preflight,
  routePlan,
  quoteSelect,
  priceImpact,
  amounts,
  execution,
  buttonState,
  formState,
  catalog,
  catalogController,
  quoteController,
  orderController
);

publishExecutionBridge('swap', SWAP_DOMAIN_API);
