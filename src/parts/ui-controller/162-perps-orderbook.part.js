  function setInputValIfIdle(el, val) {
    if (!el) return;
    if (typeof document !== 'undefined' && document.activeElement === el) return;
    if (el.value !== val) el.value = val;
  }

  let _perpLegacyOrderbookWarned = false;

  // Preact 不可用（无框架 bundle / Node 单测）时的兜底渲染；浏览器里永远走不到这里。
  function renderPerpOrderbookLegacySide(el, ob, side, szDec) {
    if (!_perpLegacyOrderbookWarned) {
      _perpLegacyOrderbookWarned = true;
      console.warn('[perps] mountPerpOrderbookSide 不可用，盘口回退旧 innerHTML 渲染（仅 Node/无框架环境）');
    }
    const buildView = perpDomainFn('buildOrderbookView');
    const formatObSz = perpDomainFn('formatOrderbookSize');
    const hasLevels = Boolean(ob && ((ob.bids && ob.bids.length) || (ob.asks && ob.asks.length)));
    const view = buildView && hasLevels
      ? buildView({ bids: ob.bids, asks: ob.asks, rows: 8, bidRatioPct: Number.isFinite(ob.bidRatioPct) ? ob.bidRatioPct : 50 })
      : null;
    const rows = view ? (side === 'ask' ? view.askRows : view.bidRows) : [];
    const maxSz = view ? (side === 'ask' ? view.maxAskSz : view.maxBidSz) : 0;
    const fmtObSz = (v) => (formatObSz ? formatObSz(v, szDec) : Number(v || 0).toFixed(3));
    el.innerHTML = rows.map((r) => {
      const pct = maxSz > 0 ? Math.max(6, (r.sz / maxSz) * 100) : 0;
      return `<button type="button" class="perp-ob-row ${side}" data-action="fill-perp-ob-px" data-px="${escapeHtml(String(r.px))}"><div class="perp-ob-row-depth" style="transform:scaleX(${(pct / 100).toFixed(3)})"></div><span class="perp-ob-px">${escapeHtml(formatPerpPx(r.px))}</span><span>${escapeHtml(fmtObSz(r.sz))}</span></button>`;
    }).join('') || `<div class="perp-ob-row"><span>--</span><span>--</span></div>`;
  }

  // 中间价 / 24h 涨跌 / 买卖占比条：这些节点属于 PerpsView 静态外壳（本卡不改 PerpsView），仍在分片就地写入。
  function renderPerpOrderbookHeader(ob, szDec) {
    const market = getSelectedPerpMarket();
    const midEl = $('perp-ob-mid-badge');
    if (midEl) midEl.textContent = market && market.markPx ? `$${formatPerpPx(market.markPx)}` : '--';
    const midSubEl = $('perp-ob-mid-sub');
    if (midSubEl) {
      if (market && typeof market.change24hPct === 'number') {
        const pos = market.change24hPct >= 0;
        midSubEl.textContent = `${pos ? '+' : ''}${market.change24hPct.toFixed(2)}%`;
        midSubEl.style.color = pos ? '#34d399' : '#fb7185';
      } else {
        midSubEl.textContent = '--';
        midSubEl.style.color = 'var(--text-muted)';
      }
    }
    const bidSumEl = $('perp-ob-bid-summary');
    const askSumEl = $('perp-ob-ask-summary');
    const bidBarEl = $('perp-ob-bid-bar');
    const askBarEl = $('perp-ob-ask-bar');
    if (!ob || (!ob.bids.length && !ob.asks.length)) {
      if (bidSumEl) bidSumEl.textContent = '--';
      if (askSumEl) askSumEl.textContent = '--';
      if (bidBarEl) bidBarEl.style.transform = 'scaleX(0.5)';
      if (askBarEl) askBarEl.style.transform = 'scaleX(0.5)';
      return;
    }
    // 聚合口径（分组/累计量/买卖占比/深度比例）仍由 Domain orderbook.mjs 计算；这里只负责写占比条。
    const buildView = perpDomainFn('buildOrderbookView');
    const view = buildView
      ? buildView({ bids: ob.bids, asks: ob.asks, rows: 8, bidRatioPct: Number.isFinite(ob.bidRatioPct) ? ob.bidRatioPct : 50, szDecimals: szDec })
      : null;
    if (!view) return;
    if (bidSumEl) bidSumEl.textContent = `B ${view.bidPct}%`;
    if (askSumEl) askSumEl.textContent = `${view.askPct}% S`;
    if (bidBarEl) bidBarEl.style.transform = `scaleX(${view.bidFrac.toFixed(3)})`;
    if (askBarEl) askBarEl.style.transform = `scaleX(${view.askFrac.toFixed(3)})`;
  }

  function renderPerpOrderbook() {
    const st = getState();
    const ob = st.perp ? st.perp.orderbook : null;
    const szDec = getSelectedPerpMarket()?.szDecimals;
    const szHdrEl = $('perp-ob-bid-sz-hdr');
    if (szHdrEl) {
      szHdrEl.textContent = `${t('数量', 'Size')} (${getPerpBaseCoinSymbol((st.perp && st.perp.selectedCoin) || 'BTC')})`;
    }
    const bidsEl = $('perp-ob-bids');
    const asksEl = $('perp-ob-asks');
    if (!bidsEl || !asksEl) return;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (fw && typeof fw.mountPerpOrderbookSide === 'function') {
      // 档位数量 / class / 深度条 / Domain 聚合全部由 Preact PerpOrderbookSidePanel 独占渲染：
      // 这里只下发原始盘口数据，绝不再插入第二份 DOM。
      fw.mountPerpOrderbookSide(bidsEl, { side: 'bid', orderbook: ob, szDecimals: szDec, formatPerpPx });
      fw.mountPerpOrderbookSide(asksEl, { side: 'ask', orderbook: ob, szDecimals: szDec, formatPerpPx });
    } else {
      renderPerpOrderbookLegacySide(bidsEl, ob, 'bid', szDec);
      renderPerpOrderbookLegacySide(asksEl, ob, 'ask', szDec);
    }
    renderPerpOrderbookHeader(ob, szDec);
  }

  // 底部持仓/委托/成交：tab 高亮与「一键全平/全部撤单」按钮仍属 PerpsView 静态外壳（本卡不改 PerpsView），
  // 列表行本身（pair / 实时 markPx / 空态文案 / 卡片结构）全部由 PerpBottomListPanel 独占渲染。
  function syncPerpBottomTabs(tab, posCount, ordCount) {
    const posTab = $('perp-tab-positions');
    if (posTab) {
      posTab.classList.toggle('active', tab === 'positions');
      posTab.textContent = `${t('当前持仓', 'Positions')}${posCount > 0 ? ` (${posCount})` : ''}`;
    }
    const ordTab = $('perp-tab-orders');
    if (ordTab) {
      ordTab.classList.toggle('active', tab === 'orders');
      ordTab.textContent = `${t('当前委托', 'Open Orders')}${ordCount > 0 ? ` (${ordCount})` : ''}`;
    }
    const fillsTab = $('perp-tab-fills');
    if (fillsTab) fillsTab.classList.toggle('active', tab === 'fills');
  }

  function syncPerpBatchActionBtn(tab, posCount, ordCount, busyKey) {
    const batchBtn = $('btn-perp-batch-action');
    if (!batchBtn) return;
    if (tab === 'positions' && posCount > 0) {
      batchBtn.classList.remove('hidden');
      batchBtn.disabled = busyKey === 'batch';
      batchBtn.textContent = busyKey === 'batch' ? t('平仓中...', 'Closing...') : t('一键全平', 'Close All');
    } else if (tab === 'orders' && ordCount > 0) {
      batchBtn.classList.remove('hidden');
      batchBtn.disabled = busyKey === 'batch';
      batchBtn.textContent = busyKey === 'batch' ? t('撤单中...', 'Cancelling...') : t('全部撤单', 'Cancel All');
    } else {
      batchBtn.classList.add('hidden');
      batchBtn.disabled = false;
    }
  }

  function renderPerpBottomList() {
    const st = getState();
    const listEl = $('perp-bottom-list');
    if (!listEl) return;
    const tab = st.perp.bottomTab || 'positions';
    const acct = st.perp.account;
    const posCount = acct && Array.isArray(acct.positions) ? acct.positions.length : 0;
    const ordCount = acct && Array.isArray(acct.openOrders) ? acct.openOrders.length : 0;
    syncPerpBottomTabs(tab, posCount, ordCount);
    const busyKey = (st.perp && st.perp.actionBusyKey) || '';
    syncPerpBatchActionBtn(tab, posCount, ordCount, busyKey);
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (!fw || typeof fw.mountPerpBottomList !== 'function') return;
    // 行映射已迁入 Preact PerpBottomListPanel：这里只下发原始账户/市场数据（含 busyKey 供按钮禁用态）。
    fw.mountPerpBottomList(listEl, {
      account: acct,
      markets: st.perp.markets,
      tab,
      busyKey,
      formatPair: formatPerpDisplayPair,
      formatPerpPx
    });
  }

  // Preact 已独占下单票面（PerpOrderTicketColumn）：本分片只负责计算并写 state，
  // 不再直写同一批 DOM，避免双 owner 导致按钮被互相覆盖（历史 bug：submit 永灰）。
  function preactOwnsPerpTicket() {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.__NEARCA_PREACT_PERP_TICKET__) return true;
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || null;
      return Boolean(fw && fw.__preactOwnsPerpTicket);
    } catch (_) { return false; }
  }

  // TP/SL 触发价的本地校验（纯输入、纯本地）：语法/范围/方向错误不依赖账户数据，
  // 因此必须先于「缺少限价 / 可用保证金不足 / 最小名义」等账户或参数依赖类阻断原因上报。
  // 参考价口径与 163 的提交流程保持一致：限价/只做 Maker 用用户限价（缺失回落最新价），
  // 市价用最新价；reduceOnly 跳过方向校验。
  function resolvePerpTicketTpslError(st, market) {
    const validateTpsl = perpDomainFn('validatePerpTpSlPrices');
    if (!validateTpsl) return '';
    const orderType = st.perp.orderType || 'market';
    const isLimitLike = orderType === 'limit' || orderType === 'post_only';
    const markPx = Number(market && market.markPx) || 0;
    const limitPx = Number(st.perp.limitPriceInput) || 0;
    const refPx = isLimitLike ? (limitPx || markPx) : markPx;
    const verdict = validateTpsl({
      tp: st.perp.tpInput,
      sl: st.perp.slInput,
      refPx: st.perp.reduceOnly ? 0 : refPx,
      isLong: (st.perp.side || 'long') === 'long'
    });
    if (verdict.ok) return '';
    // 错误码 → 中英文案由 163 的 tpslToastText 单源提供（同一 bundle 同作用域）。
    if (typeof tpslToastText === 'function') return tpslToastText(verdict.code);
    return t('止盈止损校验暂不可用，请刷新页面重试', 'TP/SL validation unavailable; please reload');
  }

  function evaluatePerpOrderUI(syncFromDom = true) {
    const st = getState();
    const market = getSelectedPerpMarket();
    if (syncFromDom) {
      const marginEl = $('perp-margin-input');
      const limitEl = $('perp-limit-price-input');
      if (marginEl && marginEl.value !== undefined) st.perp.marginInput = marginEl.value;
      if (limitEl && limitEl.value !== undefined) st.perp.limitPriceInput = limitEl.value;
      st.perp.tpInput = ($('perp-tp-input')?.value || '').trim();
      st.perp.slInput = ($('perp-sl-input')?.value || '').trim();
    }

    const evalRes = evaluatePerpOrderState({ market });
    const isCoinMode = (st.perp && st.perp.inputUnit === 'coin');
    const ntlEl = $('perp-meta-notional');
    const szLblEl = $('perp-meta-size-label');
    const szEl = $('perp-meta-size');
    const liqEl = $('perp-meta-liq');
    const feeEl = $('perp-meta-fee');
    if (ntlEl) ntlEl.textContent = evalRes.notional ? `$${evalRes.notional.toFixed(2)} USDC` : '--';
    if (szLblEl) {
      szLblEl.textContent = isCoinMode ? t('所需保证金', 'Req. Margin') : t('委托数量', 'Size');
    }
    if (szEl) {
      if (isCoinMode) {
        szEl.textContent = evalRes.marginNeeded > 0 ? `$${evalRes.marginNeeded.toFixed(2)} USDC` : '--';
      } else {
        szEl.textContent = evalRes.sizeNum > 0 ? `${evalRes.sizeStr} ${formatPerpDisplayPair(market ? market.name : st.perp.selectedCoin).split('-')[0]}` : '--';
      }
    }
    if (liqEl) liqEl.textContent = evalRes.estLiqPx ? `$${formatPerpPx(evalRes.estLiqPx)}` : '--';
    if (feeEl) {
      const ratePct = `${((evalRes.feeRate || 0.00045) * 100).toFixed(3).replace(/0$/, '')}%`;
      feeEl.textContent = evalRes.estFeeUsd !== null && evalRes.estFeeUsd !== undefined
        ? `$${evalRes.estFeeUsd.toFixed(4)} (${evalRes.isLimitLike ? 'Maker' : 'Taker'} ${ratePct})`
        : `${evalRes.isLimitLike ? 'Maker' : 'Taker'} ${ratePct}`;
    }

    // 顺序：TP/SL 语法/范围/方向错误（本地纯输入校验）优先于其余阻断原因上报。
    const tpslError = resolvePerpTicketTpslError(st, market);
    const errEl = $('perp-error-banner');
    const errText = st.perp.errorMsg || tpslError || evalRes.error || '';
    if (errEl && !preactOwnsPerpTicket()) {
      errEl.textContent = errText;
      errEl.classList.toggle('hidden', !errText);
    }
    const btn = $('btn-perp-submit');
    if (btn && !preactOwnsPerpTicket()) {
      btn.disabled = Boolean(evalRes.disabled);
      btn.textContent = evalRes.text;
    }
    const lev = Math.max(1, Number(st.perp.leverage) || 5);
    const btnLong = $('btn-perp-submit-long');
    if (btnLong && !preactOwnsPerpTicket()) {
      btnLong.disabled = Boolean(evalRes.disabled);
      btnLong.textContent = st.perp.submitting
        ? t('提交签名中...', 'Submitting...')
        : t(`买入 (做多) ${lev}x`, `Buy Long ${lev}x`);
    }
    const btnShort = $('btn-perp-submit-short');
    if (btnShort && !preactOwnsPerpTicket()) {
      btnShort.disabled = Boolean(evalRes.disabled);
      btnShort.textContent = st.perp.submitting
        ? t('提交签名中...', 'Submitting...')
        : t(`卖出 (做空) ${lev}x`, `Sell Short ${lev}x`);
    }
    if (typeof updatePerpTpSlEstimateTooltip === 'function') {
      updatePerpTpSlEstimateTooltip(null, true);
    }
    return { ...evalRes, error: tpslError || evalRes.error };
  }

  function renderPerpOverviewPanel() {
    const st = getState();
    const tokens = getTokens();
    const acct = st.perp.account;

    const overviewPanel = $('perp-overview-panel');
    const tradePanel = $('perp-trade-panel');
    const isTradeView = st.perp.subView === 'trade';
    if (overviewPanel) overviewPanel.classList.toggle('hidden', isTradeView);
    if (tradePanel) tradePanel.classList.toggle('hidden', !isTradeView);

    // 首页持仓卡片：原始持仓字段 → 展示串的映射已迁入 Preact PerpOverviewPositionsPanel。
    const posWrap = $('perp-overview-positions-wrap');
    if (posWrap) {
      const positions = acct && Array.isArray(acct.positions) ? acct.positions : [];
      posWrap.classList.toggle('hidden', positions.length === 0);
      const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
      if (fw && typeof fw.mountPerpOverviewPositionsPanel === 'function') {
        fw.mountPerpOverviewPositionsPanel(posWrap, {
          positions,
          formatPair: formatPerpDisplayPair,
          formatPerpPx,
          onSelectCoin: (coin) => {
            if (typeof openPerpTrade === 'function') openPerpTrade(coin);
          }
        });
      }
    }
    const favCoins = getPerpFavoriteCoins();
    const favSet = new Set(favCoins);
    const activeCat = st.perp.overviewCategory || 'crypto';
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#perp-overview-cats [data-cat]').forEach((btn) => {
        const cat = btn.getAttribute('data-cat');
        btn.classList.toggle('active', cat === activeCat);
        if (cat === 'favorites') {
          btn.textContent = `${t('⭐ 自选', '⭐ Watchlist')} (${favSet.size})`;
        }
      });
    }

    const sortKey = st.perp.overviewSortKey || 'vol';
    const sortDir = st.perp.overviewSortDir || 'desc';
    const indFor = (k) => (sortKey === k ? (sortDir === 'asc' ? '↑' : '↓') : '⇅');
    if ($('perp-sort-ind-vol')) $('perp-sort-ind-vol').textContent = indFor('vol');
    if ($('perp-sort-ind-px')) $('perp-sort-ind-px').textContent = indFor('px');
    if ($('perp-sort-ind-chg')) $('perp-sort-ind-chg').textContent = indFor('chg');

    const listEl = $('perp-overview-list');
    if (!listEl) return;

    const mkts = Array.isArray(st.perp.markets) ? [...st.perp.markets] : [];
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework);
    if (mkts.length === 0) {
      const loadingTxt = t('正在加载 Hyperliquid 实时合约...', 'Loading Hyperliquid markets...');
      if (fw && typeof fw.mountPerpOverview === 'function') {
        fw.mountPerpOverview(listEl, { rows: [], emptyText: loadingTxt, formatPerpPx });
      }
      return;
    }

    const q = String($('perp-overview-search')?.value || st.perp.overviewSearch || '').trim().toUpperCase();
    st.perp.overviewSearch = q;
    const clearBtn = $('perp-overview-search-clear');
    if (clearBtn) clearBtn.classList.toggle('hidden', q.length === 0);

    const filterOverview = perpDomainFn('filterAndSortPerpOverview');
    const filtered = filterOverview
      ? filterOverview({ markets: mkts, query: q, category: activeCat, favorites: favCoins, sortKey, sortDir, limit: 120 })
      : mkts;

    if (filtered.length === 0) {
      const emptyTxt = t('暂无匹配合约', 'No matching contracts');
      if (fw && typeof fw.mountPerpOverview === 'function') {
        fw.mountPerpOverview(listEl, { rows: [], emptyText: emptyTxt, formatPerpPx });
      }
      return;
    }

    if (!fw || typeof fw.mountPerpOverview !== 'function') return;
    const visibleRows = filtered.slice(0, 120);
    const favList = getPerpFavoriteCoins();
    const favsExact = new Set(favList);
    const favsUpper = new Set(favList.map((x) => String(x || '').toUpperCase()));
    const volumeText = perpDomainFn('formatPerpVolumeUsd');
    const vmRows = visibleRows.map((m) => {
      const volText = volumeText ? volumeText(m.dayNtlVlm) : '--';
      const dexTag = m.dex ? String(m.dex).toUpperCase() : (typeof extractPerpDexBadge === 'function' ? extractPerpDexBadge(m.name) : '');
      const coinKey = String(m.name || '');
      return {
        ...m,
        pair: formatPerpDisplayPair(m.name),
        dexTag,
        volText: `${t('24h量', '24h Vol')} ${volText}`,
        isFav: favsExact.has(coinKey) || favsUpper.has(coinKey.toUpperCase())
      };
    });
    fw.mountPerpOverview(listEl, {
      rows: vmRows,
      emptyText: t('暂无匹配合约', 'No matching contracts'),
      formatPerpPx
    });
  }

  function renderPerpView() {
    const st = getState();
    const tokens = getTokens();
    const acct = st.perp.account;
    const market = getSelectedPerpMarket();
    const { maxLev, onlyIso } = resolvePerpMarginBounds(market);

    const equityEl = $('perp-equity-val');
    const availEl = $('perp-avail-val');
    const tktAvailEl = $('perp-ticket-avail');
    const upnlEl = $('perp-upnl-val');
    const spotBanner = $('perp-spot-banner');
    const spotAmtEl = $('perp-spot-pending-amt');

    if (acct) {
      if (equityEl) equityEl.textContent = `$${Number(acct.accountValue || 0).toFixed(2)}`;
      if (availEl) availEl.textContent = `$${Number(acct.availableMargin || 0).toFixed(2)}`;
      if (tktAvailEl) tktAvailEl.textContent = `$${Number(acct.availableMargin || 0).toFixed(2)}`;
      const sumUpnl = perpDomainFn('sumPerpUnrealizedPnl');
      const totalUpnl = sumUpnl ? sumUpnl(acct.positions) : (acct.positions || []).reduce((acc, p) => acc + (Number(p.unrealizedPnl) || 0), 0);
      if (upnlEl) {
        upnlEl.textContent = `${totalUpnl >= 0 ? '+' : ''}$${totalUpnl.toFixed(2)}`;
        upnlEl.classList.toggle('text-emerald', totalUpnl >= 0);
        upnlEl.classList.toggle('text-rose', totalUpnl < 0);
      }
      const spotUsd = Number(acct.spotUsdc || 0);
      if (spotBanner) spotBanner.classList.toggle('hidden', spotUsd < 0.01);
      if (spotAmtEl) spotAmtEl.textContent = `${spotUsd.toFixed(2)} USDC`;
    } else {
      if (equityEl) equityEl.textContent = '--';
      if (availEl) availEl.textContent = '--';
      if (tktAvailEl) tktAvailEl.textContent = '--';
      if (upnlEl) upnlEl.textContent = '--';
      if (spotBanner) spotBanner.classList.add('hidden');
    }

    const isTradeView = st.perp.subView === 'trade';
    if ($('perp-overview-panel')) $('perp-overview-panel').classList.toggle('hidden', isTradeView);
    if ($('perp-trade-panel')) $('perp-trade-panel').classList.toggle('hidden', !isTradeView);
    if (!isTradeView) {
      renderPerpOverviewPanel();
    }

    const coinRaw = market ? market.name : (st.perp.selectedCoin || 'BTC');
    const pairLabel = market && market.pairLabel ? market.pairLabel : formatPerpDisplayPair(coinRaw);
    const dexTag = (market && market.dex) || extractPerpDexBadge(coinRaw);
    const coinIconEl = $('perp-coin-icon');
    if (coinIconEl && tokens && typeof tokens.renderTokenIconWithBadge === 'function') {
      coinIconEl.innerHTML = tokens.renderTokenIconWithBadge({ symbol: coinRaw, blockchain: 'hype' }, 20, false);
    }
    const coinNameEl = $('perp-coin-name');
    const favCurrentBtn = $('btn-perp-fav-current');
    if (favCurrentBtn) {
      const isFav = getPerpFavoriteCoins().includes(coinRaw);
      favCurrentBtn.textContent = isFav ? '★' : '☆';
      favCurrentBtn.style.color = isFav ? '#fbbf24' : 'var(--text-secondary)';
    }
    const markPxEl = $('perp-mark-px');
    const chgEl = $('perp-change-24h');
    const volEl = $('perp-vol-24h');
    const oiEl = $('perp-oi-val');
    if (coinNameEl) coinNameEl.textContent = dexTag ? `${pairLabel} (${dexTag})` : pairLabel;
    if (markPxEl) markPxEl.textContent = market && market.markPx ? `$${formatPerpPx(market.markPx)}` : '--';
    if (chgEl) {
      if (market && typeof market.change24hPct === 'number') {
        const pos = market.change24hPct >= 0;
        chgEl.textContent = `${pos ? '+' : ''}${market.change24hPct.toFixed(2)}%`;
        chgEl.style.color = pos ? '#34d399' : '#fb7185';
      } else {
        chgEl.textContent = '--';
      }
    }
    if (volEl) {
      volEl.textContent = market && typeof market.dayNtlVlm === 'number' && market.dayNtlVlm > 0
        ? formatCompactUsd(market.dayNtlVlm)
        : '--';
    }
    if (oiEl) {
      const oiUsd = (market && market.openInterest && market.markPx) ? market.openInterest * market.markPx : null;
      oiEl.textContent = oiUsd ? formatCompactUsd(oiUsd) : '--';
    }
    updatePerpFundingCountdown();

    const curIv = st.perp.chartInterval || '15m';
    const pinnedIvs = Array.isArray(st.perp.pinnedIntervals) && st.perp.pinnedIntervals.length
      ? st.perp.pinnedIntervals
      : ['5m', '15m', '1h', '4h', '1d'];
    if (typeof document !== 'undefined') {
      document.querySelectorAll('#perp-interval-pills [data-iv]').forEach((btn) => {
        btn.classList.toggle('active', btn.getAttribute('data-iv') === curIv);
      });
    }
    const moreIvBtn = $('btn-perp-iv-more');
    if (moreIvBtn) {
      const isCustomIv = !pinnedIvs.includes(curIv);
      if (moreIvBtn.classList) moreIvBtn.classList.toggle('active', isCustomIv);
      const moreLbl = isCustomIv
        ? (typeof getPerpIntervalLabel === 'function' ? getPerpIntervalLabel(curIv) : curIv)
        : t('更多', 'More');
      moreIvBtn.textContent = `${moreLbl} ▾`;
    }
    const chartWrap = $('perp-chart-wrap');
    const chartSvgEl = $('perp-chart-svg');
    const chartHlEl = $('perp-chart-hl');
    if (chartWrap) chartWrap.classList.remove('hidden');
    if (chartSvgEl && !(chartSvgEl.dataset && chartSvgEl.dataset.interacting === '1')) {
      const selIdx = Number.isInteger(st.perp.inspectedCandleIdx) ? st.perp.inspectedCandleIdx : null;
      if (typeof renderPerpChartHost === 'function') {
        renderPerpChartHost(chartSvgEl, st.perp.candles, market, selIdx);
      } else {
        chartSvgEl.innerHTML = renderPerpCandleSvg(st.perp.candles, market, selIdx);
      }
      bindPerpChartGestures();
      renderPerpCandleDetailBar(st.perp.candles, selIdx);
      if (chartHlEl) chartHlEl.textContent = '';
    }

    renderPerpOrderbook();

    $('perp-mode-isolated')?.classList.toggle('active', st.perp.marginMode !== 'cross');
    const crossBtn = $('perp-mode-cross');
    if (crossBtn) {
      crossBtn.classList.toggle('active', st.perp.marginMode === 'cross');
      crossBtn.disabled = onlyIso;
    }
    const oType = st.perp.orderType || 'market';
    $('perp-type-market')?.classList.toggle('active', oType === 'market');
    $('perp-type-limit')?.classList.toggle('active', oType === 'limit');
    $('perp-type-post-only')?.classList.toggle('active', oType === 'post_only');
    const isMarket = oType !== 'limit' && oType !== 'post_only';
    const priceRow = $('perp-limit-price-row');
    if (priceRow) {
      priceRow.classList.remove('hidden');
      priceRow.classList.toggle('is-market-locked', isMarket);
    }
    const priceInp = $('perp-limit-price-input');
    if (priceInp) {
      priceInp.disabled = isMarket;
      if (isMarket) setInputValIfIdle(priceInp, '');
      const phKey = isMarket ? 'perp.marketPricePlaceholder' : 'perp.limitPriceLabel';
      if (typeof priceInp.setAttribute === 'function') priceInp.setAttribute('data-i18n-placeholder', phKey);
      priceInp.placeholder = isMarket
        ? t('以最优市价成交', 'Best Market Price')
        : t('委托价格', 'Limit Price');
    }
    if ($('perp-reduce-only-chk')) $('perp-reduce-only-chk').checked = Boolean(st.perp.reduceOnly);

    const slider = $('perp-leverage-slider');
    if (slider) {
      slider.max = String(maxLev);
      setInputValIfIdle(slider, String(st.perp.leverage));
    }
    const levValEl = $('perp-lev-val');
    if (levValEl) levValEl.textContent = `${st.perp.leverage}x`;

    if (typeof syncPerpInputUnitUI === 'function') syncPerpInputUnitUI();
    evaluatePerpOrderUI(false);
    renderPerpBottomList();
  }

  function updatePerpFundingCountdown() {
    const el = $('perp-ob-funding-countdown');
    if (!el) return;
    const market = getSelectedPerpMarket();
    const formatRate = perpDomainFn('formatFundingRate');
    const nextSettle = perpDomainFn('resolveNextFundingSettlement');
    const frText = formatRate ? formatRate(market && market.fundingRate, 4) : '--';
    const settlement = nextSettle ? nextSettle({ now: Date.now() }) : null;
    el.textContent = `${frText} / ${settlement ? settlement.label : '--'}`;
  }

  let _perpRefreshInFlight = null;
  let _perpRefreshWalletId = null;
  let _perpRefreshSeq = 0;
  let _perpForceRefreshSeq = 0;
  let _lastHip3SyncAt = 0;

  async function refreshPerpDataAsync(force = false) {
    const initWallet = getState().getActiveWallet();
    const initWalletId = initWallet ? initWallet.id : null;
    const isDifferentWallet = Boolean(initWalletId && _perpRefreshWalletId && _perpRefreshWalletId !== initWalletId);
    if (!force && _perpRefreshInFlight && !isDifferentWallet) {
      return _perpRefreshInFlight;
    }
    const refreshSeq = ++_perpRefreshSeq;
    const forceSeq = force ? ++_perpForceRefreshSeq : 0;
    const refreshBtns = force
      ? ['btn-perp-overview-refresh', 'btn-perp-trade-refresh'].map((id) => $(id)).filter(Boolean)
      : [];
    const loadingZh = '刷新中...';
    const loadingEn = 'Refreshing...';
    const prevBtnTexts = refreshBtns.map((b) => {
      if (!b.dataset) b.dataset = {};
      if (!b.disabled) {
        const raw = String(b.textContent || '').trim();
        if (raw && raw !== loadingZh && raw !== loadingEn) {
          b.dataset.baseLabel = raw;
        }
      }
      return b.dataset.baseLabel || '';
    });
    if (force) {
      refreshBtns.forEach((b) => {
        b.disabled = true;
        b.textContent = t(loadingZh, loadingEn);
      });
    }
    const run = (async () => {
      try {
        const st = getState();
        const hl = getHyperliquid();
        const contracts = getContracts();
        const wallet = st.getActiveWallet();
        if (!hl || !contracts || !wallet) return;
        await contracts.ensureWalletSigningKeysAsync(wallet).catch(() => {});
        const hlAddr = contracts.resolveWalletEvmSender(wallet);
        const refreshWalletId = wallet.id;
        const refreshStale = () => {
          const cur = st.getActiveWallet();
          return refreshSeq !== _perpRefreshSeq || !cur || cur.id !== refreshWalletId;
        };
        if ((!st.perp.markets.length || !st.perp.account) && typeof st.loadCachedPerpSnapshot === 'function') {
          st.loadCachedPerpSnapshot(hlAddr);
          renderPerpView();
        }
        const now = Date.now();
        const needMarkets = force || !st.perp.markets.length || (now - st.perp.lastMarketSyncTs > 30_000);
        const [mkts, acct] = await Promise.all([
          needMarkets ? hl.fetchHlMarkets().catch(() => null) : Promise.resolve(null),
          hlAddr ? hl.fetchHlAccountState(hlAddr).catch(() => null) : Promise.resolve(null)
        ]);
        if (refreshStale()) return;
        if (Array.isArray(mkts) && mkts.length > 0) {
          st.perp.markets = mkts;
          st.perp.lastMarketSyncTs = Date.now();
        }
        if (acct) {
          st.perp.account = acct;
          st.perp.lastAccountSyncTs = Date.now();
          _lastHip3SyncAt = Date.now();
        }
        if (typeof st.saveCachedPerpSnapshot === 'function') {
          st.saveCachedPerpSnapshot({
            markets: Array.isArray(mkts) && mkts.length > 0 ? mkts : undefined,
            account: acct || undefined,
            accountAddr: hlAddr
          });
        }
        await refreshPerpOrderbookAndCandlesAsync();
        if (refreshStale()) return;
        if (force) {
          showToast(t('合约数据已刷新', 'Perps synced'));
        }
      } catch (err) {
        if (force && refreshSeq === _perpRefreshSeq) {
          showToast(formatPerpError(err, '刷新合约数据失败，请稍后重试', 'Failed to refresh Perps. Please try again.'));
        }
      } finally {
        if (force && forceSeq === _perpForceRefreshSeq) {
          refreshBtns.forEach((b, idx) => {
            b.disabled = false;
            const base = (b.dataset && b.dataset.baseLabel) || prevBtnTexts[idx];
            b.textContent = base || t('刷新', 'Refresh');
          });
        }
      }
    })();

    if (!force) {
      _perpRefreshWalletId = initWalletId;
      let wrapped = null;
      wrapped = run.finally(() => {
        if (_perpRefreshInFlight === wrapped) {
          _perpRefreshInFlight = null;
          _perpRefreshWalletId = null;
        }
      });
      _perpRefreshInFlight = wrapped;
      return wrapped;
    }
    return run;
  }

  function setPerpSide(side) {
    const st = getState();
    st.perp.side = side === 'short' ? 'short' : 'long';
    st.perp.errorMsg = '';
    if (typeof resetFormFields === 'function') {
      resetFormFields(['perp-tp-input', 'perp-sl-input'], st.perp, { tpInput: '', slInput: '' });
    } else {
      st.perp.tpInput = '';
      st.perp.slInput = '';
    }
    renderPerpView();
  }

  function setPerpMarginMode(mode) {
    const st = getState();
    const market = getSelectedPerpMarket();
    if (mode === 'cross' && market && market.onlyIsolated) {
      showToast(t('该市场仅支持逐仓模式', 'This market supports Isolated margin only'));
      return;
    }
    st.perp.marginMode = mode === 'cross' ? 'cross' : 'isolated';
    renderPerpView();
  }

  function setPerpOrderType(orderType) {
    const st = getState();
    const oType = orderType === 'limit' ? 'limit' : (orderType === 'post_only' ? 'post_only' : 'market');
    st.perp.orderType = oType;
    st.perp.tif = oType === 'post_only' ? 'Alo' : (oType === 'limit' ? 'Gtc' : 'Ioc');
    const market = getSelectedPerpMarket();
    if (oType === 'market') {
      st.perp.limitPriceInput = '';
      setInputValIfIdle($('perp-limit-price-input'), '');
    } else if ((oType === 'limit' || oType === 'post_only') && !st.perp.limitPriceInput && market && market.markPx) {
      st.perp.limitPriceInput = String(market.markPx);
      setInputValIfIdle($('perp-limit-price-input'), st.perp.limitPriceInput);
    }
    renderPerpView();
  }

  function resetPerpOrderForm({ clearPrice = true, clearMargin = true, clearTpSl = true } = {}) {
    const st = getState();
    const domIds = [];
    // 双清红线（AGENTS §4）：表单重置必须同时回到默认「市价」票面。只清价格不清 orderType
    // 会留下「限价 + 空限价」的僵尸票面——点买入只会被 limit_price_required 拦住且毫无提示。
    const defaults = { errorMsg: '', orderType: 'market', tif: 'Ioc' };
    if (clearPrice) {
      domIds.push('perp-limit-price-input');
      defaults.limitPriceInput = '';
    }
    if (clearMargin) {
      domIds.push('perp-margin-input');
      defaults.marginInput = '';
      clearPerpPctDots();
    }
    if (clearTpSl) {
      domIds.push('perp-tp-input', 'perp-sl-input', 'perp-reduce-only-chk');
      Object.assign(defaults, { tpInput: '', slInput: '', reduceOnly: false });
    }
    resetFormFields(domIds, st.perp, defaults);
    if (typeof updatePerpTpSlEstimateTooltip === 'function') updatePerpTpSlEstimateTooltip(null, false);
    if (typeof syncPerpInputUnitUI === 'function') syncPerpInputUnitUI();
  }

  let _perpOverviewScrollY = 0;

  function readPerpViewportScrollY() {
    if (typeof window === 'undefined') return 0;
    const winY = Number(window.scrollY ?? window.pageYOffset ?? 0);
    if (Number.isFinite(winY) && winY > 0) return winY;
    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    const bodyEl = typeof document !== 'undefined' ? document.body : null;
    return Number((docEl && docEl.scrollTop) || (bodyEl && bodyEl.scrollTop) || 0) || 0;
  }

  function scrollPerpViewportTo(y) {
    const targetY = Math.max(0, Number(y) || 0);
    const applyScroll = () => {
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        try { window.scrollTo(0, targetY); } catch (_) {}
      }
      if (typeof document !== 'undefined') {
        if (document.documentElement) document.documentElement.scrollTop = targetY;
        if (document.body) document.body.scrollTop = targetY;
        const viewEl = $('view-perp');
        if (viewEl && typeof viewEl.scrollTop === 'number') viewEl.scrollTop = targetY;
        const mainEl = typeof document.querySelector === 'function' ? document.querySelector('.main-content') : null;
        if (mainEl && typeof mainEl.scrollTop === 'number') mainEl.scrollTop = targetY;
      }
    };
    applyScroll();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(applyScroll);
    }
  }

  function backToPerpOverview() {
    const st = getState();
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    st.perp.inspectedCandleIdx = null;
    st.perp.subView = 'overview';
    stopPerpLiveFeed();
    renderPerpView();
    scrollPerpViewportTo(_perpOverviewScrollY);
  }

  function openPerpTradeScreen(coin) {
    const st = getState();
    if (st.perp.subView !== 'trade') {
      _perpOverviewScrollY = readPerpViewportScrollY();
    }
    const nextCoin = coin ? String(coin) : (st.perp.selectedCoin || 'BTC');
    const changedCoin = nextCoin !== st.perp.selectedCoin;
    st.perp.selectedCoin = nextCoin;
    st.perp.subView = 'trade';
    resetPerpOrderForm({ clearPrice: true, clearMargin: true, clearTpSl: true });
    const existingPos = st.perp.account && (st.perp.account.positions || []).find((p) => p.coin === nextCoin);
    const mkt = (st.perp.markets || []).find((m) => m.name === nextCoin);
    if (existingPos) {
      if (existingPos.leverageValue) st.perp.leverage = Number(existingPos.leverageValue);
      st.perp.marginMode = existingPos.leverageType === 'cross' && !(mkt && mkt.onlyIsolated) ? 'cross' : 'isolated';
    } else if (mkt && mkt.onlyIsolated) {
      st.perp.marginMode = 'isolated';
    }
    st.perp.inspectedCandleIdx = null;
    st.perp.chartOffsetFromEnd = 0;
    st.perp.chartVisibleCount = 48;
    if (typeof stopPerpChartMotion === 'function') stopPerpChartMotion();
    st.perp.overviewSearch = '';
    if ($('perp-overview-search')) $('perp-overview-search').value = '';
    if ($('perp-overview-search-clear')) $('perp-overview-search-clear').classList.add('hidden');
    if (changedCoin) st.perp.orderbook = null;
    if (typeof st.getCachedPerpCandles === 'function') {
      st.perp.candles = st.getCachedPerpCandles(nextCoin, st.perp.chartInterval || '15m') || [];
    } else if (changedCoin) {
      st.perp.candles = [];
    }
    if (typeof st.loadCachedPerpSnapshot === 'function') {
      st.loadCachedPerpSnapshot();
    }
    renderPerpView();
    scrollPerpViewportTo(0);
    refreshPerpOrderbookAndCandlesAsync().catch(() => {});
    startPerpLiveFeed();
  }

  function handlePerpOverviewSearch(val) {
    const st = getState();
    st.perp.overviewSearch = String(val || '');
    renderPerpOverviewPanel();
  }

  function clearPerpOverviewSearch() {
    const st = getState();
    st.perp.overviewSearch = '';
    const inp = $('perp-overview-search');
    if (inp) {
      inp.value = '';
      if (typeof inp.focus === 'function') inp.focus();
    }
    const clr = $('perp-overview-search-clear');
    if (clr) clr.classList.add('hidden');
    renderPerpOverviewPanel();
  }

  function clearPerpMarketSearch() {
    const st = getState();
    st.perp.marketSearch = '';
    const inp = $('perp-market-search');
    if (inp) {
      inp.value = '';
      if (typeof inp.focus === 'function') inp.focus();
    }
    const clr = $('perp-market-search-clear');
    if (clr) clr.classList.add('hidden');
    renderPerpMarketsSheet();
  }

  function setPerpOverviewCategory(cat) {
    const st = getState();
    st.perp.overviewCategory = ['favorites', 'crypto', 'stocks', 'all'].includes(cat) ? cat : 'crypto';
    renderPerpOverviewPanel();
  }

  function togglePerpOverviewSort(key) {
    const st = getState();
    const k = ['vol', 'px', 'chg'].includes(key) ? key : 'vol';
    if (st.perp.overviewSortKey === k) {
      st.perp.overviewSortDir = st.perp.overviewSortDir === 'desc' ? 'asc' : 'desc';
    } else {
      st.perp.overviewSortKey = k;
      st.perp.overviewSortDir = 'desc';
    }
    renderPerpOverviewPanel();
  }

  function fillPerpBboPrice() {
    const st = getState();
    const ob = st.perp && st.perp.orderbook;
    const market = getSelectedPerpMarket();
    const isLong = st.perp.side !== 'short';
    let bboPx = null;
    if (ob && isLong && Array.isArray(ob.bids) && ob.bids.length > 0) {
      bboPx = ob.bids[0].px;
    } else if (ob && !isLong && Array.isArray(ob.asks) && ob.asks.length > 0) {
      bboPx = ob.asks[0].px;
    } else if (market && market.markPx) {
      bboPx = market.markPx;
    }
    if (!bboPx) return;
    if (st.perp.orderType !== 'limit' && st.perp.orderType !== 'post_only') {
      st.perp.orderType = 'limit';
      st.perp.tif = 'Gtc';
    }
    st.perp.limitPriceInput = String(bboPx);
    setInputValIfIdle($('perp-limit-price-input'), st.perp.limitPriceInput);
    renderPerpView();
  }

  function togglePerpReduceOnly(checked) {
    getState().perp.reduceOnly = Boolean(checked);
    evaluatePerpOrderUI();
  }

  function setPerpLeverage(val) {
    const st = getState();
    const market = getSelectedPerpMarket();
    const maxLev = market ? (Number(market.maxLeverage) || 20) : 50;
    const clampLev = perpDomainFn('clampPerpLeverage');
    const n = clampLev ? clampLev(val, maxLev) : Math.max(1, Math.min(maxLev, Math.round(Number(val) || 1)));
    st.perp.leverage = n;
    const levEl = $('perp-lev-val');
    if (levEl) levEl.textContent = `${n}x`;
    evaluatePerpOrderUI();
  }

  function clearPerpPctDots() {
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.perp-okx-pct-dots [data-pct]').forEach((dot) => {
        dot.classList.remove('active');
      });
    }
  }

  function handlePerpMarginInput() {
    getState().perp.errorMsg = '';
    clearPerpPctDots();
    evaluatePerpOrderUI();
  }

  function handlePerpLimitPriceInput() {
    getState().perp.errorMsg = '';
    evaluatePerpOrderUI();
  }

  function setPerpMarginPercent(pct) {
    const st = getState();
    const targetPct = Number(pct);
    const updatePctDots = () => {
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        document.querySelectorAll('.perp-okx-pct-dots [data-pct]').forEach((dot) => {
          const dVal = Number(dot.getAttribute('data-pct'));
          dot.classList.toggle('active', Number.isFinite(dVal) && Math.abs(dVal - targetPct) < 0.02);
        });
      }
    };
    if (!Number.isFinite(targetPct) || targetPct <= 0) {
      st.perp.marginInput = '';
      const inp = $('perp-margin-input');
      if (inp) inp.value = '';
      st.perp.errorMsg = '';
      updatePctDots();
      evaluatePerpOrderUI();
      return;
    }
    const avail = st.perp.account ? Number(st.perp.account.availableMargin || 0) : 0;
    if (avail <= 0) {
      showToast(t('可用保证金为 0，请先充值或从 Spot 划转', 'Available margin is 0; deposit or transfer first'));
      return;
    }
    const lev = Math.max(1, Number(st.perp.leverage) || 5);
    const feeRate = Number(st.perp.account?.takerFeeRate) || 0.00045;
    const sizeForPercent = perpDomainFn('computePerpPercentMargin');
    const plan = sizeForPercent ? sizeForPercent({ percent: targetPct, availableMargin: avail, leverage: lev, takerFeeRate: feeRate }) : null;
    if (!plan) return;
    const isCoinMode = (st.perp && st.perp.inputUnit === 'coin');
    let amt = '';
    if (isCoinMode) {
      const market = getSelectedPerpMarket();
      const oType = st.perp.orderType || 'market';
      const isLimitLike = oType === 'limit' || oType === 'post_only';
      const refPx = isLimitLike
        ? (Number(st.perp.limitPriceInput) || Number(market && market.markPx) || 0)
        : Number((market && market.markPx) || 0);
      if (!refPx || refPx <= 0) {
        showToast(t('正在同步市场价格，请稍候', 'Market price loading, please wait'));
        return;
      }
      const rawCoin = Math.max(0, plan.coinSize / refPx);
      const hl = getHyperliquid();
      const szDec = market && Number.isFinite(Number(market.szDecimals)) ? Number(market.szDecimals) : 4;
      const formatted = hl ? hl.formatHlSize(rawCoin, szDec) : (Math.floor(rawCoin * Math.pow(10, szDec)) / Math.pow(10, szDec)).toFixed(szDec);
      amt = Number(formatted) > 0 ? formatted : '';
    } else {
      amt = plan.marginUsd.toFixed(2);
    }
    st.perp.marginInput = amt;
    setInputValIfIdle($('perp-margin-input'), amt);
    st.perp.errorMsg = '';
    updatePctDots();
    evaluatePerpOrderUI();
  }

  function fillPerpLimitPrice(px) {
    const st = getState();
    if (st.perp.orderType !== 'post_only') {
      st.perp.orderType = 'limit';
      st.perp.tif = 'Gtc';
    }
    st.perp.limitPriceInput = String(px || '');
    setInputValIfIdle($('perp-limit-price-input'), st.perp.limitPriceInput);
    renderPerpView();
  }

  function setPerpBottomTab(tab) {
    getState().perp.bottomTab = ['positions', 'orders', 'fills'].includes(tab) ? tab : 'positions';
    renderPerpBottomList();
  }

  function setPerpMarketFilter(filter) {
    const st = getState();
    st.perp.marketFilter = ['hot', 'all', 'stocks', 'gainers', 'vol'].includes(filter) ? filter : 'hot';
    renderPerpMarketsSheet();
  }

