import { QTC_NEAR_ASSET_ID, QTC_ORIGIN_ASSET_ID } from '../../shared/assets.ts';
// Domain 层 · 收款弹窗编排（视图模型 + QTC 存款地址 + 选网/复制事件）
// 依赖规则：只依赖同层 receive-addresses.ts 的纯函数；宿主能力（state/intents/toast/剪贴板/
// 画布/弹窗）全部由 UI 组合根注入，Domain 不接触 DOM、不读全局 UI 桥。
//
// 失败一律返回 `--`/空态：QTC 地址未拿到时视图模型走 qtc-loading / qtc-error，
// 不写 0、不写占位地址（红线：零假数据）。
import {
  normalizeReceiveNetwork,
  isQtcDepositExpired as isQtcDepositExpiredAt,
  resolveReceiveNetworkOptions as buildReceiveNetworkOptions,
  getActiveReceiveOption,
  canCopyReceiveAddress
} from './receive-addresses.ts';
import type { ReceiveNetworkOption, ReceiveWalletLike } from './receive-addresses.ts';

/** 收款流程读写的钱包字段（id 用于 async 归属判定；qtc 字段会被回写）。 */
export interface ReceiveWallet extends ReceiveWalletLike {
  id?: string;
  [key: string]: unknown;
}

/** 收款弹窗视图模型（推给 Preact 面板的唯一产物）。 */
export interface ReceiveSheetViewModel {
  options: ReceiveNetworkOption[];
  selectedNetwork: string;
  isEn: boolean;
  addrLabel: string;
  mode: string;
  addrText: string;
  qrText: string;
  qrSize: number;
  drawQr: (text: string, size: number) => void;
}

/** 收款弹窗面板桥（Preact 侧唯一 DOM 写入者）。 */
export interface ReceivePanelBridge {
  apply?: (vm: ReceiveSheetViewModel) => void;
}

/** 收款流程持有的宿主状态（只声明本模块读写的字段）。 */
export interface ReceiveStateLike {
  receive: { selectedNetwork: string };
  lang?: string;
  getActiveWallet(): ReceiveWallet | null;
  saveWallets(): void;
  emitStateTopic?: (topic: string) => void;
  recomputeWalletMpcAddresses?: (wallet: ReceiveWallet) => void;
  [key: string]: unknown;
}

/** Intents 客户端端口（QTC 跨链收款地址）。 */
export interface ReceiveIntentsLike {
  QTC_ORIGIN_ASSET_ID?: string;
  QTC_NEAR_ASSET_ID?: string;
  requestCrossChainDepositAddress?: (input: Record<string, unknown>) => Promise<{ ok?: boolean; depositAddress?: string; error?: unknown } | null>;
}

/** 收款功能注入端口（全部由 UI 组合根提供）。 */
export interface ReceiveHostPorts {
  getState?: () => ReceiveStateLike;
  getIntents?: () => ReceiveIntentsLike;
  t?: (...args: unknown[]) => string;
  showToast?: (...args: unknown[]) => void;
  toUserFriendlyError?: (...args: unknown[]) => string;
  copyText?: (...args: unknown[]) => void;
  openSheet?: (...args: unknown[]) => void;
  renderQrInto?: (...args: unknown[]) => void;
  $?: (id: string) => { textContent?: string | null } | null;
  getPanelBridge?: () => ReceivePanelBridge | null;
}

/**
 * @param {object} ports
 * @param {Function} ports.getState            读 NearCAState（含 receive.selectedNetwork/lang）
 * @param {Function} ports.getIntents          读 Intents 客户端（requestCrossChainDepositAddress）
 * @param {Function} ports.t                   双语文案
 * @param {Function} ports.showToast
 * @param {Function} ports.toUserFriendlyError
 * @param {Function} ports.copyText
 * @param {Function} ports.openSheet
 * @param {Function} ports.renderQrInto        (containerId, text, size)
 * @param {Function} [ports.$]
 * @param {Function} [ports.getPanelBridge]    读 Preact 收款面板桥（唯一 DOM 写入者）
 */
export function createReceiveFeature(ports: ReceiveHostPorts = {}): {
  normalizeReceiveNetworkKey(rawKey: string): string;
  isQtcDepositExpired(wallet: ReceiveWallet | null | undefined): boolean;
  activeReceiveOption(options: readonly ReceiveNetworkOption[] | null | undefined): ReceiveNetworkOption | null;
  openReceiveSheet(networkKey?: string): ReceiveSheetViewModel | null;
  resolveReceiveNetworkOptions(wallet: ReceiveWallet | null | undefined): ReceiveNetworkOption[];
  ensureQtcReceiveDepositAddressAsync(wallet: ReceiveWallet | null | undefined): Promise<void>;
  receivePanelBridge(): ReceivePanelBridge | null;
  renderReceiveSheet(): ReceiveSheetViewModel | null;
  selectReceiveNetwork(key: string): ReceiveSheetViewModel | null;
  copyReceiveAddress(): void;
} {
  const getState = (): ReceiveStateLike => requirePort('getState')() as ReceiveStateLike;
  const getIntents = (): ReceiveIntentsLike => requirePort('getIntents')() as ReceiveIntentsLike;
  const t = (...args: unknown[]): string => requirePort('t')(...args) as string;
  const showToast = (...args: unknown[]) => requirePort('showToast')(...args);
  const toUserFriendlyError = (...args: unknown[]): string => requirePort('toUserFriendlyError')(...args) as string;
  const copyText = (...args: unknown[]) => requirePort('copyText')(...args);
  const openSheet = (...args: unknown[]) => requirePort('openSheet')(...args);
  const renderQrInto = (...args: unknown[]) => requirePort('renderQrInto')(...args);
  const $ = (id: string) => ((typeof ports.$ === 'function' ? ports.$ : () => null) as (id: string) => { textContent?: string | null } | null)(id);
  const panelBridge = () => (typeof ports.getPanelBridge === 'function' ? ports.getPanelBridge() : null);

  function requirePort(name: string): (...args: unknown[]) => unknown {
    const fn = ports[name as keyof ReceiveHostPorts];
    if (typeof fn !== 'function') throw new Error('RECEIVE_HOST_MISSING');
    return fn as (...args: unknown[]) => unknown;
  }

  let qtcDepositPromiseKey = '';

  function normalizeReceiveNetworkKey(rawKey: string = 'near') {
    return normalizeReceiveNetwork(rawKey);
  }

  function isQtcDepositExpired(wallet: ReceiveWallet | null | undefined) {
    return isQtcDepositExpiredAt(wallet);
  }

  function activeReceiveOption(options: readonly ReceiveNetworkOption[] | null | undefined) {
    return getActiveReceiveOption(options, getState().receive.selectedNetwork);
  }

  function resolveReceiveNetworkOptions(wallet: ReceiveWallet | null | undefined) {
    const st = getState();
    if (!wallet) return [];
    if (typeof st.recomputeWalletMpcAddresses === 'function') {
      st.recomputeWalletMpcAddresses(wallet);
    }
    return buildReceiveNetworkOptions(wallet, {
      labels: {
        btc: t('Bitcoin (BTC 主网)', 'Bitcoin (BTC Mainnet)'),
        qtc: t('QTC (Quantus 跨链收款)', 'QTC (Quantus Deposit)')
      }
    });
  }

  async function ensureQtcReceiveDepositAddressAsync(wallet: ReceiveWallet | null | undefined) {
    const st = getState();
    const intents = getIntents();
    const nearId = wallet ? (wallet.nearNamedAccount || wallet.nearAddress) : '';
    if (!wallet || !nearId || typeof intents.requestCrossChainDepositAddress !== 'function') return;
    const reqKey = `${wallet.id}:${nearId}`;
    if (qtcDepositPromiseKey === reqKey) return;
    qtcDepositPromiseKey = reqKey;

    if (st.receive.selectedNetwork === 'qtc' && !wallet.qtcDepositAddress) {
      renderReceiveSheet();
    }

    try {
      const res = await (intents.requestCrossChainDepositAddress as (input: Record<string, unknown>) => Promise<{ ok?: boolean; depositAddress?: string; error?: unknown } | null>)({
        originAsset: intents.QTC_ORIGIN_ASSET_ID || QTC_ORIGIN_ASSET_ID,
        destinationAsset: intents.QTC_NEAR_ASSET_ID || QTC_NEAR_ASSET_ID,
        amountRaw: '1000000000000',
        nearAccountId: nearId
      });
      if (res && res.ok && res.depositAddress) {
        wallet.qtcDepositAddress = res.depositAddress;
        wallet.qtcDepositAddressAt = Date.now();
        st.saveWallets();
      } else if (st.receive.selectedNetwork === 'qtc') {
        showToast(toUserFriendlyError(res && res.error, '获取 QTC 收款地址失败，请重试', 'Failed to obtain QTC deposit address'));
      }
    } catch (err) {
      if (st.receive.selectedNetwork === 'qtc') {
        showToast(toUserFriendlyError(err, '获取 QTC 收款地址失败，请重试', 'Failed to obtain QTC deposit address'));
      }
    } finally {
      if (qtcDepositPromiseKey === reqKey) qtcDepositPromiseKey = '';
      const active = st.getActiveWallet();
      if (active && active.id === wallet.id && st.receive.selectedNetwork === 'qtc') {
        renderReceiveSheet();
      }
    }
  }

  /**
   * 收款弹窗渲染：只产出视图模型并推给 Preact 面板（唯一写入者）。
   * @returns {object|null} 视图模型；缺面板桥时返回模型但不写 DOM。
   */
  function renderReceiveSheet(): ReceiveSheetViewModel | null {
    const st = getState();
    const wallet = st.getActiveWallet();
    if (!wallet) return null;

    const options = resolveReceiveNetworkOptions(wallet);
    const active = activeReceiveOption(options);
    if (!active) return null;

    const nearId = wallet.nearNamedAccount || wallet.nearAddress;
    const isFetching = Boolean(nearId && qtcDepositPromiseKey === `${wallet.id}:${nearId}`);
    const hasAddress = Boolean(active.addr) && !(active.key === 'qtc' && !active.addr);
    const vm: ReceiveSheetViewModel = {
      options,
      selectedNetwork: st.receive.selectedNetwork,
      isEn: st.lang === 'en',
      addrLabel: active.label,
      mode: hasAddress ? 'address' : (isFetching ? 'qtc-loading' : 'qtc-error'),
      addrText: hasAddress ? (active.addr || '--') : '',
      qrText: hasAddress ? (active.addr || '') : '',
      qrSize: 172,
      drawQr: (text, size) => renderQrInto('receive-qr-container', text, size)
    };

    const api = panelBridge();
    if (api && typeof api.apply === 'function') {
      api.apply(vm);
    } else {
      console.warn('[receive] panel bridge unavailable (src/app/components/SendReceivePanels.jsx); receive sheet stays at --');
    }
    return vm;
  }

  function openReceiveSheet(networkKey = 'near') {
    const st = getState();
    st.receive.selectedNetwork = normalizeReceiveNetworkKey(networkKey);
    const wallet = st.getActiveWallet();
    if (st.receive.selectedNetwork === 'qtc' && wallet && isQtcDepositExpired(wallet)) {
      ensureQtcReceiveDepositAddressAsync(wallet);
    }
    const vm = renderReceiveSheet();
    openSheet('sheet-receive');
    return vm;
  }

  function selectReceiveNetwork(key: string) {
    const st = getState();
    st.receive.selectedNetwork = key;
    if (typeof st.emitStateTopic === 'function') st.emitStateTopic('receive');
    const wallet = st.getActiveWallet();
    if (key === 'qtc' && wallet && isQtcDepositExpired(wallet)) {
      ensureQtcReceiveDepositAddressAsync(wallet);
    }
    return renderReceiveSheet();
  }

  function copyReceiveAddress() {
    const st = getState();
    const wallet = st && typeof st.getActiveWallet === 'function' ? st.getActiveWallet() : null;
    if (!wallet) return;
    const options = resolveReceiveNetworkOptions(wallet);
    const active = activeReceiveOption(options);
    if (!active) return;
    if (!canCopyReceiveAddress(active, wallet)) return;
    copyText(String(active.addr).trim(), active.label || $('receive-addr-label')?.textContent || '');
  }

  return {
    normalizeReceiveNetworkKey,
    isQtcDepositExpired,
    activeReceiveOption,
    openReceiveSheet,
    resolveReceiveNetworkOptions,
    ensureQtcReceiveDepositAddressAsync,
    receivePanelBridge: panelBridge,
    renderReceiveSheet,
    selectReceiveNetwork,
    copyReceiveAddress
  };
}
