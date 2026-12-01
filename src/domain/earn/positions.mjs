// Domain 层 · Earn EVM 持仓整形（Aave V3 / Ethena sUSDe / ERC-4626 / stETH / kHYPE）。
// 依赖规则：不得依赖 UI / Chains / Infra。RPC 读取、Multicall3 编码与字槽截取在调用方（Chains 端口）；
// 本层只把已解码的原始值整形成持仓视图对象，阈值/状态/文案由这里统一决定，绝不用默认值伪造余额。
import { baseUnitsToNumber } from '../amounts/base-units.mjs';

/** 各头寸的展示阈值（低于该值视为尘埃，不展示）。 */
export const EVM_POSITION_DUST = Object.freeze({
  STANDARD: 0.0001,
  TINY: 0.00001
});

const DEFAULT_T = (_zh, en) => en;

function readRaw(raw) {
  return raw === undefined || raw === null ? '0' : String(raw);
}

function amountOf(raw, decimals) {
  return baseUnitsToNumber(readRaw(raw), decimals);
}

/**
 * 把已解码的链上读数整形成持仓数组（顺序：ETH 组 -> Base -> Arbitrum -> Arc -> HyperEVM）。
 *
 * @param {object} args
 * @param {object|null} args.eth  ETH 组读数（旧层解码 Multicall3 结果后传入；null 表示整组读取失败）
 * @param {string|null} args.eth.stEthRaw / aEthUsdcRaw / aEthWethRaw / susdeSharesRaw / underlyingCooldownRaw
 * @param {number} args.eth.cooldownEnd / cooldownDuration
 * @param {string|null} args.baseAaveRaw / arbAaveRaw / arcSharesRaw / hypeRaw
 * @param {(poolId: string) => object|null} args.resolvePool 池子元数据查询（注入，避免本层依赖池表）
 * @param {number} args.nowSec 判定冷却状态的“当前秒”（注入，便于已知答案测试）
 * @param {(zh: string, en: string) => string} args.t 文案函数
 */
export function shapeEvmStakingPositions({
  eth = null,
  baseAaveRaw = null,
  arbAaveRaw = null,
  arcSharesRaw = null,
  hypeRaw = null,
  resolvePool = null,
  nowSec = 0,
  t = DEFAULT_T
} = {}) {
  const positions = [];
  const findPool = typeof resolvePool === 'function' ? resolvePool : () => null;
  const now = Number.isFinite(Number(nowSec)) ? Number(nowSec) : 0;

  if (eth && typeof eth === 'object') {
    const stEthAmt = amountOf(eth.stEthRaw, 18);
    if (stEthAmt > EVM_POSITION_DUST.TINY) {
      positions.push({
        type: 'liquid_lst',
        poolId: 'lido_steth',
        chain: 'eth',
        symbol: 'stETH',
        outSymbol: 'ETH',
        amount: stEthAmt,
        rawAmount: readRaw(eth.stEthRaw),
        decimals: 18,
        canExit: true,
        title: 'Lido Staked ETH',
        subtitle: t('可随时在链上兑换回 ETH', 'Exit stETH to ETH anytime')
      });
    }
    const aEthUsdcAmt = amountOf(eth.aEthUsdcRaw, 6);
    if (aEthUsdcAmt > EVM_POSITION_DUST.STANDARD) {
      positions.push({
        type: 'aave_v3',
        poolId: 'aave_eth_usdc',
        chain: 'eth',
        symbol: 'USDC',
        outSymbol: 'aEthUSDC',
        amount: aEthUsdcAmt,
        rawAmount: readRaw(eth.aEthUsdcRaw),
        decimals: 6,
        canWithdraw: true,
        title: 'Aave V3 Ethereum USDC',
        subtitle: t('计息存款，随时可提取', 'Earning yield — withdraw anytime')
      });
    }
    const aEthWethAmt = amountOf(eth.aEthWethRaw, 18);
    if (aEthWethAmt > EVM_POSITION_DUST.TINY) {
      positions.push({
        type: 'aave_v3',
        poolId: 'aave_eth_weth',
        chain: 'eth',
        symbol: 'WETH',
        outSymbol: 'aEthWETH',
        amount: aEthWethAmt,
        rawAmount: readRaw(eth.aEthWethRaw),
        decimals: 18,
        canWithdraw: true,
        title: 'Aave V3 Ethereum ETH',
        subtitle: t('计息存款，随时可提取', 'Earning yield — withdraw anytime')
      });
    }

    const susdeSharesRaw = readRaw(eth.susdeSharesRaw);
    const susdeAmt = amountOf(susdeSharesRaw, 18);
    const underlyingCooldownAmt = amountOf(eth.underlyingCooldownRaw, 18);
    const cooldownEnd = Number.isFinite(Number(eth.cooldownEnd)) ? Number(eth.cooldownEnd) : 0;
    const cooldownDuration = Number.isFinite(Number(eth.cooldownDuration)) ? Number(eth.cooldownDuration) : 604800;
    if (susdeAmt > EVM_POSITION_DUST.STANDARD || underlyingCooldownAmt > EVM_POSITION_DUST.STANDARD) {
      const canUnstakeCooldown = underlyingCooldownAmt > EVM_POSITION_DUST.STANDARD && now >= cooldownEnd;
      const waitingCooldown = underlyingCooldownAmt > EVM_POSITION_DUST.STANDARD && now < cooldownEnd;
      const needsCooldown = cooldownDuration > 0 && susdeAmt > EVM_POSITION_DUST.STANDARD && !canUnstakeCooldown;
      positions.push({
        type: 'erc4626',
        poolId: 'ethena_susde',
        chain: 'eth',
        symbol: canUnstakeCooldown || waitingCooldown ? 'USDe' : 'sUSDe',
        outSymbol: 'USDe',
        amount: susdeAmt > EVM_POSITION_DUST.STANDARD ? susdeAmt : underlyingCooldownAmt,
        sharesRaw: susdeSharesRaw,
        cooldownEnd,
        cooldownDuration,
        underlyingCooldownAmount: underlyingCooldownAmt,
        canRedeem: cooldownDuration === 0 && susdeAmt > EVM_POSITION_DUST.STANDARD,
        canUnstakeCooldown,
        needsCooldown,
        title: 'Ethena Staked USDe',
        subtitle: canUnstakeCooldown
          ? t(`冷却已完成 (${underlyingCooldownAmt.toFixed(2)} USDe 可领取)`, `Cooldown ready (${underlyingCooldownAmt.toFixed(2)} USDe claimable)`)
          : waitingCooldown
            ? t(`冷却解锁中 (${underlyingCooldownAmt.toFixed(2)} USDe)`, `Cooldown in progress (${underlyingCooldownAmt.toFixed(2)} USDe)`)
            : (cooldownDuration > 0 ? t('点击发起解质押冷却', 'Initiate unstake cooldown') : t('随时可赎回 USDe', 'Redeem anytime'))
      });
    }
  }

  const pushAave = (rawHex, poolId, decimals, symbol, title) => {
    if (rawHex === undefined || rawHex === null || rawHex === '') return;
    const raw = readRaw(rawHex);
    const amt = amountOf(raw, decimals);
    if (!(amt > EVM_POSITION_DUST.STANDARD)) return;
    const pool = findPool(poolId);
    positions.push({
      type: 'aave_v3',
      poolId,
      chain: (pool && pool.chain) || 'base',
      symbol,
      outSymbol: (pool && pool.outSymbol) || symbol,
      amount: amt,
      rawAmount: raw,
      decimals,
      canWithdraw: true,
      title,
      subtitle: t('计息存款，随时可提取', 'Earning yield — withdraw anytime')
    });
  };

  pushAave(baseAaveRaw, 'aave_base_usdc', 6, 'USDC', 'Aave V3 Base USDC');
  pushAave(arbAaveRaw, 'aave_arb_usdc', 6, 'USDC', 'Aave V3 Arbitrum USDC');

  if (arcSharesRaw !== undefined && arcSharesRaw !== null && arcSharesRaw !== '') {
    const sharesRaw = readRaw(arcSharesRaw);
    const sharesAmt = amountOf(sharesRaw, 18);
    if (sharesAmt > EVM_POSITION_DUST.STANDARD) {
      const pool = findPool('arc_steak_usdc');
      const rate = pool && pool.rate > 0 ? (1 / pool.rate) : 1;
      positions.push({
        type: 'erc4626',
        poolId: 'arc_steak_usdc',
        chain: 'arc',
        symbol: 'USDC',
        outSymbol: 'steakUSDC',
        amount: sharesAmt * rate,
        sharesAmount: sharesAmt,
        sharesRaw,
        canRedeem: true,
        title: 'Steakhouse Prime (Arc)',
        subtitle: t('ERC-4626 凭证，可随时赎回 USDC', 'ERC-4626 vault — redeem USDC anytime')
      });
    }
  }

  if (hypeRaw !== undefined && hypeRaw !== null && hypeRaw !== '') {
    const raw = readRaw(hypeRaw);
    const amt = amountOf(raw, 18);
    if (amt > EVM_POSITION_DUST.TINY) {
      positions.push({
        type: 'liquid_lst',
        poolId: 'hyper_khype',
        chain: 'hype',
        symbol: 'kHYPE',
        outSymbol: 'HYPE',
        amount: amt,
        rawAmount: raw,
        decimals: 18,
        canExit: true,
        title: 'Kinetiq kHYPE',
        subtitle: t('可随时兑换回 HYPE', 'Exit kHYPE to HYPE anytime')
      });
    }
  }

  return positions;
}
