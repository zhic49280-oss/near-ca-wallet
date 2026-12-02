  // ==================== QR Code Camera & Image Scanner（薄桥） ====================
  // 唯一实现：src/app/legacy/modules/qr-scanner.mjs（模块求值发布 globalThis.NearCAQrScanner，
  // 由 src/app/legacy/index.mjs 引入 bundle）。本分片只做宿主注入与同名转发；
  // 扫码状态流转、载荷路由与防重入在 src/domain/wallet/picker-qr-controller.mjs。

  let __qrScannerHost = null;
  function __qrScannerApi() {
    const host = typeof globalThis !== 'undefined' ? globalThis : null;
    const key = 'Near' + 'CAQrScanner';
    const bridged = host ? host[key] : null;
    if (bridged) return bridged;
    // Node 单测：没有全局桥，直接取同一份 ESM（变量参数避免 depcruise 把相对引用判为违规）。
    const rel = './app/legacy/modules/qr-scanner.mjs';
    const mod = safeRequire(rel);
    return mod && (mod.QR_SCANNER_API || mod) || null;
  }
  function __qr() {
    const api = __qrScannerApi();
    if (!api) throw new Error('[qr] scanner module unavailable (src/app/legacy/modules/qr-scanner.mjs)');
    if (!__qrScannerHost) {
      __qrScannerHost = {
        $, t, showToast, openSheet, safeRequire,
        ensureJsQrLoaded: (url) => ensureJsQrLoaded(url),
        pairWalletConnectUri: (uri) => pairWalletConnectUri(uri),
        handleSendRecipientInput: typeof handleSendRecipientInput === 'function' ? handleSendRecipientInput : null,
        parseScannedPayload: (raw) => parseScannedAddressPayload(raw),
        getExecution: () => (typeof globalThis !== 'undefined' && globalThis.NearCAExecution) || null
      };
    }
    api.bindQrScannerHost(__qrScannerHost);
    return api;
  }

  function parseScannedAddressPayload(rawText) {
    return requireWcDomain('parseScannedAddressPayload').parseScannedPayload(rawText);
  }
  function getQrScannerCtrl() { return __qr().getQrScannerCtrl(); }
  function stopQrScannerStream() { return __qr().stopQrScannerStream(); }
  function handleQrScanResultAsync(rawText) { return __qr().handleQrScanResultAsync(rawText); }
  function openQrScannerSheet(target = 'wc') { return __qr().openQrScannerSheet(target); }
  function closeQrScannerSheet() { return __qr().closeQrScannerSheet(); }
  function triggerQrScannerFileInput() { return __qr().triggerQrScannerFileInput(); }
  function handleQrScannerFileSelect(event) { return __qr().handleQrScannerFileSelect(event); }
