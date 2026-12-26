/**
 * Chains · Hyperliquid 常量与 EIP-712 域/类型（签名与请求共用，纯数据）。
 * 依赖规则：Chains 不依赖 UI / Domain / Infra。
 */

export const HL_API_URL = 'https://api.hyperliquid.xyz';
export const HL_DEFAULT_TIMEOUT_MS = 10_000;
export const HL_MIN_ORDER_USD = 10;
export const HL_ARB_BRIDGE2_ADDRESS = '0x2df1c51e09aecf9cacb7bc98cb1742757f163df7';
export const HL_ARB_USDC_ADDRESS = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
export const HL_ARB_BRIDGE_MIN_USDC = 5;
export const HL_ARB_MIN_ETH_GAS = 0.0002;
export const HL_WITHDRAW_MIN_USDC = 2;
export const HL_WITHDRAW_FEE_USDC = 1;
export const HL_ONECLICK_SPOT_USDC_ASSET_ID = '1cs_v1:hypercore:hip1:0x6d1e7cde53ba9467b783cb7c530ce054';
export const HL_SIGNATURE_CHAIN_ID = '0x66eee';
import { ZERO_ADDRESS } from '../../shared/assets.ts';
export { ZERO_ADDRESS };
export const PINNED_COINS = ['BTC', 'ETH', 'SOL', 'NEAR', 'HYPE'];

export const HL_EIP712_L1_DOMAIN = {
  name: 'Exchange',
  version: '1',
  chainId: 1337,
  verifyingContract: ZERO_ADDRESS
};

export const HL_EIP712_USER_DOMAIN = {
  name: 'HyperliquidSignTransaction',
  version: '1',
  chainId: 421614,
  verifyingContract: ZERO_ADDRESS
};

export const HL_AGENT_EIP712_TYPES = {
  Agent: [
    { name: 'source', type: 'string' },
    { name: 'connectionId', type: 'bytes32' }
  ]
};

export const HL_USD_CLASS_TRANSFER_TYPES = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'amount', type: 'string' },
  { name: 'toPerp', type: 'bool' },
  { name: 'nonce', type: 'uint64' }
];

export const HL_WITHDRAW_TYPES = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'destination', type: 'string' },
  { name: 'amount', type: 'string' },
  { name: 'time', type: 'uint64' }
];

export const HL_SPOT_SEND_TYPES = [
  { name: 'hyperliquidChain', type: 'string' },
  { name: 'destination', type: 'string' },
  { name: 'token', type: 'string' },
  { name: 'amount', type: 'string' },
  { name: 'time', type: 'uint64' }
];
