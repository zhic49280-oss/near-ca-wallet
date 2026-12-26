/**
 * 分层依赖边界规则（详见 docs/REFACTOR_PLAN.md / docs/EXECUTION_PLAN.md §B1）
 * 依赖方向只能是：UI(src/app) -> Domain(src/domain) -> Chains(src/chains) -> Infra(src/infra)
 * src/parts 是显式 legacy 区：新分层不得回引旧分片；旧分片只允许向内引用 chains/domain/infra。
 *
 * 运行：npm run check:deps（= node scripts/check-dep-boundary.js，带只减不增的豁免基线）
 * 本文件只声明规则；历史豁免写在 docs/dep-boundary-legacy-baseline.json，由脚本过滤。
 */
module.exports = {
  forbidden: [
    {
      name: 'ui-no-chains-or-infra',
      comment: 'UI 层严禁直接依赖链适配层或基础设施层（私钥、链请求、RPC 都不能出现在 UI）。',
      severity: 'error',
      // F4 组合根例外：src/app/composition/** 是 UI 层唯一组合根（旧 app/legacy 出口面的继任者），
      // 唯一职责是把 NearCAInfra / NearCA* 过渡全局与 Chains(限价单适配器) 组装起来；这里只读公开 API，
      // 不接触私钥（私钥只在 src/chains/**）。随过渡全局一起删除。
      from: { path: '^src/app/', pathNot: '^src/app/(legacy|composition)/' },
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
      name: 'domain-evm-use-cases-no-concrete-chains',
      comment: 'EVM 发送用例必须通过注入的适配器端口使用链（createEvmCallAdapter），不得 import src/chains 具体实现；只有 UI 组合根的转发出口 domain/send/index.mjs 可 re-export Chains 能力。',
      severity: 'error',
      from: { path: '^src/domain/send/(evm-call|evm-transfer)\\.(mjs|ts)$' },
      to: { path: '^src/chains/' }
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
      name: 'new-layers-no-legacy-parts',
      comment:
        '新分层（UI/Domain/Chains/Infra/Shared）不得 import 旧分片 src/parts/*；能力缺口补在新层接口上，旧分片只能变薄。',
      severity: 'error',
      from: { path: '^src/(app|domain|chains|infra|shared)/' },
      to: { path: '^src/parts/' }
    },
    {
      name: 'shared-no-upper-layers',
      comment:
        '共享内核 src/shared 只放纯数据/纯函数（资产标识、费率数值、端点），不得依赖任何业务层或运行时实现。',
      severity: 'error',
      from: { path: '^src/shared/' },
      to: { path: '^src/(app|domain|chains|infra)/' }
    },
    {
      name: 'parts-inward-only',
      comment:
        'legacy 分片只允许向内引用（src/chains、src/domain、src/infra）。按“允许目标目录”约束所有解析到本地文件的依赖：除这三层以外的任何本地目标（app、parts 之间、src 根旧模块、仓库根或其他目录的源码）一律禁止；src 根的 build 拼接产物是分片运行期 require 的生成文件，显式豁免（仅限这些确切路径）。bare npm / Node 核心模块不受此规则约束（dependencyTypes 不含 local）；不可解析的相对引用由 scripts/check-dep-boundary.js 的 [parts-unresolved] 单独锁死。',
      severity: 'error',
      from: { path: '^src/parts/' },
      to: {
        // 只看解析到本地文件的依赖：npm 包（含经 junction 解析到仓库外的 node_modules）与
        // Node 核心模块的 dependencyTypes 不含 local，因此继续可用。
        dependencyTypes: ['local'],
        pathNot: [
          '^src/(chains|domain|infra)/',
          // build 拼接产物：src/parts 里的 require('./chain-contracts.js') 之类只在拼接后
          // 才指向 src/<name>.js；这些生成文件不参与巡航，这里显式放行，别再放宽到其他路径。
          '^src/(chain-contracts|crypto-engine|framework-ui|infra|jsqr-lazy|near-intents|state|token-registry|ui-controller)\\.js$'
        ]
      }
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: '禁止循环依赖。例外：src/app/legacy/surface/** 是旧 IIFE 作用域按模块切开的结果（一个逻辑作用域），函数声明提升保证调用环安全；随旧全局一起删除。',
      from: { pathNot: '^src/app/legacy/surface/' },
      to: { circular: true }
    }
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // 排除 build 生成产物，只巡航真实源码与历史分片。
    exclude: {
      path: '^(src/(app-main|app-bundle|chain-contracts|crypto-engine|framework-ui|infra|jsqr-lazy|near-intents|state|token-registry|ui-controller)\\.js$|src/chunks/)'
    },
    tsPreCompilationDeps: false,
    moduleSystems: ['es6', 'cjs']
  }
};
