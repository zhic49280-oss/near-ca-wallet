  // 回执面板（#send-tx-receipt）由 Preact SendReceiptPanel 独占；本分片只算视图模型与 i18n 文案。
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
    // 回执行结构与区块浏览器链接是否可点由 Domain 决定，这里只做视图模型与 i18n。
    const domain = getSendDomainModule();
    const rawUrl = typeof getExplorerTxUrl === 'function' ? getExplorerTxUrl(chain, txHash) : '';
    const explorerUrl = domain && typeof domain.resolveSendReceiptExplorerUrl === 'function'
      ? domain.resolveSendReceiptExplorerUrl({ rawUrl, isValidHttpsUrl: typeof isValidHttpsUrl === 'function' ? isValidHttpsUrl : null })
      : (rawUrl && typeof isValidHttpsUrl === 'function' && isValidHttpsUrl(rawUrl) ? rawUrl : '');
    const labels = { status: t('状态', 'Status'), amount: t('数量', 'Amount'), recipient: t('收款地址', 'Recipient'), txHash: t('交易哈希', 'Transaction ID') };
    const rows = domain && typeof domain.buildSendReceiptModel === 'function'
      ? domain.buildSendReceiptModel(
        { chain, symbol, amount, recipient, txHash, statusText, explorerUrl },
        { formatAmount: (v, d) => formatBal(v, d), shortenAddress: (a, h, tl) => shortenAddr(a, h, tl) }
      ).rows
      : [{ key: 'status', value: `✅ ${statusText}`, mono: false, tone: 'emerald' }, { key: 'amount', value: `${formatBal(amount, 6)} ${symbol}`, mono: true, tone: '' }, { key: 'recipient', value: shortenAddr(recipient), mono: true, tone: '' }, { key: 'txHash', value: shortenAddr(txHash, 10, 8), mono: true, tone: 'emerald' }];
    pushSendPanelProps('send-tx-receipt', {
      visible: true,
      rows,
      labels,
      explorerUrl,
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
    const domain = getSendDomainModule();
    const chainName = (c) => (typeof getTxFlowChainName === 'function' ? getTxFlowChainName(c) : String(c || '').toUpperCase());
    const fmtNum = (v, dec) => (typeof formatTxFlowNum === 'function' ? formatTxFlowNum(v, dec) : String(v));
    if (domain && typeof domain.buildSendPreviewPlan === 'function') {
      const plan = domain.buildSendPreviewPlan(
        { asset, exactAmountText: exactAmt, amountNum, recipient, isSameChain, detectedNet, targetEvmChain, destAsset: preDestAsset, crossQuote: preQuotedCross, gasPlan },
        {
          t,
          chainName,
          formatNum: fmtNum,
          formatUsd: (v) => (typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd(v) : ''),
          shortenAddress: (a) => shortenAddr(a),
          symbolPrice: (s) => (typeof getSymbolPrice === 'function' ? getSymbolPrice(s) : 0)
        }
      );
      if (plan) return { previewConfig: plan.previewConfig, steps: plan.steps };
    }
    // 显式回退（Domain 不可用）：确认信息与步骤不缺失，费率不伪造。
    const fromChain = String(asset.blockchain || '').toLowerCase();
    const toChain = isSameChain ? fromChain : String(targetEvmChain || detectedNet || fromChain).toLowerCase();
    const fromName = chainName(fromChain);
    const toName = chainName(toChain);
    const outSymbol = (preDestAsset && preDestAsset.symbol) || asset.symbol;
    const steps = isSameChain
      ? [{ title: t(`从 ${fromName} 转出`, `Send on ${fromName}`), chain: fromChain }]
      : [{ title: t(`从 ${fromName} 发送 ${asset.symbol}`, `Send ${asset.symbol} from ${fromName}`), chain: fromChain },
        { title: t(`跨链结算至 ${toName}`, `Cross-chain settle to ${toName}`), chain: toChain }];
    const outAmt = isSameChain ? `${exactAmt} ${asset.symbol}` : `${fmtNum((preQuotedCross && preQuotedCross.amountOutFormatted) || amountNum, 6)} ${outSymbol}`;
    return {
      steps,
      previewConfig: {
        title: isSameChain ? t('确认转账', 'Confirm Transfer') : t('确认跨链转账', 'Confirm Cross-Chain Transfer'),
        subtitle: `${exactAmt} ${asset.symbol}`,
        payLabel: t('发送数量', 'Send Amount'),
        payAmountText: `${exactAmt} ${asset.symbol}`,
        payUsdText: typeof formatTxFlowUsd === 'function' ? formatTxFlowUsd(Number(amountNum) * (Number(asset.price) > 0 ? Number(asset.price) : 0)) : '',
        receiveLabel: isSameChain ? t('预计到账', 'Est. Arrival') : t('预计跨链到账', 'Est. Cross-Chain Arrival'),
        receiveAmountText: outAmt,
        recipientText: shortenAddr(recipient),
        networkPath: isSameChain ? fromName : `${fromName} → ${toName}`,
        feeText: (gasPlan && gasPlan.liveGas && gasPlan.liveGas.feeDisplay) || t('由网络自动扣除', 'Network auto-calculated'),
        confirmLabel: t('确认发送', 'Confirm Send'),
        steps
      }
    };
  }
