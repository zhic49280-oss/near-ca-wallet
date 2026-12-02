// shared mutable surface state
// 迁移自 src/parts（F4 终局：旧分片拼接 -> ESM）。分片原本共享同一个 IIFE 作用域，这里用显式 import/export
// 维持同一份作用域语义（函数声明会被提升，跨模块调用环安全）；跨模块可变状态集中在 ./shared-state.mjs。

// 这些 let 原来在 IIFE 作用域里被多个分片共同读/写；拆模块后改成一个共享 holder（同一对象引用）。
export const shared = {
  contactsPickerTarget: null,
  backupRevealActive: false,
  lastBackupRows: null,
  sendCrossQuoteTimer: null,
  perpOverviewScrollY: 0,
  lastMiningNormalizedPayouts: []
};
