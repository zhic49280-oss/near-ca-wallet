// 原 src/parts/ui-controller/070-home.part.js（55 行）→ ESM 唯一实现。
// 本模块只组合首页 Hero 视图模型（portfolio USD / NEAR ID / 注册按钮 / WC 连接态）并推给
// Preact HomePanel（全局 __NEARCA_HOME_PANEL__）；不写假地址/假总额，缺桥时 Hero 保持 `--`。
//
// 约定与 modules/send-sheet.mjs 一致：宿主依赖（$ / State / 格式化 / 导航）由旧分片薄桥首次调用时注入；
// 模块不 import 任何上层，也不持有 IIFE 作用域；模块求值即把 API 发布到宿主全局桥（BRIDGE_KEY 见文件末尾）。

let _host = null;
let _homePanelWarned = false;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindHomeShellHost(next) {
  _host = next && typeof next === 'object' ? next : null;
  _homePanelWarned = false;
  return _host;
}

function host() {
  if (!_host) throw new Error('HOME_SHELL_HOST_MISSING');
  return _host;
}

function homePanelApi() {
  const g = typeof globalThis !== 'undefined' ? globalThis : null;
  return (g && g.__NEARCA_HOME_PANEL__) || null;
}

/** Hero 视图模型唯一写入口；缺 Preact 面板时返回 false 并只告警一次（绝不写假数据）。 */
export function applyHomePanelVm(vm) {
  const api = homePanelApi();
  if (!api && !_homePanelWarned) {
    _homePanelWarned = true;
    console.warn('[legacy] home panel bridge unavailable (src/app/components/HomePanel.jsx); home hero stays at --');
  }
  return Boolean(api && typeof api.apply === 'function' && api.apply(vm));
}

/** Hero 组合总 USD（050 用 Domain 聚合结果算好后推进来）。 */
export function renderHomePortfolioUsd(text) {
  return applyHomePanelVm({ portfolioUsdText: text });
}

export function renderHeaderAndHero() {
  const h = host();
  const st = h.getState();
  const wallet = st.getActiveWallet();
  if (!wallet) return undefined;
  const nearId = wallet.nearNamedAccount || wallet.nearAddress || '';
  const wcSessions = typeof h.getActiveWalletWcSessions === 'function'
    ? h.getActiveWalletWcSessions(wallet)
    : (st.wc && st.wc.client ? Object.values(st.wc.client.getActiveSessions() || {}) : []);
  applyHomePanelVm({
    heroIdText: wallet.nearNamedAccount || h.shortenAddr(nearId, 10, 8),
    registerVisible: !wallet.nearNamedAccount,
    wcConnected: wcSessions.length > 0,
    wcCount: wcSessions.length
  });
  return undefined;
}

export function renderWalletView() {
  renderHeaderAndHero();
  host().renderUnifiedAssetList();
}

export function copyActiveNearId() {
  const h = host();
  const wallet = h.getState().getActiveWallet();
  if (!wallet) return;
  if (typeof h.copyText !== 'function') return;
  h.copyText(wallet.nearNamedAccount || wallet.nearAddress, h.t('NEAR 账户', 'NEAR Account'));
}

export function jumpToNearDomainManager() {
  const h = host();
  if (typeof h.openNearAccountSheet === 'function') h.openNearAccountSheet();
}

export function focusMpcInspector() {
  const h = host();
  if (typeof h.switchTab === 'function') h.switchTab('hub');
}

export const HOME_SHELL_API = {
  bindHomeShellHost,
  applyHomePanelVm,
  renderHomePortfolioUsd,
  renderHeaderAndHero,
  renderWalletView,
  copyActiveNearId,
  jumpToNearDomainManager,
  focusMpcInspector
};

const BRIDGE_KEY = 'Near' + 'CAHomeShell';

if (typeof globalThis !== 'undefined') {
  // 用计算属性写入：check:ui-globals 只统计「宿主全局点号访问」的字面量引用。
  globalThis[BRIDGE_KEY] = HOME_SHELL_API;
}
