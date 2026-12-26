import { PRL_NEAR_ASSET_ID, PRL_PEARL_ASSET_ID, QTC_NEAR_ASSET_ID, QTC_ORIGIN_ASSET_ID } from '../../shared/assets.ts';
// Chains 层 · near.com 机密意图（1CS confidential）链上事实与消息构造：
// - near.com 链名 / 机密资产 ID 归一（唯一一份资产别名表）；
// - NEP-413 机密意图的字段校验、收款人/校验合约核对、签名载荷组装。
// 边界：不发起任何网络请求、不持私钥；签名能力（signNep413）与文案翻译（translate）全部注入。
// 私钥只作为参数透传给注入的签名端口，本模块不缓存、不落盘、不记录。

import type { NearTranslate } from './transfer.ts';

/** 机密意图的校验合约（near.com 1CS 侧恒定）。 */
export const CONFIDENTIAL_VERIFYING_CONTRACT = 'intents.far';

/** 机密意图校验失败（带稳定 code，供调用方本地化与分支处理）。 */
export class ConfidentialIntentError extends Error {
  declare code: string;

  constructor(code: string, message?: string) {
    super(message || code);
    this.name = 'ConfidentialIntentError';
    this.code = code;
  }
}

/** 本地区块链标识 → near.com 链名。未收录的保持原样（小写）。 */
export const NEARCOM_CHAIN_NAME_MAP = Object.freeze({
  near: 'near',
  prl: 'prl',
  qtc: 'qtc',
  sol: 'solana',
  btc: 'bitcoin',
  eth: 'eth',
  base: 'base',
  arb: 'arbitrum',
  bsc: 'bsc',
  op: 'optimism',
  pol: 'polygon',
  avax: 'avalanche',
  hood: 'hood',
  tron: 'tron',
  ton: 'ton',
  sui: 'sui',
  aptos: 'aptos',
  doge: 'dogecoin',
  xrp: 'xrpledger'
});

export function mapNearcomChainName(blockchain: unknown): string {
  const bc = String(blockchain || '').trim().toLowerCase();
  return NEARCOM_CHAIN_NAME_MAP[bc as keyof typeof NEARCOM_CHAIN_NAME_MAP] || bc;
}

/** 机密资产规范 ID（NEP-141 形式；1cs_v1 前缀在入参侧被剥掉）。 */
export const CONFIDENTIAL_ASSET = Object.freeze({
  PEARL: PRL_PEARL_ASSET_ID,
  QTC: QTC_ORIGIN_ASSET_ID
});

/** 同一资产的已知别名 → 规范 ID。新增别名只改这里。 */
export const CONFIDENTIAL_ASSET_ALIASES = Object.freeze({
  PRL_PEARL_ASSET_ID: CONFIDENTIAL_ASSET.PEARL,
  PRL_NEAR_ASSET_ID: CONFIDENTIAL_ASSET.PEARL,
  'prl.omft.near': CONFIDENTIAL_ASSET.PEARL,
  QTC_ORIGIN_ASSET_ID: CONFIDENTIAL_ASSET.QTC,
  QTC_NEAR_ASSET_ID: CONFIDENTIAL_ASSET.QTC,
  'qtc.omft.near': CONFIDENTIAL_ASSET.QTC
});

/**
 * 把任意代币描述解析成机密路由可用的 NEP-141/NEP-245 资产 ID。
 * `resolveAssetId` 由调用方注入（1Click 资产解析），缺省时退化为原值。
 */
export function toConfidentialAssetId(
  tokenOrAssetId: unknown,
  blockchainHint = '',
  resolveAssetId: ((tokenOrAssetId: unknown, blockchainHint: string) => unknown) | null = null
): string {
  const raw = typeof tokenOrAssetId === 'object' && tokenOrAssetId
    ? String((tokenOrAssetId as { assetId?: unknown }).assetId || '')
    : String(tokenOrAssetId || '');
  const aliased = CONFIDENTIAL_ASSET_ALIASES[raw.trim().toLowerCase() as keyof typeof CONFIDENTIAL_ASSET_ALIASES];
  if (aliased) return aliased;
  const resolved = String(
    (typeof resolveAssetId === 'function' ? resolveAssetId(tokenOrAssetId, blockchainHint) : raw) || ''
  );
  if (resolved.toLowerCase().startsWith('1cs_v1:near:nep141:')) {
    return resolved.slice('1cs_v1:near:'.length);
  }
  return resolved;
}

/** 入金/提现时的路由资产：NEAR 上的 PRL/QTC 走 1cs_v1 包裹形式。 */
export function toConfidentialRoutingAsset(confidentialAssetId: unknown, chainName: unknown): string {
  const asset = String(confidentialAssetId || '').trim();
  const chain = String(chainName || '').trim().toLowerCase();
  if (chain === 'near' && asset === CONFIDENTIAL_ASSET.QTC) return `1cs_v1:near:${CONFIDENTIAL_ASSET.QTC}`;
  if (chain === 'near' && asset === CONFIDENTIAL_ASSET.PEARL) return `1cs_v1:near:${CONFIDENTIAL_ASSET.PEARL}`;
  return asset;
}

/** 请求幂等键（UUIDv4）。只允许安全 CSPRNG，绝不回退 Math.random。 */
export function generateConfidentialUuidV4(): string {
  const webCrypto = (typeof globalThis !== 'undefined' && globalThis.crypto) ? globalThis.crypto : null;
  if (webCrypto && typeof webCrypto.randomUUID === 'function') {
    return webCrypto.randomUUID();
  }
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    throw new Error('Secure CSPRNG unavailable (crypto.randomUUID / crypto.getRandomValues required)');
  }
  const rnd = webCrypto.getRandomValues(new Uint8Array(16));
  rnd[6] = (rnd[6] & 0x0f) | 0x40;
  rnd[8] = (rnd[8] & 0x3f) | 0x80;
  const hex = Array.from(rnd, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function intentFail(code: string, zh: string, en: string, translate: NearTranslate | null): never {
  const message = typeof translate === 'function' ? translate(zh, en) : en;
  throw new ConfidentialIntentError(code, message);
}

/** 机密意图有效载荷（NEP-413 message/nonce/recipient）。 */
export interface ConfidentialIntentPayload {
  message: string;
  nonce: string;
  recipient: string;
  [field: string]: unknown;
}

/** near.com 下发的 NEP-413 意图包装。 */
export interface ConfidentialGeneratedIntent {
  standard?: unknown;
  payload?: ConfidentialIntentPayload | null;
}

/**
 * 校验 near.com 下发的 NEP-413 机密意图，返回其 payload。
 * - 必须是 nep413 标准且字段齐全；
 * - recipient（校验合约）必须等于期望合约；
 * - expectedRecipient 非空时，意图里第一个 transfer 的 receiver_id 必须一致（防中间人改收款地址）。
 */
/** `assertConfidentialIntentPayload` 入参。 */
export interface ConfidentialIntentParams {
  generatedIntent?: ConfidentialGeneratedIntent | null;
  expectedRecipient?: string;
  expectedContract?: string;
}

/** 文案翻译注入（可选；缺省用英文）。 */
export interface ConfidentialTranslateOptions {
  translate?: NearTranslate | null;
}

export function assertConfidentialIntentPayload({
  generatedIntent = null,
  expectedRecipient = '',
  expectedContract = CONFIDENTIAL_VERIFYING_CONTRACT
}: ConfidentialIntentParams = {}, { translate = null }: ConfidentialTranslateOptions = {}): ConfidentialIntentPayload {
  if (!generatedIntent || generatedIntent.standard !== 'nep413' || !generatedIntent.payload) {
    intentFail('CONFIDENTIAL_INTENT_INVALID', '无效的 NEP-413 机密意图负载', 'Invalid confidential NEP-413 intent payload', translate);
  }
  const payload = generatedIntent.payload;
  if (typeof payload.message !== 'string' || !payload.nonce || !payload.recipient) {
    intentFail('CONFIDENTIAL_INTENT_MISSING_FIELDS', '机密意图消息字段缺失', 'Confidential intent payload missing required fields', translate);
  }
  if (expectedContract && payload.recipient !== expectedContract) {
    intentFail(
      'CONFIDENTIAL_INTENT_CONTRACT_MISMATCH',
      `机密意图校验合约不匹配: ${payload.recipient}`,
      `Confidential intent recipient mismatch: ${payload.recipient}`,
      translate
    );
  }
  if (expectedRecipient) {
    let parsedMsg: { intents?: Array<{ intent?: unknown; receiver_id?: unknown }> } | null = null;
    try { parsedMsg = JSON.parse(payload.message); } catch (_) { parsedMsg = null; }
    const transferAct = parsedMsg && Array.isArray(parsedMsg.intents) ? parsedMsg.intents[0] : null;
    if (!transferAct || transferAct.intent !== 'transfer' || transferAct.receiver_id !== expectedRecipient) {
      intentFail('CONFIDENTIAL_INTENT_RECEIVER_MISMATCH', '机密意图收款地址校验失败', 'Confidential intent receiver mismatch', translate);
    }
  }
  return payload;
}

/**
 * 签名 near.com 下发的 NEP-413 机密意图。
 * 私钥只透传给注入的签名端口（`signNep413`），本模块不保存。
 */
/** 注入的 NEP-413 签名端口（只返回签名与公钥）。 */
export interface ConfidentialSignerPort {
  (params: {
    message: string;
    recipient: string;
    nonceBytes: unknown;
    nearPrivateSeedHex: string;
    nearPublicKey: string;
  }): Promise<{ publicKey?: unknown; signature?: unknown }>;
}

/** `signConfidentialNep413Intent` 入参。 */
export interface ConfidentialSignIntentParams extends ConfidentialIntentParams {
  nearPrivateSeedHex?: string;
  nearPublicKey?: string;
  signNep413?: ConfidentialSignerPort | null;
  translate?: NearTranslate | null;
}

/** 签名后的机密意图（standard + payload + 公钥/签名）。 */
export interface ConfidentialSignedIntent {
  standard: 'nep413';
  payload: { message: string; nonce: string; recipient: string };
  public_key: unknown;
  signature: unknown;
}

export async function signConfidentialNep413Intent({
  generatedIntent = null,
  expectedRecipient = '',
  expectedContract = CONFIDENTIAL_VERIFYING_CONTRACT,
  nearPrivateSeedHex = '',
  nearPublicKey = '',
  signNep413 = null,
  translate = null
}: ConfidentialSignIntentParams = {}): Promise<ConfidentialSignedIntent> {
  const payload = assertConfidentialIntentPayload(
    { generatedIntent, expectedRecipient, expectedContract },
    { translate }
  );
  if (typeof signNep413 !== 'function') {
    throw new ConfidentialIntentError(
      'CONFIDENTIAL_SIGNER_UNAVAILABLE',
      typeof translate === 'function' ? translate('NEP-413 签名引擎不可用', 'NEP-413 signer unavailable') : 'NEP-413 signer unavailable'
    );
  }
  const signed = await signNep413({
    message: payload.message,
    recipient: payload.recipient,
    nonceBytes: payload.nonce,
    nearPrivateSeedHex,
    nearPublicKey
  });
  return {
    standard: 'nep413',
    payload: {
      message: payload.message,
      nonce: payload.nonce,
      recipient: payload.recipient
    },
    public_key: signed.publicKey,
    signature: signed.signature
  };
}
