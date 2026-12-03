# Nexus Wallet 安全基线（2026-11-30）

> 目标：把“助记词/私钥明文落盘 + UI 全局对象可读”的现状，收敛到“静态加密 + 明密分离 + 生物识别解锁 + 最小暴露面”。
> 现实：**没有绝对安全的软件钱包**。本文件定义的是可验证的基线、攻击面边界和剩余风险，不是“完美”承诺。
> 关联：`docs/REFACTOR_PLAN.md`、`docs/EXECUTION_PLAN.md`、`docs/DECISIONS.md`。

## 1. 威胁模型

### 1.1 要防的

- 设备丢失/被他人拿到，但设备有锁屏：不能直接读 `localStorage` / 备份拿到助记词。
- 应用被卸载重装、iCloud/iTunes 备份、文件系统提取：密文可以被拿走，但没有系统密钥解不开。
- 其他 App 通过沙箱边界读取钱包数据：不能直接读 Keychain/Keystore 保护的密钥。
- 普通页面脚本/XSS 试图直接读 `window.NearCAState`：public 状态里没有 secret。
- 后台切换/截图/输入法：敏感页面不长期停留在内存/屏幕/剪贴板。

### 1.2 不防的（明确写出，避免误解）

- 已越狱/root、已植入木马、已附加调试器的设备：攻击者可以读进程内存、hook 解密/签名函数。
- 解锁后的 XSS：同源 JS 可以调用钱包自己的签名/解密接口；即使拿不到助记词，也可能诱导签名。
- 恶意输入法/无障碍服务/屏幕录制：能看输入、屏幕、剪贴板；不能直接读其他 App 内存。
- 供应链攻击（依赖/构建产物被替换）、用户自己导出助记词后被钓鱼。
- 硬件层面的侧信道/物理拆解。

**结论**：加密解决“静态数据被读”，不解决“设备已经被控制”。后者需要硬件钱包、MPC 远程签名或多签，属于产品定位问题。

## 2. 密钥层级

```
随机主密钥 (32B, 不可导出)
   └─ AES-256-GCM 加密 Wallet Secret Payload（助记词 + 各链私钥）
          └─ 密文 + IV + AAD 存 localStorage / 原生安全存储

主密钥托管：
   iOS     → Keychain item（ThisDeviceOnly）+ SecAccessControl（biometryAny / userPresence）
   Android → Android Keystore AES key（TEE/StrongBox）+ BiometricPrompt CryptoObject
   Web     → 降级：IndexedDB 存不可导出 CryptoKey（不是硬件保护，仅避免明文）
```

- **生物识别不是加密算法**：它是“授权使用系统密钥”的门禁；App 不接触指纹/人脸模板。
- **不引入 App PIN / 应用内密码**（AGENTS §9）：解锁统一走系统生物识别或系统锁屏密码。
- **不用 iCloud Keychain 同步主密钥**：换机靠助记词恢复；同步会把自托管变成云账号托管。
- 更高一档（后续可选）：iOS Secure Enclave P-256 / Android StrongBox 生成不可导出密钥，用 ECIES 包裹主密钥；v1 先用 Keychain/Keystore 访问控制。

## 3. 平台行为与降级策略

| 设备状态 | 主密钥托管 | 解锁体验 | 安全等级 |
| --- | --- | --- | --- |
| 有锁屏 + 有生物识别 | Keychain/Keystore + 生物识别访问控制 | 自动弹 Face ID / 指纹；系统密码兜底 | 最高 |
| 有锁屏 + 无生物识别 | 同上，允许 `DEVICE_CREDENTIAL` / `.userPresence` | 弹系统锁屏密码 | 高 |
| 完全无锁屏 | 设备绑定、无用户验证的 Keychain/Keystore key | 直接读取；设置页提示“建议开启系统锁屏” | 中/低（仍优于明文） |
| Web/PWA | IndexedDB CryptoKey；支持时用 WebAuthn PRF | 平台验证器可用则弹；否则降级 | 低（仅开发/演示） |

- **iOS 生物识别变更**：默认 `biometryAny`，新增指纹/重录 Face ID 不会让旧钱包直接失效；要更严再选 `biometryCurrentSet`（会失效，需助记词恢复）。
- **侧载/重签名**：iOS SideStore/AltStore 重签、Android 换签名/卸载，可能让旧 Keychain/Keystore 读不出来。发布前必须做“覆盖安装、重签名、升级、卸载重装”测试。
- **无锁屏设备**：按 AGENTS §9 不强制挡人；但必须明确提示“这部分设备上无法做到生物识别加密”。

## 4. 明密分离

### 4.1 数据形状

- `WalletPublic`：id、名称、地址、公钥、余额、设置、`webauthnCredentialId`、`biometricEnabled` 等。
- `WalletSecret`：`mnemonic`、`prlMnemonic`、`btcMnemonic`、`legacyEvmMnemonic`、`legacySolMnemonic`、`nearPrivateKey`、`nearPrivateSeedHex`、`evmPrivateKey`、`solPrivateSeedHex`、`privateKeyHex`、`tweakedPrivateKeyHex`、`btcPrivateKeyHex`、`btcTweakedPrivateKeyHex`。
- `Vault`：只存 `WalletSecret` 的加密信封；`NearCAState` 只存 `WalletPublic`。
- 新增字段若名字像 secret（`*Mnemonic`、`*PrivateKey*`、`*SeedHex`、`*Secret*`）默认归入 secret，避免忘记登记。

### 4.2 访问规则

- UI 永远不 import vault，也不拿 secret；`getActiveWallet()` 只能返回 public。
- 签名时由 Chains/Domain 通过 vault port 请求“用 walletId 签这笔交易”；secret 不进入 UI 状态。
- 助记词只在“备份/导出”时按需解密；显示完立即丢弃，不常驻内存。
- 强一档：原生签名（NativeVault 在原生层解密并签名，JS 只拿签名）；XSS 仍可能调用签名接口，所以高风险交易必须二次生物识别 + 明确展示交易内容。

## 5. 迁移（现有明文 → Vault）

1. 读取 `near_ca_wallets_v1`（及 `pearl_user_wallets_v4`）。
2. `planLegacyWalletMigration()` 拆成 `publicState` + `secretPayload`（纯函数，不写存储）。
3. 初始化 Vault：生成主密钥、加密 secret、写入 `near_ca_vault_v1` / `near_ca_vault_meta_v1`。
4. 写入 `near_ca_wallet_public_v1`，校验解密回读成功、wallet 数量/ID 一致。
5. 只有全部校验通过，才删除旧明文 key；失败保留旧数据并报错，绝不先删。
6. 迁移幂等：中断后重跑不会重复初始化；多标签页用 storage 事件/锁避免竞争。
7. 迁移完成后，启动页只读 `near_ca_vault_meta_v1` / public 状态，不再解析明文钱包 JSON。

## 6. XSS / 输入 / 屏幕 / 自动锁定

- **XSS**：Preact 默认转义；旧 `ui-controller` 59 处 `innerHTML`/`insertAdjacentHTML` 要逐个审计（token 名称、WalletConnect metadata、DApp 名称、联系人是外部数据）。发布前加 CSP，去掉内联脚本/内联事件；DApp 继续放在独立原生 WebView。
- **输入**：助记词输入禁用自动填充/联想/拼写检查；优先用系统安全输入；不把助记词放进普通 `<textarea>` 长期停留。
- **屏幕**：Android 敏感页 `FLAG_SECURE`；App 切换器隐藏/模糊敏感页；截图/录屏提示。
- **剪贴板**：默认不允许复制助记词；用户主动复制时提示风险并尽量短时清除。
- **自动锁定**：退后台 N 秒（建议 30s，可配置）清空内存中的 secret/主密钥；回前台自动弹生物识别；高价值签名二次验证。
- **发布版**：关闭 WebView 调试、清日志、崩溃上报脱敏、禁用 `console.log` 输出 secret。

## 7. NativeVault 接口（待实现）

原生插件 `NativeVault`（Capacitor）建议暴露：

- `getStatus()` → `{ available, hasVault, biometryType, supportsPasscode }`
- `setup()` → 生成/保存主密钥（若已有则失败）
- `unlock({ reason })` → 生物识别/系统密码；成功后返回会话状态（或 sessionId）
- `lock()` → 清空原生内存中的主密钥会话
- `encrypt({ plaintext })` / `decrypt({ ciphertext })` → 仅在 unlocked 会话内可用
- `destroy()` → 删除密钥（需二次确认）
- 可选：`sign({ chain, payload, walletId })` → 原生签名，secret 不进 JS

Android 要点：Keystore AES key + `setUserAuthenticationRequired(true)` + `BiometricPrompt.CryptoObject`；API 30+ 用 `setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG | AUTH_DEVICE_CREDENTIAL)`；`setInvalidatedByBiometricEnrollment(false)`（默认，避免锁死）。
iOS 要点：Keychain `kSecClassGenericPassword` + `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` + `SecAccessControl`（`.biometryAny` / `.userPresence`）；读取时设置 `kSecUseOperationPrompt` 自动弹窗。

## 8. 测试矩阵

- **Vault 加密**：round-trip、错误密钥、篡改、AAD 不匹配、损坏信封、undefined payload。
- **Vault 生命周期**：initialize/lock/unlock/read/write/destroy、重复初始化、锁定时写入、错误密钥、元数据。
- **迁移**：明文 JSON → public/secret、secret 不漏、回读校验、失败回滚、幂等、多钱包、WC 会话密钥。
- **明密分离**：public 深度扫描无 secret 字段；助记词模式/私钥字段测试。
- **原生**：真实设备覆盖安装/重签名/升级/卸载重装；生物识别取消/失败/系统密码兜底/无锁屏/新增指纹。
- **端到端**：现有 20 个 375px E2E（新增“web 降级 vault 迁移 → 旧明文删除 → 重载自动解锁 → public 无 mnemonic”场景），以及“锁定后不能签名/不能读 secret”“解锁后才能签名”。
- **测试有效性**：关键模块 mutation 抽检（故意改坏金额/余额/签名逻辑，测试必须红）；夜间只读真实 RPC 冒烟。

## 9. 当前状态（2026-11-30）

已落地（本轮）：
- `src/infra/vault/envelope.mjs`：AES-256-GCM 信封、AAD、密钥导入/生成、错误码。
- `src/infra/vault/key-provider.mjs`：内存/IndexedDB 密钥提供者、Web cipher 接口。
- `src/infra/vault/vault-store.mjs`：初始化/解锁/锁定/读/写/销毁、元数据、损坏检测。
- `src/infra/vault/legacy-migration.mjs`：旧明文 → public/secret 的迁移编排（plan/migrate/verify/confirm/rollback）。
- `src/domain/wallet/wallet-record.mjs`：public/secret 拆分、深度泄漏检查、迁移计划（纯函数）。
- `src/domain/wallet/secret-scan.mjs`：`findSecretLeaks`（键名归一化深扫 + 字符串值残留助记词（任意位置/大小写变体/`Recovery phrase:` 前缀）/ `0x`+64 hex / `JSON.stringify` 字符串标量与多层编码内容，仅返回路径；扫描预算耗尽抛 `WALLET_SECRET_SCAN_INCOMPLETE` 而不是返回空泄漏）/ `scrubSecretLeaks`（按路径清空字符串叶子）/ `assertNoSecretFieldLeaks`（字段型秘密 fail-closed，抛带 `code`+`leakPaths` 的错误）；`splitWalletState` 用它把 `EVM_PRIVATE_KEY` 等变体归入 secret 并拦截 public 状态里的键名/字符串残留；浏览器 legacy 读取路径对字段型秘密直接拒绝装配（旧明文保留给 vault 迁移重试），读取/装配失败时清空内存 wallet，Domain 检查器桥接缺失时同样拒绝装配（`WALLET_SECRET_SCAN_UNAVAILABLE`），只有字符串残留会清空后继续；vault 保存路径在 guard 不可用或拆分失败时返回失败且不写任何明文键（`vaultInitialized=true` 但 vault runtime 缺失同样 fail-closed）。
- `src/infra/vault/native-cipher.mjs`：NativeVault 的 JS 适配器（setup/unlock/encrypt/decrypt/lock/destroy 接口）。
- `src/infra/vault/vault-runtime.mjs`：组合 native/web cipher、vault store 与迁移编排，给旧 App 一个 `migrateFromLegacy/unlock/lock/writeSecretPayload` 入口。
- `src/parts/state/020-i18n-render.part.js`、`src/parts/ui-controller/010-security.part.js`、`src/parts/ui-controller/240-lifecycle.part.js`：A4 启动接入（有 NativeVault 或 `near_ca_vault_dev=1` 时迁移并读取 public，锁定/解锁走 vault）。
- `test/unit/vault.spec.mjs`、`test/unit/wallet-record.spec.mjs`、`test/unit/native-cipher.spec.mjs`、`test/unit/legacy-migration.spec.mjs`、`test/unit/vault-runtime.spec.mjs`：31 个 vault 安全测试（全量 Vitest 24 文件 / 213 全绿）。
- `scripts/legacy-inventory.js` + `docs/LEGACY_INVENTORY.md`：86 个分片、49,981 行、1,542 个顶层定义的静态盘点。
- `scripts/check-legacy-freeze.js` + `scripts/check-ui-globals.js`：已接入 `npm run check`，`src/parts` 只减不增、UI 对 `window.NearCA*` 的引用只减不增。

**A4 已接（2026-11-30，native/dev 路径）**：
- 检测到 `NativeVault` 插件或显式 `localStorage['near_ca_vault_dev']='1'` 时，启动先迁移旧明文到 vault，再 `initState()`；`NearCAState` 只保留 public，secret 仅解锁后合并。
- 迁移确认成功才删旧明文；失败回滚并保留旧数据；浏览器无插件仍走 legacy，现有安装行为不变。
- `010-security` 锁定/解锁已接 `vault.lock()/unlock()`；`020` 的 `saveWallets` 在 vault 解锁时写 public + secret 两份。
- E2E 19 覆盖 web 降级迁移、重载自动解锁、public 无 mnemonic、旧明文删除。

**A4b 新用户 onboarding 建 vault（2026-11-30，native/dev 路径）**：
- `vault-runtime.initializeFromState()`：以当前内存状态为源 → `splitWalletState` → 加密 secret 进 vault → `verifyRoundTrip()` 真解密校验 → 只写 public → 删 `near_ca_wallets_v1` / `pearl_user_wallets_v4`。
- `030-onboarding` 在「创建钱包」「导入助记词」后、`saveWallets()` 前调用 `ensureWalletVaultAsync(st)`；native 走 `setup() + encrypt`，dev 走 IndexedDB web cipher；浏览器无插件时该函数直接返回，仍写旧明文（**明确不加密**）。
- 重复调用会更新已解锁 vault；vault 锁定时拒绝写入（抛 `VAULT_LOCKED`），不会静默丢 secret。
- E2E 20 覆盖：干净设备 + dev 开关导入助记词 → 生成 vault、localStorage 任何键都不含助记词、无 `near_ca_wallets_v1`、重载只读 public 后解锁合并 secret。

**尚未落地（重要）**：
- NativeVault 原生插件已写并通过 GitHub Actions 编译（Android run 46368046108 / iOS run 46368710173）；**尚未真机验证**生物识别/Keychain/覆盖安装/重签名/升级。
- 浏览器/无插件（生产 PWA）仍使用旧 `near_ca_wallets_v1` 明文存储；只有 native 与 `near_ca_vault_dev=1` 两个入口走 vault。
- 高价值签名二次生物识别、CSP/XSS 加固、发布版调试关闭、原生签名（私钥不进 JS）尚未接入。
- 启动页目前只根据 vault 键存在与否隐藏内容，尚未完整实现 public/meta 启动页。

## 10. 剩余风险（必须知道）

- 解锁后内存中的 secret 仍可能被越狱/调试器/XSS 读取；原生签名只能减少、不能消除。
- Web/PWA 没有系统 Keychain/Keystore，安全性低于原生；不应作为安全基准。
- 侧载重签名/换机/卸载可能导致 vault key 丢失，用户必须用助记词恢复；这是自托管钱包的正常代价。
- 没有任何方案能防“用户自己把助记词交给骗子”。
