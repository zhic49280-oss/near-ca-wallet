// 唯一 E2E 测试钩子契约（window.__TEST_HOOKS__）：
// 首屏仅保留核心模块 + ensureFeature/ensureAllFeatures，延迟域动作与面板通过 lazyFeatureMethod/getLoadedFeature 委托。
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
import {
  ensureAllFeaturesLoaded,
  ensureFeatureLoaded,
  getLazyPanel,
  getLoadedFeature,
  isFeatureLoaded,
  lazyFeatureMethod
} from '../store/feature-loader.mjs';
import { getState } from '../store/core-host.mjs';
import { fetchSwapOrderStatus as defaultFetchSwapOrderStatus } from '../store/intents.mjs';
import { I18N_DICT, setI18nLang, t as i18nT } from '../i18n/dict.mjs';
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
import { buildSwapActiveOrderView } from '../../domain/swap/order-view.mjs';
import { advanceSwapOrderStatus, decideSwapOrderPolling } from '../../domain/swap/exec-order.mjs';
import {
  createSwapExecJournal,
  planStageSweep,
  planSwapExecSequence
} from '../../domain/swap/exec-sequence.mjs';
import { api as contractsApi } from '../../chains/shared/contracts-surface.mjs';

function lazyHookMount(featureName, panelKey) {
  return (containerEl, props = {}) => {
    if (!containerEl) return false;
    const Panel = getLazyPanel(panelKey);
    if (Panel) return mountPanel(containerEl, Panel, props);
    return ensureFeatureLoaded(featureName).then(() => {
      const Loaded = getLazyPanel(panelKey);
      return Loaded ? mountPanel(containerEl, Loaded, props) : false;
    });
  };
}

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
    mountPerpOrderbookSide: lazyHookMount('perps', 'perpOrderbookSide'),
    mountLimitOrdersPanel: lazyHookMount('limit', 'limitOrders'),
    mountNearStoragePanel: lazyHookMount('hub-tools', 'nearStorage'),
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
    ensureFeature: ensureFeatureLoaded,
    ensureAllFeatures: ensureAllFeaturesLoaded,
    isFeatureLoaded,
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
      renderTokenPickerList: lazyFeatureMethod('swap', 'renderTokenPickerList'),
      renderSwapOrderCard: lazyFeatureMethod('swap', 'renderSwapOrderCard'),
      refreshLimitOrdersAsync: lazyFeatureMethod('limit', 'refreshLimitOrdersAsync'),
      renderLimitOrderView: lazyFeatureMethod('limit', 'renderLimitOrderView'),
      openPerpFundingSheet: lazyFeatureMethod('perps', 'openPerpFundingSheet'),
      setPerpFundingTab: lazyFeatureMethod('perps', 'setPerpFundingTab'),
      setPerpBottomTab: lazyFeatureMethod('perps', 'setPerpBottomTab'),
      evaluatePerpWithdrawUI: lazyFeatureMethod('perps', 'evaluatePerpWithdrawUI'),
      renderPerpOrderbook: lazyFeatureMethod('perps', 'renderPerpOrderbook'),
      openPerpPositionTpSlSheet: lazyFeatureMethod('perps', 'openPerpPositionTpSlSheet'),
      refreshPerpDataAsync: lazyFeatureMethod('perps', 'refreshPerpDataAsync'),
      selectPerpMarket: lazyFeatureMethod('perps', 'selectPerpMarket'),
      deleteNearAccessKeyFromSheet: lazyFeatureMethod('hub-tools', 'deleteNearAccessKeyFromSheet'),
      renderNearAccountSummary: lazyFeatureMethod('hub-tools', 'renderNearAccountSummary'),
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
        get resolvePerpFundingSheetView() {
          const perpsMod = getLoadedFeature('perps');
          return perpsMod ? perpsMod.resolvePerpFundingSheetView : undefined;
        }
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
      get hyperliquid() {
        const perpsMod = getLoadedFeature('perps');
        return (perpsMod && perpsMod.hyperliquid) || legacyHostPort('platform.hyperliquid') || null;
      }
    }
  };
}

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
