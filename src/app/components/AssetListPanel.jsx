/**
 * 首页聚合资产列表的稳定入口（向后兼容壳）。
 *
 * 真实实现已迁到 `./TokenListPanel.jsx`（唯一视图实现，旧分片 050 只推 Domain 视图模型）。
 * `main.jsx`（`mountAssetList`）与 `AppShellViews.jsx`（PanelSlot component）都按此文件名导入，
 * 两者不在本卡白名单内，故保留一行 re-export，避免动到组合根与外壳。
 */
export { TokenListPanel as AssetListPanel } from './TokenListPanel.jsx';
export { TokenListPanel as default } from './TokenListPanel.jsx';
export { applyHomePanel, resetHomePanel, HOME_PANEL_KEY } from './HomePanel.jsx';
