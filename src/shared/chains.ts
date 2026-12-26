// Shared kernel · 链键列表唯一来源（纯数据，零依赖）。
// 顺序沿用 UI 展示顺序；验证型使用方只做 includes 时不受顺序影响。
export const EVM_CHAIN_KEYS: readonly string[] = Object.freeze([
  'eth', 'base', 'arb', 'bsc', 'op', 'pol', 'avax', 'hype', 'hood', 'arc'
]);
