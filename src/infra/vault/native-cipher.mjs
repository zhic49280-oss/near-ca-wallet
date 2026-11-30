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

import { VaultCryptoError } from './envelope.mjs';

export class NativeVaultUnavailableError extends Error {
  constructor(message = 'NativeVault plugin is unavailable') {
    super(message);
    this.name = 'NativeVaultUnavailableError';
    this.code = 'VAULT_NATIVE_UNAVAILABLE';
  }
}

/** 从 Capacitor 全局对象取 NativeVault 插件；不存在返回 null。 */
export function getNativeVaultPlugin(globalObject = typeof globalThis !== 'undefined' ? globalThis : null) {
  const cap = globalObject && globalObject.Capacitor;
  return (cap && cap.Plugins && cap.Plugins.NativeVault) || null;
}

function normalizeEnvelope(value) {
  if (!value) throw new VaultCryptoError('VAULT_ENVELOPE_INVALID', 'NativeVault returned an empty envelope');
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (_) {
      throw new VaultCryptoError('VAULT_ENVELOPE_INVALID', 'NativeVault returned invalid envelope JSON');
    }
  }
  if (value.envelope && typeof value.envelope === 'object') return value.envelope;
  return value;
}

function normalizePlaintext(value) {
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
export function createNativeCipher({ plugin, unlockReason = 'Unlock Nexus Wallet' } = {}) {
  if (!plugin) throw new NativeVaultUnavailableError();

  let unlocked = false;

  return {
    async createKey() {
      const status = await plugin.getStatus();
      if (status && status.hasVault) {
        throw new VaultCryptoError('VAULT_ALREADY_INITIALIZED', 'native vault already exists');
      }
      await plugin.setup();
      unlocked = true;
      return { native: true };
    },
    async getKey() {
      const result = await plugin.unlock({ reason: unlockReason });
      unlocked = true;
      return result && result.sessionId ? { native: true, sessionId: result.sessionId } : { native: true };
    },
    async hasKey() {
      const status = await plugin.getStatus();
      return Boolean(status && status.hasVault);
    },
    async deleteKey() {
      await plugin.destroy();
      unlocked = false;
    },
    async encrypt(_key, payload) {
      if (!unlocked) throw new VaultCryptoError('VAULT_LOCKED', 'native vault is locked');
      const result = await plugin.encrypt({ plaintext: JSON.stringify(payload) });
      return normalizeEnvelope(result);
    },
    async decrypt(_key, envelope) {
      if (!unlocked) throw new VaultCryptoError('VAULT_LOCKED', 'native vault is locked');
      const result = await plugin.decrypt({ ciphertext: JSON.stringify(envelope) });
      const plaintext = normalizePlaintext(result && result.plaintext !== undefined ? result.plaintext : result);
      try {
        return JSON.parse(plaintext);
      } catch (_) {
        throw new VaultCryptoError('VAULT_PAYLOAD_INVALID', 'NativeVault plaintext is not valid JSON');
      }
    },
    lock() {
      unlocked = false;
      if (typeof plugin.lock === 'function') {
        try {
          const maybePromise = plugin.lock();
          if (maybePromise && typeof maybePromise.catch === 'function') maybePromise.catch(() => {});
        } catch (_) {
          /* ignore */
        }
      }
    },
    isUnlocked() {
      return unlocked;
    }
  };
}
