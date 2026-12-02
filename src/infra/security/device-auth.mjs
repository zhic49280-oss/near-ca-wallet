// Infra 层 · 设备安全能力的「环境探测」端口（原 src/app/legacy/modules/security.mjs 的探测部分）。
// 只回答「这台设备/这个浏览器有没有原生验证能力、通行密钥 API 是否可用」，不做任何决策、不写 DOM、不产生文案。
// 判定与状态机在 src/domain/wallet/security.mjs（纯函数）；锁屏 DOM/State/Vault 编排在 src/app/store/security.mjs。
//
// 安全红线（AGENTS §9）：这里只探测设备原生生物识别 / 系统锁屏凭据这一条路径；
// 不存在、也不允许新增任何应用内 PIN / 独立密码探测。

/** 宿主 Capacitor 原生安全插件（NativeSecurity 优先，其次 LocalAuthentication）。 */
export function resolveNativeSecurityPlugin(explicitPlugin) {
  if (explicitPlugin) return explicitPlugin;
  const cap = (typeof window !== 'undefined' && window.Capacitor) || (typeof globalThis !== 'undefined' && globalThis.Capacitor) || null;
  const plugins = cap && cap.Plugins ? cap.Plugins : null;
  return (plugins && (plugins.NativeSecurity || plugins.LocalAuthentication)) || null;
}

/** 当前 navigator（测试可用 overrides.navigator 覆盖）。 */
export function resolveNavigator(overrides = {}) {
  if (overrides.navigator) return overrides.navigator;
  if (typeof window !== 'undefined' && window && window !== globalThis && window.navigator) return window.navigator;
  if (typeof navigator !== 'undefined' && navigator) return navigator;
  return (typeof globalThis !== 'undefined' && globalThis.navigator) || null;
}

/** 平台验证器构造器（PublicKeyCredential；测试可用 overrides.PublicKeyCredential 覆盖）。 */
export function resolvePublicKeyCredentialCtor(overrides = {}) {
  if (overrides.PublicKeyCredential) return overrides.PublicKeyCredential;
  if (typeof window !== 'undefined' && window && window !== globalThis && window.PublicKeyCredential) return window.PublicKeyCredential;
  if (typeof PublicKeyCredential !== 'undefined') return PublicKeyCredential;
  if (typeof globalThis !== 'undefined' && globalThis.PublicKeyCredential) return globalThis.PublicKeyCredential;
  return null;
}

/** 浏览器是否提供 navigator.credentials（WebAuthn 通行密钥入口）。 */
export function hasWebAuthnCredentials(nav) {
  return Boolean(nav && nav.credentials && typeof nav.credentials.create === 'function');
}

/** location 是否 file: 协议（本地文件不支持通行密钥）。 */
export function isFileProtocol(locationRef) {
  return Boolean(locationRef && locationRef.protocol === 'file:');
}

/**
 * WebAuthn rpId：真实域名（非 IP）用 hostname，其余回退 localhost。
 * 迁移前语义逐字保留（IPv4 白名单判定）。
 */
export function resolveRpId(locationRef) {
  const host = locationRef && locationRef.hostname;
  return host && !/^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : 'localhost';
}

/** CSPRNG 是否可用（真正的取随机数由 Domain randomBytes 完成）。 */
export function hasCryptoRandomValues() {
  const api = (typeof globalThis !== 'undefined' && globalThis.crypto)
    || (typeof window !== 'undefined' && window.crypto)
    || null;
  return Boolean(api && typeof api.getRandomValues === 'function');
}
