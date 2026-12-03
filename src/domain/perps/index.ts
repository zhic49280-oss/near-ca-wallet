// Domain 层 · Perps 模块出口。
// 过渡期：把纯计算/状态判定发布到 globalThis.NearCAExecution.perps，供旧分片（src/parts）薄 delegate 调用
// （旧分片是拼接出来的经典脚本，无法 import ESM；删除旧分片后移除这里的 publish）。
import * as format from './format.ts';
import * as orders from './orders.ts';
import * as positions from './positions.ts';
import * as tpsl from './tpsl.ts';
import * as orderbook from './orderbook.ts';
import * as chart from './chart.ts';
import * as chartSvgScene from './chart-svg-scene.ts';
import * as chartSvgMarkup from './chart-svg-markup.ts';
import * as chartCanvasScene from './chart-canvas-scene.ts';
import * as chartCanvasRenderer from './chart-canvas-renderer.ts';
import * as chartInteraction from './chart-interaction.ts';
import * as chartController from './chart-controller.ts';
import * as funding from './funding.ts';
import * as transfer from './transfer.ts';
import * as markets from './markets.ts';
import * as favorites from './favorites.ts';
import * as fills from './fills.ts';
import * as liveFeed from './live-feed.ts';
import * as marketData from './market-data.ts';
import * as tradePreviews from './trade-previews.ts';
import * as tradeFlow from './trade-flow.ts';
import * as fundingView from './funding-view.ts';
import * as fundingTransfer from './funding-transfer.ts';
import * as fundingExec from './funding-exec.ts';
import * as uiState from './ui-state.ts';
import * as viewModel from './view-model.ts';
import * as liveController from './live-controller.ts';
import * as tradeActions from './trade-actions.ts';
import * as coreController from './core-controller.ts';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './format.ts';
export * from './orders.ts';
export * from './positions.ts';
export * from './tpsl.ts';
export * from './orderbook.ts';
export * from './chart.ts';
export * from './chart-svg-scene.ts';
export * from './chart-svg-markup.ts';
export * from './chart-canvas-scene.ts';
export * from './chart-canvas-renderer.ts';
export * from './chart-interaction.ts';
export * from './chart-controller.ts';
export * from './funding.ts';
export * from './transfer.ts';
export * from './markets.ts';
export * from './favorites.ts';
export * from './fills.ts';
export * from './live-feed.ts';
export * from './market-data.ts';
export * from './trade-previews.ts';
export * from './trade-flow.ts';
export * from './funding-view.ts';
export * from './funding-transfer.ts';
export * from './funding-exec.ts';
export * from './ui-state.ts';
export * from './view-model.ts';
export * from './live-controller.ts';
export * from './trade-actions.ts';
export * from './core-controller.ts';

// 多个旧层模块各自声明了同名纯类型（值层面无 export * 冲突）；这里显式指定唯一来源。
export type { PerpTranslate } from './view-model.ts';
export type { PerpAmountInputParsed } from './funding-exec.ts';

publishExecutionBridge('perps', { ...format, ...orders, ...positions, ...tpsl, ...orderbook, ...chart, ...chartSvgScene, ...chartSvgMarkup, ...chartCanvasScene, ...chartCanvasRenderer, ...chartInteraction, ...chartController, ...funding, ...transfer, ...markets, ...favorites, ...fills, ...liveFeed, ...marketData, ...tradePreviews, ...tradeFlow, ...fundingView, ...fundingTransfer, ...fundingExec, ...uiState, ...viewModel, ...liveController, ...tradeActions, ...coreController });
