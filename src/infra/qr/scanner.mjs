// Infra · 二维码扫码硬件端口（原 src/app/legacy/modules/qr-scanner.mjs 的硬件部分最终落点）。
//
// 分层归属：本模块只持有摄像头 MediaStream / Canvas / BarcodeDetector / jsQR 这些设备与运行时资源，
// 以及「取流 → 播放 → 定时检测 → 释放」的硬件生命周期。扫码状态流转、载荷路由、防重入与用户文案
// 仍在 Domain src/domain/wallet/picker-qr-controller.mjs；DOM 节点定位与 Preact 由 UI 外壳注入。
//
// 约束：
// - jsQR 只在运行时经注入的 `ensureJsQrLoaded()` 动态加载（src/jsqr-lazy.js 是构建产物，禁止静态 import）；
// - 本层不 import 任何 app/domain/chains 模块，也不读 globalThis.NearCA*（只读浏览器厂商全局 BarcodeDetector/jsQR）。

/**
 * @param {object} ports getVideoEl() → 当前 <video> 元素（可为 null）；ensureJsQrLoaded() → Promise<jsQR fn|null>
 */
export function createQrHardware(ports = {}) {
  const p = ports && typeof ports === 'object' ? ports : {};
  const getVideoEl = typeof p.getVideoEl === 'function' ? p.getVideoEl : () => null;
  const ensureJsQrLoaded = typeof p.ensureJsQrLoaded === 'function' ? p.ensureJsQrLoaded : async () => null;

  const getDocument = () => (typeof document !== 'undefined' ? document : null);
  const getNavigator = () => (typeof navigator !== 'undefined' ? navigator : null);
  const getDetectorCtor = () => (typeof window !== 'undefined' && window.BarcodeDetector)
    || (typeof globalThis !== 'undefined' && globalThis.BarcodeDetector);
  const getJsQrGlobal = () => (typeof window !== 'undefined' && window.jsQR)
    || (typeof globalThis !== 'undefined' && globalThis.jsQR)
    || null;

  let mediaStream = null;
  let scanTimer = null;
  let visibilityListener = null;

  function hasCameraSupport() {
    const nav = getNavigator();
    return Boolean(nav && nav.mediaDevices && typeof nav.mediaDevices.getUserMedia === 'function' && getVideoEl());
  }

  function requestCameraStream() {
    const nav = getNavigator();
    if (!nav || !nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== 'function') {
      return Promise.reject(new Error('Camera unavailable'));
    }
    return nav.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  }

  async function attachStreamAndPlay(stream) {
    const videoEl = getVideoEl();
    mediaStream = stream;
    if (videoEl) {
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
    }
  }

  function stopStreamResources() {
    const doc = getDocument();
    if (visibilityListener && doc) {
      doc.removeEventListener('visibilitychange', visibilityListener);
      visibilityListener = null;
    }
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (mediaStream) {
      try { mediaStream.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} }); } catch (_) {}
      mediaStream = null;
    }
    const videoEl = getVideoEl();
    if (videoEl) { try { videoEl.srcObject = null; } catch (_) {} }
  }

  function bindVisibilityHandler() {
    const doc = getDocument();
    if (!doc) return;
    const videoEl = getVideoEl();
    visibilityListener = () => {
      if (doc.hidden) { try { videoEl?.pause(); } catch (_) {} }
      else if (mediaStream) videoEl?.play().catch(() => {});
    };
    doc.addEventListener('visibilitychange', visibilityListener);
  }

  /**
   * 启动摄像头检测循环：优先 BarcodeDetector，缺失时动态加载 jsQR + Canvas。
   * @returns {Promise<'active'|'unsupported'>}
   */
  async function startCameraLoop(onDetected, isHandling) {
    const videoEl = getVideoEl();
    const doc = getDocument();
    const DetectorCtor = getDetectorCtor();
    if (typeof DetectorCtor !== 'function' && !getJsQrGlobal()) await ensureJsQrLoaded();
    if (typeof DetectorCtor === 'function') {
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      scanTimer = setInterval(async () => {
        if ((doc && doc.hidden) || !mediaStream || isHandling() || videoEl.readyState < 2) return;
        try {
          const hit = (await detector.detect(videoEl) || []).find((c) => c?.rawValue);
          if (hit?.rawValue) await onDetected(hit.rawValue);
        } catch (_) {}
      }, 220);
      return 'active';
    }
    if (typeof getJsQrGlobal() === 'function' && doc) {
      const canvas = doc.createElement('canvas');
      const ctx2d = canvas.getContext ? canvas.getContext('2d', { willReadFrequently: true }) : null;
      scanTimer = setInterval(async () => {
        if (doc.hidden || !mediaStream || isHandling() || videoEl.readyState < 2 || !ctx2d) return;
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
  }

  /** 从相册图片解码二维码：优先 BarcodeDetector，缺失时动态加载 jsQR + Canvas。 */
  async function decodeImageFile(file) {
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
  }

  return {
    hasCameraSupport,
    requestCameraStream,
    attachStreamAndPlay,
    stopStreamResources,
    bindVisibilityHandler,
    startCameraLoop,
    decodeImageFile
  };
}
