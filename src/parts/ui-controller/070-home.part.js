  // ==================== Header & Home Wallet Rendering（薄桥） ====================
  // 唯一实现在 src/app/legacy/modules/home-shell.mjs（模块求值发布全局桥，由 src/app/legacy/index.mjs 引入 bundle）。
  // Hero 固定节点唯一写入者仍是 src/app/components/HomePanel.jsx（__NEARCA_HOME_PANEL__）；缺桥保持 `--`，绝不写假地址/假总额。
  let __homeShellBound = false;
  function __homeShell() {
    const g = typeof globalThis !== 'undefined' ? globalThis : null;
    const api = (g && g['Near' + 'CAHomeShell']) || (safeRequire('./app/legacy/modules/home-shell.mjs') || {}).HOME_SHELL_API;
    if (!api) throw new Error('[home] shell module unavailable (src/app/legacy/modules/home-shell.mjs)');
    if (!__homeShellBound) {
      __homeShellBound = true;
      const fn = (f) => (typeof f === 'function' ? f : null);
      api.bindHomeShellHost({
        getState, t, shortenAddr,
        getActiveWalletWcSessions: fn(typeof getActiveWalletWcSessions === 'function' ? getActiveWalletWcSessions : null),
        renderUnifiedAssetList: fn(typeof renderUnifiedAssetList === 'function' ? renderUnifiedAssetList : null),
        copyText: fn(typeof copyText === 'function' ? copyText : null),
        openNearAccountSheet: fn(typeof openNearAccountSheet === 'function' ? openNearAccountSheet : null),
        switchTab: fn(typeof switchTab === 'function' ? switchTab : null)
      });
    }
    return api;
  }

  function renderHomePortfolioUsd(text) { return __homeShell().renderHomePortfolioUsd(text); }
  function renderHeaderAndHero() { return __homeShell().renderHeaderAndHero(); }
  function renderWalletView() { return __homeShell().renderWalletView(); }
  function copyActiveNearId() { return __homeShell().copyActiveNearId(); }
  function jumpToNearDomainManager() { return __homeShell().jumpToNearDomainManager(); }
  function focusMpcInspector() { return __homeShell().focusMpcInspector(); }
