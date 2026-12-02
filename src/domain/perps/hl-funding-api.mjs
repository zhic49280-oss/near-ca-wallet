// Domain 层 · Hyperliquid 资金划转 / Arbitrum 提现与直充 / 1Click 跨链充值编排。
// 依赖规则：只依赖 Chains 适配器接口与注入的合约/意图/状态端口；私钥与签名严格留在 Chains。
import { formatHlUsdcAmount } from './hl-format.mjs';
import {
  HL_ARB_BRIDGE2_ADDRESS,
  HL_ARB_USDC_ADDRESS,
  HL_ARB_BRIDGE_MIN_USDC,
  HL_ARB_MIN_ETH_GAS,
  HL_WITHDRAW_MIN_USDC,
  HL_WITHDRAW_FEE_USDC,
  HL_ONECLICK_SPOT_USDC_ASSET_ID,
  HL_USD_CLASS_TRANSFER_TYPES,
  HL_WITHDRAW_TYPES
} from '../../chains/hyperliquid/index.mjs';

export function createHlFundingApi({
  chain,
  tr = (zh) => zh,
  getContracts = () => null,
  getState = () => null,
  getIntents = () => null
} = {}) {
  async function transferHlUsdClass({ wallet, amount, toPerp = true }) {
    if (!wallet) throw new Error(tr('钱包对象不可用', 'Wallet is required'));
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error(tr('请输入有效的划转数量', 'Enter a valid transfer amount'));
    }
    const amtStr = formatHlUsdcAmount(num);
    const nonce = chain.nextHlNonce();
    const { action, signature } = await chain.signHlUserSignedAction({
      wallet,
      action: {
        type: 'usdClassTransfer',
        amount: amtStr,
        toPerp: Boolean(toPerp),
        nonce
      },
      payloadTypes: HL_USD_CLASS_TRANSFER_TYPES,
      primaryType: 'HyperliquidTransaction:UsdClassTransfer'
    });
    const res = await chain.postHlExchange({ action, nonce, signature }, tr);
    return { ok: true, amount: amtStr, toPerp: Boolean(toPerp), response: res };
  }

  async function withdrawHlToArbitrum({ wallet, amount, destination = null, withdrawable = null }) {
    const contracts = getContracts();
    if (!wallet || !contracts) throw new Error(tr('钱包或签名引擎不可用', 'Wallet or signer unavailable'));
    const num = Number(amount);
    if (!Number.isFinite(num) || num < HL_WITHDRAW_MIN_USDC) {
      throw new Error(
        tr(
          `Hyperliquid 提现至 Arbitrum 最低 ${HL_WITHDRAW_MIN_USDC} USDC (协议手续费 ${HL_WITHDRAW_FEE_USDC} USDC)`,
          `Minimum withdrawal to Arbitrum is ${HL_WITHDRAW_MIN_USDC} USDC (${HL_WITHDRAW_FEE_USDC} USDC protocol fee)`
        )
      );
    }
    if (withdrawable !== null && withdrawable !== undefined) {
      const avail = Number(withdrawable);
      if (!Number.isFinite(avail) || num > avail) {
        throw new Error(
          tr(
            `可提现余额不足 (当前可用: $${Math.max(0, avail || 0).toFixed(2)} USDC)`,
            `Insufficient withdrawable USDC (available: $${Math.max(0, avail || 0).toFixed(2)} USDC)`
          )
        );
      }
    }
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const destAddr = destination || contracts.resolveWalletEvmSender(resolvedWallet);
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(destAddr || ''))) {
      throw new Error(tr('Arbitrum 收款地址无效', 'Invalid Arbitrum destination address'));
    }
    const time = chain.nextHlNonce();
    const amtStr = formatHlUsdcAmount(num);
    const { action, signature } = await chain.signHlUserSignedAction({
      wallet: resolvedWallet,
      action: {
        type: 'withdraw3',
        destination: destAddr,
        amount: amtStr,
        time
      },
      payloadTypes: HL_WITHDRAW_TYPES,
      primaryType: 'HyperliquidTransaction:Withdraw'
    });
    const res = await chain.postHlExchange({ action, nonce: time, signature }, tr);
    return { ok: true, amount: amtStr, destination: destAddr, response: res };
  }

  async function depositArbUsdcToHlBridge({ wallet, amount, arbUsdcBalance = null, arbEthBalance = null }) {
    const contracts = getContracts();
    const st = getState();
    if (!wallet || !contracts) throw new Error(tr('钱包或签名引擎不可用', 'Wallet or signer unavailable'));
    const num = Number(amount);
    if (!Number.isFinite(num) || num < HL_ARB_BRIDGE_MIN_USDC) {
      throw new Error(
        tr(
          `Arbitrum 直充最低 ${HL_ARB_BRIDGE_MIN_USDC} USDC，低于 ${HL_ARB_BRIDGE_MIN_USDC} USDC 将被合约永久丢失`,
          `Arbitrum deposit requires at least ${HL_ARB_BRIDGE_MIN_USDC} USDC (deposits under ${HL_ARB_BRIDGE_MIN_USDC} USDC are permanently lost)`
        )
      );
    }
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const usdcBal = arbUsdcBalance !== null && arbUsdcBalance !== undefined
      ? Number(arbUsdcBalance)
      : Number((st && typeof st.getWalletErc20Balance === 'function' ? st.getWalletErc20Balance(resolvedWallet, 'arb', HL_ARB_USDC_ADDRESS) : 0) || 0);
    if (!Number.isFinite(usdcBal) || usdcBal < num) {
      throw new Error(
        tr(
          `Arbitrum USDC 余额不足 (当前可用: ${Math.max(0, usdcBal || 0).toFixed(2)} USDC)`,
          `Insufficient Arbitrum USDC (available: ${Math.max(0, usdcBal || 0).toFixed(2)} USDC)`
        )
      );
    }
    const ethBal = arbEthBalance !== null && arbEthBalance !== undefined
      ? Number(arbEthBalance)
      : contracts.resolveWalletChainBalance(resolvedWallet, 'arb');
    if (!Number.isFinite(ethBal) || ethBal < HL_ARB_MIN_ETH_GAS) {
      throw new Error(
        tr(
          `Arbitrum 网络需使用 ETH 支付手续费 (当前可用: ${Math.max(0, ethBal || 0).toFixed(5)} ETH，需 >= ${HL_ARB_MIN_ETH_GAS} ETH)`,
          `Insufficient Arbitrum ETH for network fee (available: ${Math.max(0, ethBal || 0).toFixed(5)} ETH, need >= ${HL_ARB_MIN_ETH_GAS} ETH)`
        )
      );
    }
    const rawAmtStr = typeof amount === 'string' && /^\d+(\.\d+)?$/.test(amount.trim()) ? amount.trim() : num;
    const txRes = await contracts.executeEvmTransfer({
      wallet: resolvedWallet,
      chainKey: 'arb',
      toAddress: HL_ARB_BRIDGE2_ADDRESS,
      amount: rawAmtStr,
      tokenContract: HL_ARB_USDC_ADDRESS,
      decimals: 6,
      tokenBalance: usdcBal
    });
    return { ok: true, txHash: txRes.txHash, explorerUrl: txRes.explorerUrl, amount: num };
  }

  function isDirectOneClickOriginForHl(token) {
    if (!token) return false;
    const bc = String(token.blockchain || '').toLowerCase();
    const rawId = String(token.assetId || '').trim();
    const lowId = rawId.toLowerCase();
    if (['prl', 'qtc', 'arc', 'hood'].includes(bc)) return false;
    if (lowId.includes('prl.omft.near') || lowId.includes('qtc.omft.near') || lowId.includes('1cs_v1:prl:')) return false;
    if (/^(nep141:|nep245:|1cs_v1:)/i.test(rawId)) return true;
    const intents = getIntents();
    if (intents && typeof intents.resolveOneClickAssetId === 'function') {
      const resolved = intents.resolveOneClickAssetId(token, bc);
      return /^(nep141:|nep245:|1cs_v1:)/i.test(String(resolved || ''));
    }
    return false;
  }

  async function quoteOneClickDepositToHlSpot({ wallet, originToken, amount, slippageBps = 100, dry = true, refundTo = null }) {
    const intents = getIntents();
    const contracts = getContracts();
    if (!intents || !contracts) throw new Error('Routing engine unavailable');
    if (!wallet || !originToken || !originToken.assetId) {
      return { ok: false, error: tr('请选择跨链充值源代币', 'Select a valid origin token') };
    }
    if (!isDirectOneClickOriginForHl(originToken)) {
      return {
        ok: false,
        unsupportedDirect: true,
        error: tr(
          '该代币暂不支持直接跨链充值，请先在「闪兑」换为 USDC / NEAR / SOL',
          'Swap to USDC / NEAR / SOL first to deposit'
        )
      };
    }
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      return { ok: false, error: tr('请输入有效的充值数量', 'Enter a positive deposit amount') };
    }
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const hlRecipientRaw = contracts.resolveWalletEvmSender(resolvedWallet);
    if (!/^0x[0-9a-fA-F]{40}$/.test(String(hlRecipientRaw || ''))) {
      return { ok: false, error: tr('Hyperliquid EVM 账户地址不可用', 'Hyperliquid EVM address unavailable') };
    }
    const hlRecipient = String(hlRecipientRaw).toLowerCase();
    const nearAcct = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    const bc = String(originToken.blockchain || '').toLowerCase();
    const resolvedRefundRaw = refundTo || (
      bc === 'near' ? nearAcct :
      bc === 'sol' ? resolvedWallet.solAddress :
      bc === 'btc' ? resolvedWallet.btcAddress :
      hlRecipient
    );
    const resolvedRefund = /^0x[0-9a-fA-F]{40}$/.test(String(resolvedRefundRaw || ''))
      ? String(resolvedRefundRaw).toLowerCase()
      : resolvedRefundRaw;
    const resolvedOriginId = typeof intents.resolveOneClickAssetId === 'function'
      ? intents.resolveOneClickAssetId(originToken, bc)
      : originToken.assetId;
    const rawAmtStr = typeof amount === 'string' && /^\d+(\.\d+)?$/.test(amount.trim()) ? amount.trim() : num;
    const amountRaw = intents.toBaseUnits(rawAmtStr, originToken.decimals || 6);
    const quote = await intents.quoteIntentSwapOrWithdraw({
      originAsset: resolvedOriginId,
      originBlockchain: bc,
      destinationAsset: HL_ONECLICK_SPOT_USDC_ASSET_ID,
      destinationBlockchain: 'hypercore',
      amountRaw,
      slippageBps,
      recipient: hlRecipient,
      refundTo: resolvedRefund,
      nearAccountId: nearAcct,
      depositType: 'ORIGIN_CHAIN',
      recipientType: 'DESTINATION_CHAIN',
      dry
    });
    return { ...quote, hlRecipient, refundTo: resolvedRefund, amountRaw };
  }

  return {
    transferHlUsdClass,
    withdrawHlToArbitrum,
    depositArbUsdcToHlBridge,
    isDirectOneClickOriginForHl,
    quoteOneClickDepositToHlSpot
  };
}
