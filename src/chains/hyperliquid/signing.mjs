/**
 * Chains · Hyperliquid EIP-712 动作哈希与签名（私钥边界：只调用注入的 EVM typed-data 签名器）。
 * 依赖规则：Chains 不依赖 UI / Domain / Infra；ethers 与签名器由适配器构造注入（缺省读宿主全局）。
 */
import {
  HL_EIP712_L1_DOMAIN,
  HL_EIP712_USER_DOMAIN,
  HL_AGENT_EIP712_TYPES,
  HL_SIGNATURE_CHAIN_ID
} from './constants.mjs';
import { writeU64BE, msgpackEncode } from './msgpack.mjs';
import { api as contractsApi } from '../shared/contracts-surface.mjs';

function readGlobal(name) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis[name]) return globalThis[name];
    if (typeof window !== 'undefined' && window[name]) return window[name];
  } catch (_) {}
  return null;
}

function defaultGetEthers() {
  return readGlobal('ethers');
}

function defaultGetContracts() {
  return contractsApi;
}

function defaultTranslate(zh, en) {
  const st = readGlobal('state');
  const lang = (st && (st.lang || st.currentLang)) || 'zh';
  return lang === 'en' ? en : zh;
}

export function createHyperliquidSigning({
  getEthers = defaultGetEthers,
  getContracts = defaultGetContracts,
  translate = defaultTranslate
} = {}) {
  let lastNonce = 0;

  function nextHlNonce() {
    const now = Date.now();
    lastNonce = now > lastNonce ? now : lastNonce + 1;
    return lastNonce;
  }

  function addressTo20Bytes(addr) {
    const clean = String(addr || '').trim().replace(/^0x/i, '').toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(clean)) {
      throw new Error(translate('无效的 EVM 地址', 'Invalid EVM address'));
    }
    const out = new Uint8Array(20);
    for (let i = 0; i < 20; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function computeHlActionHash(action, nonce, vaultAddress = null, expiresAfter = null) {
    const ethers = getEthers();
    if (!ethers) throw new Error('ethers library unavailable');
    const actionBytes = msgpackEncode(action);
    const vaultBytes = vaultAddress ? addressTo20Bytes(vaultAddress) : null;
    const hasExpires = expiresAfter !== null && expiresAfter !== undefined;
    const totalLen =
      actionBytes.length +
      8 +
      (vaultBytes ? 21 : 1) +
      (hasExpires ? 9 : 0);

    const packed = new Uint8Array(totalLen);
    let offset = 0;
    packed.set(actionBytes, offset);
    offset += actionBytes.length;

    writeU64BE(packed, offset, BigInt(nonce));
    offset += 8;

    if (vaultBytes) {
      packed[offset++] = 1;
      packed.set(vaultBytes, offset);
      offset += 20;
    } else {
      packed[offset++] = 0;
    }

    if (hasExpires) {
      packed[offset++] = 0;
      writeU64BE(packed, offset, BigInt(expiresAfter));
    }

    return ethers.keccak256(packed);
  }

  async function signHlL1Action({ wallet, action, nonce = null, vaultAddress = null, expiresAfter = null, isMainnet = true }) {
    const contracts = getContracts();
    if (!contracts || typeof contracts.signEvmTypedDataUnified !== 'function') {
      throw new Error('EVM typed-data signer unavailable');
    }
    const useNonce = nonce !== null && nonce !== undefined ? Number(nonce) : nextHlNonce();
    const connectionId = computeHlActionHash(action, useNonce, vaultAddress, expiresAfter);
    const signed = await contracts.signEvmTypedDataUnified({
      wallet,
      domain: HL_EIP712_L1_DOMAIN,
      types: HL_AGENT_EIP712_TYPES,
      value: {
        source: isMainnet ? 'a' : 'b',
        connectionId
      }
    });
    const vVal = Number(signed.v || (27 + Number(signed.yParity || 0)));
    return {
      r: signed.r,
      s: signed.s,
      v: vVal,
      signature: { r: signed.r, s: signed.s, v: vVal },
      signatureHex: signed.signature,
      signerAddress: signed.signerAddress,
      connectionId,
      nonce: useNonce
    };
  }

  async function signHlUserSignedAction({ wallet, action, payloadTypes, primaryType }) {
    const contracts = getContracts();
    if (!contracts || typeof contracts.signEvmTypedDataUnified !== 'function') {
      throw new Error('EVM typed-data signer unavailable');
    }
    const payload = {
      ...action,
      signatureChainId: HL_SIGNATURE_CHAIN_ID,
      hyperliquidChain: 'Mainnet'
    };
    const signed = await contracts.signEvmTypedDataUnified({
      wallet,
      domain: HL_EIP712_USER_DOMAIN,
      types: { [primaryType]: payloadTypes },
      value: payload
    });
    const vVal = Number(signed.v || (27 + Number(signed.yParity || 0)));
    return {
      action: payload,
      r: signed.r,
      s: signed.s,
      v: vVal,
      signature: { r: signed.r, s: signed.s, v: vVal },
      signatureHex: signed.signature,
      signerAddress: signed.signerAddress
    };
  }

  return { nextHlNonce, addressTo20Bytes, computeHlActionHash, signHlL1Action, signHlUserSignedAction };
}
