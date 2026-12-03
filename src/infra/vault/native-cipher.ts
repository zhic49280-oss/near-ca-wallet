// 基础设施层 · NativeVault cipher 适配器
// 依赖规则：本目录不得依赖 UI / Domain / Chains。
//
// 原生插件（Android Keystore / iOS Keychain）实现下面这组方法后，VaultStore 可以无感切换：
//   getStatus() -> { hasVault, biometryType, supportsPasscode }
//   setup() -> 生成/保存主密钥（已存在则失败）
//   unlock({ reason }) -> 触发生物识别/系统密码；成功返回 { sessionId? }
//   lock() -> 清空原生会话
//   encrypt({ plaintext }) -> { envelope } 或 envelope JSON 字符串
//   decrypt({ ciphertext }) -> { plaintext } 或 plaintext 字符串
//   destroy() -> 删除密钥
//
// 注意：这里的 fake/接口测试只能证明 JS 侧适配正确；真正的安全依赖原生实现和真机验证。
//
// 类型口径：插件返回值一律按 unknown 归一（envelope/JSON 字符串/原生会话句柄都可能），
// 判定顺序与文案（空信封 / 非法 JSON / 未解锁）与迁移前逐字一致。

import { VaultCryptoError } from './envelope.ts';

export class NativeVaultUnavailableError extends Error {
  code: string;

  constructor(message = 'NativeVault plugin is unavailable') {
    super(message);
    this.name = 'NativeVaultUnavailableError';
    this.code = 'VAULT_NATIVE_UNAVAILABLE';
  }
}

/** 原生插件端口（Capacitor NativeVault 实现的最小面）。 */
export interface NativeVaultPlugin {
  getStatus(): Promise<{ hasVault?: boolean } | null | undefined>;
  setup(): Promise<unknown>;
  unlock(options: { reason: string }): Promise<{ sessionId?: string } | null | undefined>;
  lock?(): unknown;
  encrypt(options: { plaintext: string }): Promise<unknown>;
  decrypt(options: { ciphertext: string }): Promise<unknown>;
  destroy(): Promise<unknown>;
}

/** 有 catch 才挂空拒绝处理器（原生插件 lock() 可能是同步 void）。 */
function hasCatch(value: unknown): value is { catch(handler: () => void): unknown } {
  return Boolean(value) && typeof (value as { catch?: unknown }).catch === 'function';
}

/** 宿主全局的最小面：只声明 Capacitor 插件表（runtime 由原生壳注入）。 */
interface CapacitorGlobal {
  Capacitor?: { Plugins?: Record<string, unknown> };
}

function readCapacitorGlobal(): CapacitorGlobal | null {
  return typeof globalThis !== 'undefined' ? (globalThis as unknown as CapacitorGlobal) : null;
}

/** 从 Capacitor 全局对象取 NativeVault 插件；不存在返回 null。 */
export function getNativeVaultPlugin(
  globalObject: CapacitorGlobal | null = readCapacitorGlobal()
): NativeVaultPlugin | null {
  const cap = globalObject && globalObject.Capacitor;
  return ((cap && cap.Plugins && cap.Plugins.NativeVault) || null) as NativeVaultPlugin | null;
}

function normalizeEnvelope(value: unknown): unknown {
  if (!value) throw new VaultCryptoError('VAULT_ENVELOPE_INVALID', 'NativeVault returned an empty envelope');
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (_) {
      throw new VaultCryptoError('VAULT_ENVELOPE_INVALID', 'NativeVault returned invalid envelope JSON');
    }
  }
  const wrapped = value as { envelope?: unknown };
  if (wrapped.envelope && typeof wrapped.envelope === 'object') return wrapped.envelope;
  return value;
}

function normalizePlaintext(value: unknown): string {
  if (value === undefined || value === null) {
    throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', 'NativeVault returned empty plaintext');
  }
  return typeof value === 'string' ? value : String(value);
}

/**
 * @param {Object} config
 * @param {Object} config.plugin Capacitor NativeVault plugin
 * @param {string} [config.unlockReason]
 */
export function createNativeCipher({
  plugin,
  unlockReason = 'Unlock Nexus Wallet'
}: { plugin?: NativeVaultPlugin | null; unlockReason?: string } = {}) {
  if (!plugin) throw new NativeVaultUnavailableError();

  const native: NativeVaultPlugin = plugin;
  let unlocked = false;

  return {
    async createKey(): Promise<{ native: boolean }> {
      const status = await native.getStatus();
      if (status && status.hasVault) {
        throw new VaultCryptoError('VAULT_ALREADY_INITIALIZED', 'native vault already exists');
      }
      await native.setup();
      unlocked = true;
      return { native: true };
    },
    async getKey(): Promise<{ native: boolean; sessionId?: string }> {
      const result = await native.unlock({ reason: unlockReason });
      unlocked = true;
      return result && result.sessionId ? { native: true, sessionId: result.sessionId } : { native: true };
    },
    async hasKey(): Promise<boolean> {
      const status = await native.getStatus();
      return Boolean(status && status.hasVault);
    },
    async deleteKey(): Promise<void> {
      await native.destroy();
      unlocked = false;
    },
    async encrypt(_key: unknown, payload: unknown): Promise<unknown> {
      if (!unlocked) throw new VaultCryptoError('VAULT_LOCKED', 'native vault is locked');
      const result = await native.encrypt({ plaintext: JSON.stringify(payload) });
      return normalizeEnvelope(result);
    },
    async decrypt(_key: unknown, envelope: unknown): Promise<unknown> {
      if (!unlocked) throw new VaultCryptoError('VAULT_LOCKED', 'native vault is locked');
      const result = await native.decrypt({ ciphertext: JSON.stringify(envelope) });
      const plaintext = normalizePlaintext(
        result && (result as { plaintext?: unknown }).plaintext !== undefined
          ? (result as { plaintext?: unknown }).plaintext
          : result
      );
      try {
        return JSON.parse(plaintext);
      } catch (_) {
        throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', 'NativeVault plaintext is not valid JSON');
      }
    },
    lock(): void {
      unlocked = false;
      if (typeof native.lock === 'function') {
        try {
          const maybePromise = native.lock();
          if (hasCatch(maybePromise)) maybePromise.catch(() => {});
        } catch (_) {
          /* ignore */
        }
      }
    },
    isUnlocked(): boolean {
      return unlocked;
    }
  };
}
