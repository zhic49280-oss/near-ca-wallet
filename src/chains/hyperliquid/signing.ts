/**
 * Chains · Hyperliquid EIP-712 动作哈希与签名（私钥边界：只调用注入的 EVM typed-data 签名器）。
 * 依赖规则：Chains 不依赖 UI / Domain / Infra；ethers 与签名器由适配器构造注入（缺省读宿主全局）。
 */
import {
  HL_EIP712_L1_DOMAIN,
  HL_EIP712_USER_DOMAIN,
  HL_AGENT_EIP712_TYPES,
  HL_SIGNATURE_CHAIN_ID
} from './constants.ts';
import { writeU64BE, msgpackEncode } from './msgpack.ts';
import { api as contractsApi } from '../shared/contracts-surface.ts';

/** EIP-712 域（本层只需要 name / version / chainId / verifyingContract 四个字段）。 */
export interface HlEip712Domain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

/** EIP-712 字段描述。 */
export interface HlEip712Field {
  name: string;
  type: string;
}

/** 注入的 ethers 表面：本模块只调用 keccak256（其余由宿主注入完整库）。 */
export interface HlEthersLike {
  keccak256(data: Uint8Array): string;
}

/** 注入的 typed-data 签名请求（与 shared 契约同形）。 */
export interface HlTypedDataSignRequest {
  wallet?: unknown;
  domain: HlEip712Domain;
  types: Record<string, HlEip712Field[]>;
  value: Record<string, unknown>;
}

/** 注入的 typed-data 签名结果（r/s 必填，v 与旧 yParity 都可能出现）。 */
export interface HlTypedDataSignature {
  r: string;
  s: string;
  v?: number | string;
  yParity?: number | string;
  signature?: string;
  signerAddress?: string;
}

/** 注入的 typed-data 签名端口（shared/contracts-surface 的 signEvmTypedDataUnified）。 */
export interface HlContractsPort {
  signEvmTypedDataUnified(
    request: HlTypedDataSignRequest
  ): Promise<HlTypedDataSignature> | HlTypedDataSignature;
}

/** 用户文案注入端口：本层不维护词典，文案由调用方翻译。 */
export type HlTranslate = (zh: string, en: string) => string;

/** 已签名的 L1 action（connectionId 即 EIP-712 Agent 消息体）。 */
export interface HlSignedL1Action {
  r: string;
  s: string;
  v: number;
  signature: { r: string; s: string; v: number };
  signatureHex: string | undefined;
  signerAddress: string | undefined;
  connectionId: string;
  nonce: number;
}

/** 已签名的 user-signed action（withdraw / usdClassTransfer / spotSend 等）。 */
export interface HlSignedUserAction {
  action: Record<string, unknown>;
  r: string;
  s: string;
  v: number;
  signature: { r: string; s: string; v: number };
  signatureHex: string | undefined;
  signerAddress: string | undefined;
}

/** `signHlL1Action` 入参。 */
export interface HlL1ActionSignArgs {
  wallet?: unknown;
  action: unknown;
  nonce?: number | string | bigint | null;
  vaultAddress?: string | null;
  expiresAfter?: number | string | null;
  isMainnet?: boolean;
}

/** `signHlUserSignedAction` 入参。 */
export interface HlUserActionSignArgs {
  wallet?: unknown;
  action: Record<string, unknown>;
  payloadTypes: HlEip712Field[];
  primaryType: string;
}

/** 签名端口构造参数（缺省读宿主全局）。 */
export interface HyperliquidSigningOptions {
  getEthers?: (() => HlEthersLike | null) | undefined;
  getContracts?: (() => HlContractsPort | null) | undefined;
  translate?: HlTranslate | undefined;
}

/** 签名端口：nonce 单调递增、动作哈希、L1 / user-signed 两种签名。 */
export interface HyperliquidSigning {
  nextHlNonce(): number;
  addressTo20Bytes(addr: unknown): Uint8Array;
  computeHlActionHash(
    action: unknown,
    nonce: number | string | bigint,
    vaultAddress?: string | null,
    expiresAfter?: number | string | null
  ): string;
  signHlL1Action(args: HlL1ActionSignArgs): Promise<HlSignedL1Action>;
  signHlUserSignedAction(args: HlUserActionSignArgs): Promise<HlSignedUserAction>;
}

function readGlobal(name: string): unknown {
  try {
    const g = globalThis as unknown as Record<string, unknown>;
    if (typeof globalThis !== 'undefined' && g[name]) return g[name];
    const w = window as unknown as Record<string, unknown>;
    if (typeof window !== 'undefined' && w[name]) return w[name];
  } catch (_) {}
  return null;
}

function defaultGetEthers(): HlEthersLike | null {
  return readGlobal('ethers') as HlEthersLike | null;
}

function defaultGetContracts(): HlContractsPort | null {
  return contractsApi as unknown as HlContractsPort;
}

function defaultTranslate(zh: string, en: string): string {
  const st = readGlobal('state') as { lang?: string; currentLang?: string } | null;
  const lang = (st && (st.lang || st.currentLang)) || 'zh';
  return lang === 'en' ? en : zh;
}

export function createHyperliquidSigning({
  getEthers = defaultGetEthers,
  getContracts = defaultGetContracts,
  translate = defaultTranslate
}: HyperliquidSigningOptions = {}): HyperliquidSigning {
  let lastNonce = 0;

  function nextHlNonce(): number {
    const now = Date.now();
    lastNonce = now > lastNonce ? now : lastNonce + 1;
    return lastNonce;
  }

  function addressTo20Bytes(addr: unknown): Uint8Array {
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

  function computeHlActionHash(
    action: unknown,
    nonce: number | string | bigint,
    vaultAddress: string | null = null,
    expiresAfter: number | string | null = null
  ): string {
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
      writeU64BE(packed, offset, BigInt(expiresAfter as number | string | bigint));
    }

    return ethers.keccak256(packed);
  }

  async function signHlL1Action({
    wallet,
    action,
    nonce = null,
    vaultAddress = null,
    expiresAfter = null,
    isMainnet = true
  }: HlL1ActionSignArgs): Promise<HlSignedL1Action> {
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

  async function signHlUserSignedAction({
    wallet,
    action,
    payloadTypes,
    primaryType
  }: HlUserActionSignArgs): Promise<HlSignedUserAction> {
    const contracts = getContracts();
    if (!contracts || typeof contracts.signEvmTypedDataUnified !== 'function') {
      throw new Error('EVM typed-data signer unavailable');
    }
    const payload: Record<string, unknown> = {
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
