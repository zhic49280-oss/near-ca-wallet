// Chains 层 · Solana 适配器出口（转账 / RPC / 账户整形 / 签名位 / PDA）。
// 旧分片（src/parts/chain-contracts/040-solana.part.js）通过 globalThis.NearCAExecution.solana 复用这些函数。
export * from './transfer.ts';
export * from './pda.ts';
export * from './rpc.ts';
export * from './sign-raw.ts';
export * from './jupiter.ts';
export * from './rent.ts';
export * from './staking.ts';
export * from './balances.ts';
export * from './signers.ts';
export * from './errors.ts';
export * from './ops.ts';
export * from './dex-exec.ts';
// accounts.ts 复用了 transfer.ts 的常量，这里显式列名避免 export * 名称冲突（歧义导出会被静默丢弃）。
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
} from './accounts.ts';
