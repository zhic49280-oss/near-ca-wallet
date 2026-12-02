  // 后续交付（Stage 2/3）薄桥：唯一实现 src/app/legacy/modules/swap-orders.mjs；
  // 模块解析器与宿主注入与 130 同簇共享（__swapOrders 由 130 分片声明并被提升），
  // 「按描述符读链 → 调子 → 落盘 → 轮询」全部在模块内，本片不再持有业务分支。
  function getSwapFollowUpDomain() { return __swapOrders().getSwapFollowUpDomain(); }
  function runActiveSwapFollowUp(order) { return __swapOrders().runActiveSwapFollowUp(order); }
