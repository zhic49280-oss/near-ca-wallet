// Domain 层 · Swap 出口的过渡期桥接（删除 src/parts 后随 legacy-bridge 一起删除）。
// 旧分片（src/parts/ui-controller/100-110）是拼接出来的经典脚本、无法 import ESM，
// 只能从 globalThis.NearCAExecution.swap 读取同一份 Domain 实现；只发布函数/常量引用。
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';
import * as catalog from './catalog.mjs';
import * as formState from './form-state.mjs';
import * as buttonState from './button-state.mjs';
import * as amounts from './amounts.mjs';
import * as priceImpact from './price-impact.mjs';
import * as quoteSelect from './quote-select.mjs';
import * as quoteView from './quote-view.mjs';
import * as preflight from './preflight.mjs';
import * as routePlan from './route-plan.mjs';
import * as stageAmount from './stage-amount.mjs';
import * as recovery from './recovery.mjs';
import * as originDeposit from './origin-deposit.mjs';
import * as execution from './execution.mjs';
import * as orderView from './order-view.mjs';
import * as orderFollowup from './order-followup.mjs';
import * as followupActions from './followup-actions.mjs';
import * as catalogController from './catalog-controller.mjs';
import * as quoteController from './quote-controller.mjs';
import * as orderController from './order-controller.mjs';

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
