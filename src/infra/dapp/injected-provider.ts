// Infra 层 · DApp 注入脚本组装入口。
// 四个片段按顺序拼接成单个 IIFE（片段间共享同一函数作用域，与迁移前完全一致）；
// 仅 CFG 一行由本模块插值，确保地址只在同源页面注入（页面自报 origin 一律不采信）。
import INJECTED_PRELUDE from './injected-script-prelude.ts';
import INJECTED_EVM from './injected-script-evm.ts';
import INJECTED_SOLANA from './injected-script-solana.ts';
import INJECTED_NEAR from './injected-script-near.ts';

export const DEFAULT_WALLET_ICON = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#06080f"/><circle cx="32" cy="32" r="20" fill="#00ec97" fill-opacity="0.18" stroke="#00ec97" stroke-width="3"/><path d="M22 40V24l20 16V24" fill="none" stroke="#00ec97" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
);

/** 注入脚本的组装参数（全部按 unknown 接受：旧调用方传字符串/undefined 都有，只做 truthiness + String 归一）。 */
export interface InjectedProviderScriptOptions {
  authorizedOrigin?: unknown;
  evmAddress?: unknown;
  chainIdHex?: unknown;
  solanaPublicKey?: unknown;
  nearAccountId?: unknown;
  nearPublicKey?: unknown;
  walletName?: unknown;
  walletUuid?: unknown;
  walletIcon?: unknown;
}

export function buildInjectedProviderScript(opts: InjectedProviderScriptOptions = {}): string {
  const cfg = {
    authorizedOrigin: opts.authorizedOrigin ? String(opts.authorizedOrigin) : '',
    evmAddress: opts.evmAddress ? String(opts.evmAddress) : '',
    chainIdHex: opts.chainIdHex ? String(opts.chainIdHex) : '0x1',
    solanaPublicKey: opts.solanaPublicKey ? String(opts.solanaPublicKey) : '',
    nearAccountId: opts.nearAccountId ? String(opts.nearAccountId) : '',
    nearPublicKey: opts.nearPublicKey ? String(opts.nearPublicKey) : '',
    walletName: opts.walletName ? String(opts.walletName) : 'Nexus Wallet',
    walletUuid: opts.walletUuid ? String(opts.walletUuid) : 'b93f8d6a-4f3b-4c72-9e7d-2f083d19a624',
    walletIcon: opts.walletIcon ? String(opts.walletIcon) : DEFAULT_WALLET_ICON
  };

  const serializedCfg = JSON.stringify(cfg);

  return `(function () {
${INJECTED_PRELUDE}

  var CFG = ${serializedCfg};
${INJECTED_EVM}
${INJECTED_SOLANA}
${INJECTED_NEAR}
})();`;
}
