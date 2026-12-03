// Chains 层 · NEAR Ref/Rhea DCL V2 限价单链上写入（封装/挂单/领币/撤单）。

import {
  DCL_CONTRACT_ID,
  DCL_GAS_RESERVE_NEAR,
  DCL_STORAGE_DEPOSIT_NEAR,
  DCL_STORAGE_DEPOSIT_YOCTO,
  normalizeNearContract
} from './limit-orders-meta.ts';

/** 钱包记录（只读取 NEAR 签名凭据与余额字段）。 */
interface NearLimitWallet {
  nearNamedAccount?: unknown;
  nearAddress?: unknown;
  nearPublicKey?: unknown;
  nearPrivateKey?: unknown;
  nearNep141Balances?: Record<string, { formatted?: unknown } | undefined> | null;
  nativeBalances?: Record<string, unknown> | null;
  [field: string]: unknown;
}

/** 池描述符（Domain dcl 解析结果）。 */
interface NearLimitPoolDescriptor {
  tokenX?: unknown;
  pointDelta?: unknown;
  [field: string]: unknown;
}

/** 限价单失败错误（可挂 partialTxHashes 标记部分成交）。 */
type NearLimitFailError = Error & { partialTxHashes?: unknown };

/** 注入的 contracts 出口面。 */
interface NearLimitExecContractsPort {
  resolveWalletChainBalance: (wallet: unknown, chain: string) => unknown;
  ensureWalletSigningKeysAsync: (wallet: unknown) => Promise<NearLimitWallet>;
  ensureNearNep141StorageRegistered: (params: Record<string, unknown>) => Promise<unknown>;
  signAndSendNearFunctionCall: (params: Record<string, unknown>) => Promise<string>;
  viewNearContractCall: (contractId: string, methodName: string, args: Record<string, unknown>) => Promise<unknown>;
  unwrapNearToNativeAsync?: (params: Record<string, unknown>) => Promise<unknown>;
  [field: string]: unknown;
}

/** `createNearLimitOrderExecutor` 注入端口（来自 limit-orders.ts 的闭包）。 */
interface NearLimitExecutorPorts {
  getContracts: () => NearLimitExecContractsPort | null;
  fail: (code: string, params?: unknown) => NearLimitFailError;
  toBaseUnits: (amountInput: unknown, decimals: unknown) => unknown;
  fromBaseUnits: (baseStr: unknown, decimals: unknown) => unknown;
  resolveNearLimitPoolId: (tokenA: unknown, tokenB: unknown) => unknown;
  parsePoolDescriptor: (poolId: unknown, poolInfo?: unknown) => NearLimitPoolDescriptor;
  resolveSplitTwoTickPoints: (opts: Record<string, unknown>) => unknown[];
  checkNearDclStorage: (accountId: unknown) => Promise<{ registered?: unknown }>;
}

export function createNearLimitOrderExecutor({
  getContracts,
  fail,
  toBaseUnits,
  fromBaseUnits,
  resolveNearLimitPoolId,
  parsePoolDescriptor,
  resolveSplitTwoTickPoints,
  checkNearDclStorage
}: NearLimitExecutorPorts) {
  async function wrapNearForLimit({ wallet, amountRaw }: { wallet?: NearLimitWallet | null; amountRaw?: unknown }) {
    const contracts = getContracts();
    if (!contracts) throw new Error('Chain contracts module unavailable');
    if (!wallet) throw fail('WALLET_REQUIRED');
    const amtStr = String(amountRaw || '0').trim();
    if (!/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) throw fail('WRAP_AMOUNT_INVALID');
    const humanAmt = Number(fromBaseUnits(amtStr, 24));
    const nearBal = Number(contracts.resolveWalletChainBalance(wallet, 'near') || 0);
    const gasReserve = 0.05;
    if (nearBal + 1e-9 < humanAmt + gasReserve) {
      throw fail('NEAR_WRAP_INSUFFICIENT', { reserve: gasReserve, available: nearBal.toFixed(4) });
    }

    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const accountId = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    await contracts.ensureNearNep141StorageRegistered({ resolvedWallet, accountId, tokenContract: 'wrap.near' });
    const txHash = await contracts.signAndSendNearFunctionCall({
      accountId,
      publicKeyStr: resolvedWallet.nearPublicKey,
      privateKeyStr: resolvedWallet.nearPrivateKey,
      receiverId: 'wrap.near',
      methodName: 'near_deposit',
      argsJson: '{}',
      gas: '30000000000000',
      depositYocto: amtStr
    });
    return { ok: true, txHash, explorerUrl: `https://nearblocks.io/txns/${txHash}` };
  }

  async function placeNearDclLimitOrder({
    wallet,
    poolId,
    sellToken,
    buyToken,
    amountRaw,
    point,
    splitTwoTicks = false,
    rateOutPerIn = null,
    poolInfo = null,
    sellDecimals = 18,
    buyDecimals = 18,
    sellSymbol = 'TOKEN',
    tokenBalance = null
  }: {
    wallet?: NearLimitWallet | null;
    poolId?: unknown;
    sellToken?: unknown;
    buyToken?: unknown;
    amountRaw?: unknown;
    point?: unknown;
    splitTwoTicks?: boolean;
    rateOutPerIn?: unknown;
    poolInfo?: unknown;
    sellDecimals?: unknown;
    buyDecimals?: number;
    sellSymbol?: string;
    tokenBalance?: unknown;
  } = {}) {
    const contracts = getContracts();
    if (!contracts) throw new Error('Chain contracts module unavailable');
    if (!wallet) throw fail('WALLET_REQUIRED');

    const sellId = normalizeNearContract(sellToken);
    const buyId = normalizeNearContract(buyToken);
    const amtStr = String(amountRaw || '0').trim();
    if (!sellId || !buyId || sellId === buyId || !/^\d+$/.test(amtStr) || BigInt(amtStr) <= 0n) {
      throw fail('INVALID_LIMIT_PARAMS');
    }

    const targetPoolId = poolId || resolveNearLimitPoolId(sellId, buyId);
    if (!targetPoolId) throw fail('NO_LIMIT_POOL');

    const humanSell = Number(fromBaseUnits(amtStr, sellDecimals));
    const currentWrapped = Number(wallet.nearNep141Balances?.[sellId]?.formatted || 0);
    const nativeNearBal = Number(contracts.resolveWalletChainBalance(wallet, 'near') || 0);
    const effectiveSellBal = tokenBalance !== null && tokenBalance !== undefined
      ? Number(tokenBalance)
      : (sellId === 'wrap.near' ? (currentWrapped + Math.max(0, nativeNearBal - 0.05)) : currentWrapped);
    if (!Number.isFinite(effectiveSellBal) || effectiveSellBal < humanSell) {
      throw fail('SELL_BALANCE_INSUFFICIENT', { symbol: sellSymbol, available: effectiveSellBal.toFixed(6) });
    }

    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    if (!sender || !resolvedWallet.nearPublicKey || !resolvedWallet.nearPrivateKey) {
      throw fail('MISSING_NEAR_CREDENTIALS');
    }

    const storageState = await checkNearDclStorage(sender);
    const storageUsage = storageState.registered
      ? { usageZh: ' Gas', usageEn: 'gas' }
      : { usageZh: '存储押金与 Gas', usageEn: 'storage deposit + gas' };
    const minNearNeeded = storageState.registered ? DCL_GAS_RESERVE_NEAR : (DCL_STORAGE_DEPOSIT_NEAR + DCL_GAS_RESERVE_NEAR);
    let shortfallBig = 0n;
    if (sellId === 'wrap.near') {
      const liveWrapStr = typeof contracts.viewNearContractCall === 'function'
        ? await contracts.viewNearContractCall('wrap.near', 'ft_balance_of', { account_id: sender }).catch(() => null)
        : null;
      const liveWrapBig = liveWrapStr && /^\d+$/.test(String(liveWrapStr).trim())
        ? BigInt(String(liveWrapStr).trim())
        : BigInt(toBaseUnits(String(currentWrapped), 24) as string | number | bigint);
      const neededBig = BigInt(amtStr);
      if (liveWrapBig < neededBig) shortfallBig = neededBig - liveWrapBig;
    }
    const shortfallNear = shortfallBig > 0n ? Number(fromBaseUnits(shortfallBig.toString(), 24)) : 0;
    const totalNearNeeded = minNearNeeded + shortfallNear;
    const nearAvail = Number(contracts.resolveWalletChainBalance(resolvedWallet, 'near') || 0);
    if (nearAvail + 1e-9 < totalNearNeeded) {
      throw fail('NEAR_BALANCE_INSUFFICIENT', {
        required: totalNearNeeded.toFixed(2),
        ...storageUsage,
        available: nearAvail.toFixed(4)
      });
    }

    if (shortfallBig > 0n) {
      await wrapNearForLimit({ wallet: resolvedWallet, amountRaw: shortfallBig.toString() });
      if (resolvedWallet.nativeBalances && typeof resolvedWallet.nativeBalances.near === 'number') {
        resolvedWallet.nativeBalances.near = Math.max(0, resolvedWallet.nativeBalances.near - shortfallNear - 0.005);
      }
    }

    await contracts.ensureNearNep141StorageRegistered({ resolvedWallet, accountId: sender, tokenContract: buyId });

    if (!storageState.registered) {
      await contracts.signAndSendNearFunctionCall({
        accountId: sender,
        publicKeyStr: resolvedWallet.nearPublicKey,
        privateKeyStr: resolvedWallet.nearPrivateKey,
        receiverId: DCL_CONTRACT_ID,
        methodName: 'storage_deposit',
        argsJson: JSON.stringify({ registration_only: true, account_id: sender }),
        gas: '30000000000000',
        depositYocto: DCL_STORAGE_DEPOSIT_YOCTO
      });
    }

    const legs: Array<{ point: unknown; amount: string }> = [];
    const totalBig = BigInt(amtStr);
    if (splitTwoTicks && totalBig >= 2n) {
      const desc = parsePoolDescriptor(targetPoolId, poolInfo);
      const pts = (rateOutPerIn && Number(rateOutPerIn) > 0)
        ? resolveSplitTwoTickPoints({ rateOutPerIn, sellToken: sellId, buyToken: buyId, poolId: targetPoolId, poolInfo, sellDecimals, buyDecimals })
        : [Number(point), Number(point) + (sellId === desc.tokenX ? desc.pointDelta as number : -(desc.pointDelta as number))];
      const half1 = totalBig / 2n;
      const half2 = totalBig - half1;
      legs.push({ point: pts[0], amount: half1.toString() });
      if (half2 > 0n) legs.push({ point: pts[1], amount: half2.toString() });
    } else {
      legs.push({ point: Number(point), amount: amtStr });
    }

    const txHashes: string[] = [];
    for (let idx = 0; idx < legs.length; idx++) {
      const leg = legs[idx];
      try {
        const txHash = await contracts.signAndSendNearFunctionCall({
          accountId: sender,
          publicKeyStr: resolvedWallet.nearPublicKey,
          privateKeyStr: resolvedWallet.nearPrivateKey,
          receiverId: sellId,
          methodName: 'ft_transfer_call',
          argsJson: JSON.stringify({
            receiver_id: DCL_CONTRACT_ID,
            amount: leg.amount,
            msg: JSON.stringify({
              LimitOrderWithSwap: {
                pool_id: targetPoolId,
                buy_token: buyId,
                point: leg.point,
                client_id: '',
                referral_id: ''
              }
            })
          }),
          gas: '180000000000000',
          depositYocto: '1'
        });
        if (txHash) txHashes.push(txHash);
      } catch (legErr) {
        if (txHashes.length > 0) {
          const partialErr = fail('PARTIAL_LEG_FAILED', {
            txHash: txHashes[0].slice(0, 8),
            leg: idx + 1,
            error: (legErr as { message?: unknown })?.message || '未知错误'
          });
          partialErr.partialTxHashes = txHashes;
          throw partialErr;
        }
        throw legErr;
      }
    }

    return {
      ok: true,
      chain: 'near',
      poolId: targetPoolId,
      txHash: txHashes[0] || '',
      txHashes,
      legs,
      explorerUrl: txHashes[0] ? `https://nearblocks.io/txns/${txHashes[0]}` : ''
    };
  }

  async function withdrawNearDclInnerTokens({ resolvedWallet, sender, tokenIds = [] }: { resolvedWallet: NearLimitWallet; sender: unknown; tokenIds?: unknown[] }) {
    const contracts = getContracts();
    const targetIds = Array.from(new Set(tokenIds.filter(Boolean)));
    let assets: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      assets = await contracts!.viewNearContractCall(DCL_CONTRACT_ID, 'list_user_assets', { account_id: sender }).catch(() => null) as Record<string, unknown> | null;
      const hasPositive = targetIds.some((tid) => {
        const b = assets && assets[tid as string] !== undefined ? String(assets[tid as string]) : null;
        return b && /^\d+$/.test(b) && BigInt(b) > 0n;
      });
      if (hasPositive || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 1200));
    }
    const withdrawn = [];
    for (const tid of targetIds) {
      const balStr = assets && assets[tid as string] !== undefined ? String(assets[tid as string]) : null;
      if (balStr && /^\d+$/.test(balStr) && BigInt(balStr) > 0n) {
        const txHash = await contracts!.signAndSendNearFunctionCall({
          accountId: sender,
          publicKeyStr: resolvedWallet.nearPublicKey,
          privateKeyStr: resolvedWallet.nearPrivateKey,
          receiverId: DCL_CONTRACT_ID,
          methodName: 'withdraw_asset',
          argsJson: JSON.stringify({ token_id: tid }),
          gas: '150000000000000',
          depositYocto: '0'
        });
        withdrawn.push({ tokenId: tid, amount: balStr, txHash });
        if (tid === 'wrap.near' && typeof contracts!.unwrapNearToNativeAsync === 'function') {
          await contracts!.unwrapNearToNativeAsync({ resolvedWallet, accountId: sender, amountYocto: balStr }).catch(() => {});
        }
      }
    }
    return withdrawn;
  }

  async function claimNearDclOrder({ wallet, orderId, buyToken }: { wallet?: NearLimitWallet | null; orderId?: unknown; buyToken?: unknown }) {
    const contracts = getContracts();
    if (!contracts || !wallet) throw fail('WALLET_REQUIRED');
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    const nearAvail = Number(contracts.resolveWalletChainBalance(resolvedWallet, 'near') || 0);
    if (nearAvail < 0.01) throw fail('NEAR_GAS_INSUFFICIENT');
    const txHash = await contracts.signAndSendNearFunctionCall({
      accountId: sender,
      publicKeyStr: resolvedWallet.nearPublicKey,
      privateKeyStr: resolvedWallet.nearPrivateKey,
      receiverId: DCL_CONTRACT_ID,
      methodName: 'cancel_order',
      argsJson: JSON.stringify({ order_id: String(orderId), amount: '0' }),
      gas: '180000000000000',
      depositYocto: '0'
    });
    const withdrawn = await withdrawNearDclInnerTokens({ resolvedWallet, sender, tokenIds: [buyToken] });
    return { ok: true, txHash, withdrawn, explorerUrl: `https://nearblocks.io/txns/${txHash}` };
  }

  async function cancelNearDclOrder({ wallet, orderId, remainAmount, sellToken, buyToken }: { wallet?: NearLimitWallet | null; orderId?: unknown; remainAmount?: unknown; sellToken?: unknown; buyToken?: unknown }) {
    const contracts = getContracts();
    if (!contracts || !wallet) throw fail('WALLET_REQUIRED');
    const resolvedWallet = await contracts.ensureWalletSigningKeysAsync(wallet);
    const sender = resolvedWallet.nearNamedAccount || resolvedWallet.nearAddress;
    const nearAvail = Number(contracts.resolveWalletChainBalance(resolvedWallet, 'near') || 0);
    if (nearAvail < 0.01) throw fail('NEAR_GAS_INSUFFICIENT');
    const args = remainAmount !== undefined && remainAmount !== null && String(remainAmount) !== ''
      ? { order_id: String(orderId), amount: String(remainAmount) }
      : { order_id: String(orderId) };
    const txHash = await contracts.signAndSendNearFunctionCall({
      accountId: sender,
      publicKeyStr: resolvedWallet.nearPublicKey,
      privateKeyStr: resolvedWallet.nearPrivateKey,
      receiverId: DCL_CONTRACT_ID,
      methodName: 'cancel_order',
      argsJson: JSON.stringify(args),
      gas: '180000000000000',
      depositYocto: '0'
    });
    const withdrawn = await withdrawNearDclInnerTokens({ resolvedWallet, sender, tokenIds: [sellToken, buyToken] });
    return { ok: true, txHash, withdrawn, explorerUrl: `https://nearblocks.io/txns/${txHash}` };
  }

  return { wrapNearForLimit, placeNearDclLimitOrder, claimNearDclOrder, cancelNearDclOrder };
}
