// Domain 层 · 设备身份能力整形、WebAuthn 选项与认证失败分类（全部纯函数）。
// 只接收调用方探测到的 UA / 原生插件能力快照，不访问 DOM、navigator、infra，也不产生任何提示 UI。
// 安全红线：输出只描述「设备原生生物识别 / 系统锁屏凭据」这一条路径，永远不产生应用内 PIN 或密码输入。

/** Node 侧 base64 编解码（浏览器/无 Node 环境为 undefined；tsconfig 未引入 @types/node）。 */
declare const Buffer:
  | { from(data: string | Uint8Array, encoding?: string): Uint8Array & { toString(encoding?: string): string } }
  | undefined;

const defaultT = (zh: string, en?: string): string => String(zh || en || '');

const AUTH_CANCELLED_RE = /AUTH_CANCELLED|cancel|abort|dismiss|取消/i;
const AUTH_UNAVAILABLE_RE =
  /AUTH_UNAVAILABLE|VAULT_NOT_INITIALIZED|VAULT_KEY_NOT_FOUND|unavailable|not enrolled|passcode not set|not configured|not supported/i;

/** 原生插件探测到的设备能力快照（字段全部按需存在）。 */
export interface NativeSecurityInfo {
  platform?: unknown;
  brandFamily?: unknown;
  brand?: unknown;
  manufacturer?: unknown;
  model?: unknown;
  deviceModel?: unknown;
  biometryType?: unknown;
  methods?: unknown;
  hasFingerprint?: unknown;
  hasFace?: unknown;
  hasIris?: unknown;
  supportsPasscode?: unknown;
  hasDeviceCredential?: unknown;
  supportsBiometrics?: unknown;
  biometricAvailable?: unknown;
  devicePasscodeAvailable?: unknown;
  [key: string]: unknown;
}

/** Android 机型/品牌归类结果。 */
export interface AndroidDeviceClass {
  brand: string;
  rawModel: string;
  deviceModel: string;
}

/** UI 可直接消费的设备能力 profile。 */
export interface BiometricProfile {
  platform: string;
  brand: string;
  rawModel: string;
  deviceModel: string;
  biometryType: string;
  methods: string[];
  methodsText: string;
  nativeAvailable: boolean;
  biometricAvailable: boolean;
  devicePasscodeAvailable: boolean;
  hasWebAuthnPlatform: boolean;
  supported: boolean;
}

/** 认证失败归类结果（三类互斥）。 */
export interface AuthOutcomeClass {
  cancelled: boolean;
  unavailable: boolean;
  code: string;
  reason: string;
}

/** Android 机型/品牌归类：只做字符串归类，输入为空时返回通用 Android。 */
export function classifyAndroidDevice(ua: string | null | undefined, uaModel: string | null | undefined): AndroidDeviceClass {
  let rawModel = String(uaModel || '').trim();
  if (!rawModel && ua) {
    const m = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/i);
    if (m && m[1] && !/^(Linux|U|zh-|en-|[a-z]{2}-[A-Z]{2}|K)$/i.test(m[1].trim())) {
      rawModel = m[1].trim();
    }
  }
  const probe = `${rawModel} ${ua}`;
  let brand = 'Android';
  if (/HONOR|BVL-|PGT-|VER-|ELP-|ALI-AN/i.test(probe)) {
    brand = 'Honor';
  } else if (/HUAWEI|HarmonyOS|NOH-|ANA-|ELS-|OCE-|ABR-|ALN-|MATE\s?\d/i.test(probe)) {
    brand = 'Huawei';
  } else if (/Redmi/i.test(probe)) {
    brand = 'Redmi (Xiaomi)';
  } else if (/POCO/i.test(probe)) {
    brand = 'POCO (Xiaomi)';
  } else if (/Xiaomi|Mi\s|\b2[1-6]\d{2,4}[A-Z0-9]{4,}\b|\bM2[01]\d+/i.test(probe)) {
    brand = 'Xiaomi';
  } else if (/OnePlus/i.test(probe)) {
    brand = 'OnePlus';
  } else if (/Realme|RMX\d+/i.test(probe)) {
    brand = 'Realme';
  } else if (/OPPO|PHB\d+|PJD\d+/i.test(probe)) {
    brand = 'OPPO';
  } else if (/\bCPH\d+/i.test(probe)) {
    brand = 'OPPO / OnePlus';
  } else if (/iQOO/i.test(probe)) {
    brand = 'iQOO (vivo)';
  } else if (/vivo|\bV\d{4}[A-Z]?\b|\bPD\d{4}\b/i.test(probe)) {
    brand = 'vivo';
  } else if (/Samsung|SM-[A-Z0-9]+|Galaxy/i.test(probe)) {
    brand = 'Samsung';
  } else if (/Pixel/i.test(probe)) {
    brand = 'Google Pixel';
  }

  let deviceModel = brand;
  if (rawModel) {
    const cleanRaw = rawModel.replace(/\s+/g, ' ').trim();
    const brandPrefix = brand.split(' ')[0];
    deviceModel = new RegExp(brandPrefix, 'i').test(cleanRaw) ? cleanRaw : `${brand} ${cleanRaw}`;
  }
  return { brand, rawModel, deviceModel };
}

/**
 * 设备能力快照 → UI 可直接消费的 profile。
 * supported=false 表示「本机没有可用的设备原生验证能力」，调用方据此提示开启系统锁屏后优雅放行。
 */
export function buildBiometricProfile({
  userAgent = '',
  userAgentDataModel = '',
  nativeInfo = null,
  hasWebAuthnPlatform = false,
  nativeAuthAvailable = false,
  t = defaultT
}: {
  userAgent?: string;
  userAgentDataModel?: string;
  nativeInfo?: NativeSecurityInfo | null;
  hasWebAuthnPlatform?: boolean;
  nativeAuthAvailable?: boolean;
  t?: ((zh: string, en?: string) => string) | undefined;
} = {}): BiometricProfile {
  const tr = typeof t === 'function' ? t : defaultT;
  const ua = String(userAgent || '');
  const uaModel = String(userAgentDataModel || '');
  let platform = (nativeInfo && nativeInfo.platform) ? String(nativeInfo.platform).toLowerCase() : 'web';
  let brand = (nativeInfo && (nativeInfo.brandFamily || nativeInfo.brand || nativeInfo.manufacturer))
    ? String(nativeInfo.brandFamily || nativeInfo.brand || nativeInfo.manufacturer)
    : '';
  let rawModel = (nativeInfo && nativeInfo.model) ? String(nativeInfo.model) : '';
  let deviceModel = (nativeInfo && nativeInfo.deviceModel) ? String(nativeInfo.deviceModel) : '';
  let biometryType = (nativeInfo && nativeInfo.biometryType) ? String(nativeInfo.biometryType) : 'none';
  let methods: string[] = nativeInfo && Array.isArray(nativeInfo.methods) ? (nativeInfo.methods as unknown[]).slice() as string[] : [];

  if (platform === 'ios' || /iPhone|iPad|iPod|Apple Vision/i.test(ua)) {
    platform = 'ios';
    brand = 'Apple';
    const isIpad = /iPad/i.test(ua) || /iPad/i.test(deviceModel);
    const isVision = /Apple Vision/i.test(ua) || /Vision/i.test(deviceModel);
    if (!deviceModel || /^iPhone$/i.test(deviceModel)) {
      deviceModel = isVision ? 'Apple Vision Pro' : (isIpad ? 'Apple iPad' : 'Apple iPhone');
    }
    if (biometryType === 'none') {
      biometryType = isVision ? 'opticID' : 'faceID';
    }
    if (methods.length === 0) {
      const bioPrimary = biometryType === 'opticID'
        ? 'Optic ID'
        : (biometryType === 'touchID' ? 'Touch ID' : (biometryType === 'faceID' ? 'Face ID / Touch ID' : 'Face ID / Touch ID'));
      methods = [bioPrimary, tr('系统锁屏密码', 'System Passcode')];
    }
  } else if (platform === 'android' || /Android/i.test(ua)) {
    platform = 'android';
    const modelHint = rawModel || uaModel;
    const uaHint = `${(nativeInfo && nativeInfo.manufacturer) || ''} ${(nativeInfo && nativeInfo.brand) || ''} ${ua}`.trim();
    const classified = classifyAndroidDevice(uaHint, modelHint);
    if (!brand || brand === 'Android') brand = classified.brand;
    rawModel = rawModel || classified.rawModel;
    if (!deviceModel) {
      deviceModel = (nativeInfo && nativeInfo.brandFamily && rawModel)
        ? (new RegExp((nativeInfo.brandFamily as string).split('/')[0], 'i').test(rawModel) ? rawModel : `${nativeInfo.brandFamily} ${rawModel}`)
        : classified.deviceModel;
    }
    if (biometryType === 'none') biometryType = 'biometric';
    if (methods.length === 0) {
      if (nativeInfo && (nativeInfo.hasFingerprint || nativeInfo.hasFace || nativeInfo.hasIris || nativeInfo.supportsPasscode)) {
        if (nativeInfo.hasFingerprint) methods.push(tr('指纹解锁', 'Fingerprint'));
        if (nativeInfo.hasFace) methods.push(tr('人脸识别', 'Face Unlock'));
        if (nativeInfo.hasIris) methods.push(tr('虹膜识别', 'Iris'));
        if (nativeInfo.supportsPasscode || nativeInfo.hasDeviceCredential) {
          methods.push(tr('系统锁屏凭据', 'System Screen Lock'));
        }
      }
      if (methods.length === 0) {
        methods = [tr('指纹解锁', 'Fingerprint'), tr('人脸识别', 'Face Unlock'), tr('系统锁屏凭据', 'System Screen Lock')];
      }
    }
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    platform = 'macos';
    brand = 'Apple';
    if (!deviceModel) deviceModel = 'Apple Mac';
    if (biometryType === 'none') biometryType = 'touchID';
    if (methods.length === 0) methods = ['Touch ID', tr('系统密码', 'Mac Password')];
  } else if (/Windows NT/i.test(ua)) {
    platform = 'windows';
    brand = 'Windows';
    if (!deviceModel) deviceModel = 'Windows PC';
    if (biometryType === 'none') biometryType = 'windowsHello';
    if (methods.length === 0) methods = ['Windows Hello', tr('指纹 / 人脸 / 系统密码', 'Fingerprint / Face / Device Password')];
  } else {
    brand = 'Web';
    if (!deviceModel) deviceModel = tr('当前设备', 'Current Device');
    if (methods.length === 0) {
      methods = hasWebAuthnPlatform ? [tr('平台生物识别通行密钥', 'Platform Passkey')] : [tr('设备锁屏', 'Device Lock')];
    }
  }

  const nativeAvailable = Boolean(nativeAuthAvailable);
  const biometricAvailable = Boolean(
    (nativeInfo && (nativeInfo.supportsBiometrics || nativeInfo.biometricAvailable)) || hasWebAuthnPlatform || nativeAvailable
  );
  const devicePasscodeAvailable = Boolean(
    nativeInfo
      ? (nativeInfo.supportsPasscode || nativeInfo.devicePasscodeAvailable || nativeInfo.supportsBiometrics || nativeInfo.biometricAvailable)
      : (platform === 'ios' || platform === 'android' || platform === 'macos' || platform === 'windows')
  );

  return {
    platform,
    brand,
    rawModel,
    deviceModel,
    biometryType,
    methods,
    methodsText: methods.join(' · '),
    nativeAvailable,
    biometricAvailable,
    devicePasscodeAvailable,
    hasWebAuthnPlatform: Boolean(hasWebAuthnPlatform),
    supported: Boolean(nativeAvailable || hasWebAuthnPlatform || biometricAvailable)
  };
}

/** 认证失败归类：取消 / 设备能力不可用 / 普通失败。三类互斥，不可用优先（对应旧实现的降级分支）。 */
export function classifyAuthOutcome({ code = '', name = '', message = '', hasRegisteredCredential = false }: {
  code?: unknown;
  name?: unknown;
  message?: unknown;
  hasRegisteredCredential?: boolean;
} = {}): AuthOutcomeClass {
  const c = String(code || '');
  const n = String(name || '');
  const m = String(message || '');
  const text = `${c} ${n} ${m}`;
  const cancelled = c === 'AUTH_CANCELLED' || n === 'NotAllowedError' || n === 'AbortError' || AUTH_CANCELLED_RE.test(text);
  const unavailable = c === 'AUTH_UNAVAILABLE' || n === 'NotSupportedError'
    || (!hasRegisteredCredential && (n === 'SecurityError' || n === 'InvalidStateError'))
    || AUTH_UNAVAILABLE_RE.test(text);
  return { cancelled, unavailable, code: c, reason: unavailable ? 'UNAVAILABLE' : (cancelled ? 'CANCELLED' : 'FAILED') };
}

/** 平台 CSPRNG：只做随机数，失败时抛错（绝不退化成 Math.random）。 */
export function randomBytes(len: number): Uint8Array {
  const out = new Uint8Array(len);
  const api = (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function')
    ? globalThis.crypto
    : ((typeof window !== 'undefined' && window.crypto && typeof window.crypto.getRandomValues === 'function') ? window.crypto : null);
  if (!api) throw new Error('Cryptographically secure random number generator (crypto.getRandomValues) is unavailable');
  api.getRandomValues(out);
  return out;
}

/** 原生插件端口（Capacitor BiometricPrompt 由调用方注入）。 */
export interface NativeAuthPluginLike {
  authenticateWithBiometrics?: (args: Record<string, unknown>) => Promise<unknown>;
  [key: string]: unknown;
}

/** 原生验证结果面（supported=false 表示本环境无原生插件）。 */
export interface NativeAuthOutcome {
  supported: boolean;
  ok?: boolean;
  method?: string;
  biometryType?: unknown;
  code?: string;
  unavailable?: boolean;
  cancelled?: boolean;
  rawMessage?: string;
  threw?: boolean;
}

/**
 * 设备原生验证一次性尝试（原生插件由调用方作为端口注入）。
 * supported=false 表示本环境没有原生插件，调用方继续走 WebAuthn；任何失败都不产生应用内密码分支。
 */
export async function attemptNativeDeviceAuth({ plugin = null, promptReason = '', t = defaultT }: {
  plugin?: NativeAuthPluginLike | null;
  promptReason?: string;
  t?: ((zh: string, en?: string) => string) | undefined;
} = {}): Promise<NativeAuthOutcome> {
  const tr = typeof t === 'function' ? t : defaultT;
  if (!plugin || typeof plugin.authenticateWithBiometrics !== 'function') return { supported: false };
  const classify = (errLike: unknown): NativeAuthOutcome => {
    const like = (errLike || {}) as Record<string, unknown>;
    const code = like.code ? String(like.code) : '';
    const message = (like.error || like.message) ? String(like.error || like.message) : '';
    const info = classifyAuthOutcome({ code, message });
    return {
      supported: true,
      ok: false,
      code,
      unavailable: info.unavailable,
      cancelled: Boolean(like.cancelled || info.cancelled),
      rawMessage: message
    };
  };
  try {
    const res = await plugin.authenticateWithBiometrics({
      reason: promptReason,
      title: tr('安全验证', 'Security Verification'),
      subtitle: promptReason,
      allowDeviceCredential: true
    });
    const r = (res || {}) as Record<string, unknown>;
    if (res && (r.verified === true || r.authenticated === true || r.success === true)) {
      return { supported: true, ok: true, method: 'native', biometryType: r.type || r.biometryType || r.method || 'biometric' };
    }
    return classify(res || {});
  } catch (err) {
    return { ...classify(err), threw: true };
  }
}

export function bytesToBase64Url(input: unknown): string {
  if (!input) return '';
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input as ArrayLike<number>);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa === 'function'
    ? btoa(bin)
    : (typeof Buffer !== 'undefined' ? Buffer.from(bytes).toString('base64') : '');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(b64u: unknown): Uint8Array {
  const padded = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const b64 = padded + '='.repeat(padLen);
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  return new Uint8Array(0);
}

/** WebAuthn 断言（验证已有通行密钥）：平台验证器 + 强制用户验证，杜绝回落到密码输入。 */
export function buildWebAuthnAssertionOptions({ challenge, rpId, credentialIdBytes = null }: {
  challenge?: unknown;
  rpId?: string;
  credentialIdBytes?: Uint8Array | null;
} = {}): unknown {
  const allowId = credentialIdBytes && credentialIdBytes.length ? credentialIdBytes : null;
  return {
    publicKey: {
      challenge,
      rpId,
      allowCredentials: allowId ? [{ type: 'public-key', id: allowId, transports: ['internal'] }] : undefined,
      userVerification: 'required',
      timeout: 60000
    }
  };
}

/** WebAuthn 注册（首次启用通行密钥）：只允许平台内置验证器。 */
export function buildWebAuthnRegistrationOptions({ challenge, rpId, userId, userLabel = 'Nexus Wallet' }: {
  challenge?: unknown;
  rpId?: string;
  userId?: unknown;
  userLabel?: string;
} = {}): unknown {
  const label = String(userLabel || 'Nexus Wallet');
  return {
    publicKey: {
      challenge,
      rp: { name: 'Nexus Wallet', id: rpId },
      user: { id: userId, name: label, displayName: label },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000,
      attestation: 'none'
    }
  };
}
