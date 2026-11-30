# Legacy Inventory（静态盘点）

> 生成时间：2026-11-30T07:18:03.927Z
> 命令：`node scripts/legacy-inventory.js`
> 说明：正则 + 标识符计数的静态近似，用于排期/风险评估；不是 AST 级证明。

## 总量

| 指标 | 数值 |
| --- | ---: |
| 分片文件 | 86 |
| 总行数 | 50,188 |
| 顶层定义 | 1542 |
| DOM id 引用 | 438 |
| storage key 常量 | 23 |
| innerHTML / insertAdjacentHTML | 59 |
| fetch 调用 | 1 |
| new WebSocket | 1 |

## 按分片组

| 组 | 文件 | 行数 | 定义 | DOM id | storage key | innerHTML | fetch | WebSocket |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ui-controller | 43 | 27,024 | 803 | 436 | 6 | 59 | 1 | 1 |
| chain-contracts | 18 | 10,852 | 303 | 1 | 1 | 0 | 0 | 0 |
| near-intents | 11 | 5,352 | 138 | 0 | 0 | 0 | 0 | 0 |
| state | 3 | 2,398 | 87 | 0 | 15 | 0 | 0 | 0 |
| crypto-engine | 5 | 2,345 | 148 | 0 | 0 | 0 | 0 | 0 |
| token-registry | 6 | 2,217 | 63 | 1 | 1 | 0 | 0 | 0 |

## 被引用最多的共享符号（迁移切片的耦合点）

| 符号 | 定义文件数 | 引用文件数 | 引用次数 | 定义位置（前 4） |
| --- | ---: | ---: | ---: | --- |
| `getState` | 1 | 38 | 355 | `src/parts/ui-controller/000-core.part.js` |
| `fromBaseUnits` | 2 | 37 | 160 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/near-intents/000-core-utils.part.js` |
| `getActiveWallet` | 1 | 33 | 149 | `src/parts/state/020-i18n-render.part.js` |
| `showToast` | 1 | 29 | 248 | `src/parts/ui-controller/000-core.part.js` |
| `toUserFriendlyError` | 2 | 27 | 81 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/ui-controller/000-core.part.js` |
| `msg` | 1 | 26 | 202 | `src/parts/crypto-engine/000-core-hash-bip39.part.js` |
| `api` | 1 | 24 | 122 | `src/parts/chain-contracts/140-exports.part.js` |
| `getContracts` | 1 | 23 | 78 | `src/parts/ui-controller/000-core.part.js` |
| `formatBal` | 1 | 22 | 114 | `src/parts/ui-controller/000-core.part.js` |
| `shortenAddr` | 1 | 22 | 106 | `src/parts/ui-controller/000-core.part.js` |
| `escapeHtml` | 2 | 21 | 208 | `src/parts/token-registry/000-core-icon-data.part.js`<br>`src/parts/ui-controller/000-core.part.js` |
| `ensureWalletSigningKeysAsync` | 1 | 20 | 62 | `src/parts/chain-contracts/030-rpc-balances.part.js` |
| `toBaseUnits` | 2 | 19 | 56 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/near-intents/000-core-utils.part.js` |
| `openSheet` | 1 | 18 | 39 | `src/parts/ui-controller/020-navigation.part.js` |
| `refreshAllBalancesAsync` | 1 | 16 | 47 | `src/parts/ui-controller/040-balance-sync.part.js` |
| `validateSufficientChainBalance` | 1 | 16 | 42 | `src/parts/chain-contracts/030-rpc-balances.part.js` |
| `fetchJsonWithTimeout` | 3 | 15 | 54 | `src/parts/chain-contracts/030-rpc-balances.part.js`<br>`src/parts/near-intents/000-core-utils.part.js`<br>`src/parts/ui-controller/061-token-detail-ui.part.js` |
| `getTokens` | 1 | 15 | 26 | `src/parts/ui-controller/000-core.part.js` |
| `verifySecurityAuthAsync` | 1 | 14 | 33 | `src/parts/ui-controller/010-security.part.js` |
| `resolveWalletEvmSender` | 1 | 14 | 32 | `src/parts/chain-contracts/000-config-evm-chains.part.js` |
| `closeAllSheets` | 1 | 13 | 29 | `src/parts/ui-controller/020-navigation.part.js` |
| `getIntents` | 1 | 13 | 21 | `src/parts/ui-controller/000-core.part.js` |
| `state` | 1 | 12 | 205 | `src/parts/state/010-i18n-dict.part.js` |
| `EVM_CHAINS` | 1 | 12 | 32 | `src/parts/chain-contracts/000-config-evm-chains.part.js` |
| `ensureEthersLoaded` | 1 | 12 | 32 | `src/parts/ui-controller/000-core.part.js` |
| `resolveWalletChainBalance` | 1 | 11 | 35 | `src/parts/chain-contracts/030-rpc-balances.part.js` |
| `closeTxFlowModal` | 1 | 10 | 46 | `src/parts/ui-controller/115-tx-flow-ui.part.js` |
| `quoteEvmDexSwap` | 1 | 10 | 20 | `src/parts/chain-contracts/071-evm-transfers.part.js` |
| `UNIFIED_CORE_TOKENS` | 1 | 10 | 20 | `src/parts/token-registry/030-core-tokens.part.js` |
| `quoteSolanaJupiterSwap` | 1 | 10 | 19 | `src/parts/chain-contracts/040-solana.part.js` |
| `concatUint8Arrays` | 2 | 9 | 67 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/crypto-engine/000-core-hash-bip39.part.js` |
| `base58Decode` | 2 | 9 | 54 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/crypto-engine/010-address-encoding.part.js` |
| `recordWalletActivity` | 1 | 9 | 48 | `src/parts/ui-controller/060-token-detail-core.part.js` |
| `openTxPreviewModalAsync` | 1 | 9 | 33 | `src/parts/ui-controller/115-tx-flow-ui.part.js` |
| `createTxStepperController` | 1 | 9 | 33 | `src/parts/ui-controller/115-tx-flow-ui.part.js` |
| `resetFormFields` | 1 | 9 | 28 | `src/parts/ui-controller/000-core.part.js` |
| `quoteIntentSwapOrWithdraw` | 1 | 9 | 27 | `src/parts/near-intents/040-oneclick.part.js` |
| `DEFAULT_GAS_BUFFERS` | 1 | 9 | 22 | `src/parts/chain-contracts/000-config-evm-chains.part.js` |
| `showConfirmDialogAsync` | 1 | 9 | 15 | `src/parts/ui-controller/000-core.part.js` |
| `quoteNearRefFinanceSwap` | 1 | 9 | 12 | `src/parts/chain-contracts/120-near-ref-dex.part.js` |

## 被多个文件引用的 DOM id

| DOM id | 文件数 | 文件（前 4） |
| --- | ---: | --- |
| `send-recipient-input` | 5 | `src/parts/ui-controller/080-send.part.js`<br>`src/parts/ui-controller/082-send-execute.part.js`<br>`src/parts/ui-controller/220-contacts.part.js`<br>`src/parts/ui-controller/231-qr-scanner.part.js` |
| `swap-recipient-input` | 4 | `src/parts/ui-controller/030-onboarding.part.js`<br>`src/parts/ui-controller/100-swap-state.part.js`<br>`src/parts/ui-controller/110-swap-quote.part.js`<br>`src/parts/ui-controller/220-contacts.part.js` |
| `btn-confirm-send` | 3 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/080-send.part.js`<br>`src/parts/ui-controller/081-send-receipt.part.js` |
| `limit-amount-in` | 3 | `src/parts/ui-controller/030-onboarding.part.js`<br>`src/parts/ui-controller/150-limit-orders-core.part.js`<br>`src/parts/ui-controller/151-limit-orders-ui.part.js` |
| `limit-target-rate` | 3 | `src/parts/ui-controller/030-onboarding.part.js`<br>`src/parts/ui-controller/150-limit-orders-core.part.js`<br>`src/parts/ui-controller/151-limit-orders-ui.part.js` |
| `mining-address-input` | 3 | `src/parts/ui-controller/030-onboarding.part.js`<br>`src/parts/ui-controller/180-near-keys.part.js`<br>`src/parts/ui-controller/190-mining.part.js` |
| `perp-chart-svg` | 3 | `src/parts/ui-controller/161-perps-chart.part.js`<br>`src/parts/ui-controller/162-perps-orderbook.part.js`<br>`src/parts/ui-controller/163-perps-trade.part.js` |
| `send-route-preview` | 3 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/080-send.part.js`<br>`src/parts/ui-controller/082-send-execute.part.js` |
| `swap-amount-in` | 3 | `src/parts/ui-controller/030-onboarding.part.js`<br>`src/parts/ui-controller/101-swap-catalog.part.js`<br>`src/parts/ui-controller/110-swap-quote.part.js` |
| `swap-amount-out` | 3 | `src/parts/ui-controller/100-swap-state.part.js`<br>`src/parts/ui-controller/101-swap-catalog.part.js`<br>`src/parts/ui-controller/110-swap-quote.part.js` |
| `swap-usd-out` | 3 | `src/parts/ui-controller/100-swap-state.part.js`<br>`src/parts/ui-controller/101-swap-catalog.part.js`<br>`src/parts/ui-controller/110-swap-quote.part.js` |
| `backup-keys-content` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/030-onboarding.part.js` |
| `btn-execute-stake` | 2 | `src/parts/ui-controller/169-earn-helpers.part.js`<br>`src/parts/ui-controller/170-earn.part.js` |
| `btn-limit-wrap` | 2 | `src/parts/ui-controller/150-limit-orders-core.part.js`<br>`src/parts/ui-controller/151-limit-orders-ui.part.js` |
| `btn-wc-request-approve` | 2 | `src/parts/ui-controller/229-walletconnect-core.part.js`<br>`src/parts/ui-controller/230-walletconnect.part.js` |
| `btn-wc-request-reject` | 2 | `src/parts/ui-controller/229-walletconnect-core.part.js`<br>`src/parts/ui-controller/230-walletconnect.part.js` |
| `earn-amount-in` | 2 | `src/parts/ui-controller/169-earn-helpers.part.js`<br>`src/parts/ui-controller/170-earn.part.js` |
| `earn-est-out` | 2 | `src/parts/ui-controller/169-earn-helpers.part.js`<br>`src/parts/ui-controller/170-earn.part.js` |
| `earn-tx-receipt` | 2 | `src/parts/ui-controller/169-earn-helpers.part.js`<br>`src/parts/ui-controller/170-earn.part.js` |
| `hub-wc-count-badge` | 2 | `src/parts/ui-controller/070-home.part.js`<br>`src/parts/ui-controller/180-near-keys.part.js` |
| `jg` | 2 | `src/parts/chain-contracts/010-staking-pools-data.part.js`<br>`src/parts/token-registry/000-core-icon-data.part.js` |
| `perp-margin-input` | 2 | `src/parts/ui-controller/160-perps-core.part.js`<br>`src/parts/ui-controller/162-perps-orderbook.part.js` |
| `perp-mark-px` | 2 | `src/parts/ui-controller/162-perps-orderbook.part.js`<br>`src/parts/ui-controller/163-perps-trade.part.js` |
| `perp-market-search` | 2 | `src/parts/ui-controller/162-perps-orderbook.part.js`<br>`src/parts/ui-controller/163-perps-trade.part.js` |
| `perp-market-search-clear` | 2 | `src/parts/ui-controller/162-perps-orderbook.part.js`<br>`src/parts/ui-controller/163-perps-trade.part.js` |
| `perp-ob-mid-badge` | 2 | `src/parts/ui-controller/162-perps-orderbook.part.js`<br>`src/parts/ui-controller/163-perps-trade.part.js` |
| `perp-tpsl-sheet-pair` | 2 | `src/parts/ui-controller/163-perps-trade.part.js`<br>`src/parts/ui-controller/240-lifecycle.part.js` |
| `send-amount-input` | 2 | `src/parts/ui-controller/080-send.part.js`<br>`src/parts/ui-controller/082-send-execute.part.js` |
| `send-detected-net` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/080-send.part.js` |
| `send-evm-chain-row` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/080-send.part.js` |
| `send-gas-fix-banner` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/080-send.part.js` |
| `send-tx-receipt` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/081-send-receipt.part.js` |
| `sheet-backdrop` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/235-dapp-browser.part.js` |
| `sheet-dapp-approve` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/235-dapp-browser.part.js` |
| `sheet-token-detail` | 2 | `src/parts/ui-controller/040-balance-sync.part.js`<br>`src/parts/ui-controller/169-earn-helpers.part.js` |
| `sheet-tx-flow` | 2 | `src/parts/ui-controller/080-send.part.js`<br>`src/parts/ui-controller/115-tx-flow-ui.part.js` |
| `sheet-walletconnect` | 2 | `src/parts/ui-controller/229-walletconnect-core.part.js`<br>`src/parts/ui-controller/240-lifecycle.part.js` |
| `swap-from-balance` | 2 | `src/parts/ui-controller/040-balance-sync.part.js`<br>`src/parts/ui-controller/110-swap-quote.part.js` |
| `swap-to-balance` | 2 | `src/parts/ui-controller/040-balance-sync.part.js`<br>`src/parts/ui-controller/110-swap-quote.part.js` |
| `swap-usd-in` | 2 | `src/parts/ui-controller/100-swap-state.part.js`<br>`src/parts/ui-controller/110-swap-quote.part.js` |

## storage key 常量

| Key | 文件数 | 文件（前 4） |
| --- | ---: | --- |
| `near_ca_active_swap_order_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_contacts_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_dapp_connections_v1` | 1 | `src/parts/ui-controller/235-dapp-browser.part.js` |
| `near_ca_dapp_disconnected_v1` | 1 | `src/parts/ui-controller/235-dapp-browser.part.js` |
| `near_ca_dynamic_icons_v1` | 1 | `src/parts/token-registry/010-icon-map-resolvers.part.js` |
| `near_ca_fav_tokens_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_lang_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_live_tokens_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_llama_pools_v1` | 1 | `src/parts/chain-contracts/100-staking-metrics.part.js` |
| `near_ca_perp_candles_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_perp_favorites_v1` | 1 | `src/parts/ui-controller/160-perps-core.part.js` |
| `near_ca_perp_intervals_v1` | 1 | `src/parts/ui-controller/160-perps-core.part.js` |
| `near_ca_perp_snapshot_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_staking_metrics_v3` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_swap_pair_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_swap_picker_chain` | 1 | `src/parts/ui-controller/140-token-picker.part.js` |
| `near_ca_vault_v1` | 1 | `src/parts/state/020-i18n-render.part.js` |
| `near_ca_wallet_public_v1` | 1 | `src/parts/state/020-i18n-render.part.js` |
| `near_ca_wallets_v1` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_wc_project_id` | 1 | `src/parts/state/000-store.part.js` |
| `near_ca_wc_session_wallets_v1` | 1 | `src/parts/ui-controller/229-walletconnect-core.part.js` |
| `pearl_contacts_v1` | 1 | `src/parts/state/000-store.part.js` |
| `pearl_user_wallets_v4` | 1 | `src/parts/state/000-store.part.js` |

## 全局对象使用（window.* / globalThis.*）

| 名称 | 文件数 | 文件（前 4） |
| --- | ---: | --- |
| `NearCAFramework` | 32 | `src/parts/state/000-store.part.js`<br>`src/parts/state/020-i18n-render.part.js`<br>`src/parts/ui-controller/000-core.part.js`<br>`src/parts/ui-controller/020-navigation.part.js` |
| `fetch` | 9 | `src/parts/chain-contracts/000-config-evm-chains.part.js`<br>`src/parts/chain-contracts/030-rpc-balances.part.js`<br>`src/parts/chain-contracts/060-bitcoin.part.js`<br>`src/parts/chain-contracts/071-evm-transfers.part.js` |
| `Capacitor` | 8 | `src/parts/chain-contracts/000-config-evm-chains.part.js`<br>`src/parts/chain-contracts/050-pearl.part.js`<br>`src/parts/chain-contracts/060-bitcoin.part.js`<br>`src/parts/near-intents/045-nearcom-confidential.part.js` |
| `NearCA` | 7 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/chain-contracts/140-exports.part.js`<br>`src/parts/near-intents/000-core-utils.part.js`<br>`src/parts/near-intents/090-intents-exports.part.js` |
| `NearCACrypto` | 7 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/crypto-engine/000-core-hash-bip39.part.js`<br>`src/parts/crypto-engine/040-intents-mpc-vault.part.js`<br>`src/parts/near-intents/000-core-utils.part.js` |
| `NearCATokens` | 7 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/chain-contracts/135-near-storage-misc.part.js`<br>`src/parts/near-intents/000-core-utils.part.js`<br>`src/parts/state/020-i18n-render.part.js` |
| `state` | 7 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/chain-contracts/100-staking-metrics.part.js`<br>`src/parts/crypto-engine/000-core-hash-bip39.part.js`<br>`src/parts/near-intents/000-core-utils.part.js` |
| `NearCAState` | 6 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/chain-contracts/100-staking-metrics.part.js`<br>`src/parts/near-intents/000-core-utils.part.js`<br>`src/parts/state/000-store.part.js` |
| `addEventListener` | 5 | `src/parts/state/020-i18n-render.part.js`<br>`src/parts/ui-controller/010-security.part.js`<br>`src/parts/ui-controller/030-onboarding.part.js`<br>`src/parts/ui-controller/161-perps-chart.part.js` |
| `NearCAContracts` | 5 | `src/parts/chain-contracts/140-exports.part.js`<br>`src/parts/near-intents/000-core-utils.part.js`<br>`src/parts/near-intents/050-near-pair-swap.part.js`<br>`src/parts/state/020-i18n-render.part.js` |
| `crypto` | 4 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/crypto-engine/000-core-hash-bip39.part.js`<br>`src/parts/near-intents/045-nearcom-confidential.part.js`<br>`src/parts/ui-controller/010-security.part.js` |
| `location` | 4 | `src/parts/chain-contracts/050-pearl.part.js`<br>`src/parts/near-intents/045-nearcom-confidential.part.js`<br>`src/parts/ui-controller/190-mining.part.js`<br>`src/parts/ui-controller/240-lifecycle.part.js` |
| `__clearPbkdf2Cache` | 3 | `src/parts/crypto-engine/000-core-hash-bip39.part.js`<br>`src/parts/ui-controller/010-security.part.js`<br>`src/parts/ui-controller/030-onboarding.part.js` |
| `ethers` | 3 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/ui-controller/000-core.part.js`<br>`src/parts/ui-controller/229-walletconnect-core.part.js` |
| `jsQR` | 3 | `src/parts/ui-controller/000-core.part.js`<br>`src/parts/ui-controller/230-walletconnect.part.js`<br>`src/parts/ui-controller/231-qr-scanner.part.js` |
| `NearCAInfra` | 3 | `src/parts/chain-contracts/020-utils-crypto.part.js`<br>`src/parts/near-intents/000-core-utils.part.js`<br>`src/parts/ui-controller/000-core.part.js` |
| `NearCAIntents` | 3 | `src/parts/near-intents/090-intents-exports.part.js`<br>`src/parts/state/020-i18n-render.part.js`<br>`src/parts/ui-controller/000-core.part.js` |
| `NearCAUI` | 3 | `src/parts/ui-controller/000-core.part.js`<br>`src/parts/ui-controller/030-onboarding.part.js`<br>`src/parts/ui-controller/240-lifecycle.part.js` |
| `scrollY` | 3 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/040-balance-sync.part.js`<br>`src/parts/ui-controller/162-perps-orderbook.part.js` |
| `pageYOffset` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/162-perps-orderbook.part.js` |
| `PearlWalletConnect` | 2 | `src/parts/ui-controller/000-core.part.js`<br>`src/parts/ui-controller/230-walletconnect.part.js` |
| `scrollTo` | 2 | `src/parts/ui-controller/020-navigation.part.js`<br>`src/parts/ui-controller/162-perps-orderbook.part.js` |
| `BarcodeDetector` | 1 | `src/parts/ui-controller/231-qr-scanner.part.js` |
| `BIP39_WORDLIST` | 1 | `src/parts/crypto-engine/000-core-hash-bip39.part.js` |
| `confirm` | 1 | `src/parts/ui-controller/000-core.part.js` |
| `devicePixelRatio` | 1 | `src/parts/ui-controller/161b-perps-chart-canvas.part.js` |
| `innerHeight` | 1 | `src/parts/ui-controller/020-navigation.part.js` |
| `navigator` | 1 | `src/parts/ui-controller/010-security.part.js` |
| `NearCADAppBrowser` | 1 | `src/parts/ui-controller/000-core.part.js` |
| `NearCAHyperliquid` | 1 | `src/parts/ui-controller/000-core.part.js` |

## 完整数据

逐文件明细见 `docs/legacy-inventory.json`。

