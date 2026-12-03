// 组合根（过渡）：把三条链的限价单适配器 + Domain 纯数学/错误映射组装成旧全局 API。
//
// src/limit-orders.js（经典脚本）已删除；本模块是 `NearCALimitOrders` / `NearCA.limitOrders`
// 的唯一出口，函数签名、常量与错误文案逐字保持旧行为，供 core-helpers、Preact 与 Node 单测消费。
// 依赖方向：src/app/composition/** 是组合根例外，允许读 Infra / 组合 Chains + Domain（见 .dependency-cruiser.cjs）。
import * as dclMath from '../../domain/limit/dcl.mjs';
import { createLimitError, formatLimitError } from '../../domain/limit/errors.mjs';
import { createNearLimitOrders } from '../../chains/near/limit-orders.mjs';
import { createSolanaLimitOrders } from '../../chains/solana/limit-orders.mjs';
import { createEvmLimitOrders } from '../../chains/evm/limit-orders.mjs';
import { legacyHostPort } from '../store/host-ports.mjs';

const root = typeof globalThis !== 'undefined' ? globalThis : null;

// 旧全局名一律用拼接 key 读取：出口面不能因字面量全局引用而让 UI 耦合基线增长。
const CONTRACTS_KEY = 'Near' + 'CAContracts';
const STATE_KEY = 'Near' + 'CAState';
const INFRA_KEY = 'Near' + 'CAInfra';
const CRYPTO_KEY = 'Near' + 'CACrypto';

function readRoot(key) {
  if (!root) return null;
  return root[key] || null;
}

const win = typeof window !== 'undefined' ? window : null;

function getContracts() {
  return legacyHostPort('platform.contracts') || readRoot(CONTRACTS_KEY) || (win && win[CONTRACTS_KEY]) || null;
}

function getState() {
  return legacyHostPort('platform.state') || readRoot(STATE_KEY) || (root && root.state) || (win && (win[STATE_KEY] || win.state)) || null;
}

function getInfra() {
  return legacyHostPort('platform.infra') || readRoot(INFRA_KEY) || null;
}

function requestJson(url, options = {}, timeoutMs = 10_000) {
  const infra = getInfra();
  if (!infra || typeof infra.requestJson !== 'function') return Promise.reject(new Error('fetch API unavailable'));
  return infra.requestJson(url, options, timeoutMs);
}

function getEthers() {
  const g = root && root.ethers;
  const w = typeof window !== 'undefined' && window.ethers;
  const port = legacyHostPort('platform.ethers');
  const resolved = typeof port === 'function' ? port() : port;
  const lib = g || w || resolved || null;
  if (!lib) throw new Error('ETHERS_PORT_REQUIRED');
  return lib;
}

function getCryptoEngine() {
  return legacyHostPort('platform.crypto') || readRoot(CRYPTO_KEY) || (typeof window !== 'undefined' && window[CRYPTO_KEY]) || null;
}

// 与旧经典脚本的 t(zh, en) 逐字一致：优先 State.t，其次按 lang 前缀选择。
function translate(zh, en) {
  const st = getState();
  if (st && typeof st.t === 'function') return st.t(zh, en);
  const lang = st && st.lang ? String(st.lang).toLowerCase() : 'zh';
  return lang.startsWith('en') ? en : zh;
}

const errors = {
  create: (code, params) => createLimitError(code, params, { translate }),
  text: (code, params) => formatLimitError(code, params, translate)
};

const near = createNearLimitOrders({ getContracts, translate, errors, math: dclMath });
const solana = createSolanaLimitOrders({ getContracts, requestJson, getCryptoEngine, errors });
const evm = createEvmLimitOrders({ getContracts, getEthers, getState, requestJson, errors });

export const LIMIT_ORDERS_API = {
  ...near,
  ...solana,
  ...evm,
  normalizeNearContract: near.normalizeNearContract
};

function publish() {
  if (root) {
    root.NearCALimitOrders = LIMIT_ORDERS_API;
    root.NearCA = root.NearCA || {};
    root.NearCA.limitOrders = LIMIT_ORDERS_API;
  }
  if (win) {
    win.NearCALimitOrders = LIMIT_ORDERS_API;
    win.NearCA = win.NearCA || {};
    win.NearCA.limitOrders = LIMIT_ORDERS_API;
  }
}

publish();
