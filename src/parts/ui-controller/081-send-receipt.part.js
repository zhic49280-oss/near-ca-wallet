  // 回执面板（#send-tx-receipt）由 Preact SendReceiptPanel 独占；本分片只取 Domain 视图模型并推 props。
  function resetSendTxReceipt() {
    pushSendPanelProps('send-tx-receipt', { visible: false });
    $('send-tx-receipt')?.classList.add('hidden');
    $('btn-confirm-send')?.classList.remove('hidden');
  }

  function renderSendTxReceipt({ chain, symbol, amount, recipient, txHash, statusText, activityItem }) {
    const recEl = $('send-tx-receipt');
    if (!recEl) {
      closeAllSheets();
      return;
    }
    const domain = requireSendDomain('buildSendReceiptModel');
    if (!domain) {
      closeAllSheets();
      return;
    }
    const rawUrl = typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl(chain, txHash) : '';
    const explorerUrl = domain.resolveSendReceiptExplorerUrl({
      rawUrl,
      isValidHttpsUrl: typeof isValidHttpsUrl === 'function' ? isValidHttpsUrl : null
    });
    const model = domain.buildSendReceiptModel(
      { chain, symbol, amount, recipient, txHash, statusText, explorerUrl },
      {
        t,
        formatAmount: (v, d) => formatBal(v, d),
        shortenAddress: (a, h, tl) => shortenAddr(a, h, tl)
      }
    );
    pushSendPanelProps('send-tx-receipt', {
      visible: true,
      rows: model.rows,
      labels: model.labels,
      explorerUrl: model.explorerUrl,
      onDetail: () => {
        if (typeof openTxDetailSheet === 'function') openTxDetailSheet(activityItem, 'sheet-send');
      },
      onDone: () => closeAllSheets()
    });
    recEl.classList.remove('hidden');
    $('btn-confirm-send')?.classList.add('hidden');
  }

  // 确认弹窗与步骤摘要的组装规则在 Domain（src/domain/send/preview.mjs），这里只注入链名/格式化能力。
  function buildSendTxFlowPlan({ asset, exactAmt, amountNum, recipient, isSameChain, detectedNet, targetEvmChain, preDestAsset, preQuotedCross, gasPlan }) {
    if (!asset) return null;
    const domain = requireSendDomain('buildSendPreviewPlan');
    if (!domain) throw new Error('SEND_PREVIEW_DOMAIN_UNAVAILABLE');
    const plan = domain.buildSendPreviewPlan(
      { asset, exactAmountText: exactAmt, amountNum, recipient, isSameChain, detectedNet, targetEvmChain, destAsset: preDestAsset, crossQuote: preQuotedCross, gasPlan },
      {
        t,
        chainName: (c) => (typeof getTxFlowChainName === 'function' ? getTxFlowChainName(c) : String(c || '').toUpperCase()),
        formatNum: (v, dec) => (typeof formatTxFlowNum === 'function' ? formatTxFlowNum(v, dec) : String(v)),
        formatUsd: (v) => (typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd(v) : ''),
        shortenAddress: (a) => shortenAddr(a),
        symbolPrice: (s) => (typeof getSymbolPrice === 'function' ? getSymbolPrice(s) : 0)
      }
    );
    if (!plan) throw new Error('SEND_PREVIEW_PLAN_EMPTY');
    return { previewConfig: plan.previewConfig, steps: plan.steps };
  }
