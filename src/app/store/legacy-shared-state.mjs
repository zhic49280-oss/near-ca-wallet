// UI 层 · 旧分片之间共享的可变表面状态（原 src/app/legacy/surface/shared-state.mjs）。
// 这些 let 原来在 IIFE 作用域里被多个旧分片共同读/写；从 surface 层上提到 store 后仍保持同一对象引用。
export const shared = {
  contactsPickerTarget: null,
  backupRevealActive: false,
  lastBackupRows: null,
  sendCrossQuoteTimer: null,
  perpOverviewScrollY: 0,
  lastMiningNormalizedPayouts: []
};
