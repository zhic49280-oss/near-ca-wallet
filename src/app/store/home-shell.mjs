// UI 层 · 首页 Hero 视图模型与资产列表刷新编排（迁移自 legacy/modules/home-shell.mjs）。
//
// 唯一渲染端口是 Preact HomePanel（直接 import applyHomePanel，不再读宿主全局桥
// `__NEARCA_HOME_PANEL__` / `NearCA*`）；本模块只组合旧层算好的视图模型，不重算金额、不写假地址。
// 宿主能力（state / t / shortenAddr / 资产列表 / 复制 / 导航）由调用方 `createHomeShell(deps)` 注入，
// 避免反向依赖 legacy surface 造成环。

import { applyHomePanel } from '../components/HomePanel.jsx';

/**
 * Hero 视图模型（纯函数）：账户显示文本 / 注册按钮 / WalletConnect 连接态与数量。
 * @param {object|null} wallet
 * @param {{ wcSessions?: Array, shortenAddr?: (addr: string, head?: number, tail?: number) => string }} [options]
 */
export function buildHomeHeroVm(wallet, options = {}) {
  if (!wallet) return null;
  const wcSessions = Array.isArray(options.wcSessions) ? options.wcSessions : [];
  const shortenAddr = typeof options.shortenAddr === 'function' ? options.shortenAddr : (a) => String(a || '');
  const nearId = wallet.nearNamedAccount || wallet.nearAddress || '';
  return {
    heroIdText: wallet.nearNamedAccount || shortenAddr(nearId, 10, 8),
    registerVisible: !wallet.nearNamedAccount,
    wcConnected: wcSessions.length > 0,
    wcCount: wcSessions.length
  };
}

/**
 * 创建首页外壳 API。deps 缺省时任何 DOM/状态入口都显式抛 HOME_SHELL_HOST_MISSING（不静默吞错）。
 */
export function createHomeShell(deps) {
  const _deps = deps && typeof deps === 'object' ? deps : null;

  function host() {
    if (!_deps) throw new Error('HOME_SHELL_HOST_MISSING');
    return _deps;
  }

  /** 视图模型唯一写入口：无真实 DOM 时 HomePanel 返回 false，Hero 保持 `--`。 */
  function applyHomePanelVm(vm) {
    return Boolean(applyHomePanel(vm));
  }

  function renderHomePortfolioUsd(text) {
    return applyHomePanelVm({ portfolioUsdText: text });
  }

  function renderHeaderAndHero() {
    const h = host();
    const st = h.getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return undefined;
    const wcSessions = typeof h.getActiveWalletWcSessions === 'function'
      ? h.getActiveWalletWcSessions(wallet)
      : (st.wc && st.wc.client ? Object.values(st.wc.client.getActiveSessions() || {}) : []);
    applyHomePanelVm(buildHomeHeroVm(wallet, { wcSessions, shortenAddr: h.shortenAddr }));
    return undefined;
  }

  function renderWalletView() {
    renderHeaderAndHero();
    host().renderUnifiedAssetList();
  }

  function copyActiveNearId() {
    const h = host();
    const wallet = h.getState().getActiveWallet();
    if (!wallet) return;
    if (typeof h.copyText !== 'function') return;
    h.copyText(wallet.nearNamedAccount || wallet.nearAddress, h.t('NEAR 账户', 'NEAR Account'));
  }

  function jumpToNearDomainManager() {
    const h = host();
    if (typeof h.openNearAccountSheet === 'function') h.openNearAccountSheet();
  }

  function focusMpcInspector() {
    const h = host();
    if (typeof h.switchTab === 'function') h.switchTab('hub');
  }

  return {
    applyHomePanelVm,
    renderHomePortfolioUsd,
    renderHeaderAndHero,
    renderWalletView,
    copyActiveNearId,
    jumpToNearDomainManager,
    focusMpcInspector
  };
}
