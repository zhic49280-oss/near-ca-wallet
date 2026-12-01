  // NEAR NEP-145 存储押金扫描/回收：纯逻辑在 src/domain/tools/near-storage.mjs，本层只做 Registry/RPC/签名注入与中英文案。
  // 视图已迁到 src/app/components/NearStoragePanel.jsx；桥接缺失时抛稳定 code（fail-closed，不伪造数据）。
  let _nearStorageTools = null;
  function getNearStorageTools() {
    if (_nearStorageTools) return _nearStorageTools;
    const fw = (typeof window !== 'undefined' && window.NearCAFramework) || (typeof globalThis !== 'undefined' && globalThis.NearCAFramework) || null;
    if (fw && fw.nearStorageTools && typeof fw.nearStorageTools.scanNearStorageDeposits === 'function') {
      return (_nearStorageTools = fw.nearStorageTools);
    }
    // bundle 的 IIFE 会把 window.NearCAFramework 覆盖成导出命名空间，Domain 工具由 NearStoragePanel.jsx 加载时挂到独立键。
    const bridged = (typeof globalThis !== 'undefined' && globalThis.__NEARCA_NEAR_STORAGE_TOOLS__) || null;
    if (bridged && typeof bridged.scanNearStorageDeposits === 'function') return (_nearStorageTools = bridged);
    // Node 旧测试/脚本：生成物 src/chain-contracts.js 与 src/domain 同级；浏览器无 require，走上面的桥。
    if (typeof require === 'function' && typeof __dirname === 'string') {
      try {
        return (_nearStorageTools = require(require('path').join(__dirname, 'domain', 'tools', 'near-storage.mjs')));
      } catch (_) {}
    }
    return null;
  }

  function requireNearStorageTools() {
    const tools = getNearStorageTools();
    if (tools) return tools;
    const err = new Error('NEAR tools domain unavailable');
    err.code = 'NEAR_TOOLS_BRIDGE_UNAVAILABLE';
    throw err;
  }

  function toNearStorageToolsError(err) {
    if (err && err.code === 'NEAR_TOOLS_BRIDGE_UNAVAILABLE') {
      return new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
    }
    const tools = getNearStorageTools();
    const mapped = tools && typeof tools.describeNearStorageError === 'function' ? tools.describeNearStorageError(err, t) : null;
    return mapped ? new Error(mapped) : err;
  }

  // 统一把 Domain 抛出的稳定 code 翻成用户文案（本层不重算任何押金/余额数值）。
  async function runNearStorageTools(run) {
    const tools = requireNearStorageTools();
    try {
      return await run(tools);
    } catch (err) {
      throw toNearStorageToolsError(err);
    }
  }

  function resolveNearStorageTokenMetaFor(contractId) {
    const registry = (typeof globalThis !== 'undefined' && globalThis.NearCATokens) || (typeof window !== 'undefined' && window.NearCATokens) || null;
    const dexTokens = (registry && registry.DEX_CHAIN_TOKENS && Array.isArray(registry.DEX_CHAIN_TOKENS.near)) ? registry.DEX_CHAIN_TOKENS.near : [];
    return requireNearStorageTools().resolveStorageTokenMeta({
      contractId,
      dexTokens,
      findTokenByAssetId: registry && typeof registry.findTokenByAssetId === 'function'
        ? (assetId, chain) => registry.findTokenByAssetId(assetId, chain)
        : null
    });
  }

  // 扫描 NEP-141 合约的 NEP-145 存储押金，并区分空账本（可注销回收）与有持仓（禁用）。
  async function scanNearReclaimableStorageAsync(nearAccountId) {
    const acct = String(nearAccountId || '').trim().toLowerCase();
    if (!acct) throw new Error(t('NEAR 账户地址不可用', 'NEAR account address unavailable'));
    return runNearStorageTools((tools) => tools.scanNearStorageDeposits({
      accountId: acct,
      fetchAccountTokens: (accountId) => fetchFastNearAccountFt(accountId, 4000),
      viewContractCall: (contractId, methodName, argsObj) => viewNearContractCall(contractId, methodName, argsObj),
      resolveTokenMeta: (contractId) => resolveNearStorageTokenMetaFor(contractId),
      fromBaseUnits
    }));
  }

  // 注销选中的零余额合约（storage_unregister: force=false）并回收 NEAR 存储押金。
  async function executeNearStorageReclaim({ wallet, contracts = [] } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    let list;
    try {
      list = requireNearStorageTools().normalizeReclaimContracts(contracts);
    } catch (err) {
      throw toNearStorageToolsError(err);
    }

    await ensureWalletSigningKeysAsync(wallet);
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(t('NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
    }

    return runNearStorageTools((tools) => tools.reclaimNearStorageDeposits({
      accountId,
      contracts: list,
      nearBalance: resolveWalletChainBalance(wallet, 'near'),
      viewContractCall: (contractId, methodName, argsObj) => viewNearContractCall(contractId, methodName, argsObj),
      ensureGas: (count, requiredNear) => validateSufficientChainBalance({
        wallet,
        chain: 'near',
        tokenSymbol: 'NEAR',
        amount: requiredNear,
        isNative: false,
        tokenBalance: resolveWalletChainBalance(wallet, 'near')
      }),
      sendFunctionCall: (params) => api.signAndSendNearFunctionCall({
        accountId: params.accountId,
        publicKeyStr: wallet.nearPublicKey,
        privateKeyStr: wallet.nearPrivateKey,
        receiverId: params.receiverId,
        methodName: params.methodName,
        argsJson: params.argsJson,
        gas: params.gas,
        depositYocto: params.depositYocto
      })
    }));
  }

  // ==================== C4-EARN-REDEEM-01：赎回/退出/持仓整形已下沉到 src/domain/earn ====================
  // 纯决策在 Domain：redeem.mjs（验证人/Aave/Burrow/ERC-4626）、exit.mjs（LST/Jupiter DAO/Rhea）、
  // positions.mjs（EVM 持仓整形）。旧层只保留 RPC 读取、calldata/指令编码、签名广播与中英文案。
  // 桥接缺失时 console.warn 一次并显式失败（绝不静默降级成假执行）。
  const _earnDomainCache = Object.create(null);
  let _earnDomainWarned = false;
  const EARN_DOMAIN_PATHS = {
    earnRedeem: './domain/earn/redeem.mjs',
    earnExit: './domain/earn/exit.mjs',
    earnPositions: './domain/earn/positions.mjs'
  };
  function getEarnDomain(name) {
    if (_earnDomainCache[name]) return _earnDomainCache[name];
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution[name]) || null;
    const relPath = EARN_DOMAIN_PATHS[name];
    const mod = bridge || (relPath ? safeRequire(relPath) : null);
    if (!mod) {
      if (!_earnDomainWarned) {
        _earnDomainWarned = true;
        console.warn('[legacy] Earn redeem/exit/positions domain bridge unavailable; these flows will fail explicitly');
      }
      return null;
    }
    _earnDomainCache[name] = mod;
    return mod;
  }
  function requireEarnDomain(name) {
    const mod = getEarnDomain(name);
    if (mod) return mod;
    const err = new Error(t('工具模块暂不可用，请刷新页面后重试', 'Tools module unavailable, please refresh and retry'));
    err.code = 'EARN_DOMAIN_UNAVAILABLE';
    throw err;
  }
  /** Domain 只抛稳定 code，用户可见文案与数字格式在旧层统一映射。 */
  function localizeEarnError(err, ctx = {}) {
    const code = err && err.code;
    if (!code) return err;
    const d = (err && err.details) || {};
    const num = Number(d.available);
    const available = Number.isFinite(num) ? num : 0;
    switch (code) {
      case 'EARN_GAS_INSUFFICIENT':
        return ctx.evm
          ? new Error(t(`${ctx.chainLabel} 原生 Gas 不足 (当前: ${available.toFixed(5)})`, `Insufficient native gas on ${ctx.chainLabel} (Available: ${available.toFixed(5)})`))
          : new Error(t(`NEAR 余额不足以支付 Gas (当前: ${available.toFixed(4)} NEAR)`, `Insufficient NEAR for gas (Available: ${available.toFixed(4)} NEAR)`));
      case 'EARN_VALIDATOR_REQUIRED':
        return new Error(t('缺少验证节点合约地址', 'Missing validator contract ID'));
      case 'EARN_TOKEN_REQUIRED':
        return new Error(t('缺少 Burrow 代币合约地址', 'Missing Burrow token contract'));
      case 'EARN_AMOUNT_INVALID':
        return new Error(ctx.amountMessage || t('数量必须大于 0', 'Amount must be positive'));
      case 'EARN_COOLDOWN_ACTIVE': {
        const hours = Math.max(1, Number(d.remainHours) || 1);
        return new Error(t(`sUSDe 仍在冷却期中，预计约 ${hours} 小时后可领取 USDe`, `sUSDe cooldown active (~${hours}h remaining)`));
      }
      case 'EARN_NO_MATURED_COOLDOWN':
        return new Error(t('当前暂无已到期可领取的 USDe', 'No matured USDe cooldown to unstake'));
      case 'EARN_NO_SUSDE_POSITION':
        return new Error(t('无可赎回或待领取的 sUSDe 持仓', 'No sUSDe balance or matured cooldown to claim'));
      case 'EARN_NO_REDEEMABLE_SHARES':
        return new Error(t('金库可赎回份额为 0', 'No vault shares available to redeem'));
      case 'EARN_LST_UNSUPPORTED':
        return new Error(t(`不支持的 NEAR 质押合约: ${d.contractId || ''}`, `Unsupported NEAR LST contract: ${d.contractId || ''}`));
      case 'EARN_LST_ACTION_UNSUPPORTED':
        return new Error(t(`不支持的操作类型: ${d.action || ''}`, `Unsupported action: ${d.action || ''}`));
      case 'EARN_LST_LIQUID_UNSUPPORTED':
        return new Error(t('仅 Meta Pool 支持 liquid_unstake', 'Only Meta Pool supports liquid_unstake'));
      case 'EARN_LST_REQUEST_ID_REQUIRED':
        return new Error(t('缺少 xRHEA 解质押请求 ID', 'Missing xRHEA unstake request ID'));
      case 'EARN_RHEA_NOTHING_TO_CLAIM':
        return new Error(t('暂无已到期可领取的 oRHEA 兑换记录', 'No matured oRHEA conversions ready to claim'));
      case 'EARN_UNSTAKE_UNSUPPORTED':
        return new Error(ctx.unsupportedMessage || t('该质押池不支持此退出方式', 'Exit not supported for this pool'));
      case 'EARN_JUP_EMPTY':
        return new Error(t('Jupiter DAO 当前可提取 JUP 数量为 0', 'No locked JUP in Jupiter DAO escrow'));
      case 'EARN_JUP_MAX_LOCK_OFF':
        return new Error(t('当前已处于解锁倒计时状态，无需重复关闭永久锁仓', 'Max lock is already disabled'));
      case 'EARN_JUP_COOLDOWN': {
        const days = Math.max(1, Number(d.remainDays) || 1);
        return new Error(t(`JUP 正在 30 天解锁冷却期中，还剩约 ${days} 天可提取`, `JUP unstaking cooldown active (~${days} days remaining)`));
      }
      default:
        return err;
    }
  }

  /**
   * NEAR 验证节点全额解质押 (unstake_all)
   */
  async function unstakeFromNearValidator({ wallet, validatorId } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const vid = String(validatorId || '').trim();
    if (!vid) throw new Error(t('缺少验证节点合约地址', 'Missing validator contract ID'));
    await ensureWalletSigningKeysAsync(wallet);
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(t('NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
    }
    let plan;
    try {
      plan = requireEarnDomain('earnRedeem').planValidatorUnstake({
        validatorId: vid,
        nearBalance: resolveWalletChainBalance(wallet, 'near')
      });
    } catch (err) {
      throw localizeEarnError(err);
    }
    const step = plan.steps[0];
    const txHash = await api.signAndSendNearFunctionCall({
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      receiverId: step.receiverId,
      methodName: step.methodName,
      argsJson: step.argsJson,
      gas: step.gas,
      depositYocto: step.depositYocto
    });
    return { txHash, explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`, validatorId: vid };
  }

  /**
   * NEAR 验证节点提取已冷却余额 (withdraw_all)
   */
  async function withdrawFromNearValidator({ wallet, validatorId } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const vid = String(validatorId || '').trim();
    if (!vid) throw new Error(t('缺少验证节点合约地址', 'Missing validator contract ID'));
    await ensureWalletSigningKeysAsync(wallet);
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(t('NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
    }
    let plan;
    try {
      plan = requireEarnDomain('earnRedeem').planValidatorWithdraw({
        validatorId: vid,
        nearBalance: resolveWalletChainBalance(wallet, 'near')
      });
    } catch (err) {
      throw localizeEarnError(err);
    }
    const step = plan.steps[0];
    const txHash = await api.signAndSendNearFunctionCall({
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      receiverId: step.receiverId,
      methodName: step.methodName,
      argsJson: step.argsJson,
      gas: step.gas,
      depositYocto: step.depositYocto
    });
    return { txHash, explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`, validatorId: vid };
  }

  /**
   * Aave V3 借贷池提取本息 (withdraw(address asset, uint256 amount, address to))
   */
  async function withdrawFromAaveV3({ wallet, poolId, amount = 'max' } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const pool = findStakingPool(poolId);
    if (!pool || !pool.isAaveV3) {
      throw new Error(t('未找到对应的 Aave V3 借贷池', 'Aave V3 pool not found'));
    }
    await ensureWalletSigningKeysAsync(wallet);
    const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
    if (!wallet.evmPrivateKey && !hasNearMpc) {
      throw new Error(t('EVM 签名凭据不可用', 'EVM signing credentials unavailable'));
    }
    let plan;
    try {
      plan = requireEarnDomain('earnRedeem').planAaveWithdraw({
        pool,
        amount,
        chainBalance: resolveWalletChainBalance(wallet, pool.chain),
        minGas: DEFAULT_GAS_BUFFERS[pool.chain] || 0.001
      });
    } catch (err) {
      throw localizeEarnError(err, {
        evm: true,
        chainLabel: pool.chainLabel,
        amountMessage: t('请输入有效的提取数量', 'Enter a valid withdraw amount')
      });
    }
    const ethersLib = getEthersLib();
    if (!ethersLib) throw new Error(t('EVM 签名库不可用', 'EVM signer library unavailable'));
    const evmSender = resolveWalletEvmSender(wallet, ethersLib);
    const rawAmt = plan.isMax ? ethersLib.MaxUint256 : plan.rawAmount;
    const iface = new ethersLib.Interface(['function withdraw(address asset, uint256 amount, address to) returns (uint256)']);
    const data = iface.encodeFunctionData('withdraw', [pool.tokenContract, rawAmt, evmSender]);
    const res = await sendEvmContractCall({ wallet, chainKey: pool.chain, to: pool.contract, data, value: '0' });
    return { ...res, poolId: pool.id };
  }

  /**
   * Burrow (contract.main.burrow.near) 借贷池提取 (execute Withdraw)
   */
  async function withdrawFromBurrow({ wallet, tokenContract, amount, decimals = 24 } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const tokenId = String(tokenContract || '').trim();
    if (!tokenId) throw new Error(t('缺少 Burrow 代币合约地址', 'Missing Burrow token contract'));
    await ensureWalletSigningKeysAsync(wallet);
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(t('NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
    }
    const nearGas = resolveWalletChainBalance(wallet, 'near');
    const isMax = typeof amount === 'string' && amount.trim().toLowerCase() === 'max';
    // 仅当不是 100% 提取且 Gas 足够时才需要 get_asset 的 extra_decimals（与旧逻辑同序，不白发 RPC）。
    const assetInfo = (!isMax && nearGas >= 0.05)
      ? await viewNearContractCall('contract.main.burrow.near', 'get_asset', { token_id: tokenId }).catch(() => null)
      : null;
    let plan;
    try {
      plan = requireEarnDomain('earnRedeem').planBurrowWithdraw({ tokenContract: tokenId, amount, decimals, assetInfo, nearBalance: nearGas });
    } catch (err) {
      throw localizeEarnError(err, { amountMessage: t('提取数量必须大于 0', 'Withdraw amount must be positive') });
    }
    const txHash = await api.signAndSendNearFunctionCall({
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      receiverId: plan.receiverId,
      methodName: plan.methodName,
      argsJson: plan.argsJson,
      gas: plan.gas,
      depositYocto: plan.depositYocto
    });
    return { txHash, explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`, tokenContract: tokenId };
  }

  /**
   * 批量读取用户在 EVM / Arc / HyperEVM 上的活跃理财与质押持仓（Aave V3、Ethena sUSDe 含冷却、Steakhouse ERC-4626、stETH、kHYPE）
   * calldata 与字槽解码留在本层；阈值/状态/文案整形在 src/domain/earn/positions.mjs。
   */
  async function fetchEvmAccountStakingPositionsAsync(wallet) {
    const evmAddr = wallet && (wallet.evmPrivateKey ? (wallet.evmAddress || wallet.mpcEvmAddress) : (wallet.mpcEvmAddress || wallet.evmAddress));
    if (!evmAddr || !/^0x[0-9a-fA-F]{40}$/.test(String(evmAddr))) return [];
    const addrLower = String(evmAddr).toLowerCase();
    const paddedAddr = addrLower.replace(/^0x/, '').padStart(64, '0');
    const balCallData = '0x70a08231' + paddedAddr;

    const ethCalls = [
      { target: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', allowFailure: true, callData: balCallData }, // 0: Lido stETH
      { target: '0x98C23E9d8f34FEFb1B7BD6a91B7FF122F4e16F5c', allowFailure: true, callData: balCallData }, // 1: aEthUSDC
      { target: '0x4d5F47FA6A74757f35C14fD3a6Ef8E3C9BC514E8', allowFailure: true, callData: balCallData }, // 2: aEthWETH
      { target: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', allowFailure: true, callData: balCallData }, // 3: sUSDe shares
      { target: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', allowFailure: true, callData: '0x01320fe2' + paddedAddr }, // 4: cooldowns(address)
      { target: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', allowFailure: true, callData: '0x35269315' } // 5: cooldownDuration()
    ];

    const [ethMcRes, baseRes, arbRes, arcRes, hypeRes] = await Promise.all([
      callEvmRpc(
        'eth',
        {
          jsonrpc: '2.0',
          id: 'evm_pos_eth',
          method: 'eth_call',
          params: [{ to: MULTICALL3_ADDRESS, data: encodeMulticall3Aggregate3(ethCalls) }, 'latest']
        },
        6000
      ).catch(() => null),
      ethReadCall('base', '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', balCallData, 5500).catch(() => null),
      ethReadCall('arb', '0x724dc807b04555b71Ed48a6896b6F41593b8C637', balCallData, 5500).catch(() => null),
      ethReadCall('arc', '0xbeef0016cb2Fd5C352ea7CA08a9f54739DFa7298', balCallData, 5500).catch(() => null),
      ethReadCall('hype', '0xfD739d4e423301CE9385c1fb8850539D657C296D', balCallData, 5500).catch(() => null)
    ]);

    const decodedEth = ethMcRes && typeof ethMcRes.result === 'string'
      ? decodeMulticall3Aggregate3Result(ethMcRes.result)
      : null;
    const word = (entry, index = 0) => (entry && entry.success ? sliceEvmUint256WordHex(entry.returnData, index) : null);
    const singleWord = (res) => (res ? sliceEvmUint256WordHex(res, 0) : null);
    const eth = decodedEth && decodedEth.length >= 4
      ? {
        stEthRaw: word(decodedEth[0]),
        aEthUsdcRaw: word(decodedEth[1]),
        aEthWethRaw: word(decodedEth[2]),
        susdeSharesRaw: word(decodedEth[3]) || '0',
        cooldownEnd: decodedEth[4] && decodedEth[4].success ? Number(sliceEvmUint256WordHex(decodedEth[4].returnData, 0)) : 0,
        underlyingCooldownRaw: word(decodedEth[4], 1) || '0',
        cooldownDuration: decodedEth[5] && decodedEth[5].success ? Number(sliceEvmUint256WordHex(decodedEth[5].returnData, 0)) : 604800
      }
      : null;

    return requireEarnDomain('earnPositions').shapeEvmStakingPositions({
      eth,
      baseAaveRaw: singleWord(baseRes),
      arbAaveRaw: singleWord(arbRes),
      arcSharesRaw: singleWord(arcRes),
      hypeRaw: singleWord(hypeRes),
      resolvePool: (id) => findStakingPool(id),
      nowSec: Math.floor(Date.now() / 1000),
      t
    });
  }

  /**
   * NEAR 流动性质押合约解质押/提取 (lst.rhealab.near, meta-pool.near, linear-protocol.near, v2-nearx.stader-labs.near, xtoken.rhealab.near)
   */
  async function unstakeFromNearLst({
    wallet,
    contractId,
    amount = null,
    action = 'unstake_all',
    requestId = null
  } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const exitDomain = requireEarnDomain('earnExit');
    let cid;
    try {
      cid = exitDomain.assertSupportedNearLstContract(contractId);
    } catch (err) {
      throw localizeEarnError(err);
    }
    await ensureWalletSigningKeysAsync(wallet);
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(t('NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
    }
    try {
      exitDomain.assertNearLstGas(resolveWalletChainBalance(wallet, 'near'));
    } catch (err) {
      throw localizeEarnError(err);
    }

    let quoteRequest = null;
    try {
      quoteRequest = exitDomain.planNearLstQuote({ contractId: cid, action, amount });
    } catch (err) {
      throw localizeEarnError(err);
    }
    const estimateNearRaw = quoteRequest
      ? await viewNearContractCall(quoteRequest.receiverId, quoteRequest.methodName, quoteRequest.argsObj).catch(() => null)
      : null;

    let plan;
    try {
      plan = exitDomain.planNearLstAction({ contractId: cid, action, amount, requestId, estimateNearRaw });
    } catch (err) {
      throw localizeEarnError(err);
    }
    const txHash = await api.signAndSendNearFunctionCall({
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      receiverId: cid,
      methodName: plan.methodName,
      argsJson: plan.argsJson,
      gas: plan.gas,
      depositYocto: plan.depositYocto
    });
    return { txHash, explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`, contractId: cid, action: plan.methodName };
  }

  /**
   * Rhea oRHEA 锁仓到期领取 (orhea-conv.rhealab.near claim / batch_claim, depositYocto: '0')
   * 到期判定（含时间戳单位归一）在 src/domain/earn/exit.mjs；本层只读 get_account 与广播。
   */
  async function claimRheaOrheaConversion({ wallet, conversionIds = [] } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    await ensureWalletSigningKeysAsync(wallet);
    const accountId = wallet.nearNamedAccount || wallet.nearAddress;
    if (!accountId || !wallet.nearPublicKey || !wallet.nearPrivateKey) {
      throw new Error(t('NEAR 签名凭据不可用', 'NEAR signing credentials unavailable'));
    }
    const exitDomain = requireEarnDomain('earnExit');
    try {
      exitDomain.assertRheaClaimGas(resolveWalletChainBalance(wallet, 'near'));
    } catch (err) {
      throw localizeEarnError(err);
    }

    let ids = Array.isArray(conversionIds) ? conversionIds.filter(Boolean).map((x) => String(x)) : [];
    if (ids.length === 0) {
      const orheaAcc = await viewNearContractCall('orhea-conv.rhealab.near', 'get_account', { account_id: accountId }).catch(() => null);
      ids = exitDomain.resolveRheaClaimableIds({ account: orheaAcc, nowMs: Date.now() });
    }

    let plan;
    try {
      plan = exitDomain.planRheaClaim({ accountId, conversionIds: ids });
    } catch (err) {
      throw localizeEarnError(err);
    }

    await ensureNearNep141StorageRegistered({
      resolvedWallet: wallet,
      accountId,
      tokenContract: 'token.rhealab.near'
    });

    const txHash = await api.signAndSendNearFunctionCall({
      accountId,
      publicKeyStr: wallet.nearPublicKey,
      privateKeyStr: wallet.nearPrivateKey,
      receiverId: plan.contractId,
      methodName: plan.methodName,
      argsJson: plan.argsJson,
      gas: plan.gas,
      depositYocto: plan.depositYocto
    });
    return { txHash, explorerUrl: `${NEAR_EXPLORER_TX}${txHash}`, claimedCount: plan.claimedCount, conversionIds: plan.conversionIds };
  }

  /**
   * EVM / Arc ERC-4626 金库赎回（支持 Steakhouse Prime USDC redeem 以及 Ethena sUSDe 冷却 cooldownShares -> unstake）
   * 路径判定在 src/domain/earn/redeem.mjs（planErc4626Redeem）；本层只读余额/冷却并按判定编码 calldata 广播。
   */
  async function redeemErc4626Vault({ wallet, poolId, shares = 'max', mode = 'auto' } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const pool = findStakingPool(poolId);
    if (!pool || !pool.isErc4626) {
      throw new Error(t('未找到对应的 ERC-4626 理财金库', 'ERC-4626 vault pool not found'));
    }
    await ensureWalletSigningKeysAsync(wallet);
    const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
    if (!wallet.evmPrivateKey && !hasNearMpc) {
      throw new Error(t('EVM 签名凭据不可用', 'EVM signing credentials unavailable'));
    }
    const redeemDomain = requireEarnDomain('earnRedeem');
    try {
      redeemDomain.assertEarnEvmGas({
        pool,
        chainBalance: resolveWalletChainBalance(wallet, pool.chain),
        minGas: DEFAULT_GAS_BUFFERS[pool.chain] || 0.001
      });
    } catch (err) {
      throw localizeEarnError(err, { evm: true, chainLabel: pool.chainLabel });
    }
    const ethersLib = getEthersLib();
    if (!ethersLib) throw new Error(t('EVM 签名库 ethers 不可用', 'EVM signer library unavailable'));
    const evmSender = resolveWalletEvmSender(wallet, ethersLib);
    const sendCall = (data) => sendEvmContractCall({ wallet, chainKey: pool.chain, to: pool.contract, data, value: '0' });

    const paddedSender = evmSender.toLowerCase().replace(/^0x/, '').padStart(64, '0');
    const balHex = await ethReadCall(pool.chain, pool.contract, '0x70a08231' + paddedSender, 6000);
    const currentSharesRaw = balHex ? sliceEvmUint256WordHex(balHex, 0) : '0';

    let cooldown = null;
    let ethenaIface = null;
    if (pool.id === 'ethena_susde') {
      ethenaIface = new ethersLib.Interface([
        'function cooldownDuration() view returns (uint24)',
        'function cooldowns(address) view returns (uint104 cooldownEnd, uint152 underlyingAmount)',
        'function cooldownShares(uint256 shares) returns (uint256 assets)',
        'function unstake(address receiver)',
        'function redeem(uint256 shares, address receiver, address _owner) returns (uint256 assets)'
      ]);
      const [cdDurHex, cdStateHex] = await Promise.all([
        ethReadCall(pool.chain, pool.contract, ethenaIface.encodeFunctionData('cooldownDuration', []), 5500),
        ethReadCall(pool.chain, pool.contract, ethenaIface.encodeFunctionData('cooldowns', [evmSender]), 5500)
      ]);
      cooldown = {
        duration: cdDurHex ? Number(sliceEvmUint256WordHex(cdDurHex, 0)) : 604800,
        end: cdStateHex ? Number(sliceEvmUint256WordHex(cdStateHex, 0)) : 0,
        underlyingRaw: cdStateHex ? sliceEvmUint256WordHex(cdStateHex, 1) : '0'
      };
    }

    let plan;
    try {
      plan = redeemDomain.planErc4626Redeem({
        pool,
        shares,
        currentSharesRaw,
        mode,
        cooldown,
        nowSec: Math.floor(Date.now() / 1000)
      });
    } catch (err) {
      throw localizeEarnError(err);
    }

    let data;
    if (plan.op === 'unstake') {
      data = ethenaIface.encodeFunctionData('unstake', [evmSender]);
    } else if (plan.op === 'cooldownShares') {
      data = ethenaIface.encodeFunctionData('cooldownShares', [plan.sharesRaw]);
    } else {
      const erc4626Iface = new ethersLib.Interface([
        'function redeem(uint256 shares, address receiver, address owner) returns (uint256 assets)'
      ]);
      data = erc4626Iface.encodeFunctionData('redeem', [plan.sharesRaw, evmSender, evmSender]);
    }
    const res = await sendCall(data);
    return { ...res, poolId: pool.id, step: plan.step };
  }

  /**
   * Jupiter DAO (voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj) 解锁与提取 JUP
   * 支持 toggleMaxLock(false) 开启 30 天解锁倒计时，以及到期后执行 withdraw 提取 JUP
   * 决策（永久锁仓/冷却/到期）在 src/domain/earn/exit.mjs（planJupiterDaoExit）；本层只解码 escrow 账户并组指令。
   */
  async function unstakeJupiterDao({ wallet, action = 'auto' } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    await ensureWalletSigningKeysAsync(wallet);
    const hasNearMpc = Boolean((wallet.nearNamedAccount || wallet.nearAddress) && wallet.nearPublicKey && wallet.nearPrivateKey);
    if (!wallet.solAddress || (!wallet.solPrivateSeedHex && !hasNearMpc)) {
      throw new Error(t('Solana 签名凭据不可用', 'Solana signing credentials unavailable'));
    }
    const solGas = resolveWalletChainBalance(wallet, 'sol');
    if (solGas < DEFAULT_GAS_BUFFERS.sol) {
      throw new Error(t(`SOL 余额不足以支付交易费 (当前: ${solGas.toFixed(4)} SOL)`, `Insufficient SOL for gas (Available: ${solGas.toFixed(4)} SOL)`));
    }

    const exitDomain = requireEarnDomain('earnExit');
    const ownerStr = wallet.solAddress;
    const voterProgId = exitDomain.JUPITER_DAO_VOTER_PROGRAM_ID;
    const lockerStr = exitDomain.JUPITER_DAO_LOCKER_ADDRESS;
    const jupMintStr = exitDomain.JUPITER_JUP_MINT;
    const tokProg = SPL_TOKEN_PROGRAM_ID;
    const ataProg = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
    const sysProg = '11111111111111111111111111111111';

    const escrowPda = await findSolanaPdaAsync(
      [new TextEncoder().encode('Escrow'), base58Decode(lockerStr), base58Decode(ownerStr)],
      base58Decode(voterProgId)
    );
    const escrowInfo = await callSolanaRpc('getAccountInfo', [escrowPda.address, { encoding: 'base64' }], 6000);
    if (!escrowInfo || !escrowInfo.value || !escrowInfo.value.data || !escrowInfo.value.data[0]) {
      throw new Error(t('未找到您的 Jupiter DAO 锁仓账户', 'Jupiter DAO escrow account not found'));
    }
    const buf = base64ToBytes(String(escrowInfo.value.data[0]));
    if (buf.length < 162) {
      throw new Error(t('Jupiter DAO Escrow 账户数据长度异常', 'Invalid Jupiter DAO escrow account data'));
    }
    const amountRaw = decodeU64LE(buf, 105);
    const escrowEndsAtSec = Number(BigInt.asIntN(64, decodeU64LE(buf, 121)));
    const isMaxLock = buf[161] === 1;

    let plan;
    try {
      plan = exitDomain.planJupiterDaoExit({
        action,
        amountRaw: amountRaw.toString(),
        escrowEndsAtSec,
        isMaxLock,
        nowSec: Math.floor(Date.now() / 1000)
      });
    } catch (err) {
      throw localizeEarnError(err);
    }

    const instructions = [];
    if (plan.step === 'cooldown_started') {
      instructions.push({
        programId: voterProgId,
        keys: [
          { pubkey: lockerStr, isSigner: false, isWritable: false },
          { pubkey: escrowPda.address, isSigner: false, isWritable: true },
          { pubkey: ownerStr, isSigner: true, isWritable: false }
        ],
        data: hexToBytes('a39da184b36b7f8f00') // toggle_max_lock(is_max_lock: false)
      });
    } else {
      const [escrowTokensPda, destTokensPda] = await Promise.all([
        findSolanaPdaAsync([escrowPda.bytes, base58Decode(tokProg), base58Decode(jupMintStr)], base58Decode(ataProg)),
        findSolanaPdaAsync([base58Decode(ownerStr), base58Decode(tokProg), base58Decode(jupMintStr)], base58Decode(ataProg))
      ]);
      // Ensure user's destination JUP ATA exists (CreateIdempotent instruction = 1)
      instructions.push({
        programId: ataProg,
        keys: [
          { pubkey: ownerStr, isSigner: true, isWritable: true },
          { pubkey: destTokensPda.address, isSigner: false, isWritable: true },
          { pubkey: ownerStr, isSigner: false, isWritable: false },
          { pubkey: jupMintStr, isSigner: false, isWritable: false },
          { pubkey: sysProg, isSigner: false, isWritable: false },
          { pubkey: tokProg, isSigner: false, isWritable: false }
        ],
        data: new Uint8Array([1])
      });
      instructions.push({
        programId: voterProgId,
        keys: [
          { pubkey: lockerStr, isSigner: false, isWritable: true },
          { pubkey: escrowPda.address, isSigner: false, isWritable: true },
          { pubkey: ownerStr, isSigner: true, isWritable: false },
          { pubkey: escrowTokensPda.address, isSigner: false, isWritable: true },
          { pubkey: destTokensPda.address, isSigner: false, isWritable: true },
          { pubkey: ownerStr, isSigner: true, isWritable: true },
          { pubkey: tokProg, isSigner: false, isWritable: false }
        ],
        data: hexToBytes('b712469c946da122') // withdraw()
      });
    }

    const res = await buildAndBroadcastSolanaInstructionsAsync({ wallet, instructions });
    return { ...res, poolId: 'jupiter_jup', step: plan.step };
  }

  /**
   * 流动性质押代币极速退出 (rNEAR->NEAR / JitoSOL,jupSOL,mSOL,INF->SOL / kHYPE->HYPE / stETH->ETH)
   * 路径选择与金额换算在 src/domain/earn/exit.mjs（planLiquidStakeExit）；本层只做报价与执行。
   */
  async function exitLiquidStakingToken({ wallet, poolId, amount, slippageBps = 100 } = {}) {
    if (!wallet) throw new Error(t('钱包对象不可用', 'Wallet is required'));
    const pool = findStakingPool(poolId);
    if (!pool) throw new Error(t(`未找到质押池: ${poolId}`, `Staking pool not found: ${poolId}`));
    const exitDomain = requireEarnDomain('earnExit');
    let plan;
    try {
      plan = exitDomain.planLiquidStakeExit({ pool, amount, slippageBps });
    } catch (err) {
      throw localizeEarnError(err, {
        unsupportedMessage: pool.chain === 'near'
          ? t('该 NEAR 池暂不支持一键兑换退出', 'Instant swap exit unsupported for this NEAR pool')
          : t('该质押池不支持此退出方式', 'Exit not supported for this pool')
      });
    }
    await ensureWalletSigningKeysAsync(wallet);

    if (plan.venue === 'near-ref') {
      const q = await quoteNearRefFinanceSwap({ tokenIn: plan.tokenIn, tokenOut: plan.tokenOut, amountRaw: plan.amountRaw, slippageBps: plan.slippageBps });
      if (!q || !q.ok) throw new Error((q && q.error) || t('Ref Finance 退出报价失败', 'Ref Finance exit quote failed'));
      const res = await executeNearRefFinanceSwap({
        wallet,
        routeData: q.routeData,
        actions: q.actions,
        poolIds: q.poolIds,
        minAmountOut: q.minAmountOut,
        tokenIn: plan.tokenIn,
        tokenOut: plan.tokenOut,
        amountRaw: plan.amountRaw,
        slippageBps: plan.slippageBps,
        inputDecimals: plan.decimals,
        tokenSymbol: pool.outSymbol || 'LST'
      });
      return { ...res, poolId: pool.id };
    }

    if (plan.venue === 'sol-jupiter') {
      const quote = await quoteSolanaJupiterSwap({
        inputMint: plan.inputMint,
        outputMint: WSOL_MINT,
        amountRaw: plan.amountRaw,
        slippageBps: plan.slippageBps,
        platformFeeBps: 0
      });
      const res = await executeSolanaJupiterSwap({
        wallet,
        quoteResponse: quote,
        wrapAndUnwrapSol: true,
        inputDecimals: plan.decimals
      });
      return { ...res, poolId: pool.id };
    }

    const evmSender = resolveWalletEvmSender(wallet);
    const q = await quoteEvmDexSwap({
      chainKey: plan.chain,
      srcToken: plan.srcToken,
      destToken: NATIVE_EVM_SENTINEL,
      amountRaw: plan.amountRaw,
      srcDecimals: plan.decimals,
      destDecimals: 18,
      slippageBps: plan.slippageBps,
      feeBps: 0,
      fromAddress: evmSender
    });
    if (!q || !q.ok) throw new Error((q && q.error) || t('EVM 退出报价失败', 'EVM exit quote failed'));
    const res = await executeEvmDexSwap({
      wallet,
      chainKey: plan.chain,
      routeSource: q.routeSource,
      routeData: q.routeData,
      srcToken: plan.srcToken,
      destToken: NATIVE_EVM_SENTINEL,
      amountRaw: plan.amountRaw,
      srcDecimals: plan.decimals,
      slippageBps: plan.slippageBps,
      feeBps: 0
    });
    return { ...res, poolId: pool.id };
  }
