import Foundation
import Capacitor
import LocalAuthentication
import Security
import CryptoKit

/**
 * NativeVault: iOS Keychain 保管随机 master key，SecAccessControl(.userPresence) 让读取时自动弹 Face ID / Touch ID
 * 或系统锁屏密码。vault key 只在解锁后的原生内存里保留；encrypt/decrypt 使用 AES-256-GCM。
 *
 * 注意：侧载重签名/换 team id 可能改变 Keychain access group；上线前必须做覆盖安装/重签名/升级/卸载重装测试。
 */
@objc(NativeVaultPlugin)
public class NativeVaultPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeVaultPlugin"
    public let jsName = "NativeVault"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "encrypt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "decrypt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "destroy", returnType: CAPPluginReturnPromise)
    ]

    private let keychainService = "io.nexus.wallet.vault"
    private let keychainAccount = "master-key-v1"
    private var sessionKey: Data?

    private func baseQuery(returnData: Bool = false) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            kSecAttrSynchronizable as String: false
        ]
        if returnData {
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
        }
        return query
    }

    private func hasVaultItem() -> Bool {
        var query = baseQuery(returnData: false)
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        return SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess
    }

    private func biometryDescription() -> (supportsBiometrics: Bool, supportsPasscode: Bool, type: String) {
        let context = LAContext()
        var biometricsError: NSError?
        let supportsBiometrics = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &biometricsError)

        let passcodeContext = LAContext()
        var passcodeError: NSError?
        let supportsPasscode = passcodeContext.canEvaluatePolicy(.deviceOwnerAuthentication, error: &passcodeError)

        var type = "none"
        if supportsBiometrics {
            if #available(iOS 17.0, *), context.biometryType == .opticID {
                type = "opticID"
            } else if context.biometryType == .faceID {
                type = "faceID"
            } else if context.biometryType == .touchID {
                type = "touchID"
            } else {
                type = "biometric"
            }
        } else if supportsPasscode {
            type = "passcode"
        }
        return (supportsBiometrics, supportsPasscode, type)
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        let bio = biometryDescription()
        call.resolve([
            "platform": "ios",
            "hasVault": hasVaultItem(),
            "available": bio.supportsBiometrics || bio.supportsPasscode,
            "supportsBiometrics": bio.supportsBiometrics,
            "supportsPasscode": bio.supportsPasscode,
            "biometryType": bio.type
        ])
    }

    @objc func setup(_ call: CAPPluginCall) {
        if hasVaultItem() {
            call.reject("Vault already exists", "VAULT_ALREADY_INITIALIZED")
            return
        }

        var bytes = [UInt8](repeating: 0, count: 32)
        let randomStatus = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        guard randomStatus == errSecSuccess else {
            call.reject("Failed to generate vault key", "VAULT_SETUP_FAILED")
            return
        }
        let keyData = Data(bytes)

        var accessError: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            .userPresence,
            &accessError
        ) else {
            call.reject("Failed to create keychain access control", "VAULT_SETUP_FAILED")
            return
        }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: keychainService,
            kSecAttrAccount as String: keychainAccount,
            kSecAttrAccessControl as String: access,
            kSecAttrSynchronizable as String: false,
            kSecValueData as String: keyData
        ]

        let status = SecItemAdd(query as CFDictionary, nil)
        if status == errSecDuplicateItem {
            call.reject("Vault already exists", "VAULT_ALREADY_INITIALIZED")
            return
        }
        guard status == errSecSuccess else {
            call.reject("Failed to save vault key: \(status)", "VAULT_SETUP_FAILED")
            return
        }

        sessionKey = keyData
        call.resolve(["hasVault": true, "created": true])
    }

    @objc func unlock(_ call: CAPPluginCall) {
        if sessionKey != nil {
            call.resolve(["authenticated": true, "type": "session"])
            return
        }

        let reason = call.getString("reason") ?? "Unlock Nexus Wallet"
        var query = baseQuery(returnData: true)
        query[kSecUseOperationPrompt as String] = reason
        query[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUIAllow

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let data = item as? Data {
            sessionKey = data
            call.resolve(["authenticated": true, "type": biometryDescription().type])
            return
        }

        if status == errSecUserCanceled || status == errSecAuthFailed {
            call.reject("Authentication cancelled or failed", "AUTH_CANCELLED")
        } else if status == errSecInteractionNotAllowed {
            call.reject("Keychain is unavailable while device is locked", "AUTH_UNAVAILABLE")
        } else if status == errSecItemNotFound {
            call.reject("Vault is not initialized", "VAULT_NOT_INITIALIZED")
        } else {
            call.reject("Keychain unlock failed: \(status)", "AUTH_FAILED")
        }
    }

    @objc func encrypt(_ call: CAPPluginCall) {
        guard let keyData = sessionKey else {
            call.reject("Vault is locked", "VAULT_LOCKED")
            return
        }
        guard let plaintext = call.getString("plaintext") else {
            call.reject("plaintext is required", "VAULT_PAYLOAD_INVALID")
            return
        }

        do {
            let key = SymmetricKey(data: keyData)
            let sealed = try AES.GCM.seal(Data(plaintext.utf8), using: key)
            let nonceData = sealed.nonce.withUnsafeBytes { Data($0) }
            let ciphertext = sealed.ciphertext + sealed.tag
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            let envelope: [String: Any] = [
                "v": 1,
                "alg": "AES-256-GCM",
                "iv": nonceData.base64EncodedString(),
                "ct": ciphertext.base64EncodedString(),
                "createdAt": now,
                "updatedAt": now
            ]
            call.resolve(["envelope": envelope])
        } catch {
            call.reject("Vault encryption failed", "VAULT_ENCRYPT_FAILED")
        }
    }

    @objc func decrypt(_ call: CAPPluginCall) {
        guard let keyData = sessionKey else {
            call.reject("Vault is locked", "VAULT_LOCKED")
            return
        }
        guard let raw = call.getString("ciphertext"), let rawData = raw.data(using: .utf8) else {
            call.reject("ciphertext is required", "VAULT_ENVELOPE_INVALID")
            return
        }

        do {
            guard let envelope = try JSONSerialization.jsonObject(with: rawData) as? [String: Any],
                  let ivB64 = envelope["iv"] as? String,
                  let ctB64 = envelope["ct"] as? String,
                  let ivData = Data(base64Encoded: ivB64),
                  let ciphertext = Data(base64Encoded: ctB64),
                  ciphertext.count > 16 else {
                call.reject("Vault envelope is malformed", "VAULT_ENVELOPE_INVALID")
                return
            }

            let nonce = try AES.GCM.Nonce(data: ivData)
            let box = try AES.GCM.SealedBox(
                nonce: nonce,
                ciphertext: Data(ciphertext.prefix(ciphertext.count - 16)),
                tag: Data(ciphertext.suffix(16))
            )
            let plaintext = try AES.GCM.open(box, using: SymmetricKey(data: keyData))
            call.resolve(["plaintext": String(decoding: plaintext, as: UTF8.self)])
        } catch {
            call.reject("Vault decryption failed", "VAULT_DECRYPT_FAILED")
        }
    }

    @objc func lock(_ call: CAPPluginCall) {
        sessionKey = nil
        call.resolve()
    }

    @objc func destroy(_ call: CAPPluginCall) {
        sessionKey = nil
        SecItemDelete(baseQuery(returnData: false) as CFDictionary)
        call.resolve()
    }
}
