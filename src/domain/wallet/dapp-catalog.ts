import { NEARCOM_ORIGIN } from '../../shared/endpoints.ts';
// Domain 层 · 内置 DApp 浏览器目录（纯数据：仅名称/网址/链标签，无报价、无余额、无地址）。
// 迁移自 src/dapp-browser.js 的 DAPP_CATALOG（已删除）；渲染由 Preact 独占。
const DAPP_CATALOG = [
  {
    id: 'intents',
    name: 'NEAR Intents',
    url: NEARCOM_ORIGIN,
    chain: 'NEAR',
    category: 'bridge',
    badge: 'NEAR',
    descZh: 'NEAR 官方全链意图交易与跨链闪兑终端',
    descEn: 'Official NEAR Intents cross-chain trading terminal'
  },
  {
    id: 'rhea',
    name: 'Rhea Finance',
    url: 'https://app.rhea.finance',
    chain: 'NEAR',
    category: 'defi',
    badge: 'NEAR',
    descZh: 'NEAR 生态一站式去中心化交易、流动性与借贷平台',
    descEn: 'All-in-one NEAR DEX, liquidity & lending hub'
  },
  {
    id: 'linear',
    name: 'LiNEAR Protocol',
    url: 'https://app.linearprotocol.org',
    chain: 'NEAR',
    category: 'stake',
    badge: 'NEAR',
    descZh: 'NEAR 生态领先流动性质押协议 (LiNEAR)',
    descEn: 'Leading NEAR liquid staking protocol'
  },
  {
    id: 'hyperliquid',
    name: 'Hyperliquid',
    url: 'https://app.hyperliquid.xyz',
    chain: 'EVM',
    category: 'perp',
    badge: 'EVM',
    descZh: '高性能链上订单簿永续合约交易所',
    descEn: 'High-performance on-chain orderbook perpetuals'
  },
  {
    id: 'uniswap',
    name: 'Uniswap',
    url: 'https://app.uniswap.org',
    chain: 'EVM',
    category: 'dex',
    badge: 'EVM',
    descZh: '以太坊与多链龙头 AMM 去中心化交易所',
    descEn: 'Multi-chain AMM decentralized exchange'
  },
  {
    id: 'aave',
    name: 'Aave',
    url: 'https://app.aave.com',
    chain: 'EVM',
    category: 'lend',
    badge: 'EVM',
    descZh: 'EVM 多链主流流动性借贷协议',
    descEn: 'Leading EVM decentralized lending market'
  },
  {
    id: 'cowswap',
    name: 'CoW Swap',
    url: 'https://swap.cow.fi',
    chain: 'EVM',
    category: 'dex',
    badge: 'EVM',
    descZh: 'EVM 抗 MEV 意图聚合交易与限价单协议',
    descEn: 'MEV-protected EVM intent DEX & limit orders'
  },
  {
    id: 'pancakeswap',
    name: 'PancakeSwap',
    url: 'https://pancake.xyz',
    chain: 'EVM',
    category: 'dex',
    badge: 'EVM',
    descZh: 'BNB Chain 与多链 DEX 及收益农场',
    descEn: 'Multi-chain DEX & yield ecosystem'
  },
  {
    id: 'aerodrome',
    name: 'Aerodrome',
    url: 'https://aerodrome.finance',
    chain: 'EVM',
    category: 'dex',
    badge: 'EVM',
    descZh: 'Base 网络核心 ve(3,3) 流动性中心',
    descEn: 'Central trading & liquidity marketplace on Base'
  },
  {
    id: 'jupiter',
    name: 'Jupiter',
    url: 'https://jup.ag',
    chain: 'Solana',
    category: 'dex',
    badge: 'SOL',
    descZh: 'Solana 旗舰级聚合交易、限价单与永续平台',
    descEn: 'Solana premier swap aggregator & trading suite'
  },
  {
    id: 'raydium',
    name: 'Raydium',
    url: 'https://raydium.io/swap/',
    chain: 'Solana',
    category: 'dex',
    badge: 'SOL',
    descZh: 'Solana 链上高流动性 AMM 与 LaunchLab',
    descEn: 'On-chain AMM & liquidity provider on Solana'
  },
  {
    id: 'kamino',
    name: 'Kamino',
    url: 'https://kamino.com',
    chain: 'Solana',
    category: 'lend',
    badge: 'SOL',
    descZh: 'Solana 自动化流动性金库与杠杆借贷',
    descEn: 'Automated liquidity vaults & lending on Solana'
  }
];

export { DAPP_CATALOG };
