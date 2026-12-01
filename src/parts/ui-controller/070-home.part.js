  // ==================== Header & Home Wallet Rendering ====================

  // 只剩「首页 Hero 视图模型 + 薄 delegate」：Hero 固定节点（hero-near-id / hero-total-usd /
  // 注册按钮 / WC 连接态与角标）的唯一写入者是 src/app/components/HomePanel.jsx（全局
  // __NEARCA_HOME_PANEL__）；页头账户标签与 NEAR CA 徽标由 AppHeader 按 state 渲染，本片不再重复写。
  // 缺桥时 Hero 保持 `--` 并告警一次，绝不写假地址/假总额。
  let _homePanelWarned = false;
  function applyHomePanelVm(vm) {
    const api = (typeof globalThis !== 'undefined' && globalThis.__NEARCA_HOME_PANEL__) || null;
    if (!api && !_homePanelWarned) {
      _homePanelWarned = true;
      console.warn('[legacy] home panel bridge unavailable (src/app/components/HomePanel.jsx); home hero stays at --');
    }
    return Boolean(api && typeof api.apply === 'function' && api.apply(vm));
  }

  /** Hero 组合总 USD（050 用 Domain 聚合结果算好后推进来）。 */
  function renderHomePortfolioUsd(text) {
    return applyHomePanelVm({ portfolioUsdText: text });
  }

  function renderHeaderAndHero() {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return;
    const nearId = wallet.nearNamedAccount || wallet.nearAddress || '';
    const wcSessions = typeof getActiveWalletWcSessions === 'function'
      ? getActiveWalletWcSessions(wallet)
      : (st.wc.client ? Object.values(st.wc.client.getActiveSessions() || {}) : []);
    applyHomePanelVm({
      heroIdText: wallet.nearNamedAccount || shortenAddr(nearId, 10, 8),
      registerVisible: !wallet.nearNamedAccount,
      wcConnected: wcSessions.length > 0,
      wcCount: wcSessions.length
    });
  }

  function renderWalletView() {
    renderHeaderAndHero();
    renderUnifiedAssetList();
  }

  function copyActiveNearId() {
    const wallet = getState().getActiveWallet();
    if (!wallet) return;
    copyText(wallet.nearNamedAccount || wallet.nearAddress, t('NEAR 账户', 'NEAR Account'));
  }

  function jumpToNearDomainManager() {
    openNearAccountSheet();
  }

  function focusMpcInspector() {
    switchTab('hub');
  }
