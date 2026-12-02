  // 薄壳（C-SHELL 收口）：工具/编解码/MPC 派生转发；实现见 src/chains/shared/contracts-runtime.mjs。
  const _rtUtilsHost = () => contractsHosts().rt;
  const toUserFriendlyError = (...args) => _rtUtilsHost().toUserFriendlyError(...args);
  const deriveMpcEvmAddressAsync = (...args) => _rtUtilsHost().deriveMpcEvmAddressAsync(...args);
  const toBaseUnits = (...args) => _rtUtilsHost().toBaseUnits(...args);
  const fromBaseUnits = (...args) => _rtUtilsHost().fromBaseUnits(...args);
