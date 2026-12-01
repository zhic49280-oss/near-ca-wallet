// Domain 层 · Perps 模块出口。
// 过渡期：把纯计算/状态判定发布到 globalThis.NearCAExecution.perps，供旧分片（src/parts）薄 delegate 调用
// （旧分片是拼接出来的经典脚本，无法 import ESM；删除旧分片后移除这里的 publish）。
import * as format from './format.mjs';
import * as orders from './orders.mjs';
import * as positions from './positions.mjs';
import * as tpsl from './tpsl.mjs';
import * as orderbook from './orderbook.mjs';
import * as chart from './chart.mjs';
import * as chartSvgScene from './chart-svg-scene.mjs';
import * as chartSvgMarkup from './chart-svg-markup.mjs';
import * as chartCanvasScene from './chart-canvas-scene.mjs';
import * as chartInteraction from './chart-interaction.mjs';
import * as funding from './funding.mjs';
import * as transfer from './transfer.mjs';
import * as markets from './markets.mjs';
import * as favorites from './favorites.mjs';
import * as fills from './fills.mjs';
import * as liveFeed from './live-feed.mjs';
import * as marketData from './market-data.mjs';
import * as tradePreviews from './trade-previews.mjs';
import * as tradeFlow from './trade-flow.mjs';
import * as fundingView from './funding-view.mjs';
import * as fundingTransfer from './funding-transfer.mjs';
import * as fundingExec from './funding-exec.mjs';
import * as uiState from './ui-state.mjs';
import * as viewModel from './view-model.mjs';
import * as liveController from './live-controller.mjs';
import * as tradeActions from './trade-actions.mjs';
import { publishExecutionBridge } from '../bridge/legacy-bridge.mjs';

export * from './format.mjs';
export * from './orders.mjs';
export * from './positions.mjs';
export * from './tpsl.mjs';
export * from './orderbook.mjs';
export * from './chart.mjs';
export * from './chart-svg-scene.mjs';
export * from './chart-svg-markup.mjs';
export * from './chart-canvas-scene.mjs';
export * from './chart-interaction.mjs';
export * from './funding.mjs';
export * from './transfer.mjs';
export * from './markets.mjs';
export * from './favorites.mjs';
export * from './fills.mjs';
export * from './live-feed.mjs';
export * from './market-data.mjs';
export * from './trade-previews.mjs';
export * from './trade-flow.mjs';
export * from './funding-view.mjs';
export * from './funding-transfer.mjs';
export * from './funding-exec.mjs';
export * from './ui-state.mjs';
export * from './view-model.mjs';
export * from './live-controller.mjs';
export * from './trade-actions.mjs';

publishExecutionBridge('perps', { ...format, ...orders, ...positions, ...tpsl, ...orderbook, ...chart, ...chartSvgScene, ...chartSvgMarkup, ...chartCanvasScene, ...chartInteraction, ...funding, ...transfer, ...markets, ...favorites, ...fills, ...liveFeed, ...marketData, ...tradePreviews, ...tradeFlow, ...fundingView, ...fundingTransfer, ...fundingExec, ...uiState, ...viewModel, ...liveController, ...tradeActions });
