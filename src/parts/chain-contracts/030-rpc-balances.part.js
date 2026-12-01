  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
    const infra = getInfra();
    if (!infra) throw new Error(t('网络连接不可用，请检查网络环境', 'Network connection unavailable'));
    let res;
    try {
      res = await infra.requestJson(url, options, timeoutMs);
    } catch (err) {
      if (err && err.code === infra.ERR_NO_FETCH) {
        throw new Error(t('网络连接不可用，请检查网络环境', 'Network connection unavailable'));
      }
      throw translateInfraRequestError(err, infra);
    }
    if (!res.ok) {
      const data = res.data;
      const msg = (data && (data.error || data.message)) || `HTTP ${res.status}: ${res.statusText || 'Request failed'}`;
      const err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return res.data;
  }

  // FastNear FT 余额：单飞 + 10s TTL 复用 Infra（src/infra/rpc-pool.mjs 的 createSingleFlight），
  // 不再手写 in-flight/cache；scope 传当前 fetch 引用，隔离测试替换的 globalThis.fetch。
  let _fastNearFtFlight = null;
  let _fastNearFtFlightWarned = false;
  function getFastNearFtFlight() {
    if (_fastNearFtFlight) return _fastNearFtFlight;
    const infra = getInfra();
    if (!infra || typeof infra.createSingleFlight !== 'function') return null;
    _fastNearFtFlight = infra.createSingleFlight({ ttlMs: 10000, maxEntries: 40 });
    return _fastNearFtFlight;
  }

  async function fetchFastNearAccountFt(acct, timeoutMs = 4000) {
    const cleanAcct = String(acct || '').trim().toLowerCase();
    if (!cleanAcct) return null;
    const url = `https://api.fastnear.com/v1/account/${encodeURIComponent(cleanAcct)}/ft`;
    const load = () => fetchJsonWithTimeout(url, {}, timeoutMs);
    const flight = getFastNearFtFlight();
    if (!flight) {
      if (!_fastNearFtFlightWarned) {
        _fastNearFtFlightWarned = true;
        console.warn('[legacy] Infra single-flight unavailable; FastNear FT requests will not be deduped');
      }
      return load();
    }
    const curFetch = (typeof globalThis !== 'undefined' && globalThis.fetch) || null;
    return flight.run(cleanAcct, load, { scope: curFetch });
  }

  /** 只读扇出的并发阀：唯一实现在 Infra（mapWithConcurrency）；缺桥时退化为全并发，不丢请求。 */
  async function runWithConcurrency(items, limit, worker) {
    const infra = getInfra();
    if (infra && typeof infra.mapWithConcurrency === 'function') {
      return infra.mapWithConcurrency(items, limit, worker);
    }
    return Promise.all((Array.isArray(items) ? items : []).map(worker));
  }

  /**
   * Auto-discovers any existing `.near` named account controlled by `nearPublicKey` on NEAR Mainnet
   * via FastNear (`api.fastnear.com/v1/public_key/<pk>/all`).
   */
  async function discoverNearAccountsByPublicKeyAsync(publicKeyStr) {
    const pk = String(publicKeyStr || '').trim();
    if (!pk || !pk.startsWith('ed25519:')) return [];
    const filterNamed = (arr) =>
      Array.isArray(arr)
        ? arr
            .map((a) => String(a || '').trim().toLowerCase())
            .filter((a) => a && !/^[0-9a-f]{64}$/.test(a) && (a.endsWith('.near') || a.endsWith('.tg') || a.includes('.')))
        : [];
    const fastResp = await fetchJsonWithTimeout(`https://api.fastnear.com/v1/public_key/${encodeURIComponent(pk)}/all`, {}, 4000).catch(() => null);
    const hits = new Set();
    if (fastResp) {
      filterNamed(fastResp.account_ids).forEach((a) => hits.add(a));
    }
    return Array.from(hits);
  }

  /**
   * Queries real on-chain validator staking positions (`*.poolv1.near` / `*.pool.near`) and
   * Rhea oRHEA lock-convert positions for a NEAR account via FastNear + direct contract view calls.
   */
  async function fetchNearAccountStakingPositionsAsync(nearAccountId) {
    const acct = String(nearAccountId || '').trim().toLowerCase();
    if (!acct) return [];
    const positions = [];
    try {
      const [full, orheaAcc, burrowAcc] = await Promise.all([
        fetchJsonWithTimeout(`https://api.fastnear.com/v1/account/${encodeURIComponent(acct)}/full`, {}, 5000).catch(() => null),
        viewNearContractCall('orhea-conv.rhealab.near', 'get_account', { account_id: acct }).catch(() => null),
        viewNearContractCall('contract.main.burrow.near', 'get_account', { account_id: acct }).catch(() => null)
      ]);
      const pools = full && Array.isArray(full.pools) ? full.pools : [];
      const validatorResults = await runWithConcurrency(
        pools.slice(0, 12),
        6,
        async (p) => {
          const poolId = String(p && p.pool_id || '').trim();
          if (!poolId) return null;
          const accInfo = await viewNearContractCall(poolId, 'get_account', { account_id: acct }).catch(() => null);
          if (!accInfo) return null;
          const stakedRaw = BigInt(String(accInfo.staked_balance || '0'));
          const unstakedRaw = BigInt(String(accInfo.unstaked_balance || '0'));
          const totalRaw = stakedRaw + unstakedRaw;
          if (totalRaw <= 5n * 10n ** 20n) return null; // ignore < 0.0005 NEAR residual interest dust
          const stakedNear = Number(stakedRaw / 10n ** 18n) / 1e6;
          const unstakedNear = Number(unstakedRaw / 10n ** 18n) / 1e6;
          const totalNear = stakedNear + unstakedNear;
          return {
            type: 'validator',
            poolId,
            stakedNear,
            unstakedNear,
            totalNear,
            canWithdraw: Boolean(accInfo.can_withdraw) && unstakedRaw > 10n ** 18n
          };
        }
      );
      validatorResults.filter(Boolean).forEach((pos) => positions.push(pos));

      const orheaEntries = Array.isArray(orheaAcc)
        ? orheaAcc.map((c, idx) => [c?.conversion_id ?? c?.id ?? idx, c])
        : (orheaAcc && typeof orheaAcc === 'object'
          ? (Array.isArray(orheaAcc.conversions)
            ? orheaAcc.conversions.map((c, idx) => [c?.conversion_id ?? c?.id ?? idx, c])
            : (orheaAcc.conversions && typeof orheaAcc.conversions === 'object' ? Object.entries(orheaAcc.conversions) : []))
          : []);
      if (orheaEntries.length > 0) {
        let totalRaw = 0n;
        let activeCount = 0;
        const claimableIds = [];
        const activeIds = [];
        const nowMs = Date.now();
        const nowNs = BigInt(nowMs) * 1000000n;
        for (const [entryId, conv] of orheaEntries) {
          if (!conv || typeof conv !== 'object') continue;
          const statusLower = String(conv.status || '').toLowerCase();
          if (conv.is_withdrawn === true || conv.withdrawn === true || statusLower === 'withdrawn' || statusLower === 'claimed') {
            continue;
          }
          const detail = (conv.conversion_detail && typeof conv.conversion_detail === 'object') ? conv.conversion_detail : conv;
          const convId = conv.conversion_id ?? conv.id ?? entryId ?? null;
          const sourceVal = detail.source_amount ?? detail.amount ?? detail.locked_amount ?? detail.source_token_amount ?? '0';
          const claimedVal = detail.claimed_amount ?? '0';
          try {
            const sourceBig = BigInt(String(sourceVal));
            const claimedBig = BigInt(String(claimedVal));
            const remainingBig = sourceBig - claimedBig;
            if (remainingBig > 0n) {
              totalRaw += remainingBig;
              activeCount += 1;
              if (convId !== null && convId !== undefined) {
                activeIds.push(String(convId));
                const lockDays = Number(conv.conversion_strategy?.Oneshot?.lock_period_days ?? detail.lock_period_days ?? 0);
                const startMs = Number(detail.start_time_ms ?? conv.start_time_ms ?? 0);
                let isClaimable = false;
                if (Number.isFinite(startMs) && startMs > 0 && Number.isFinite(lockDays) && lockDays > 0) {
                  isClaimable = (startMs + lockDays * 86400_000) <= nowMs;
                } else {
                  const releaseTime = detail.release_timestamp ?? detail.unlock_time ?? detail.end_timestamp ?? conv.release_timestamp ?? conv.unlock_time ?? conv.end_timestamp ?? 0;
                  const relBig = BigInt(String(releaseTime || '0'));
                  if (relBig > 0n) {
                    isClaimable = relBig < 1000000000000000n ? (Number(relBig) <= nowMs) : (relBig <= nowNs);
                  }
                }
                if (isClaimable) claimableIds.push(String(convId));
              }
            }
          } catch (_) {}
        }
        const totalAmount = Number(totalRaw / 10n ** 12n) / 1e6;
        if (Number.isFinite(totalAmount) && totalAmount > 0.00001) {
          positions.push({
            type: 'lock_convert',
            poolId: 'rhea_orhea_convert',
            contractId: 'orhea-conv.rhealab.near',
            symbol: 'oRHEA',
            totalAmount,
            activeIds,
            claimableIds,
            canClaim: claimableIds.length > 0,
            chain: 'near',
            title: 'Rhea oRHEA Convert',
            subtitle: t(`锁仓兑换中 (${activeCount} 笔)`, `Locked Converting (${activeCount})`)
          });
        }
      }

      // Check xRHEA unstake requests + Meta Pool / LiNEAR / Rhea LST pending unstaked NEAR
      const xrheaReqs = await viewNearContractCall('xtoken.rhealab.near', 'get_account_unstake_requests', { account_id: acct }).catch(() => null);
      const lstUnstakeStates = await runWithConcurrency(
        ['lst.rhealab.near', 'meta-pool.near', 'linear-protocol.near', 'v2-nearx.stader-labs.near'],
        4,
        async (cid) => {
          const [amtStr, availFlag] = await Promise.all([
            viewNearContractCall(cid, 'get_account_unstaked_balance', { account_id: acct }).catch(() => null),
            viewNearContractCall(cid, 'is_account_unstaked_balance_available', { account_id: acct }).catch(() => null)
          ]);
          return { cid, amtStr, availFlag: Boolean(availFlag) };
        }
      );

      if (Array.isArray(xrheaReqs) && xrheaReqs.length > 0) {
        const nowNs = BigInt(Date.now()) * 1000000n;
        for (const req of xrheaReqs) {
          if (!req || !req.request_id) continue;
          const rawAmt = String(req.amount || '0');
          const amt = Number(fromBaseUnits(rawAmt, 18));
          if (!(amt > 0.00001)) continue;
          const unlockTs = BigInt(String(req.unlock_timestamp || req.release_timestamp || '0'));
          positions.push({
            type: 'xrhea_unstake',
            poolId: 'rhea_xrhea',
            contractId: 'xtoken.rhealab.near',
            requestId: String(req.request_id),
            symbol: 'RHEA',
            totalAmount: amt,
            canWithdraw: unlockTs > 0n && unlockTs <= nowNs,
            chain: 'near',
            title: 'Rhea xRHEA Unstake',
            subtitle: unlockTs > 0n && unlockTs <= nowNs
              ? t('已解锁可领取 RHEA', 'Unlocked — ready to claim')
              : t('xRHEA 解质押解锁中', 'xRHEA unstaking cooldown')
          });
        }
      }

      const lstPoolIdMap = {
        'lst.rhealab.near': 'rhea_rnear',
        'meta-pool.near': 'metapool_stnear',
        'linear-protocol.near': 'linear_near',
        'v2-nearx.stader-labs.near': 'stader_nearx'
      };
      for (const st of lstUnstakeStates) {
        if (!st || !st.amtStr || !/^\d+$/.test(String(st.amtStr))) continue;
        const nearAmt = Number(fromBaseUnits(String(st.amtStr), 24));
        if (!(nearAmt > 0.0001)) continue;
        const pid = lstPoolIdMap[st.cid] || st.cid;
        positions.push({
          type: 'near_lst_unstaked',
          poolId: pid,
          contractId: st.cid,
          symbol: 'NEAR',
          totalAmount: nearAmt,
          canWithdraw: st.availFlag,
          chain: 'near',
          title: `${findStakingPool(pid)?.name || st.cid}`,
          subtitle: st.availFlag
            ? t('解质押已完成，可提取 NEAR', 'Unstake ready to withdraw')
            : t('解质押冷却中 (约 2-3 天)', 'Unbonding (~2-3 days)')
        });
      }

      const burrowSupplied = burrowAcc && Array.isArray(burrowAcc.supplied) ? burrowAcc.supplied : [];
      if (burrowSupplied.length > 0) {
        const metaMap = {
          'wrap.near': { poolId: 'burrow_near_wnear', symbol: 'NEAR', baseDec: 24, defaultInternalDec: 24 },
          'usdt.tether-token.near': { poolId: 'burrow_near_usdt', symbol: 'USDT', baseDec: 6, defaultInternalDec: 18 },
          '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1': { poolId: 'burrow_near_usdc', symbol: 'USDC', baseDec: 6, defaultInternalDec: 18 }
        };
        const assetInfos = await Promise.all(
          burrowSupplied.map((item) => {
            const tokId = item && item.token_id ? String(item.token_id) : '';
            if (!tokId) return Promise.resolve(null);
            return viewNearContractCall('contract.main.burrow.near', 'get_asset', { token_id: tokId }).catch(() => null);
          })
        );
        burrowSupplied.forEach((item, idx) => {
          const tokId = String((item && item.token_id) || '').trim();
          const rawBal = String((item && item.balance) || '0');
          if (!tokId || !/^\d+$/.test(rawBal) || BigInt(rawBal) <= 0n) return;
          const poolCfg = STAKING_POOLS.find((p) => p && p.isBurrowSupply && p.tokenContract === tokId);
          const m = metaMap[tokId] || {
            poolId: poolCfg ? poolCfg.id : `burrow_${tokId}`,
            symbol: poolCfg ? poolCfg.inSymbol : (tokId.split('.')[0] || 'TOKEN').toUpperCase(),
            baseDec: poolCfg ? Number(poolCfg.decimals || 24) : 24,
            defaultInternalDec: poolCfg && Number(poolCfg.decimals) === 24 ? 24 : 18
          };
          const aInfo = assetInfos[idx];
          const extraDec = aInfo && aInfo.config && aInfo.config.extra_decimals !== undefined
            ? Number(aInfo.config.extra_decimals)
            : null;
          const totalDec = extraDec !== null && Number.isFinite(extraDec)
            ? (m.baseDec + extraDec)
            : m.defaultInternalDec;
          const totalAmount = Number(fromBaseUnits(rawBal, totalDec));
          if (Number.isFinite(totalAmount) && totalAmount > 0.00001) {
            positions.push({
              type: 'burrow_supply',
              poolId: m.poolId,
              tokenContract: tokId,
              symbol: m.symbol,
              totalAmount,
              decimals: poolCfg ? Number(poolCfg.decimals || m.baseDec) : m.baseDec,
              internalDecimals: totalDec,
              rawInternalBalance: rawBal,
              chain: 'near',
              title: `Burrow ${m.symbol}`,
              subtitle: t('Burrow 活期存款', 'Burrow Supply Position')
            });
          }
        });
      }
    } catch (_) {}
    return positions;
  }

  /**
   * Queries real on-chain Solana staking positions:
   * - Jupiter DAO Staked JUP (`voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj`)
   * - Solana Native Validator Stake Accounts (`Stake11111111111111111111111111111111111111`)
   */
  async function fetchSolanaAccountStakingPositionsAsync(solAddress) {
    const addr = String(solAddress || '').trim();
    if (!addr) return [];
    // C2-SOL-02：escrow / 原生质押账户的字节解析在 Chains（src/chains/solana/accounts.mjs），本层只做 RPC 编排与整形。
    const chains = getSolanaChains();
    if (!chains) return [];
    let ownerBytes;
    try {
      ownerBytes = base58Decode(addr);
      if (!ownerBytes || ownerBytes.length !== 32) return [];
    } catch (_) {
      return [];
    }

    const positions = [];
    try {
      const voterProgId = 'voTpe3tHQ7AjQHMapgSue2HJFAh2cGsdokqN3XqmVSj';
      const lockerAddr = 'CVMdMd79no569tjc5Sq7kzz8isbfCcFyBS5TLGsrZ5dN';
      const escrowPda = await chains.findProgramDerivedAddress({
        seeds: [new TextEncoder().encode('Escrow'), base58Decode(lockerAddr), ownerBytes],
        programId: base58Decode(voterProgId)
      });

      const [escrowRes, stakeAccountsRes, epochInfoRes] = await Promise.all([
        callSolanaRpc('getAccountInfo', [escrowPda.address, { encoding: 'base64' }]).catch(() => null),
        callSolanaRpc('getProgramAccounts', [
          'Stake11111111111111111111111111111111111111',
          { encoding: 'jsonParsed', filters: [{ memcmp: { offset: 12, bytes: addr } }] }
        ], 6000).catch(() => null),
        callSolanaRpc('getEpochInfo', [], 3500).catch(() => null)
      ]);
      const currentEpoch = chains.parseEpochNumber(epochInfoRes);

      const escrowData = escrowRes && escrowRes.value && escrowRes.value.data && escrowRes.value.data[0];
      if (escrowData) {
        const escrow = chains.parseJupiterEscrowAccount(base64ToBytes(String(escrowData)));
        if (escrow && escrow.amountRaw > 0n) {
          const stakedJup = Number(escrow.amountRaw) / 1e6;
          if (Number.isFinite(stakedJup) && stakedJup > 0.00001) {
            positions.push({
              type: 'jupiter_dao',
              poolId: 'jupiter_jup',
              chain: 'sol',
              symbol: 'JUP',
              title: 'Jupiter DAO (ASR)',
              subtitle: escrowPda.address,
              amount: stakedJup,
              totalAmount: stakedJup,
              isMaxLock: escrow.isMaxLock,
              escrowEndsAtSec: escrow.escrowEndsAtSec,
              canWithdraw: !escrow.isMaxLock && Math.floor(Date.now() / 1000) >= escrow.escrowEndsAtSec,
              amountText: `${stakedJup.toFixed(4)} JUP`
            });
          }
        }
      }

      positions.push(...chains.parseNativeStakeAccounts(stakeAccountsRes, currentEpoch));
    } catch (_) {}
    return positions;
  }

  /**
   * Self-heals NEAR Master Account credentials from mnemonic and derives all
   * external chain addresses (EVM, Solana, Pearl, Bitcoin) via NEAR MPC (v1.signer).
   */
  async function ensureWalletSigningKeysAsync(wallet) {
    if (!wallet) return wallet;
    const cryptoEngine = getCryptoEngine();

    if (wallet.mnemonic) {
      const needsNear = !wallet.nearAddress || !wallet.nearPrivateKey || !wallet.nearPublicKey || !wallet.nearPrivateSeedHex;
      if (needsNear) {
        if (!cryptoEngine || typeof cryptoEngine.deriveNearFromSeedAsync !== 'function') {
          throw new Error(t('钱包加密引擎不可用', 'Wallet signing engine unavailable'));
        }
        const near = await cryptoEngine.deriveNearFromSeedAsync(wallet.mnemonic, 0);
        if (near && near.nearAddress) {
          wallet.nearAddress = wallet.nearAddress || near.nearAddress;
          wallet.nearPrivateSeedHex = wallet.nearPrivateSeedHex || near.nearPrivateSeedHex;
          wallet.nearPublicKey = wallet.nearPublicKey || near.nearPublicKey;
          wallet.nearPrivateKey = wallet.nearPrivateKey || near.nearPrivateKey;
        }
      }
    }
    const prlSeed = String(wallet.prlMnemonic || wallet.mnemonic || '').trim();
    if (prlSeed) {
      const needsPearl = !wallet.address || !wallet.privateKeyHex || !wallet.tweakedPrivateKeyHex;
      if (needsPearl && cryptoEngine && typeof cryptoEngine.derivePearlFromSeedAsync === 'function') {
        const pearl = await cryptoEngine.derivePearlFromSeedAsync(prlSeed, "m/86'/808276'/0'/0/0", true);
        if (pearl && pearl.address) {
          wallet.address = pearl.address;
          wallet.privateKeyHex = pearl.privateKeyHex || wallet.privateKeyHex;
          wallet.tweakedPrivateKeyHex = pearl.tweakedPrivateKeyHex || wallet.tweakedPrivateKeyHex;
        }
      }
    }
    const btcSeed = String(wallet.btcMnemonic || wallet.mnemonic || '').trim();
    if (btcSeed) {
      const needsBtc = !wallet.btcAddress || !wallet.btcPrivateKeyHex || !wallet.btcTweakedPrivateKeyHex;
      if (needsBtc && cryptoEngine && typeof cryptoEngine.deriveBitcoinFromSeedAsync === 'function') {
        const btc = await cryptoEngine.deriveBitcoinFromSeedAsync(btcSeed, "m/86'/0'/0'/0/0", true);
        if (btc && btc.address) {
          wallet.btcAddress = btc.address;
          wallet.btcPrivateKeyHex = btc.privateKeyHex || wallet.btcPrivateKeyHex;
          wallet.btcTweakedPrivateKeyHex = btc.tweakedPrivateKeyHex || wallet.btcTweakedPrivateKeyHex;
        }
      }
    }

    if (wallet.legacyEvmMnemonic && !wallet.evmPrivateKey && cryptoEngine && typeof cryptoEngine.deriveEvmFromSeedAsync === 'function') {
      try {
        const evm = await cryptoEngine.deriveEvmFromSeedAsync(wallet.legacyEvmMnemonic);
        if (evm && evm.privateKeyHex) {
          wallet.evmPrivateKey = evm.privateKeyHex;
          if (evm.address) wallet.evmAddress = evm.address;
        }
      } catch (_) {}
    }
    if (wallet.legacySolMnemonic && !wallet.solPrivateSeedHex && cryptoEngine && typeof cryptoEngine.deriveSolanaFromSeedAsync === 'function') {
      try {
        const sol = await cryptoEngine.deriveSolanaFromSeedAsync(wallet.legacySolMnemonic, 0);
        if (sol && sol.solPrivateSeedHex) {
          wallet.solPrivateSeedHex = sol.solPrivateSeedHex;
          if (sol.solAddress) {
            wallet.solAddress = sol.solAddress;
            wallet.solPublicKey = sol.solPublicKey || sol.solAddress;
          }
        }
      } catch (_) {}
    }

    const nearId = wallet.nearNamedAccount || wallet.nearAddress;
    if (nearId) {
      const hasCachedMpc = Boolean(
        wallet._mpcDerivedForNearId === nearId &&
        wallet.mpcEvmAddress &&
        wallet.evmAddress &&
        wallet.solAddress &&
        wallet.solPublicKey
      );
      if (!hasCachedMpc) {
        if (cryptoEngine && typeof cryptoEngine.deriveNearMpcAllAddresses === 'function') {
          const mpc = cryptoEngine.deriveNearMpcAllAddresses(nearId);
          wallet.mpcEvmAddress = mpc.evmAddress;
          if (!wallet.evmPrivateKey) wallet.evmAddress = mpc.evmAddress;
          else wallet.evmAddress = wallet.evmAddress || mpc.evmAddress;
          if (!wallet.solPrivateSeedHex) {
            wallet.solAddress = mpc.solAddress;
            wallet.solPublicKey = mpc.solAddress;
          } else {
            wallet.solAddress = wallet.solAddress || mpc.solAddress;
            wallet.solPublicKey = wallet.solPublicKey || wallet.solAddress;
          }
          wallet._mpcDerivedForNearId = nearId;
        } else if (!wallet.mpcEvmAddress) {
          const mpcEvm = await deriveMpcEvmAddressAsync(nearId, 'ethereum-1');
          wallet.mpcEvmAddress = mpcEvm;
          if (!wallet.evmPrivateKey) wallet.evmAddress = wallet.evmAddress || mpcEvm;
          wallet._mpcDerivedForNearId = nearId;
        }
      }
    }

    return wallet;
  }

  // ==================== 钱包链余额解析与前置校验（Domain 唯一实现） ====================
  // 唯一实现：src/domain/amounts/balance-guard.mjs（纯函数）。这里只注入链别名表、Gas 预留与语言。
  // 桥接缺失时显式失败：校验抛 BALANCE_GUARD_UNAVAILABLE，余额解析返回 null（UI 显示 --，绝不写 0）。
  let _amountsBridge = null;
  let _amountsWarned = false;
  function getAmountsBridge() {
    if (_amountsBridge) return _amountsBridge;
    const bridge = (typeof globalThis !== 'undefined' && globalThis.NearCAExecution && globalThis.NearCAExecution.amounts) || null;
    const mod = bridge || safeRequire('./domain/amounts/balance-guard.mjs');
    if (!mod) {
      if (!_amountsWarned) {
        _amountsWarned = true;
        console.warn('[legacy] amounts balance-guard bridge unavailable; balance pre-checks are fail-closed');
      }
      return null;
    }
    _amountsBridge = mod;
    return mod;
  }

  function resolveWalletChainBalance(wallet, chain) {
    const mod = getAmountsBridge();
    if (!mod) return null;
    return mod.resolveWalletChainBalance(wallet, chain, { aliases: GAS_CHAIN_ALIASES });
  }

  /**
   * Strict local balance pre-validation executed BEFORE firing RPC/aggregator requests.
   * Throws an Error with bilingual Insufficient balance details if funds (including gasBuffer) are insufficient.
   */
  function validateSufficientChainBalance(opts = {}) {
    const mod = getAmountsBridge();
    if (!mod) {
      const err = new Error(t('余额校验模块不可用，请更新应用后重试', 'Balance guard unavailable; please update the app'));
      err.code = 'BALANCE_GUARD_UNAVAILABLE';
      throw err;
    }
    return mod.validateSufficientChainBalance(opts, {
      aliases: GAS_CHAIN_ALIASES,
      gasReserve: getNativeGasReserve,
      translate: t,
      lang: getConfiguredLang()
    });
  }
