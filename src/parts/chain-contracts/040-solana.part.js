  // 薄桥：转发 src/app/legacy/modules/chain-contracts.mjs（取桥与宿主注入见 000-config-evm-chains）。
  // Solana RPC / 解码 / 签名 / 交易与租金回收的唯一实现见 src/chains/solana/contracts-host.mjs。
  const callSolanaRpc = (...a) => __contractsCore().callSolanaRpc(...a); const waitForSolanaTxConfirmation = (...a) => __contractsCore().waitForSolanaTxConfirmation(...a);
  const raceWithGraceWindow = (...a) => __contractsCore().raceWithGraceWindow(...a); const fetchSolanaNativeAndSplBalances = (...a) => __contractsCore().fetchSolanaNativeAndSplBalances(...a);
  const quoteSolanaJupiterSwap = (...a) => __contractsCore().quoteSolanaJupiterSwap(...a); const signSolanaBase64Tx = (...a) => __contractsCore().signSolanaBase64Tx(...a);
  const signAndBroadcastSolanaBase64Tx = (...a) => __contractsCore().signAndBroadcastSolanaBase64Tx(...a); const findSolanaPdaAsync = (...a) => __contractsCore().findSolanaPdaAsync(...a);
  const executeSolanaJupiterSwap = (...a) => __contractsCore().executeSolanaJupiterSwap(...a); const executeSolanaNativeTransfer = (...a) => __contractsCore().executeSolanaNativeTransfer(...a);
  const executeSolanaSplTransfer = (...a) => __contractsCore().executeSolanaSplTransfer(...a); const buildSolanaCloseOrBurnInstructions = (...a) => __contractsCore().buildSolanaCloseOrBurnInstructions(...a);
  const scanSolanaReclaimableAccounts = (...a) => __contractsCore().scanSolanaReclaimableAccounts(...a); const executeSolanaRentReclaim = (...a) => __contractsCore().executeSolanaRentReclaim(...a);
  const buildSolanaStakeDeactivateInstruction = (...a) => __contractsCore().buildSolanaStakeDeactivateInstruction(...a); const buildSolanaStakeWithdrawInstruction = (...a) => __contractsCore().buildSolanaStakeWithdrawInstruction(...a);
  const deactivateSolanaStakeAccount = (...a) => __contractsCore().deactivateSolanaStakeAccount(...a); const withdrawSolanaStakeAccount = (...a) => __contractsCore().withdrawSolanaStakeAccount(...a);
