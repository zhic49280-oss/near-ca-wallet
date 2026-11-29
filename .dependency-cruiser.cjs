/**
 * 分层依赖边界规则（详见 docs/REFACTOR_PLAN.md）
 * 依赖方向只能是：UI(src/app) -> Domain(src/domain) -> Chains(src/chains) -> Infra(src/infra)
 * 运行：npm run check:deps
 */
module.exports = {
  forbidden: [
    {
      name: 'ui-no-chains-or-infra',
      comment: 'UI 层严禁直接依赖链适配层或基础设施层（私钥、链请求、RPC 都不能出现在 UI）。',
      severity: 'error',
      from: { path: '^src/app/' },
      to: { path: '^src/(chains|infra)/' }
    },
    {
      name: 'domain-no-ui-or-infra',
      comment: 'Domain 层只能通过 ChainAdapter 接口使用链，不得依赖 UI 或直接依赖 infra。',
      severity: 'error',
      from: { path: '^src/domain/' },
      to: { path: '^src/(app|infra)/' }
    },
    {
      name: 'chains-no-ui-or-domain',
      comment: '链适配层不得依赖 UI 或 Domain。',
      severity: 'error',
      from: { path: '^src/chains/' },
      to: { path: '^src/(app|domain)/' }
    },
    {
      name: 'infra-no-upper-layers',
      comment: '基础设施层是最底层，不得依赖任何其他层。',
      severity: 'error',
      from: { path: '^src/infra/' },
      to: { path: '^src/(app|domain|chains)/' }
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: '禁止循环依赖。',
      from: {},
      to: { circular: true }
    }
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '^src/(parts|infra\\.js|framework-ui\\.js|jsqr-lazy\\.js)' },
    tsPreCompilationDeps: false,
    moduleSystems: ['es6', 'cjs']
  }
};
