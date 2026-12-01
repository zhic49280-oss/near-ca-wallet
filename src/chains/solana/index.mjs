// Chains 层 · Solana 适配器出口（转账 / RPC / 账户整形 / 签名位 / PDA）。
// 旧分片（src/parts/chain-contracts/040-solana.part.js）通过 globalThis.NearCAExecution.solana 复用这些函数。
export * from './transfer.mjs';
export * from './pda.mjs';
export * from './rpc.mjs';
export * from './sign-raw.mjs';
export * from './jupiter.mjs';
export * from './rent.mjs';
export * from './staking.mjs';
export * from './balances.mjs';
export * from './signers.mjs';
export * from './errors.mjs';
export * from './ops.mjs';
export * from './dex-exec.mjs';
// accounts.mjs 复用了 transfer.mjs 的常量，这里显式列名避免 export * 名称冲突（歧义导出会被静默丢弃）。
export {
  SOLANA_RENT_DUST_USD,
  SOLANA_STAKE_PROGRAM_ID,
  SOLANA_SYSVAR_CLOCK,
  SOLANA_JUP_LOCKER_LOCKED_OFFSET,
  SOLANA_SYSVAR_STAKE_HISTORY,
  aggregateTokenHoldings,
  buildCloseOrBurnInstructions,
  buildStakeDeactivateInstruction,
  buildStakeWithdrawInstruction,
  classifyReclaimableAccount,
  compareReclaimPriority,
  firstTokenAccountPubkey,
  parseEpochNumber,
  parseJupiterEscrowAccount,
  parseJupiterLockerLockedAmount,
  parseNativeStakeAccounts,
  parseOwnedTokenAccounts,
  parseSolanaTxSignerKeys,
  summarizeReclaimableAccounts
} from './accounts.mjs';
