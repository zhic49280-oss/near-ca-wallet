  // ==================== Token Detail Sheet（薄桥） ====================
  // 渲染唯一实现 = src/app/legacy/modules/token-detail.mjs（与 060 同一模块同一全局桥）；本分片只做同名转发。
  // 面板桥键 __NEARCA_TOKEN_DETAIL_SHEET__（apply(vm)）的读写都在模块里，本分片不碰 DOM。
  // 视图模型装配 / 赚币池匹配 / 历史抓取 / 自动同步控制器都在模块里；页面 DOM 由 Preact 面板独占。

  function buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn) {
    return __tokenDetail().buildTokenDetailHistoryProps(wallet, symKey, chainFilter, isEn);
  }
  function buildTokenDetailViewModel() { return __tokenDetail().buildTokenDetailViewModel(); }
  function renderTokenDetailSheet() { return __tokenDetail().renderTokenDetailSheet(); }
  function tokenDetailAction(actionType) { return __tokenDetail().tokenDetailAction(actionType); }
  function copyTokenDetailAddress() { return __tokenDetail().copyTokenDetailAddress(); }
  function fetchTokenDetailHistoryAsync() { return __tokenDetail().fetchTokenDetailHistoryAsync(); }
  function runAutoPriceAndBalanceSyncTick() { return __tokenDetail().runAutoPriceAndBalanceSyncTick(); }
