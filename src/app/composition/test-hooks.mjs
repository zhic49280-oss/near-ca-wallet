// 唯一 E2E 测试钩子契约（window.__TEST_HOOKS__）：集中向浏览器 E2E 暴露状态、UI 动作、
// 框架面板挂载/主题通道、双语词典、Domain 纯函数与可变端口，取代对旧全局命名空间的注入。
import { state } from '../store/state-surface.mjs';
import { legacyHostPort, registerLegacyHostPorts } from '../store/host-ports.mjs';
import { mountPanel } from '../store/mount-panel.mjs';
import {
  getFrameworkNotifyStats,
  isPanelSlotRegistered,
  notifyFrameworkState as defaultNotifyFrameworkState,
  setPanelProps
} from '../store/useWalletStore.js';
import { perpFavoritesApi } from '../store/usePerpFavorites.js';
import { bootstrapApp, renderAll } from '../store/lifecycle.mjs';
import { closeAllSheets, openSheet, switchTab, toggleLanguage } from '../store/navigation-host.mjs';
import { recordWalletActivity, renderTokenDetailSheet } from '../store/wallet-host.mjs';
import { renderSwapOrderCard, renderTokenPickerList } from '../store/swap-exec-ui.mjs';
import { refreshLimitOrdersAsync, renderLimitOrderView } from '../store/limit-ui.mjs';
import {
  evaluatePerpWithdrawUI,
  openPerpFundingSheet,
  openPerpPositionTpSlSheet,
  refreshPerpDataAsync,
  renderPerpOrderbook,
  selectPerpMarket,
  setPerpBottomTab,
  setPerpFundingTab
} from '../store/perps-ui.mjs';
import { deleteNearAccessKeyFromSheet, renderNearAccountSummary } from '../store/hub-wiring.mjs';
import { getState } from '../store/core-host.mjs';
import { fetchSwapOrderStatus as defaultFetchSwapOrderStatus } from '../store/intents.mjs';
import hyperliquidApi from '../store/hyperliquid.mjs';
import { I18N_DICT, setI18nLang, t as i18nT } from '../i18n/dict.mjs';
import { PerpOrderbookSidePanel } from '../components/PerpOrderbookAndPositions.jsx';
import { LimitOrdersPanel } from '../components/LimitOrdersPanel.jsx';
import { NearStoragePanel } from '../components/HubToolsPanels.jsx';
import { formatBal } from '../../domain/shared/format.mjs';
import {
  bitcoinScriptPubKey,
  buildBitcoinTaprootTx,
  buildPearlTaprootTx,
  createEvmCallAdapter,
  createEvmSignerCapability,
  createLegacyEvmSender,
  dispatchSendOnChain,
  executeBitcoinTransferOnChain,
  executeEvmContractCallOnChain,
  executeEvmStepsOnChain,
  executeEvmTransferOnChain,
  executePearlTransferOnChain,
  executeSolanaNativeTransferOnChain,
  executeSolanaSplTransferOnChain,
  mapEvmSendError,
  pearlScriptPubKey,
  sendNearNativeTransfer
} from '../../domain/send/index.mjs';
import {
  advanceSwapOrderStatus,
  buildSwapActiveOrderView,
  createSwapExecJournal,
  decideSwapOrderPolling,
  planStageSweep,
  planSwapExecSequence
} from '../../domain/swap/index.mjs';
import { resolvePerpFundingSheetView } from '../../domain/perps/index.mjs';
import { api as contractsApi } from '../../chains/shared/contracts-surface.mjs';

const mountPerpOrderbookSide = (containerEl, props = {}) => mountPanel(containerEl, PerpOrderbookSidePanel, props);
const mountLimitOrdersPanel = (containerEl, props = {}) => mountPanel(containerEl, LimitOrdersPanel, props);
const mountNearStoragePanel = (containerEl, props = {}) => mountPanel(containerEl, NearStoragePanel, props);

export function createTestHooks() {
  let _notifyFrameworkState = defaultNotifyFrameworkState;
  let _topicsBridge = (typeof globalThis !== 'undefined' && globalThis.__NEARCA_FRAMEWORK_TOPICS__)
    || Object.freeze({ notify: defaultNotifyFrameworkState, getStats: getFrameworkNotifyStats });
  let _fetchSwapOrderStatusOverride = null;
  let _wcChainsOverride = null;
  let _wcChainPortsOverride = null;
  let _wcInfraOverride = null;

  const framework = {
    setPanelProps,
    isPanelSlotRegistered,
    perpFavorites: perpFavoritesApi,
    mountPerpOrderbookSide,
    mountLimitOrdersPanel,
    mountNearStoragePanel,
    get topics() {
      return _topicsBridge;
    },
    set topics(next) {
      _topicsBridge = next;
    },
    get notifyFrameworkState() {
      return _notifyFrameworkState;
    },
    set notifyFrameworkState(fn) {
      _notifyFrameworkState = fn;
    }
  };

  const intentsPort = {
    get fetchSwapOrderStatus() {
      return _fetchSwapOrderStatusOverride || defaultFetchSwapOrderStatus;
    },
    set fetchSwapOrderStatus(fn) {
      _fetchSwapOrderStatusOverride = typeof fn === 'function' ? fn : null;
    },
    getFetchSwapOrderStatusOverride() {
      return _fetchSwapOrderStatusOverride;
    }
  };

  return {
    version: 1,
    ready: true,
    state,
    ui: {
      bootstrapApp,
      renderAll,
      openSheet,
      closeAllSheets,
      switchTab,
      toggleLanguage,
      renderTokenDetailSheet,
      recordWalletActivity,
      renderTokenPickerList,
      renderSwapOrderCard,
      refreshLimitOrdersAsync,
      renderLimitOrderView,
      openPerpFundingSheet,
      setPerpFundingTab,
      setPerpBottomTab,
      evaluatePerpWithdrawUI,
      renderPerpOrderbook,
      openPerpPositionTpSlSheet,
      refreshPerpDataAsync,
      selectPerpMarket,
      deleteNearAccessKeyFromSheet,
      renderNearAccountSummary,
      getState,
      formatBal
    },
    framework,
    i18n: Object.freeze({
      KEY: 'i18n',
      dict: I18N_DICT,
      setLang: setI18nLang,
      t: i18nT
    }),
    domain: {
      send: {
        executeEvmTransferOnChain,
        executeEvmContractCallOnChain,
        executeEvmStepsOnChain,
        createEvmSignerCapability,
        createEvmCallAdapter,
        mapEvmSendError,
        createLegacyEvmSender,
        sendNearNativeTransfer,
        dispatchSendOnChain,
        executePearlTransferOnChain,
        executeBitcoinTransferOnChain,
        pearlScriptPubKey,
        buildPearlTaprootTx,
        bitcoinScriptPubKey,
        buildBitcoinTaprootTx,
        executeSolanaNativeTransferOnChain,
        executeSolanaSplTransferOnChain
      },
      swap: {
        buildSwapActiveOrderView
      },
      swapExec: {
        planSwapExecSequence,
        createSwapExecJournal,
        planStageSweep,
        decideSwapOrderPolling,
        advanceSwapOrderStatus
      },
      perps: {
        resolvePerpFundingSheetView
      }
    },
    ports: {
      intents: intentsPort,
      get wcChains() {
        return _wcChainsOverride || legacyHostPort('platform.wcChains');
      },
      set wcChains(next) {
        _wcChainsOverride = next && typeof next === 'object' ? next : null;
      },
      get wcChainPorts() {
        return _wcChainPortsOverride || legacyHostPort('platform.wcChainPorts');
      },
      set wcChainPorts(next) {
        _wcChainPortsOverride = next && typeof next === 'object' ? next : null;
      },
      get wcInfra() {
        return _wcInfraOverride || legacyHostPort('platform.wcInfra');
      },
      set wcInfra(next) {
        _wcInfraOverride = next && typeof next === 'object' ? next : null;
      },
      contracts: contractsApi,
      hyperliquid: hyperliquidApi
    }
  };
}

/** 安装唯一全局 E2E 测试钩子，并把可变 spy 端口登记到 host-ports 以便后续去全局后仍可拦截。 */
export function installTestHooks() {
  const hooks = createTestHooks();
  registerLegacyHostPorts({
    'testHooks.intents': hooks.ports.intents,
    get 'testHooks.wcChains'() {
      return hooks.ports.wcChains;
    },
    get 'testHooks.wcChainPorts'() {
      return hooks.ports.wcChainPorts;
    },
    get 'testHooks.wcInfra'() {
      return hooks.ports.wcInfra;
    },
    get 'testHooks.notifyFrameworkState'() {
      return hooks.framework.notifyFrameworkState;
    },
    get 'testHooks.topics'() {
      return hooks.framework.topics;
    }
  });
  if (typeof window !== 'undefined') window.__TEST_HOOKS__ = hooks;
  if (typeof globalThis !== 'undefined') globalThis.__TEST_HOOKS__ = hooks;
  return hooks;
}
