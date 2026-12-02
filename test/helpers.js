// Shared test helpers (extracted from the former single near-ca-wallet.test.js)
﻿'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');

const ROOT_DIR = path.resolve(__dirname, '..');

// Load all 7 core modules in browser script order (each attaches cleanly to globalThis.NearCA* & module.exports)
const cryptoEngine = require('../src/app-bundle.js').crypto;
const tokenRegistry = require('../src/app-bundle.js').tokens;
const nearIntents = require('../src/app-bundle.js').intents;
const chainContracts = require('../src/app-bundle.js').contracts;
const limitOrders = require('../src/app-bundle.js').limitOrders;
const miningPro = require('../src/domain/mining/index.mjs').createMiningProApi();
const hlPerps = require('../src/app/legacy/surface/hyperliquid.mjs').default;
const state = require('../src/app-bundle.js').state;
// 旧 DAPP_COMPAT_API（9 键）已删除：测试侧直接静态引用真实模块组装同一形状，
// 生产调用方改由 src/domain/dapp/ + src/infra/dapp/injected-provider.mjs 静态 import。
const dappProtocol = require('../src/domain/dapp/protocol.mjs').DAPP_PROTOCOL;
const dappInjectedProvider = require('../src/infra/dapp/injected-provider.mjs');
const dappBrowser = {
  ...dappProtocol,
  DEFAULT_WALLET_ICON: dappInjectedProvider.DEFAULT_WALLET_ICON,
  buildInjectedProviderScript: dappInjectedProvider.buildInjectedProviderScript
};
const uiController = require('../src/app-bundle.js').ui;

// Legacy Node tests do not load the Preact bundle, but ui-controller reads
// window.NearCAFramework for domain helpers. Expose the real domain module
// (pure functions, no DOM) instead of duplicating its logic in tests.
const receiveDomain = require('../src/domain/wallet/receive-addresses.mjs');
const walletRecordDomain = require('../src/domain/wallet/wallet-record.mjs');
const secretScanDomain = require('../src/domain/wallet/secret-scan.mjs');
const contactDomain = require('../src/domain/contacts/contact-record.mjs');
const sendDomain = require('../src/domain/send/send-asset.mjs');
const sendDispatchDomain = require('../src/domain/send/dispatch.mjs');
const evmTransferDomain = require('../src/domain/send/evm-transfer.mjs');
const evmCallDomain = require('../src/domain/send/evm-call.mjs');
const evmSignerCapability = require('../src/chains/evm/signer.mjs');
const evmCallAdapter = require('../src/chains/evm/adapter.mjs');
const evmLegacySend = require('../src/chains/legacy/evm-send.mjs');
const pearlTransferDomain = require('../src/domain/send/pearl-transfer.mjs');
const bitcoinTransferDomain = require('../src/domain/send/bitcoin-transfer.mjs');
const baseUnitsDomain = require('../src/domain/amounts/base-units.mjs');
const solanaTransferDomain = require('../src/domain/send/solana-transfer.mjs');
const swapDomain = require('../src/domain/swap/price-impact.mjs');
const swapExecutionDomain = require('../src/domain/swap/execution.mjs');
const earnDomain = require('../src/domain/earn/pools.mjs');
const earnAvailableDomain = require('../src/domain/earn/available.mjs');
const perpsDomain = require('../src/domain/perps/format.mjs');
const limitDomain = require('../src/domain/limit/price.mjs');
const amountsDomain = require('../src/domain/amounts/fee-plan.mjs');
const frameworkHost = (typeof globalThis.window !== 'undefined' && globalThis.window) || globalThis;
frameworkHost.NearCAFramework = Object.assign({}, frameworkHost.NearCAFramework || {}, receiveDomain, walletRecordDomain, secretScanDomain, contactDomain, sendDomain, sendDispatchDomain, evmTransferDomain, pearlTransferDomain, bitcoinTransferDomain, baseUnitsDomain, solanaTransferDomain, swapDomain, swapExecutionDomain, earnDomain, earnAvailableDomain, perpsDomain, limitDomain, amountsDomain, evmCallDomain, evmSignerCapability, evmCallAdapter, evmLegacySend);if (typeof globalThis.window === 'undefined') {
  globalThis.NearCAFramework = frameworkHost.NearCAFramework;
}

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

// Helper to create a Response-like mock compatible with fetchJsonWithTimeout (.text) & fetchWithTimeout (.json)
function jsonResponse(body, status = 200, statusText = 'OK') {
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => serialized,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
  };
}

async function withMockedFetch(handler, fn) {
  const originalFetch = globalThis.fetch;
  const resetNearCooldown = () => {
    if (globalThis.__nearRpc429Until && typeof globalThis.__nearRpc429Until === 'object') {
      for (const k of Object.keys(globalThis.__nearRpc429Until)) delete globalThis.__nearRpc429Until[k];
    }
  };
  resetNearCooldown();
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options, calls);
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = originalFetch;
    resetNearCooldown();
  }
}

function createMemoryStorage(initialEntries = {}) {
  const store = new Map(Object.entries(initialEntries));
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, val) {
      store.set(String(key), String(val));
    },
    removeItem(key) {
      store.delete(String(key));
    },
    clear() {
      store.clear();
    },
    _store: store
  };
}

async function withMockedStorage(initialEntries, fn) {
  const prevStorage = globalThis.localStorage;
  const storage = createMemoryStorage(initialEntries);
  globalThis.localStorage = storage;
  try {
    return await fn(storage);
  } finally {
    if (prevStorage === undefined) {
      delete globalThis.localStorage;
    } else {
      globalThis.localStorage = prevStorage;
    }
  }
}

function readBorshString(buf, offset) {
  const len = buf.readUInt32LE(offset);
  const start = offset + 4;
  const end = start + len;
  return {
    value: buf.slice(start, end).toString('utf8'),
    nextOffset: end
  };
}

// Snapshot initial STAKING_POOLS state before any tests mutate it
const INITIAL_STAKING_SNAPSHOT = chainContracts.STAKING_POOLS.map((p) => ({
  id: p.id,
  apy: p.apy,
  rate: p.rate,
  tvlText: p.tvlText,
  stakersCount: p.stakersCount
}));

function createMockClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...cls) => cls.forEach((c) => set.add(c)),
    remove: (...cls) => cls.forEach((c) => set.delete(c)),
    toggle: (c, force) => {
      if (typeof force === 'boolean') {
        if (force) set.add(c);
        else set.delete(c);
        return force;
      }
      if (set.has(c)) { set.delete(c); return false; }
      set.add(c);
      return true;
    },
    contains: (c) => set.has(c),
    _set: set
  };
}

function createMockDomElement(id, extra = {}) {
  return {
    id,
    textContent: '',
    innerHTML: '',
    className: '',
    disabled: false,
    style: {},
    attributes: {},
    classList: createMockClassList(extra.classes || []),
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    querySelectorAll() { return []; },
    ...extra
  };
}

function readPreactAppSources() {
  const appDir = path.join(ROOT_DIR, 'src', 'app');
  const chunks = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith('.jsx')) chunks.push(fs.readFileSync(full, 'utf8'));
    }
  };
  if (fs.existsSync(appDir)) walk(appDir);
  return chunks.join('\n');
}

module.exports = {
  test,
  assert,
  fs,
  path,
  nodeCrypto,
  ROOT_DIR,
  cryptoEngine,
  tokenRegistry,
  nearIntents,
  chainContracts,
  limitOrders,
  hlPerps,
  miningPro,
  state,
  dappBrowser,
  uiController,
  TEST_MNEMONIC,
  jsonResponse,
  withMockedFetch,
  createMemoryStorage,
  withMockedStorage,
  readBorshString,
  INITIAL_STAKING_SNAPSHOT,
  createMockClassList,
  createMockDomElement,
  readPreactAppSources
};
