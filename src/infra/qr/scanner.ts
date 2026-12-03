// Infra · 二维码扫码硬件端口（原 src/app/legacy/modules/qr-scanner.mjs 的硬件部分最终落点）。
//
// 分层归属：本模块只持有摄像头 MediaStream / Canvas / BarcodeDetector / jsQR 这些设备与运行时资源，
// 以及「取流 → 播放 → 定时检测 → 释放」的硬件生命周期。扫码状态流转、载荷路由、防重入与用户文案
// 仍在 Domain src/domain/wallet/picker-qr-controller.ts；DOM 节点定位与 Preact 由 UI 外壳注入。
//
// 约束：
// - jsQR 只在运行时经注入的 `ensureJsQrLoaded()` 动态加载（src/jsqr-lazy.js 是构建产物，禁止静态 import）；
// - 本层不 import 任何 app/domain/chains 模块，也不读 globalThis.NearCA*（只读浏览器厂商全局 BarcodeDetector/jsQR）。
//
// 类型口径：检测节奏（220ms / 260ms）、facingMode、错误文案与降级返回值逐字不变。

/** jsQR 解码结果（只用到 data）。 */
export interface JsQrResult {
  data?: string;
}

/** jsQR 解码函数签名。 */
export type JsQrFn = (data: Uint8ClampedArray, width: number, height: number) => JsQrResult | null;

/** BarcodeDetector 单条检测结果。 */
export interface BarcodeDetection {
  rawValue?: string;
}

/** BarcodeDetector 最小面（厂商全局，不在 lib.dom 里）。 */
export interface BarcodeDetectorLike {
  detect(source: unknown): Promise<BarcodeDetection[]>;
}

/** BarcodeDetector 构造器（options 只用到 formats）。 */
export type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

/** 扫码硬件端口注入（缺省时按无摄像头环境降级）。 */
export interface QrHardwarePorts {
  /** 当前 <video> 元素（可为 null）。 */
  getVideoEl?(): HTMLVideoElement | null;
  /** 动态加载 jsQR（构建产物，禁止静态 import）。 */
  ensureJsQrLoaded?(): Promise<JsQrFn | null>;
  [port: string]: unknown;
}

/** 相册图片解码结果。 */
export interface QrImageDecodeResult {
  supported: boolean;
  rawQr: string;
}

/** 扫码硬件对外表面。 */
export interface QrHardware {
  hasCameraSupport(): boolean;
  requestCameraStream(): Promise<MediaStream>;
  attachStreamAndPlay(stream: MediaStream): Promise<void>;
  stopStreamResources(): void;
  bindVisibilityHandler(): void;
  startCameraLoop(onDetected: (rawQr: string) => unknown, isHandling: () => boolean): Promise<'active' | 'unsupported'>;
  decodeImageFile(file: Blob): Promise<QrImageDecodeResult>;
}

/**
 * @param ports getVideoEl() → 当前 <video> 元素（可为 null）；ensureJsQrLoaded() → Promise<jsQR fn|null>
 */
export function createQrHardware(ports: QrHardwarePorts = {}): QrHardware {
  const p = ports && typeof ports === 'object' ? ports : {};
  const getVideoEl = typeof p.getVideoEl === 'function' ? p.getVideoEl : () => null;
  const ensureJsQrLoaded = typeof p.ensureJsQrLoaded === 'function' ? p.ensureJsQrLoaded : async () => null;

  const getDocument = (): Document | null => (typeof document !== 'undefined' ? document : null);
  const getNavigator = (): Navigator | null => (typeof navigator !== 'undefined' ? navigator : null);
  const getDetectorCtor = (): BarcodeDetectorCtor | null => (typeof window !== 'undefined' && (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector)
    || (typeof globalThis !== 'undefined' && (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector)
    || null;
  const getJsQrGlobal = (): JsQrFn | null => (typeof window !== 'undefined' && (window as unknown as { jsQR?: JsQrFn }).jsQR)
    || (typeof globalThis !== 'undefined' && (globalThis as unknown as { jsQR?: JsQrFn }).jsQR)
    || null;

  let mediaStream: MediaStream | null = null;
  let scanTimer: ReturnType<typeof setInterval> | null = null;
  let visibilityListener: (() => void) | null = null;

  function hasCameraSupport(): boolean {
    const nav = getNavigator();
    return Boolean(nav && nav.mediaDevices && typeof nav.mediaDevices.getUserMedia === 'function' && getVideoEl());
  }

  function requestCameraStream(): Promise<MediaStream> {
    const nav = getNavigator();
    if (!nav || !nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== 'function') {
      return Promise.reject(new Error('Camera unavailable'));
    }
    return nav.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  }

  async function attachStreamAndPlay(stream: MediaStream): Promise<void> {
    const videoEl = getVideoEl();
    mediaStream = stream;
    if (videoEl) {
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
    }
  }

  function stopStreamResources(): void {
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

  function bindVisibilityHandler(): void {
    // 收窄别名：doc 在可见性回调里使用，取一次非空引用（运行时同一对象）。
    const doc = getDocument() as Document;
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
   */
  async function startCameraLoop(onDetected: (rawQr: string) => unknown, isHandling: () => boolean): Promise<'active' | 'unsupported'> {
    // 收窄别名：两个宿主句柄都在定时器回调里使用（运行时同一对象，缺失时与旧实现同样在回调里抛错）。
    const videoEl = getVideoEl() as HTMLVideoElement;
    const doc = getDocument() as Document;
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
  async function decodeImageFile(file: Blob): Promise<QrImageDecodeResult> {
    const DetectorCtor = getDetectorCtor();
    let jsQrFn = getJsQrGlobal();
    if (typeof DetectorCtor !== 'function' && typeof jsQrFn !== 'function') jsQrFn = await ensureJsQrLoaded();
    if (typeof DetectorCtor !== 'function' && typeof jsQrFn !== 'function') return { supported: false, rawQr: '' };
    let source: ImageBitmap | HTMLImageElement | null = null;
    if (typeof createImageBitmap === 'function') source = await createImageBitmap(file);
    else if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const objUrl = URL.createObjectURL(file);
      source = await new Promise<ImageBitmap | HTMLImageElement>((resolve, reject) => {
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
      const w = source.width || (source as HTMLImageElement).naturalWidth || 400, h = source.height || (source as HTMLImageElement).naturalHeight || 400;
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
