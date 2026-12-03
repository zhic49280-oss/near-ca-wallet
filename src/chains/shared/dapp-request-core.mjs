// 兼容垫片：dapp-request-core.ts 的旧 specifier 入口（本层白名单外的引用方仍按 `.mjs` 导入）。
// 删除时机：引用方所在层（src/domain / src/infra / 其他链目录）迁移或改 specifier 后，本文件整行删除。
export * from './dapp-request-core.ts';
