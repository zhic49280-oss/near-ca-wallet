// Chains 层 · NEAR Ref/Rhea DCL V2 限价单（dclv2.ref-labs.near）。
//
// 职责：池表与代币元数据、池子解析、DCL 点价包装、存储押金/封装预检、LimitOrderWithSwap 的
// 构造签名广播、挂单读取、领取/撤单与池内资产提取。私钥只在这里交给链签名器（contracts 宿主），
// 纯数学（point <-> rate、档位拆分）通过注入的 `math`（Domain dcl.mjs）复用同一份实现。
//
// 依赖注入（全部由组合根 src/app/legacy/surface/limit-orders-globals.mjs 提供）：
// getContracts / errors / math。
export const DCL_CONTRACT_ID = 'dclv2.ref-labs.near';
export const DCL_STORAGE_DEPOSIT_NEAR = 0.5;
export const DCL_STORAGE_DEPOSIT_YOCTO = '500000000000000000000000';
export const DCL_GAS_RESERVE_NEAR = 0.05;

export const NEAR_DCL_LIMIT_POOLS = Object.freeze({
  'otoken.rhealab.near|token.rhealab.near': ['otoken.rhealab.near|token.rhealab.near|10000'],
  'token.rhealab.near|xtoken.rhealab.near': ['token.rhealab.near|xtoken.rhealab.near|400'],
  'lst.rhealab.near|token.rhealab.near': ['lst.rhealab.near|token.rhealab.near|2000'],
  'token.rhealab.near|wrap.near': [
    'token.rhealab.near|wrap.near|2000',
    'token.rhealab.near|wrap.near|100',
    'token.rhealab.near|wrap.near|10000'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|token.rhealab.near|100'
  ],
  'token.rhealab.near|usdt.tether-token.near': [
    'token.rhealab.near|usdt.tether-token.near|400',
    'token.rhealab.near|usdt.tether-token.near|100'
  ],
  'otoken.rhealab.near|wrap.near': ['otoken.rhealab.near|wrap.near|100'],
  'lst.rhealab.near|wrap.near': ['lst.rhealab.near|wrap.near|100'],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near|2000',
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near|400',
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|wrap.near|100'
  ],
  'usdt.tether-token.near|wrap.near': [
    'usdt.tether-token.near|wrap.near|2000',
    'usdt.tether-token.near|wrap.near|400',
    'usdt.tether-token.near|wrap.near|100'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|usdt.tether-token.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|usdt.tether-token.near|400'
  ],
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near': [
    '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1|qtc.omft.near|2000'
  ],
  'qtc.omft.near|wrap.near': ['qtc.omft.near|wrap.near|10000'],
  'qtc.omft.near|token.rhealab.near': ['qtc.omft.near|token.rhealab.near|2000']
});

export const NEAR_LIMIT_TOKEN_META = Object.freeze({
  'wrap.near': { symbol: 'wNEAR', name: 'Wrapped NEAR', decimals: 24, assetId: 'limit:near:wrap.near' },
  'token.rhealab.near': { symbol: 'RHEA', name: 'Rhea', decimals: 18, assetId: 'nep141:token.rhealab.near' },
  'otoken.rhealab.near': { symbol: 'oRHEA', name: 'oRHEA', decimals: 18, assetId: 'nep141:otoken.rhealab.near' },
  'xtoken.rhealab.near': { symbol: 'xRHEA', name: 'xRHEA', decimals: 18, assetId: 'nep141:xtoken.rhealab.near' },
  'lst.rhealab.near': { symbol: 'rNEAR', name: 'rNEAR', decimals: 24, assetId: 'nep141:lst.rhealab.near' },
  '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': {
    symbol: 'USDC',
    name: 'USD Coin (NEAR)',
    decimals: 6,
    assetId: 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1'
  },
  'usdt.tether-token.near': {
    symbol: 'USDT',
    name: 'Tether USD (NEAR)',
    decimals: 6,
    assetId: 'nep141:usdt.tether-token.near'
  },
  'qtc.omft.near': {
    symbol: 'QTC',
    name: 'Quantus (NEAR)',
    decimals: 12,
    assetId: '1cs_v1:near:nep141:qtc.omft.near'
  }
});

function localToBaseUnits(amountInput, decimals) {
  const dec = Number(decimals) || 0;
  const str = String(amountInput || '').trim();
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) return '0';
  let norm = str;
  if (/^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(norm)) {
    const [mantissa, expStr] = norm.toLowerCase().split('e');
    const exp = parseInt(expStr, 10);
    const [mWhole, mFrac = ''] = mantissa.replace(/^[+-]/, '').split('.');
    const digits = mWhole + mFrac;
    const pos = mWhole.length + exp;
    if (pos <= 0) norm = '0.' + '0'.repeat(-pos) + digits;
    else if (pos >= digits.length) norm = digits + '0'.repeat(pos - digits.length);
    else norm = digits.slice(0, pos) + '.' + digits.slice(pos);
  }
  const [wholeRaw, fracRaw = ''] = norm.split('.');
  const whole = (wholeRaw || '0').replace(/\D/g, '') || '0';
  const frac = fracRaw.replace(/\D/g, '').slice(0, dec).padEnd(dec, '0');
  return (whole + frac).replace(/^0+/, '') || '0';
}

function localFromBaseUnits(baseStr, decimals) {
  const dec = Number(decimals) || 0;
  const raw = String(baseStr || '0').trim();
  if (!/^\d+$/.test(raw) || /^0+$/.test(raw)) return '0';
  if (dec === 0) return raw.replace(/^0+/, '') || '0';
  const padded = raw.padStart(dec + 1, '0');
  const idx = padded.length - dec;
  const whole = padded.slice(0, idx).replace(/^0+/, '') || '0';
  const frac = padded.slice(idx).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

export function createNearLimitOrders(deps = {}) {
  const getContracts = () => (typeof deps.getContracts === 'function' ? deps.getContracts() : null) || null;
  const math = deps.math || {};
  const errors = deps.errors || null;

  function fail(code, params) {
    if (!errors || typeof errors.create !== 'function') throw new Error(`LIMIT_ERRORS_UNAVAILABLE:${code}`);
    return errors.create(code, params);
  }

  function toBaseUnits(amountInput, decimals) {
    const contracts = getContracts();
    if (contracts && typeof contracts.toBaseUnits === 'function') return contracts.toBaseUnits(amountInput, decimals);
    return localToBaseUnits(amountInput, decimals);
  }

  function fromBaseUnits(baseStr, decimals) {
    const contracts = getContracts();
    if (contracts && typeof contracts.fromBaseUnits === 'function') return contracts.fromBaseUnits(baseStr, decimals);
    return localFromBaseUnits(baseStr, decimals);
  }

  // ==================== 池表 / 币对解析 ====================

  function getMergedNearDclMap() {
    const contracts = getContracts();
    const base = (contracts && contracts.NEAR_DCL_POOLS) || {};
    return { ...base, ...NEAR_DCL_LIMIT_POOLS };
  }

  function normalizeNearContract(id) {
    const s = String(id || '').trim();
    if (!s) return '';
    if (s.toLowerCase() === 'near' || s === 'nep141:wrap.near' || s === 'limit:near:wrap.near') return 'wrap.near';
    if (s.startsWith('1cs_v1:near:nep141:')) return s.slice('1cs_v1:near:nep141:'.length);
    if (s.startsWith('nep141:')) return s.slice('nep141:'.length);
    return s;
  }

  function resolveNearLimitPoolIds(tokenA, tokenB) {
    const a = normalizeNearContract(tokenA);
    const b = normalizeNearContract(tokenB);
    if (!a || !b || a === b) return [];
    const map = getMergedNearDclMap();
    const hit = map[`${a}|${b}`] || map[`${b}|${a}`];
    if (!hit) return [];
    return Array.isArray(hit) ? hit : [hit];
  }

  function resolveNearLimitPoolId(tokenA, tokenB) {
    return resolveNearLimitPoolIds(tokenA, tokenB)[0] || null;
  }

  function getNearLimitSellTokens() {
    const map = getMergedNearDclMap();
    const seen = new Set();
    for (const pairKey of Object.keys(map)) {
      const [a, b] = pairKey.split('|');
      if (a) seen.add(a);
      if (b) seen.add(b);
    }
    return Array.from(seen);
  }

  function getNearLimitCounterTokens(sellContract) {
    const sellId = normalizeNearContract(sellContract);
    if (!sellId) return [];
    const map = getMergedNearDclMap();
    const counters = new Set();
    for (const pairKey of Object.keys(map)) {
      const [a, b] = pairKey.split('|');
      if (a === sellId && b) counters.add(b);
      else if (b === sellId && a) counters.add(a);
    }
    return Array.from(counters);
  }

  // ==================== DCL 点价（数学在 Domain dcl.mjs） ====================

  const feeToPointDelta = (fee) => math.feeToPointDelta(fee);
  const clampDclPoint = (pt, delta) => math.clampDclPoint(pt, delta);
  const parsePoolDescriptor = (poolId, poolInfo = null) => math.parseDclPoolDescriptor(poolId, poolInfo);

  function computeRawDclPoint({ rateOutPerIn, sellToken, buyToken, poolId, poolInfo = null, sellDecimals = 18, buyDecimals = 18 }) {
    const rate = Number(rateOutPerIn);
    if (!Number.isFinite(rate) || rate <= 0) throw fail('INVALID_TARGET_PRICE');
    const desc = parsePoolDescriptor(poolId || (poolInfo && poolInfo.poolId), poolInfo);
    const sellNorm = normalizeNearContract(sellToken);
    const buyNorm = normalizeNearContract(buyToken);
    const sellIsX = sellNorm === desc.tokenX;
    if (!sellIsX && sellNorm !== desc.tokenY) throw fail('TOKEN_POOL_MISMATCH');
    if ((sellIsX && buyNorm !== desc.tokenY) || (!sellIsX && buyNorm !== desc.tokenX)) {
      throw fail('COUNTER_TOKEN_POOL_MISMATCH');
    }
    const info = math.computeDclRawPoint({ rateOutPerIn: rate, sellIsX, sellDecimals, buyDecimals });
    return { rawPoint: info.rawPoint, sellIsX, decX: info.decX, decY: info.decY, pointDelta: desc.pointDelta };
  }

  function priceToDclPoint(opts) {
    const info = computeRawDclPoint(opts);
    return clampDclPoint(info.rawPoint, info.pointDelta);
  }

  function dclPointToPrice({ point, sellToken, poolId, poolInfo = null, sellDecimals = 18, buyDecimals = 18 }) {
    const desc = parsePoolDescriptor(poolId || (poolInfo && poolInfo.poolId), poolInfo);
    const sellNorm = normalizeNearContract(sellToken);
    const sellIsX = sellNorm === desc.tokenX;
    return math.dclPointToRate({ point, sellIsX, sellDecimals, buyDecimals });
  }

  function resolveSplitTwoTickPoints(opts) {
    const info = computeRawDclPoint(opts);
    return math.splitTwoTickPoints({
      rateOutPerIn: opts.rateOutPerIn,
      sellIsX: info.sellIsX,
      sellDecimals: opts.sellDecimals,
      buyDecimals: opts.buyDecimals,
      pointDelta: info.pointDelta
    }).points;
  }

  // ==================== 链上读取 ====================

  async function fetchNearDclPoolInfo(poolId) {
    const contracts = getContracts();
    if (!contracts || typeof contracts.viewNearContractCall !== 'function') return null;
    const raw = await contracts.viewNearContractCall(DCL_CONTRACT_ID, 'get_pool', { pool_id: poolId }).catch(() => null);
    if (!raw || !raw.pool_id) return null;
    return {
      poolId: raw.pool_id,
      tokenX: raw.token_x,
      tokenY: raw.token_y,
      fee: Number(raw.fee),
      pointDelta: Number(raw.point_delta),
      currentPoint: Number(raw.current_point),
      state: raw.state || 'Running'
    };
  }

  async function checkNearDclStorage(accountId) {
    const acct = String(accountId || '').trim();
    if (!acct) return { registered: false, totalYocto: '0', depositNear: DCL_STORAGE_DEPOSIT_NEAR };
    const contracts = getContracts();
    const bal = contracts && typeof contracts.viewNearContractCall === 'function'
      ? await contracts.viewNearContractCall(DCL_CONTRACT_ID, 'storage_balance_of', { account_id: acct }).catch(() => null)
      : null;
    const registered = Boolean(bal && typeof bal === 'object' && BigInt(String(bal.total || '0')) > 0n);
    return {
      registered,
      totalYocto: (bal && bal.total) ? String(bal.total) : '0',
      depositNear: registered ? 0 : DCL_STORAGE_DEPOSIT_NEAR
    };
  }

  async function fetchNearDclOrders(accountId) {
    const acct = String(accountId || '').trim();
    if (!acct) return { active: [], history: [], userAssets: {} };
    const contracts = getContracts();
    if (!contracts || typeof contracts.viewNearContractCall !== 'function') {
      return { active: [], history: [], userAssets: {} };
    }
    const [activeRaw, historyRaw, assetsRaw] = await Promise.all([
      contracts.viewNearContractCall(DCL_CONTRACT_ID, 'list_active_orders', { account_id: acct }).catch(() => []),
      contracts.viewNearContractCall(DCL_CONTRACT_ID, 'list_history_orders', { account_id: acct }).catch(() => []),
      contracts.viewNearContractCall(DCL_CONTRACT_ID, 'list_user_assets', { account_id: acct }).catch(() => ({}))
    ]);
    return {
      active: Array.isArray(activeRaw) ? activeRaw : [],
      history: Array.isArray(historyRaw) ? historyRaw : [],
      userAssets: (assetsRaw && typeof assetsRaw === 'object') ? assetsRaw : {}
    };
  }

  // ==================== 链上写入 ====================

  async function wrapNearForLimit({ wallet, amountRaw }) {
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
        : BigInt(toBaseUnits(String(currentWrapped), 24));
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

    const legs = [];
    const totalBig = BigInt(amtStr);
    if (splitTwoTicks && totalBig >= 2n) {
      const desc = parsePoolDescriptor(targetPoolId, poolInfo);
      const pts = (rateOutPerIn && Number(rateOutPerIn) > 0)
        ? resolveSplitTwoTickPoints({ rateOutPerIn, sellToken: sellId, buyToken: buyId, poolId: targetPoolId, poolInfo, sellDecimals, buyDecimals })
        : [Number(point), Number(point) + (sellId === desc.tokenX ? desc.pointDelta : -desc.pointDelta)];
      const half1 = totalBig / 2n;
      const half2 = totalBig - half1;
      legs.push({ point: pts[0], amount: half1.toString() });
      if (half2 > 0n) legs.push({ point: pts[1], amount: half2.toString() });
    } else {
      legs.push({ point: Number(point), amount: amtStr });
    }

    const txHashes = [];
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
            error: legErr?.message || '未知错误'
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

  async function withdrawNearDclInnerTokens({ resolvedWallet, sender, tokenIds = [] }) {
    const contracts = getContracts();
    const targetIds = Array.from(new Set(tokenIds.filter(Boolean)));
    let assets = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      assets = await contracts.viewNearContractCall(DCL_CONTRACT_ID, 'list_user_assets', { account_id: sender }).catch(() => null);
      const hasPositive = targetIds.some((tid) => {
        const b = assets && assets[tid] !== undefined ? String(assets[tid]) : null;
        return b && /^\d+$/.test(b) && BigInt(b) > 0n;
      });
      if (hasPositive || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 1200));
    }
    const withdrawn = [];
    for (const tid of targetIds) {
      const balStr = assets && assets[tid] !== undefined ? String(assets[tid]) : null;
      if (balStr && /^\d+$/.test(balStr) && BigInt(balStr) > 0n) {
        const txHash = await contracts.signAndSendNearFunctionCall({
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
        if (tid === 'wrap.near' && typeof contracts.unwrapNearToNativeAsync === 'function') {
          await contracts.unwrapNearToNativeAsync({ resolvedWallet, accountId: sender, amountYocto: balStr }).catch(() => {});
        }
      }
    }
    return withdrawn;
  }

  async function claimNearDclOrder({ wallet, orderId, buyToken }) {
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

  async function cancelNearDclOrder({ wallet, orderId, remainAmount, sellToken, buyToken }) {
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

  return {
    DCL_CONTRACT_ID,
    DCL_STORAGE_DEPOSIT_NEAR,
    DCL_STORAGE_DEPOSIT_YOCTO,
    DCL_GAS_RESERVE_NEAR,
    NEAR_DCL_LIMIT_POOLS,
    NEAR_LIMIT_TOKEN_META,
    normalizeNearContract,
    resolveNearLimitPoolIds,
    resolveNearLimitPoolId,
    getNearLimitSellTokens,
    getNearLimitCounterTokens,
    fetchNearDclPoolInfo,
    feeToPointDelta,
    clampDclPoint,
    parsePoolDescriptor,
    priceToDclPoint,
    dclPointToPrice,
    resolveSplitTwoTickPoints,
    checkNearDclStorage,
    wrapNearForLimit,
    placeNearDclLimitOrder,
    fetchNearDclOrders,
    claimNearDclOrder,
    cancelNearDclOrder
  };
}
