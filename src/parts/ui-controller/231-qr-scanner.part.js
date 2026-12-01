  // ==================== QR Code Camera & Image Scanner (Thin Adapter) ====================
  // 扫码状态流转、载荷路由与防重入已迁至 src/domain/wallet/picker-qr-controller.mjs；
  // 本分片仅保留摄像头 MediaStream、Canvas/BarcodeDetector/jsQR 硬件端口与文件读取。

  let _qrMediaStream = null;
  let _qrScanTimer = null;
  let _qrVisibilityListener = null;
  let _qrScannerCtrl = null;

  const getQrDetectorCtor = () => (typeof window !== 'undefined' && window.BarcodeDetector) || (typeof globalThis !== 'undefined' && globalThis.BarcodeDetector);
  const getJsQrGlobal = () => (typeof window !== 'undefined' && window.jsQR) || (typeof globalThis !== 'undefined' && globalThis.jsQR) || null;

  function stopQrScannerStream() {
    if (_qrVisibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', _qrVisibilityListener);
      _qrVisibilityListener = null;
    }
    if (_qrScanTimer) { clearInterval(_qrScanTimer); _qrScanTimer = null; }
    if (_qrMediaStream) {
      try { _qrMediaStream.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} }); } catch (_) {}
      _qrMediaStream = null;
    }
    const videoEl = $('qr-scanner-video');
    if (videoEl) { try { videoEl.srcObject = null; } catch (_) {} }
  }

  function parseScannedAddressPayload(rawText) {
    return requireWcDomain('parseScannedAddressPayload').parseScannedPayload(rawText);
  }

  function getQrScannerCtrl() {
    if (_qrScannerCtrl) return _qrScannerCtrl;
    const mod = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution?.pickerQrController)
      || safeRequire('./domain/wallet/picker-qr-controller.mjs')
      || safeRequire('./domain/wallet/index.mjs');
    if (!mod || typeof mod.createQrScannerController !== 'function') {
      throw Object.assign(new Error('QR scanner controller unavailable'), { code: 'QR_CONTROLLER_UNAVAILABLE' });
    }
    _qrScannerCtrl = mod.createQrScannerController({
      t,
      parsePayload: parseScannedAddressPayload,
      openSheet: (id) => openSheet(id),
      setStatusText: (msg, isDynamic) => {
        const el = $('qr-scanner-status');
        if (!el) return;
        if (isDynamic) el.setAttribute('data-i18n-dynamic', '1');
        el.textContent = msg;
      },
      hasCameraSupport: () => Boolean(typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && $('qr-scanner-video')),
      isScannerOpen: () => Boolean($('sheet-qr-scanner')?.classList?.contains('open')),
      requestCameraStream: () => navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }),
      attachStreamAndPlay: async (stream) => {
        const videoEl = $('qr-scanner-video');
        _qrMediaStream = stream;
        videoEl.srcObject = stream;
        await videoEl.play().catch(() => {});
      },
      stopStreamResources: stopQrScannerStream,
      bindVisibilityHandler: () => {
        if (typeof document === 'undefined') return;
        const videoEl = $('qr-scanner-video');
        _qrVisibilityListener = () => {
          if (document.hidden) { try { videoEl?.pause(); } catch (_) {} }
          else if (_qrMediaStream) videoEl?.play().catch(() => {});
        };
        document.addEventListener('visibilitychange', _qrVisibilityListener);
      },
      startCameraLoop: async (onDetected, isHandling) => {
        const videoEl = $('qr-scanner-video');
        const DetectorCtor = getQrDetectorCtor();
        if (typeof DetectorCtor !== 'function' && !getJsQrGlobal()) await ensureJsQrLoaded();
        if (typeof DetectorCtor === 'function') {
          const detector = new DetectorCtor({ formats: ['qr_code'] });
          _qrScanTimer = setInterval(async () => {
            if ((typeof document !== 'undefined' && document.hidden) || !_qrMediaStream || isHandling() || videoEl.readyState < 2) return;
            try {
              const hit = (await detector.detect(videoEl) || []).find((c) => c?.rawValue);
              if (hit?.rawValue) await onDetected(hit.rawValue);
            } catch (_) {}
          }, 220);
          return 'active';
        }
        if (typeof getJsQrGlobal() === 'function' && typeof document !== 'undefined') {
          const canvas = document.createElement('canvas');
          const ctx2d = canvas.getContext ? canvas.getContext('2d', { willReadFrequently: true }) : null;
          _qrScanTimer = setInterval(async () => {
            if (document.hidden || !_qrMediaStream || isHandling() || videoEl.readyState < 2 || !ctx2d) return;
            const w = videoEl.videoWidth || 320, h = videoEl.videoHeight || 240;
            canvas.width = w; canvas.height = h;
            ctx2d.drawImage(videoEl, 0, 0, w, h);
            try {
              const fn = getJsQrGlobal();
              const code = fn ? fn(ctx2d.getImageData(0, 0, w, h).data, w, h) : null;
              if (code?.data) await onDetected(code.data);
            } catch (_) {}
          }, 260);
          return 'active';
        }
        return 'unsupported';
      },
      decodeImageFile: async (file) => {
        const DetectorCtor = getQrDetectorCtor();
        let jsQrFn = getJsQrGlobal();
        if (typeof DetectorCtor !== 'function' && typeof jsQrFn !== 'function') jsQrFn = await ensureJsQrLoaded();
        if (typeof DetectorCtor !== 'function' && typeof jsQrFn !== 'function') return { supported: false, rawQr: '' };
        let source = null;
        if (typeof createImageBitmap === 'function') source = await createImageBitmap(file);
        else if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          const objUrl = URL.createObjectURL(file);
          source = await new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => { try { URL.revokeObjectURL(objUrl); } catch (_) {} resolve(img); };
            img.onerror = (err) => { try { URL.revokeObjectURL(objUrl); } catch (_) {} reject(err); };
            img.src = objUrl;
          });
        }
        if (!source) throw new Error('Image decode unavailable');
        let rawQr = '';
        if (typeof DetectorCtor === 'function') {
          const hit = (await new DetectorCtor({ formats: ['qr_code'] }).detect(source) || []).find((c) => c?.rawValue);
          if (hit?.rawValue) rawQr = hit.rawValue;
        } else if (typeof jsQrFn === 'function' && typeof document !== 'undefined') {
          const canvas = document.createElement('canvas');
          const w = source.width || source.naturalWidth || 400, h = source.height || source.naturalHeight || 400;
          canvas.width = w; canvas.height = h;
          const ctx2d = canvas.getContext && canvas.getContext('2d');
          if (ctx2d) {
            ctx2d.drawImage(source, 0, 0, w, h);
            const res = jsQrFn(ctx2d.getImageData(0, 0, w, h).data, w, h);
            if (res?.data) rawQr = res.data;
          }
        }
        return { supported: true, rawQr };
      },
      fillWcUriAndPair: async (uri) => { if ($('wc-uri-input')) $('wc-uri-input').value = uri; await pairWalletConnectUri(); },
      fillSendRecipient: (val) => { if ($('send-recipient-input')) $('send-recipient-input').value = val; if (typeof handleSendRecipientInput === 'function') handleSendRecipientInput(); },
      triggerFileInput: () => { const inp = $('qr-scanner-file-input'); if (inp) { inp.value = ''; inp.click(); } },
      showToast
    });
    return _qrScannerCtrl;
  }

  const handleQrScanResultAsync = (rawText) => getQrScannerCtrl().handleScanResult(rawText);
  const openQrScannerSheet = (target = 'wc') => getQrScannerCtrl().openScanner(target);
  const closeQrScannerSheet = () => getQrScannerCtrl().closeScanner();
  const triggerQrScannerFileInput = () => getQrScannerCtrl().triggerFileInput();
  const handleQrScannerFileSelect = (event) => getQrScannerCtrl().handleFileSelect(event?.target?.files?.[0] || null);
