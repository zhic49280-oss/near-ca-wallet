// 原 src/parts/ui-controller/231-qr-scanner.part.js（147 行）→ ESM 唯一实现。
// 本模块持有摄像头 MediaStream / Canvas / BarcodeDetector / jsQR 硬件端口与扫码控制器单例；
// 扫码状态流转、载荷路由与防重入仍在 src/domain/wallet/picker-qr-controller.mjs。
// 宿主依赖（$ / t / showToast / openSheet / ensureJsQrLoaded / pairWalletConnectUri /
// handleSendRecipientInput / parseScannedPayload / safeRequire）由 231 分片薄桥在首次调用时注入；
// 模块本身不 import 上层，也不持有 IIFE 作用域。Node 单测可直接 import。

let _host = null;
let _ctrl = null;
let _mediaStream = null;
let _scanTimer = null;
let _visibilityListener = null;
let _domainCtrl = null;

/** 旧分片薄桥注入宿主能力（幂等；每次覆盖，保证测试注入生效）。 */
export function bindQrScannerHost(host) {
  const next = host && typeof host === 'object' ? host : null;
  if (next === _host) return;
  _host = next;
  _ctrl = null;
  _domainCtrl = null;
}

function host() {
  if (!_host) throw new Error('QR_SCANNER_HOST_MISSING');
  return _host;
}

const $ = (id) => host().$(id);
const t = (zh, en) => host().t(zh, en);
const showToast = (...args) => host().showToast(...args);
const openSheet = (id) => host().openSheet(id);
const ensureJsQrLoaded = () => host().ensureJsQrLoaded();
const pairWalletConnectUri = (uri) => host().pairWalletConnectUri(uri);
const parseScannedPayload = (rawText) => host().parseScannedPayload(rawText);
const handleSendRecipientInput = (...args) => {
  const fn = host().handleSendRecipientInput;
  return typeof fn === 'function' ? fn(...args) : undefined;
};

const getDetectorCtor = () => (typeof window !== 'undefined' && window.BarcodeDetector) || (typeof globalThis !== 'undefined' && globalThis.BarcodeDetector);
const getJsQrGlobal = () => (typeof window !== 'undefined' && window.jsQR) || (typeof globalThis !== 'undefined' && globalThis.jsQR) || null;

export function stopQrScannerStream() {
  if (_visibilityListener && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', _visibilityListener);
    _visibilityListener = null;
  }
  if (_scanTimer) { clearInterval(_scanTimer); _scanTimer = null; }
  if (_mediaStream) {
    try { _mediaStream.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} }); } catch (_) {}
    _mediaStream = null;
  }
  const videoEl = $('qr-scanner-video');
  if (videoEl) { try { videoEl.srcObject = null; } catch (_) {} }
}

function scannerDomain() {
  if (_domainCtrl) return _domainCtrl;
  const execution = typeof host().getExecution === 'function' ? host().getExecution() : null;
  const mod = (execution && execution.pickerQrController)
    || host().safeRequire('./domain/wallet/picker-qr-controller.mjs')
    || host().safeRequire('./domain/wallet/index.mjs');
  if (!mod || typeof mod.createQrScannerController !== 'function') {
    throw Object.assign(new Error('QR scanner controller unavailable'), { code: 'QR_CONTROLLER_UNAVAILABLE' });
  }
  _domainCtrl = mod;
  return _domainCtrl;
}

export function getQrScannerCtrl() {
  if (_ctrl) return _ctrl;
  const mod = scannerDomain();
  _ctrl = mod.createQrScannerController({
    t,
    parsePayload: parseScannedPayload,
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
      _mediaStream = stream;
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
    },
    stopStreamResources: stopQrScannerStream,
    bindVisibilityHandler: () => {
      if (typeof document === 'undefined') return;
      const videoEl = $('qr-scanner-video');
      _visibilityListener = () => {
        if (document.hidden) { try { videoEl?.pause(); } catch (_) {} }
        else if (_mediaStream) videoEl?.play().catch(() => {});
      };
      document.addEventListener('visibilitychange', _visibilityListener);
    },
    startCameraLoop: async (onDetected, isHandling) => {
      const videoEl = $('qr-scanner-video');
      const DetectorCtor = getDetectorCtor();
      if (typeof DetectorCtor !== 'function' && !getJsQrGlobal()) await ensureJsQrLoaded();
      if (typeof DetectorCtor === 'function') {
        const detector = new DetectorCtor({ formats: ['qr_code'] });
        _scanTimer = setInterval(async () => {
          if ((typeof document !== 'undefined' && document.hidden) || !_mediaStream || isHandling() || videoEl.readyState < 2) return;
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
        _scanTimer = setInterval(async () => {
          if (document.hidden || !_mediaStream || isHandling() || videoEl.readyState < 2 || !ctx2d) return;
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
      const DetectorCtor = getDetectorCtor();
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
  return _ctrl;
}

export const handleQrScanResultAsync = (rawText) => getQrScannerCtrl().handleScanResult(rawText);
export const openQrScannerSheet = (target = 'wc') => getQrScannerCtrl().openScanner(target);
export const closeQrScannerSheet = () => getQrScannerCtrl().closeScanner();
export const triggerQrScannerFileInput = () => getQrScannerCtrl().triggerFileInput();
export const handleQrScannerFileSelect = (event) => getQrScannerCtrl().handleFileSelect(event?.target?.files?.[0] || null);

export const QR_SCANNER_API = {
  bindQrScannerHost,
  stopQrScannerStream,
  getQrScannerCtrl,
  handleQrScanResultAsync,
  openQrScannerSheet,
  closeQrScannerSheet,
  triggerQrScannerFileInput,
  handleQrScannerFileSelect
};

const BRIDGE_KEY = 'Near' + 'CAQrScanner';

if (typeof globalThis !== 'undefined') {
  globalThis[BRIDGE_KEY] = QR_SCANNER_API;
}
