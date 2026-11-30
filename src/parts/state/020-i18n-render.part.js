  const PUBLIC_WALLETS_STORAGE_KEY = 'near_ca_wallet_public_v1';
  const VAULT_STORAGE_KEY = 'near_ca_vault_v1';

  function getWalletDomain() {
    return (typeof window !== 'undefined' && window.NearCAFramework) ||
      (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) ||
      null;
  }

  // secret 检查器由 Domain 层（NearCAFramework 桥接）提供。桥接缺失时没有任何安全兜底，
  // legacy 读取必须显式拒绝装配（fail-open 会把 mnemonic/私钥直接装进 NearCAState）。
  const WALLET_SECRET_GUARD_FUNCTIONS = ['assertNoSecretFieldLeaks', 'findSecretLeaks', 'scrubSecretLeaks', 'splitWalletRecord'];

  function walletGuardUnavailableError(missing) {
    const err = new Error(`wallet secret scan unavailable: ${missing}`);
    err.code = 'WALLET_SECRET_SCAN_UNAVAILABLE';
    // 只带稳定 code，不携带任何记录内容。
    err.leakPaths = [];
    return err;
  }

  function requireWalletSecretGuard(fw) {
    const missing = WALLET_SECRET_GUARD_FUNCTIONS.filter((name) => !fw || typeof fw[name] !== 'function');
    if (missing.length > 0) throw walletGuardUnavailableError(missing.join(','));
    return fw;
  }

  function t(zh, en) {
    return state.lang === 'en' ? en : zh;
  }

  function getActiveWallet() {
    if (!Array.isArray(state.wallets) || state.wallets.length === 0) return null;
    return state.wallets.find((w) => w && w.id === state.activeWalletId) || state.wallets[0] || null;
  }

  function serializeCompactErc20Map(rawMap) {
    const out = {};
    if (!rawMap || typeof rawMap !== 'object') return out;
    for (const [k, v] of Object.entries(rawMap)) {
      if (v && typeof v === 'object') {
        const ck = String(k).toLowerCase();
        out[ck] = out[ck] || {};
        for (const [c, bal] of Object.entries(v)) {
          if (typeof bal === 'number' && Number.isFinite(bal)) {
            out[ck][String(c).toLowerCase()] = bal;
          }
        }
      } else if (typeof v === 'number' && Number.isFinite(v)) {
        const sep = k.indexOf('_');
        if (sep > 0) {
          const ck = k.slice(0, sep).toLowerCase();
          const c = k.slice(sep + 1).toLowerCase();
          out[ck] = out[ck] || {};
          out[ck][c] = v;
        }
      }
    }
    return out;
  }

  let _saveWalletsTimer = null;

  function saveWallets() {
    if (_saveWalletsTimer && typeof clearTimeout === 'function') {
      clearTimeout(_saveWalletsTimer);
      _saveWalletsTimer = null;
    }
    const compactWallets = (state.wallets || []).map((w) => {
      if (!w || typeof w !== 'object') return w;
      const copy = { ...w };
      delete copy.multiBalances;
      delete copy.nearBalance;
      delete copy.balance;
      delete copy._needsSelfHealSave;
      copy.erc20Balances = serializeCompactErc20Map(w.erc20Balances);
      return copy;
    });
    const payload = {
      wallets: compactWallets,
      activeWalletId: state.activeWalletId
    };

    if (state.vaultInitialized) {
      const fw = getWalletDomain();
      // vault 已初始化但运行时对象缺失（WebCrypto/IndexedDB 不可用等）同样无法安全分离 secret：
      // 必须 fail-closed 返回失败，绝不能跳过拆分把明文写进 legacy key。
      if (!state.vault) {
        console.error('[security] wallet save blocked: vault runtime unavailable');
        return false;
      }
      // vault 模式下 secret 拆分/深扫能力不可用 = 无法确认 payload 里没有 secret：
      // 必须 fail-closed 返回失败，绝不能跳过拆分把明文写进 legacy key。
      try {
        requireWalletSecretGuard(fw);
      } catch (guardErr) {
        console.error('[security] wallet save blocked:', (guardErr && guardErr.code) || guardErr);
        return false;
      }
      try {
        const split = fw.splitWalletState(payload);
        const publicSaved = safeStorageSet(PUBLIC_WALLETS_STORAGE_KEY, JSON.stringify(split.publicState));
        if (state.vault.isUnlocked() && typeof state.vault.writeSecretPayload === 'function') {
          Promise.resolve(state.vault.writeSecretPayload(split.secretPayload)).catch(() => {});
        }
        return publicSaved;
      } catch (err) {
        // vault 模式下任何拆分/序列化失败都不回退明文存储：payload 可能仍含 secret（fail-closed）。
        console.error('[security] wallet split rejected, plaintext fallback skipped:', (err && err.code) || err);
        return false;
      }
    }

    return safeStorageSet(WALLETS_STORAGE_KEY, JSON.stringify(payload));
  }

  function saveWalletsDebounced(delayMs = 250) {
    if (typeof setTimeout !== 'function') {
      saveWallets();
      return;
    }
    if (_saveWalletsTimer) clearTimeout(_saveWalletsTimer);
    _saveWalletsTimer = setTimeout(() => {
      _saveWalletsTimer = null;
      saveWallets();
    }, delayMs);
  }

  function loadWallets() {
    state.walletLoadError = null;
    // 每次读取都以存储为准：先复位内存 wallet，任何拒绝/不完整/不可用路径都不能保留旧 secret。
    state.wallets = [];
    state.walletSecrets = null;
    if (state.vaultInitialized && safeStorageGet(VAULT_STORAGE_KEY)) {
      const publicRaw = safeStorageGet(PUBLIC_WALLETS_STORAGE_KEY);
      if (publicRaw) {
        try {
          const parsed = JSON.parse(publicRaw);
          const fw = getWalletDomain();
          // 拆分/深扫能力缺失时不允许把原始 public JSON 直接当作 state（fail-closed）。
          if (!fw || typeof fw.splitWalletState !== 'function') throw walletGuardUnavailableError('splitWalletState');
          const split = fw.splitWalletState(parsed);
          const publicState = split.publicState;
          const list = (publicState && Array.isArray(publicState.wallets)) ? publicState.wallets : [];
          state.wallets = list;
          state.activeWalletId = (publicState && publicState.activeWalletId) || (list[0] && list[0].id) || null;
          state.walletSecrets = null;
          return state.wallets;
        } catch (err) {
          console.error('[security] rejected public wallet state:', (err && err.code) || err);
          // Fall through to legacy read; the caller will report migration/state inconsistency.
        }
      }
    }

    const primaryRaw = safeStorageGet(WALLETS_STORAGE_KEY);
    let rawJson = primaryRaw;
    let migratedFromLegacy = false;

    if (primaryRaw === null) {
      rawJson = safeStorageGet(LEGACY_WALLETS_STORAGE_KEY);
      if (rawJson) migratedFromLegacy = true;
    }

    let parsed = null;
    if (rawJson) {
      try {
        parsed = JSON.parse(rawJson);
      } catch (_) {
        parsed = null;
      }
    }

    const fw = getWalletDomain();
    // 字段型秘密 fail-closed：旧明文里的 mnemonic / 各链私钥无法在同步读取里安全拆进 vault，
    // 绝不允许经 normalizeWalletRecord 装配进 NearCAState；旧明文保持原样，供下次 vault 迁移重试。
    // 检查器桥接缺失同样拒绝装配（WALLET_SECRET_SCAN_UNAVAILABLE），不允许跳过扫描继续。
    if (parsed) {
      requireWalletSecretGuard(fw);
      fw.assertNoSecretFieldLeaks(parsed, { code: 'WALLET_LEGACY_SECRETS_BLOCKED', label: 'legacy wallet state' });
    }

    // 值级残留扫描同样 fail-closed：预算耗尽时 Domain 抛 WALLET_SECRET_SCAN_INCOMPLETE，读取整体失败。
    const leakPaths = parsed ? fw.findSecretLeaks(parsed, { keys: false }) : [];
    if (leakPaths.length > 0) {
      state.walletSecretLeaks = leakPaths;
      console.error('[security] wallet state embeds secret values at:', leakPaths.join(', '));
      parsed = fw.scrubSecretLeaks(parsed, leakPaths);
    } else {
      state.walletSecretLeaks = null;
    }

    const rawList = (parsed && Array.isArray(parsed.wallets)) ? parsed.wallets : (Array.isArray(parsed) ? parsed : []);
    const unique = [];
    const seen = new Set();
    let anySelfHealed = false;

    for (const item of rawList) {
      const norm = normalizeWalletRecord(item);
      if (!norm) continue;
      if (norm._needsSelfHealSave) {
        anySelfHealed = true;
        delete norm._needsSelfHealSave;
      }
      // normalize 会给每条记录补上空的 mnemonic / 各链私钥键；一律剔除，NearCAState 只留 public 字段。
      // parsed 非空时 requireWalletSecretGuard 已保证 splitWalletRecord 可用，这里不再回退到原始记录。
      const publicNorm = fw.splitWalletRecord(norm).publicRecord;
      const dedupeKey = (publicNorm.nearAddress || publicNorm.address || publicNorm.evmAddress || publicNorm.id).toLowerCase();
      if (!dedupeKey || seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      unique.push(publicNorm);
    }

    state.wallets = unique;
    const requestedActive = parsed && parsed.activeWalletId ? String(parsed.activeWalletId) : '';
    const activeExists = unique.some((w) => w.id === requestedActive);
    state.activeWalletId = activeExists ? requestedActive : (unique[0] ? unique[0].id : null);

    let savedAfterMigration = false;
    if ((migratedFromLegacy || anySelfHealed) && unique.length > 0) {
      savedAfterMigration = Boolean(saveWallets());
    }
    if (migratedFromLegacy && unique.length > 0 && savedAfterMigration) {
      safeStorageRemove(LEGACY_WALLETS_STORAGE_KEY);
    }
    return state.wallets;
  }

  function applyVaultSecrets(secretPayload) {
    const fw = getWalletDomain();
    if (!fw || typeof fw.mergeWalletState !== 'function' || !secretPayload) return false;
    try {
      const merged = fw.mergeWalletState(
        { wallets: state.wallets, activeWalletId: state.activeWalletId },
        secretPayload
      );
      state.wallets = merged.wallets;
      state.activeWalletId = merged.activeWalletId || state.activeWalletId;
      state.walletSecrets = secretPayload;
      return true;
    } catch (_) {
      return false;
    }
  }

  function stripVaultSecrets() {
    const fw = getWalletDomain();
    if (!fw || typeof fw.splitWalletState !== 'function') return false;
    try {
      const split = fw.splitWalletState({
        wallets: state.wallets,
        activeWalletId: state.activeWalletId
      });
      state.wallets = split.publicState.wallets;
      state.activeWalletId = split.publicState.activeWalletId || null;
      state.walletSecrets = null;
      return true;
    } catch (_) {
      return false;
    }
  }

  function loadContacts() {
    let raw = safeStorageGet(CONTACTS_STORAGE_KEY);
    let migrated = false;
    if (raw === null) {
      raw = safeStorageGet(LEGACY_CONTACTS_STORAGE_KEY);
      if (raw) migrated = true;
    }
    try {
      const parsed = raw ? JSON.parse(raw) : [];
      state.contacts = Array.isArray(parsed)
        ? parsed.filter((c) => c && typeof c.address === 'string' && c.address.trim()).map((c) => ({
            id: String(c.id || `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
            name: String(c.name || '').trim() || t('联系人', 'Contact'),
            address: String(c.address).trim(),
            network: String(c.network || '').toLowerCase() || null,
            createdAt: c.createdAt || new Date().toISOString()
          }))
        : [];
      if (migrated && state.contacts.length > 0 && saveContacts()) {
        safeStorageRemove(LEGACY_CONTACTS_STORAGE_KEY);
      }
    } catch (_) {
      state.contacts = [];
    }
    return state.contacts;
  }

  function saveContacts() {
    return safeStorageSet(CONTACTS_STORAGE_KEY, JSON.stringify(state.contacts || []));
  }

  function loadFavoriteTokens() {
    const raw = safeStorageGet(FAV_TOKENS_STORAGE_KEY);
    if (!raw) {
      state.favoriteTokenIds = [...DEFAULT_FAVORITE_TOKEN_IDS];
      return state.favoriteTokenIds;
    }
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        state.favoriteTokenIds = parsed
          .map((x) => String(x || '').trim())
          .filter(Boolean);
        return state.favoriteTokenIds;
      }
    } catch (_) {}
    state.favoriteTokenIds = [...DEFAULT_FAVORITE_TOKEN_IDS];
    return state.favoriteTokenIds;
  }

  function saveFavoriteTokens() {
    safeStorageSet(FAV_TOKENS_STORAGE_KEY, JSON.stringify(state.favoriteTokenIds || []));
  }

  function _collectStaticCatalogTokens(reg) {
    const out = [];
    if (!reg) return out;
    if (Array.isArray(reg.UNIFIED_CORE_TOKENS)) out.push(...reg.UNIFIED_CORE_TOKENS);
    if (reg.DEX_CHAIN_TOKENS && typeof reg.DEX_CHAIN_TOKENS === 'object') {
      for (const list of Object.values(reg.DEX_CHAIN_TOKENS)) {
        if (Array.isArray(list)) out.push(...list);
      }
    }
    return out;
  }

  function _isStaleLocalSvgLogo(tok, reg) {
    if (!tok || typeof tok.logoURI !== 'string' || !tok.logoURI.startsWith('data:image/svg+xml')) return false;
    const symU = String(tok.symbol || '').trim().replace(/^\$/, '').toUpperCase();
    const mapped = reg && reg.TOKEN_ICON_MAP && (reg.TOKEN_ICON_MAP[symU] || '');
    if (mapped && /^https?:\/\//i.test(mapped)) return true;
    if (tok.logoURI.includes('dmlld0JveD0iMCAwIDMyIDMyIg') || tok.logoURI.includes('viewBox="0 0 32 32"')) return true;
    return false;
  }

  function loadCachedLiveTokens() {
    const raw = safeStorageGet(LIVE_TOKENS_STORAGE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      const updatedAt = parsed && typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
      if (updatedAt && (Date.now() - updatedAt > 24 * 3600_000)) {
        return null;
      }
      const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.tokens) ? parsed.tokens : null);
      const dexPrices = (parsed && parsed.dexPrices && typeof parsed.dexPrices === 'object') ? parsed.dexPrices : null;
      const dexSymPrices = (parsed && parsed.dexSymPrices && typeof parsed.dexSymPrices === 'object') ? parsed.dexSymPrices : null;
      const reg = (typeof globalThis !== 'undefined' && globalThis.NearCATokens) || (typeof window !== 'undefined' && window.NearCATokens);
      if (reg && (dexPrices || dexSymPrices)) {
        for (const tok of _collectStaticCatalogTokens(reg)) {
          if (!tok || (typeof tok.price === 'number' && Number.isFinite(tok.price) && tok.price > 0)) continue;
          const bc = String(tok.blockchain || '').trim().toLowerCase();
          const ca = String(tok.contractAddress || '').trim().toLowerCase();
          const aid = String(tok.assetId || '').trim().toLowerCase();
          const sym = String(tok.symbol || '').trim().toUpperCase().replace(/^\$/, '');
          const p = (dexPrices && ca && dexPrices[`${bc}|${ca}`])
            || (dexPrices && aid && dexPrices[`${bc}|${aid}`])
            || (dexSymPrices && sym && dexSymPrices[sym])
            || 0;
          if (typeof p === 'number' && Number.isFinite(p) && p > 0) {
            tok.price = p;
          }
        }
      }
      if (Array.isArray(list) && list.length > 0) {
        for (const item of list) {
          if (_isStaleLocalSvgLogo(item, reg)) item.logoURI = '';
        }
        if (!Array.isArray(state.liveTokens) || state.liveTokens.length === 0) {
          state.liveTokens = list;
        }
        if (updatedAt && !state.pricesUpdatedAt) {
          state.pricesUpdatedAt = updatedAt;
        }
        if (reg && typeof reg.setLiveDefuseTokens === 'function') {
          reg.setLiveDefuseTokens(list);
        }
        const intents = (typeof globalThis !== 'undefined' && globalThis.NearCAIntents) || (typeof window !== 'undefined' && window.NearCAIntents);
        if (intents && typeof intents.seedLivePricesCache === 'function') {
          intents.seedLivePricesCache(list, updatedAt || Date.now());
        }
        return list;
      }
    } catch (_) {}
    return null;
  }

  function saveCachedLiveTokens(tokensList) {
    if (!Array.isArray(tokensList) || tokensList.length === 0) return;
    try {
      const reg = (typeof globalThis !== 'undefined' && globalThis.NearCATokens) || (typeof window !== 'undefined' && window.NearCATokens);
      const dexPrices = {};
      const dexSymPrices = {};
      const recordDexPrice = (tok) => {
        if (!tok || typeof tok.price !== 'number' || !Number.isFinite(tok.price) || tok.price <= 0) return;
        const bc = String(tok.blockchain || '').trim().toLowerCase();
        const ca = String(tok.contractAddress || '').trim().toLowerCase();
        const aid = String(tok.assetId || '').trim().toLowerCase();
        const sym = String(tok.symbol || '').trim().toUpperCase().replace(/^\$/, '');
        if (bc && ca) dexPrices[`${bc}|${ca}`] = tok.price;
        if (bc && aid) dexPrices[`${bc}|${aid}`] = tok.price;
        if (sym && !dexSymPrices[sym]) dexSymPrices[sym] = tok.price;
      };
      for (const tok of _collectStaticCatalogTokens(reg)) recordDexPrice(tok);

      const deduped = [];
      const seen = new Set();
      for (const item of tokensList) {
        if (!item || !item.assetId) continue;
        recordDexPrice(item);
        const key = String(item.assetId).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(item);
      }
      deduped.sort((a, b) => {
        const aPriced = typeof a.price === 'number' && Number.isFinite(a.price) && a.price > 0 ? 1 : 0;
        const bPriced = typeof b.price === 'number' && Number.isFinite(b.price) && b.price > 0 ? 1 : 0;
        return bPriced - aPriced;
      });
      const capped = deduped.slice(0, 500).map((t) => {
        const logo = String(t.logoURI || '');
        return {
          assetId: t.assetId,
          symbol: t.symbol,
          name: t.name,
          blockchain: t.blockchain,
          contractAddress: t.contractAddress || null,
          decimals: t.decimals,
          networkName: t.networkName || undefined,
          category: t.category || undefined,
          coingeckoId: t.coingeckoId || undefined,
          price: typeof t.price === 'number' ? t.price : null,
          priceUpdatedAt: t.priceUpdatedAt || null,
          logoURI: _isStaleLocalSvgLogo(t, reg) ? '' : (logo.length <= 2048 ? logo : '')
        };
      });
      const payload = {
        updatedAt: Date.now(),
        tokens: capped,
        dexPrices,
        dexSymPrices
      };
      safeStorageSet(LIVE_TOKENS_STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  function loadCachedStakingMetrics() {
    const raw = safeStorageGet(STAKING_METRICS_STORAGE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      const updatedAt = parsed && typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
      if (updatedAt && (Date.now() - updatedAt > 24 * 3600_000)) {
        return null;
      }
      const byId = parsed && parsed.pools && typeof parsed.pools === 'object' ? parsed.pools : null;
      if (!byId) return null;
      const contracts = (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) || (typeof window !== 'undefined' && window.NearCAContracts);
      const pools = (contracts && Array.isArray(contracts.STAKING_POOLS)) ? contracts.STAKING_POOLS : null;
      if (pools) {
        for (const p of pools) {
          const cached = p && byId[p.id];
          if (!cached || typeof cached !== 'object') continue;
          if (p.apy === null && typeof cached.apy === 'number' && Number.isFinite(cached.apy)) p.apy = cached.apy;
          if (p.rate === null && typeof cached.rate === 'number' && Number.isFinite(cached.rate)) p.rate = cached.rate;
          if (!p.tvlText && typeof cached.tvlText === 'string' && cached.tvlText) p.tvlText = cached.tvlText;
          if ((p.tvlTokenAmount === undefined || p.tvlTokenAmount === null) && typeof cached.tvlTokenAmount === 'number' && Number.isFinite(cached.tvlTokenAmount)) p.tvlTokenAmount = cached.tvlTokenAmount;
          if ((p.tvlUsd === undefined || p.tvlUsd === null) && typeof cached.tvlUsd === 'number' && Number.isFinite(cached.tvlUsd)) p.tvlUsd = cached.tvlUsd;
          if (p.stakersCount === null && typeof cached.stakersCount === 'number' && Number.isFinite(cached.stakersCount)) p.stakersCount = cached.stakersCount;
          if (!p.lockTiers && Array.isArray(cached.lockTiers)) p.lockTiers = cached.lockTiers;
          if (!p.rateRangeText && typeof cached.rateRangeText === 'string') p.rateRangeText = cached.rateRangeText;
        }
        if (!state.staking.pools) state.staking.pools = pools;
      }
      if (updatedAt && !state.staking.updatedAt) {
        state.staking.updatedAt = updatedAt;
      }
      return byId;
    } catch (_) {}
    return null;
  }

  function saveCachedStakingMetrics(pools) {
    if (!Array.isArray(pools) || pools.length === 0) return;
    try {
      const map = {};
      for (const p of pools) {
        if (!p || !p.id) continue;
        map[p.id] = {
          apy: typeof p.apy === 'number' && Number.isFinite(p.apy) ? p.apy : null,
          rate: typeof p.rate === 'number' && Number.isFinite(p.rate) ? p.rate : null,
          tvlText: p.tvlText || null,
          tvlTokenAmount: typeof p.tvlTokenAmount === 'number' && Number.isFinite(p.tvlTokenAmount) ? p.tvlTokenAmount : null,
          tvlUsd: typeof p.tvlUsd === 'number' && Number.isFinite(p.tvlUsd) ? p.tvlUsd : null,
          stakersCount: typeof p.stakersCount === 'number' && Number.isFinite(p.stakersCount) ? p.stakersCount : null,
          lockTiers: Array.isArray(p.lockTiers) ? p.lockTiers : null,
          rateRangeText: p.rateRangeText || null
        };
      }
      const now = Date.now();
      state.staking.updatedAt = now;
      safeStorageSet(STAKING_METRICS_STORAGE_KEY, JSON.stringify({ updatedAt: now, pools: map }));
    } catch (_) {}
  }

  function toggleFavoriteTokenId(assetId) {
    const id = String(assetId || '').trim();
    if (!id) return false;
    const list = Array.isArray(state.favoriteTokenIds) ? [...state.favoriteTokenIds] : [];
    const lower = id.toLowerCase();
    const idx = list.findIndex((x) => String(x || '').toLowerCase() === lower);
    let nowFav = false;
    if (idx >= 0) {
      list.splice(idx, 1);
      nowFav = false;
    } else {
      list.unshift(id);
      nowFav = true;
    }
    state.favoriteTokenIds = list.slice(0, 32);
    saveFavoriteTokens();
    return nowFav;
  }

  function onLanguageChange(fn) {
    if (typeof fn === 'function' && !_langListeners.includes(fn)) {
      _langListeners.push(fn);
    }
  }

  function applyLanguage(lang) {
    const normalized = String(lang || state.lang || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
    state.lang = normalized;
    state.currentLang = normalized;
    safeStorageSet(LANG_STORAGE_KEY, normalized);

    const dict = i18nDict[normalized] || i18nDict.zh;
    if (typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function') {
      document.documentElement.lang = normalized === 'en' ? 'en' : 'zh-CN';
      const nodes = document.querySelectorAll('[data-i18n]');
      nodes.forEach((el) => {
        if (el.getAttribute('data-i18n-dynamic') === '1') return;
        const hasChildElements = typeof el.childElementCount === 'number'
          ? el.childElementCount > 0
          : Boolean(el.children && el.children.length > 0);
        if (hasChildElements && !el.hasAttribute('data-i18n-html')) return;
        const key = el.getAttribute('data-i18n');
        if (key && dict[key] !== undefined) {
          const translated = dict[key];
          if (el.textContent !== translated) {
            el.textContent = translated;
          }
        }
      });
      const phNodes = document.querySelectorAll('[data-i18n-placeholder]');
      phNodes.forEach((el) => {
        const key = el.getAttribute('data-i18n-placeholder');
        if (key && dict[key] !== undefined) {
          const translated = dict[key];
          if (el.getAttribute('placeholder') !== translated) {
            el.setAttribute('placeholder', translated);
          }
        }
      });
    }

    emitStateTopic('lang');
    for (const listener of _langListeners) {
      try {
        listener(normalized);
      } catch (_) {}
    }
    return normalized;
  }

  function setLanguage(lang) {
    return applyLanguage(lang);
  }

  function saveSwapPair() {
    safeStorageSet(
      SWAP_PAIR_STORAGE_KEY,
      JSON.stringify({
        fromAssetId: state.swap.fromAssetId || '',
        toAssetId: state.swap.toAssetId || ''
      })
    );
  }

  function loadSwapPair() {
    try {
      const raw = safeStorageGet(SWAP_PAIR_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.fromAssetId) state.swap.fromAssetId = String(parsed.fromAssetId);
        if (parsed.toAssetId) state.swap.toAssetId = String(parsed.toAssetId);
      }
    } catch (_) {}
  }

  function getActiveSwapOrderStorageKey(walletId = state.activeWalletId) {
    const wid = String(walletId || '').trim();
    return wid ? `${ACTIVE_SWAP_ORDER_STORAGE_KEY}_${wid}` : ACTIVE_SWAP_ORDER_STORAGE_KEY;
  }

  function saveActiveSwapOrder(order, walletIdOverride = '') {
    try {
      if (!order || typeof order !== 'object') {
        const clearKey = getActiveSwapOrderStorageKey(walletIdOverride || state.activeWalletId);
        if (clearKey === ACTIVE_SWAP_ORDER_STORAGE_KEY) {
          safeStorageSet(ACTIVE_SWAP_ORDER_STORAGE_KEY, '');
        } else {
          safeStorageRemove(clearKey);
          emitStateTopic('swap');
        }
        return;
      }
      const targetWid = String(order.walletId || walletIdOverride || state.activeWalletId || '').trim();
      const storageKey = getActiveSwapOrderStorageKey(targetWid);
      const payload = targetWid && !order.walletId ? { ...order, walletId: targetWid } : order;
      safeStorageSet(storageKey, JSON.stringify(payload));
      if (storageKey !== ACTIVE_SWAP_ORDER_STORAGE_KEY) {
        emitStateTopic('swap');
      }
    } catch (_) {}
  }

  function loadActiveSwapOrder(walletIdOverride = null) {
    try {
      const targetWid = String(
        walletIdOverride !== null && walletIdOverride !== undefined ? walletIdOverride : (state.activeWalletId || '')
      ).trim();
      const isExpired = (o) => Boolean(o && o.createdAt && (Date.now() - Number(o.createdAt) > 24 * 3600_000));
      if (targetWid) {
        const perKey = getActiveSwapOrderStorageKey(targetWid);
        const perRaw = safeStorageGet(perKey);
        if (perRaw) {
          try {
            const parsed = JSON.parse(perRaw);
            if (parsed && typeof parsed === 'object' && parsed.createdAt) {
              if (isExpired(parsed)) {
                safeStorageRemove(perKey);
                emitStateTopic('swap');
              } else if (!parsed.walletId || parsed.walletId === targetWid) {
                const resolved = parsed.walletId ? parsed : { ...parsed, walletId: targetWid };
                state.swap.activeOrder = resolved;
                return resolved;
              }
            }
          } catch (_) {}
        }
      }
      const raw = safeStorageGet(ACTIVE_SWAP_ORDER_STORAGE_KEY);
      if (!raw) {
        if (state.swap && state.swap.activeOrder && targetWid && state.swap.activeOrder.walletId && state.swap.activeOrder.walletId !== targetWid) {
          state.swap.activeOrder = null;
        }
        return null;
      }
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.createdAt) {
        if (isExpired(parsed)) {
          safeStorageSet(ACTIVE_SWAP_ORDER_STORAGE_KEY, '');
          return null;
        }
        if (parsed.walletId && targetWid && parsed.walletId !== targetWid) {
          safeStorageSet(getActiveSwapOrderStorageKey(parsed.walletId), JSON.stringify(parsed));
          safeStorageSet(ACTIVE_SWAP_ORDER_STORAGE_KEY, '');
          if (state.swap && state.swap.activeOrder && state.swap.activeOrder.walletId !== targetWid) {
            state.swap.activeOrder = null;
          }
          return null;
        }
        if (targetWid) {
          const migrated = parsed.walletId ? parsed : { ...parsed, walletId: targetWid };
          safeStorageSet(getActiveSwapOrderStorageKey(targetWid), JSON.stringify(migrated));
          safeStorageSet(ACTIVE_SWAP_ORDER_STORAGE_KEY, '');
          emitStateTopic('swap');
          state.swap.activeOrder = migrated;
          return migrated;
        }
        state.swap.activeOrder = parsed;
        return parsed;
      }
    } catch (_) {}
    return null;
  }

  function clearSavedSwapOrder(walletIdOverride = null) {
    try {
      const targetWid = String(
        walletIdOverride !== null && walletIdOverride !== undefined ? walletIdOverride : (state.activeWalletId || '')
      ).trim();
      const storageKey = getActiveSwapOrderStorageKey(targetWid);
      if (storageKey === ACTIVE_SWAP_ORDER_STORAGE_KEY) {
        safeStorageSet(ACTIVE_SWAP_ORDER_STORAGE_KEY, '');
      } else {
        safeStorageRemove(storageKey);
        emitStateTopic('swap');
      }
      const rawLegacy = safeStorageGet(ACTIVE_SWAP_ORDER_STORAGE_KEY);
      if (rawLegacy) {
        try {
          const legacy = JSON.parse(rawLegacy);
          if (!targetWid || !legacy || !legacy.walletId || legacy.walletId === targetWid) {
            safeStorageSet(ACTIVE_SWAP_ORDER_STORAGE_KEY, '');
          }
        } catch (_) {
          safeStorageSet(ACTIVE_SWAP_ORDER_STORAGE_KEY, '');
        }
      }
    } catch (_) {}
  }

  // ===== Perp K-line history cache: L1 in-memory LRU + L2 dedicated compact storage key =====
  const PERP_CANDLE_MEM_MAX_KEYS = 24;
  const PERP_CANDLE_MEM_MAX_BARS = 1000;
  const PERP_CANDLE_DISK_MAX_KEYS = 15;
  const PERP_CANDLE_DISK_MAX_BARS = 240;
  const PERP_CANDLE_TTL_MS = 24 * 3600_000;
  const _perpCandleMem = new Map();
  const _perpCandleDirty = new Set();
  let _perpCandleDiskTimer = null;
  let _perpCandleDiskDueAt = 0;
  let _perpCandleFlushHookBound = false;

  function perpCandleKey(coin, interval) {
    return `${String(coin || '')}|${String(interval || '15m')}`;
  }

  function mergePerpCandles(base, incoming, maxBars = PERP_CANDLE_MEM_MAX_BARS) {
    const byT = new Map();
    const push = (list) => {
      if (!Array.isArray(list)) return;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (!c) continue;
        const tNum = Number(c.t);
        const close = Number(c.c);
        if (!Number.isFinite(tNum) || !Number.isFinite(close) || close <= 0) continue;
        byT.set(tNum, c);
      }
    };
    push(base);
    push(incoming);
    const out = Array.from(byT.values()).sort((a, b) => Number(a.t) - Number(b.t));
    const cap = Math.max(2, Number(maxBars) || PERP_CANDLE_MEM_MAX_BARS);
    return out.length > cap ? out.slice(out.length - cap) : out;
  }

  function readPerpCandleDisk() {
    try {
      const raw = safeStorageGet(PERP_CANDLES_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function flushPerpCandleDisk() {
    if (_perpCandleDiskTimer) {
      clearTimeout(_perpCandleDiskTimer);
      _perpCandleDiskTimer = null;
    }
    _perpCandleDiskDueAt = 0;
    if (_perpCandleDirty.size === 0) return true;
    try {
      const disk = readPerpCandleDisk();
      _perpCandleDirty.forEach((key) => {
        const entry = _perpCandleMem.get(key);
        if (!entry || !Array.isArray(entry.candles) || entry.candles.length === 0) return;
        disk[key] = {
          u: entry.updatedAt,
          d: entry.candles.slice(-PERP_CANDLE_DISK_MAX_BARS).map((c) => [
            Number(c.t), Number(c.o), Number(c.h), Number(c.l), Number(c.c), Number.isFinite(Number(c.v)) ? Number(c.v) : 0
          ])
        };
      });
      _perpCandleDirty.clear();
      const trimmed = Object.entries(disk)
        .filter(([, v]) => v && Array.isArray(v.d))
        .sort((a, b) => Number(b[1].u || 0) - Number(a[1].u || 0))
        .slice(0, PERP_CANDLE_DISK_MAX_KEYS);
      return safeStorageSet(PERP_CANDLES_STORAGE_KEY, JSON.stringify(Object.fromEntries(trimmed)));
    } catch (_) {
      return false;
    }
  }

  function schedulePerpCandleDiskFlush(delayMs = 400) {
    const hasWindow = typeof window !== 'undefined' && window && typeof setTimeout === 'function';
    if (!hasWindow) {
      flushPerpCandleDisk();
      return;
    }
    if (!_perpCandleFlushHookBound && typeof window.addEventListener === 'function') {
      _perpCandleFlushHookBound = true;
      try { window.addEventListener('pagehide', () => { flushPerpCandleDisk(); }); } catch (_) {}
    }
    const dueAt = Date.now() + delayMs;
    if (_perpCandleDiskTimer && _perpCandleDiskDueAt && _perpCandleDiskDueAt <= dueAt) return;
    if (_perpCandleDiskTimer) clearTimeout(_perpCandleDiskTimer);
    _perpCandleDiskDueAt = dueAt;
    _perpCandleDiskTimer = setTimeout(() => {
      _perpCandleDiskTimer = null;
      flushPerpCandleDisk();
    }, delayMs);
    if (_perpCandleDiskTimer && typeof _perpCandleDiskTimer.unref === 'function') _perpCandleDiskTimer.unref();
  }

  // opts.merge: merge with cached history (incremental tail / backfill); opts.lazy: realtime tick (slow disk flush)
  function putCachedPerpCandles(coin, interval, candles, opts = {}) {
    if (!coin || !Array.isArray(candles) || candles.length === 0) return null;
    const key = perpCandleKey(coin, interval);
    const prev = opts.merge ? getCachedPerpCandles(coin, interval) : null;
    const list = mergePerpCandles(prev || [], candles);
    if (list.length === 0) return null;
    _perpCandleMem.delete(key);
    _perpCandleMem.set(key, { updatedAt: Date.now(), candles: list });
    while (_perpCandleMem.size > PERP_CANDLE_MEM_MAX_KEYS) {
      const oldestKey = _perpCandleMem.keys().next().value;
      _perpCandleMem.delete(oldestKey);
    }
    _perpCandleDirty.add(key);
    schedulePerpCandleDiskFlush(opts.lazy ? 10_000 : 400);
    return list;
  }

  let _perpSnapshotObSavedAt = 0;

  function saveCachedPerpSnapshot({
    markets,
    account,
    accountAddr,
    candles,
    candleCoin,
    candleInterval,
    orderbook,
    orderbookCoin
  } = {}) {
    try {
      if (Array.isArray(candles) && candles.length > 0 && candleCoin) {
        putCachedPerpCandles(candleCoin, String(candleInterval || state.perp.chartInterval || '15m'), candles);
      }
      const hasMarkets = Array.isArray(markets) && markets.length > 0;
      const addrKey = String(accountAddr || (account && account.user) || '').trim().toLowerCase();
      const hasAccount = Boolean(account && typeof account === 'object' && addrKey);
      // Orderbook-only snapshots are throttled: they are a cold-start hint, not live data.
      const hasOrderbook = Boolean(orderbook && typeof orderbook === 'object' && orderbookCoin)
        && (hasMarkets || hasAccount || (Date.now() - _perpSnapshotObSavedAt) >= 15_000);
      if (!hasMarkets && !hasAccount && !hasOrderbook) return true;

      let existing = {};
      const raw = safeStorageGet(PERP_SNAPSHOT_STORAGE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') existing = parsed;
        } catch (_) {}
      }
      // Legacy candle slots now live in PERP_CANDLES_STORAGE_KEY
      if (existing.candlesCache) delete existing.candlesCache;

      if (hasMarkets) {
        existing.marketsUpdatedAt = Date.now();
        existing.markets = markets.slice(0, 350).map((m) => ({
          index: Number(m.index),
          name: String(m.name || ''),
          baseSymbol: String(m.baseSymbol || ''),
          pairLabel: String(m.pairLabel || ''),
          dex: String(m.dex || ''),
          category: String(m.category || 'crypto'),
          szDecimals: Number(m.szDecimals) || 0,
          maxLeverage: Number(m.maxLeverage) || 20,
          onlyIsolated: Boolean(m.onlyIsolated),
          markPx: Number.isFinite(Number(m.markPx)) ? Number(m.markPx) : null,
          midPx: Number.isFinite(Number(m.midPx)) ? Number(m.midPx) : null,
          prevDayPx: Number.isFinite(Number(m.prevDayPx)) ? Number(m.prevDayPx) : null,
          priceChange24h: Number.isFinite(Number(m.priceChange24h)) ? Number(m.priceChange24h) : null,
          change24hPct: Number.isFinite(Number(m.change24hPct)) ? Number(m.change24hPct) : null,
          fundingRate: Number.isFinite(Number(m.fundingRate)) ? Number(m.fundingRate) : null,
          openInterest: Number.isFinite(Number(m.openInterest)) ? Number(m.openInterest) : null,
          dayNtlVlm: Number.isFinite(Number(m.dayNtlVlm)) ? Number(m.dayNtlVlm) : 0
        }));
      }

      if (hasAccount) {
        const byAddr = (existing.accountsByAddr && typeof existing.accountsByAddr === 'object') ? { ...existing.accountsByAddr } : {};
        byAddr[addrKey] = {
          updatedAt: Date.now(),
          account: {
            ...account,
            fills: Array.isArray(account.fills) ? account.fills.slice(0, 20) : []
          }
        };
        const sortedAddrs = Object.entries(byAddr)
          .sort((a, b) => Number(b[1] && b[1].updatedAt || 0) - Number(a[1] && a[1].updatedAt || 0))
          .slice(0, 3);
        existing.accountsByAddr = Object.fromEntries(sortedAddrs);
      }

      if (hasOrderbook) {
        _perpSnapshotObSavedAt = Date.now();
        existing.orderbook = {
          updatedAt: Date.now(),
          coin: String(orderbookCoin),
          ob: orderbook
        };
      }

      return safeStorageSet(PERP_SNAPSHOT_STORAGE_KEY, JSON.stringify(existing));
    } catch (_) {
      return false;
    }
  }

  function loadCachedPerpSnapshot(walletAddr = '') {
    try {
      const raw = safeStorageGet(PERP_SNAPSHOT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;

      const now = Date.now();
      if (
        (!Array.isArray(state.perp.markets) || state.perp.markets.length === 0) &&
        Array.isArray(parsed.markets) &&
        parsed.markets.length > 0 &&
        (!parsed.marketsUpdatedAt || (now - Number(parsed.marketsUpdatedAt) <= 7 * 86400_000))
      ) {
        state.perp.markets = parsed.markets;
      }

      const activeW = getActiveWallet();
      const contractsRef = (typeof globalThis !== 'undefined' && globalThis.NearCAContracts) || (typeof window !== 'undefined' && window.NearCAContracts);
      const activeEvmAddr = activeW
        ? (contractsRef && typeof contractsRef.resolveWalletEvmSender === 'function'
            ? contractsRef.resolveWalletEvmSender(activeW)
            : (activeW.evmPrivateKey ? (activeW.evmAddress || activeW.mpcEvmAddress) : (activeW.mpcEvmAddress || activeW.evmAddress)))
        : '';
      const targetAddr = String(walletAddr || activeEvmAddr || '').trim().toLowerCase();
      if (!state.perp.account && targetAddr && parsed.accountsByAddr && typeof parsed.accountsByAddr === 'object') {
        const entry = parsed.accountsByAddr[targetAddr];
        if (entry && entry.account && (!entry.updatedAt || (now - Number(entry.updatedAt) <= 24 * 3600_000))) {
          state.perp.account = entry.account;
        }
      }

      const curCoin = String(state.perp.selectedCoin || 'BTC');
      const curIv = String(state.perp.chartInterval || '15m');
      if ((!Array.isArray(state.perp.candles) || state.perp.candles.length === 0)) {
        const cachedCandles = getCachedPerpCandles(curCoin, curIv);
        if (cachedCandles) state.perp.candles = cachedCandles;
      }

      if (!state.perp.orderbook && parsed.orderbook && parsed.orderbook.coin === curCoin && parsed.orderbook.ob) {
        if (!parsed.orderbook.updatedAt || (now - Number(parsed.orderbook.updatedAt) <= 24 * 3600_000)) {
          state.perp.orderbook = parsed.orderbook.ob;
        }
      }

      return parsed;
    } catch (_) {
      return null;
    }
  }

  function getCachedPerpCandles(coin, interval = '15m') {
    if (!coin) return null;
    const key = perpCandleKey(coin, interval || '15m');
    const now = Date.now();
    const mem = _perpCandleMem.get(key);
    if (mem && Array.isArray(mem.candles) && mem.candles.length > 0) {
      if (now - Number(mem.updatedAt || 0) <= PERP_CANDLE_TTL_MS) return mem.candles;
      _perpCandleMem.delete(key);
    }
    try {
      const disk = readPerpCandleDisk();
      const entry = disk[key];
      if (entry && Array.isArray(entry.d) && entry.d.length > 0 && (now - Number(entry.u || 0) <= PERP_CANDLE_TTL_MS)) {
        const list = mergePerpCandles([], entry.d.map((r) => ({
          t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]), v: Number(r[5])
        })));
        if (list.length > 0) {
          _perpCandleMem.set(key, { updatedAt: Number(entry.u) || now, candles: list });
          return list;
        }
      }
    } catch (_) {}
    try {
      // Legacy fallback: older builds kept 64-bar slots inside the perp snapshot
      const raw = safeStorageGet(PERP_SNAPSHOT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const entry = parsed && parsed.candlesCache && parsed.candlesCache[key];
      if (!entry || !Array.isArray(entry.candles) || entry.candles.length === 0) return null;
      if (entry.updatedAt && (now - Number(entry.updatedAt) > PERP_CANDLE_TTL_MS)) return null;
      return entry.candles;
    } catch (_) {
      return null;
    }
  }

  function initState() {
    try {
      loadWallets();
    } catch (err) {
      // loadWallets 对字段型秘密 fail-closed（WALLET_LEGACY_SECRETS_BLOCKED）；这里记录 code 与路径，不吞错。
      // 拒绝/不完整/不可用路径一律清空内存 wallet：旧 secret 不能因为读取失败而留在 NearCAState。
      state.wallets = [];
      state.walletSecrets = null;
      state.activeWalletId = null;
      state.walletSecretLeaks = Array.isArray(err && err.leakPaths) ? err.leakPaths.slice() : null;
      state.walletLoadError = { code: (err && err.code) || 'WALLET_LOAD_FAILED', leakPaths: state.walletSecretLeaks || [] };
      console.error('[security] wallet load blocked:', state.walletLoadError.code, (state.walletSecretLeaks || []).join(', '));
    }
    loadContacts();
    loadFavoriteTokens();
    loadCachedLiveTokens();
    loadCachedStakingMetrics();
    loadCachedPerpSnapshot();
    loadSwapPair();
    loadActiveSwapOrder();
    applyLanguage(state.lang);
    return state;
  }

  // Attach methods cleanly onto state object so both NearCAState.xxx and state.xxx work
  state.WALLETS_STORAGE_KEY = WALLETS_STORAGE_KEY;
  state.LEGACY_WALLETS_STORAGE_KEY = LEGACY_WALLETS_STORAGE_KEY;
  state.CONTACTS_STORAGE_KEY = CONTACTS_STORAGE_KEY;
  state.FAV_TOKENS_STORAGE_KEY = FAV_TOKENS_STORAGE_KEY;
  state.LIVE_TOKENS_STORAGE_KEY = LIVE_TOKENS_STORAGE_KEY;
  state.STAKING_METRICS_STORAGE_KEY = STAKING_METRICS_STORAGE_KEY;
  state.PERP_SNAPSHOT_STORAGE_KEY = PERP_SNAPSHOT_STORAGE_KEY;
  state.DEFAULT_FAVORITE_TOKEN_IDS = DEFAULT_FAVORITE_TOKEN_IDS;
  state.i18nDict = i18nDict;
  state.t = t;
  state.setLanguage = setLanguage;
  state.applyLanguage = applyLanguage;
  state.onLanguageChange = onLanguageChange;
  state.emitStateTopic = emitStateTopic;
  state.getActiveWallet = getActiveWallet;
  state.saveWallets = saveWallets;
  state.saveWalletsDebounced = saveWalletsDebounced;
  state.loadWallets = loadWallets;
  state.applyVaultSecrets = applyVaultSecrets;
  state.stripVaultSecrets = stripVaultSecrets;
  state.saveSwapPair = saveSwapPair;
  state.loadSwapPair = loadSwapPair;
  state.saveActiveSwapOrder = saveActiveSwapOrder;
  state.loadActiveSwapOrder = loadActiveSwapOrder;
  state.clearSavedSwapOrder = clearSavedSwapOrder;
  state.loadContacts = loadContacts;
  state.saveContacts = saveContacts;
  state.loadFavoriteTokens = loadFavoriteTokens;
  state.saveFavoriteTokens = saveFavoriteTokens;
  state.loadCachedLiveTokens = loadCachedLiveTokens;
  state.saveCachedLiveTokens = saveCachedLiveTokens;
  state.loadCachedStakingMetrics = loadCachedStakingMetrics;
  state.saveCachedStakingMetrics = saveCachedStakingMetrics;
  state.saveCachedPerpSnapshot = saveCachedPerpSnapshot;
  state.loadCachedPerpSnapshot = loadCachedPerpSnapshot;
  state.getCachedPerpCandles = getCachedPerpCandles;
  state.putCachedPerpCandles = putCachedPerpCandles;
  state.mergePerpCandles = mergePerpCandles;
  state.flushPerpCandleDisk = flushPerpCandleDisk;
  state.PERP_CANDLES_STORAGE_KEY = PERP_CANDLES_STORAGE_KEY;
  state.toggleFavoriteTokenId = toggleFavoriteTokenId;
  state.normalizeWalletRecord = normalizeWalletRecord;
  state.recomputeWalletMpcAddresses = recomputeWalletMpcAddresses;
  state.syncWalletCompatBalances = syncWalletCompatBalances;
  state.setWalletErc20Balance = setWalletErc20Balance;
  state.getWalletErc20Balance = getWalletErc20Balance;
  state.createEmptyNativeBalances = createEmptyNativeBalances;
  state.initState = initState;

  if (root) {
    root.NearCAState = state;
    root.state = state;
    root.NearCA = root.NearCA || {};
    root.NearCA.state = state;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.NearCAState = state;
    globalThis.state = state;
    globalThis.NearCA = globalThis.NearCA || {};
    globalThis.NearCA.state = state;
  }
  if (typeof window !== 'undefined') {
    window.NearCAState = state;
    window.state = state;
    window.NearCA = window.NearCA || {};
    window.NearCA.state = state;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = state;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
