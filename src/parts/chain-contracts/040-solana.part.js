  // 薄壳（C-SHELL 收口）：Solana RPC / 合约执行；唯一实现见 src/chains/solana/contracts-host.mjs。
  // 本片只保留全局出口转发（NearCAContracts 形状不变），可整片删除。
  const _solanaHost = () => contractsHosts().solana;
  const callSolanaRpc = (...args) => _solanaHost().callSolanaRpc(...args);
  const waitForSolanaTxConfirmation = (...args) => _solanaHost().waitForSolanaTxConfirmation(...args);
  const raceWithGraceWindow = (...args) => _solanaHost().raceWithGraceWindow(...args);
  const fetchSolanaNativeAndSplBalances = (...args) => _solanaHost().fetchSolanaNativeAndSplBalances(...args);
  const quoteSolanaJupiterSwap = (...args) => _solanaHost().quoteSolanaJupiterSwap(...args);
  const signSolanaBase64Tx = (...args) => _solanaHost().signSolanaBase64Tx(...args);
  const signAndBroadcastSolanaBase64Tx = (...args) => _solanaHost().signAndBroadcastSolanaBase64Tx(...args);
  const findSolanaPdaAsync = (...args) => _solanaHost().findSolanaPdaAsync(...args);
  const executeSolanaJupiterSwap = (...args) => _solanaHost().executeSolanaJupiterSwap(...args);
  const executeSolanaNativeTransfer = (...args) => _solanaHost().executeSolanaNativeTransfer(...args);
  const executeSolanaSplTransfer = (...args) => _solanaHost().executeSolanaSplTransfer(...args);
  const buildSolanaCloseOrBurnInstructions = (...args) => _solanaHost().buildSolanaCloseOrBurnInstructions(...args);
  const scanSolanaReclaimableAccounts = (...args) => _solanaHost().scanSolanaReclaimableAccounts(...args);
  const executeSolanaRentReclaim = (...args) => _solanaHost().executeSolanaRentReclaim(...args);
  const buildSolanaStakeDeactivateInstruction = (...args) => _solanaHost().buildSolanaStakeDeactivateInstruction(...args);
  const buildSolanaStakeWithdrawInstruction = (...args) => _solanaHost().buildSolanaStakeWithdrawInstruction(...args);
  const deactivateSolanaStakeAccount = (...args) => _solanaHost().deactivateSolanaStakeAccount(...args);
  const withdrawSolanaStakeAccount = (...args) => _solanaHost().withdrawSolanaStakeAccount(...args);
