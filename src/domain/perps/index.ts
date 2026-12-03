// Domain 层 · Perps 模块出口。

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

