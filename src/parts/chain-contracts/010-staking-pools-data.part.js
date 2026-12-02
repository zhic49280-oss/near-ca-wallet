  // 薄桥：STAKING_POOLS 的唯一实现在 src/infra/staking-pools.mjs（全局出口与宿主持同一数组引用，绝不复制表）；
  // 迁移前本片在求值时读 NearCAInfra，现在由模块 bindContractsHost 解析、140 出口以惰性 getter 转发。
