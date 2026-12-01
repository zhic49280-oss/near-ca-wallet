// Chains · WalletConnect EVM 端口（Domain 计划对象 → 真实签名 / 广播）。
// 边界：私钥只在 chains.evm 签名器内被读取；本模块只转交计划对象与注入的旧层动作
// （余额预检 / 设备验证 / 盲签确认 / 活动记录），返回值只有签名 / 交易哈希。
// 依赖规则：不 import UI / Domain / 旧分片，全部能力由组合根注入。

export function createEvmWcPorts({
  wallet,
  chains,
  contracts = null,
  loadEthers = null,
  ensureSigningKeys = null,
  confirmSecurity = null,
  confirmBlind = null,
  recordActivity = null,
  requestMpc = null,
  translate = (zh) => zh
} = {}) {
  const evm = chains && chains.evm;
  if (!evm || typeof evm.signWcPersonalMessage !== 'function') {
    const err = new Error('WalletConnect EVM signer unavailable');
    err.code = 'WC_CHAINS_UNAVAILABLE';
    throw err;
  }
  const ethersLib = async () => {
    const lib = typeof loadEthers === 'function' ? await loadEthers() : null;
    if (!lib) throw new Error(translate('EVM 签名库不可用', 'EVM signer unavailable'));
    return lib;
  };

  return {
    /** 转账前本地余额预检（含 Gas 预留），不足即抛错，不打网络。 */
    validateBalance: (plan) => {
      if (!contracts || typeof contracts.validateSufficientChainBalance !== 'function') return undefined;
      return contracts.validateSufficientChainBalance({
        wallet,
        chain: plan.chainKey,
        tokenSymbol: plan.symbol || 'ETH',
        amount: Number(plan.valueNative),
        isNative: true,
        allowZeroAmount: true
      });
    },
    /** 设备原生验证门 + 派生私钥自愈；返回 false 表示用户取消（Domain 保持请求待处理）。 */
    confirmRequest: async () => {
      if (typeof confirmSecurity !== 'function') {
        const err = new Error('WalletConnect security gate unavailable');
        err.code = 'WC_SECURITY_PORT_MISSING';
        throw err;
      }
      if (!(await confirmSecurity(wallet, translate('批准 WalletConnect DApp 请求', 'Approve WalletConnect request')))) return false;
      if (typeof ensureSigningKeys === 'function') await ensureSigningKeys(wallet);
      return true;
    },
    /** eth_sign 盲签二次确认；缺确认端口时按拒绝处理（绝不放行）。 */
    confirm: (plan) => {
      if (typeof confirmBlind !== 'function') return false;
      return confirmBlind(
        translate(
          `此请求要求对原始十六进制摘要进行盲签（eth_sign），可能导致资产被盗：\n${String(plan.message || '')}\n\n仅在完全信任该应用时继续。`,
          `This request asks for raw blind signing (eth_sign), which can drain your assets:\n${String(plan.message || '')}\n\nContinue only if you fully trust this DApp.`
        ),
        {
          danger: true,
          title: translate('⚠️ 高危盲签确认', '⚠️ High-Risk Blind Sign'),
          confirmText: translate('确认盲签', 'Confirm Blind Sign'),
          cancelText: translate('拒绝', 'Reject')
        }
      );
    },
    signEvmMessage: async (plan) => (await evm.signWcPersonalMessage({
      ethers: await ethersLib(),
      wallet,
      message: plan.message,
      requestMpcSignature: requestMpc
    })).signature,
    signEvmTypedData: async (plan) => (await evm.signWcTypedData({
      ethers: await ethersLib(),
      wallet,
      domain: plan.domain,
      types: plan.types,
      value: plan.value,
      requestMpcSignature: requestMpc
    })).signature,
    sendEvmTransaction: async (plan) => {
      const txRes = await contracts.sendEvmContractCall({
        wallet,
        mode: 'mpc',
        chainKey: plan.chainKey,
        to: plan.to,
        data: plan.data,
        value: plan.valueWei,
        gasLimit: plan.gasLimit
      });
      return txRes.txHash;
    },
    recordActivity: (plan, txHash) => {
      if (!txHash || typeof recordActivity !== 'function') return;
      const sym = plan.symbol || 'ETH';
      recordActivity(wallet, {
        type: 'send', symbol: sym, chain: plan.chainKey, amount: Number(plan.valueNative),
        to: plan.to || '', txHash, title: `WalletConnect · ${sym}`
      });
    },
    switchEvmChain: (plan) => {
      const supported = contracts && contracts.EVM_CHAINS
        ? Object.values(contracts.EVM_CHAINS).some((c) => c && c.chainId === plan.targetChainIdNum)
        : false;
      if (!supported) {
        const err = new Error(translate(`不支持切换到网络 chainId: ${plan.targetChainId}`, `Unsupported target chainId: ${plan.targetChainId}`));
        err.code = 4902;
        throw err;
      }
      return null;
    }
  };
}
