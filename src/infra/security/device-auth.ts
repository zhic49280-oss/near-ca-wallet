// Infra 层 · 设备安全能力的「环境探测」端口（原 src/app/legacy/modules/security.mjs 的探测部分）。
// 只回答「这台设备/这个浏览器有没有原生验证能力、通行密钥 API 是否可用」，不做任何决策、不写 DOM、不产生文案。
// 判定与状态机在 src/domain/wallet/security.ts（纯函数）；锁屏 DOM/State/Vault 编排在 src/app/store/security.mjs。
//
// 安全红线（AGENTS §9）：这里只探测设备原生生物识别 / 系统锁屏凭据这一条路径；
// 不存在、也不允许新增任何应用内 PIN / 独立密码探测。
//
// 类型口径：探测优先级（overrides → window → 全局）与 rpId 回退 localhost 逐字不变。

/** Capacitor 全局最小可读面（原生安全插件只在原生壳存在）。 */
export interface CapacitorGlobalLike {
  Capacitor?: { Plugins?: Record<string, unknown> | null } | null;
}

/** navigator.credentials 最小可读面（WebAuthn 入口）。 */
export interface NavigatorCredentialsLike {
  credentials?: { create?: unknown } | null;
}

/** location 最小可读面。 */
export interface LocationLike {
  protocol?: string;
  hostname?: string;
}

/** 探测覆盖项（测试注入设备替身）。 */
export interface DeviceAuthOverrides {
  navigator?: unknown;
  PublicKeyCredential?: unknown;
}

/** 宿主 Capacitor 原生安全插件（NativeSecurity 优先，其次 LocalAuthentication）。 */
export function resolveNativeSecurityPlugin(explicitPlugin?: unknown): unknown {
  if (explicitPlugin) return explicitPlugin;
  const cap = ((typeof window !== 'undefined' && (window as unknown as CapacitorGlobalLike).Capacitor) || (typeof globalThis !== 'undefined' && (globalThis as unknown as CapacitorGlobalLike).Capacitor) || null) as { Plugins?: Record<string, unknown> | null } | null;
  const plugins = cap && cap.Plugins ? cap.Plugins : null;
  return (plugins && (plugins.NativeSecurity || plugins.LocalAuthentication)) || null;
}

/** 当前 navigator（测试可用 overrides.navigator 覆盖）。 */
export function resolveNavigator(overrides: DeviceAuthOverrides = {}): unknown {
  if (overrides.navigator) return overrides.navigator;
  if (typeof window !== 'undefined' && window && window !== globalThis && window.navigator) return window.navigator;
  if (typeof navigator !== 'undefined' && navigator) return navigator;
  return (typeof globalThis !== 'undefined' && globalThis.navigator) || null;
}

/** 平台验证器构造器（PublicKeyCredential；测试可用 overrides.PublicKeyCredential 覆盖）。 */
export function resolvePublicKeyCredentialCtor(overrides: DeviceAuthOverrides = {}): unknown {
  if (overrides.PublicKeyCredential) return overrides.PublicKeyCredential;
  if (typeof window !== 'undefined' && window && window !== globalThis && window.PublicKeyCredential) return window.PublicKeyCredential;
  if (typeof PublicKeyCredential !== 'undefined') return PublicKeyCredential;
  if (typeof globalThis !== 'undefined' && globalThis.PublicKeyCredential) return globalThis.PublicKeyCredential;
  return null;
}

/** 浏览器是否提供 navigator.credentials（WebAuthn 通行密钥入口）。 */
export function hasWebAuthnCredentials(nav: unknown): boolean {
  // 收窄别名：重复断言无法让 TS 关联两次属性访问（运行时同一对象）。
  const ref = nav as NavigatorCredentialsLike | null;
  return Boolean(ref && ref.credentials && typeof ref.credentials.create === 'function');
}

/** location 是否 file: 协议（本地文件不支持通行密钥）。 */
export function isFileProtocol(locationRef: unknown): boolean {
  return Boolean(locationRef && (locationRef as LocationLike).protocol === 'file:');
}

/**
 * WebAuthn rpId：真实域名（非 IP）用 hostname，其余回退 localhost。
 * 迁移前语义逐字保留（IPv4 白名单判定）。
 */
export function resolveRpId(locationRef: unknown): string {
  const host = (locationRef as LocationLike | null | undefined) && (locationRef as LocationLike).hostname;
  return host && !/^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : 'localhost';
}

/** CSPRNG 是否可用（真正的取随机数由 Domain randomBytes 完成）。 */
export function hasCryptoRandomValues(): boolean {
  const api = (typeof globalThis !== 'undefined' && globalThis.crypto)
    || (typeof window !== 'undefined' && window.crypto)
    || null;
  return Boolean(api && typeof api.getRandomValues === 'function');
}
