// Domain 层 · near-intents 宿主簇（runtime / 8 个宿主 / 装配）共享的注入面类型。
// 只放类型：运行期没有任何导入，避免宿主之间产生新的运行时依赖或循环。
//
// 类型口径：宿主注入面的键是动态的（函数、常量、缓存表混在同一袋子里），
// 迁移期统一按「可调用端口」声明，取值处仍按运行期真实分支判断，不改变任何判定顺序。

/** 宿主端口函数（参数与返回值由运行期宿主保证，迁移期不在此收窄）。 */
export type HostFn = (...args: unknown[]) => unknown;

/** 宿主注入袋（rt / peers / infra 共同的形状）。 */
export type HostBag = Record<string, HostFn>;

/** 宿主工厂入参与出参。 */
export type IntentsHostFactory = (
  args: { rt: HostBag; consts?: Record<string, unknown>; [field: string]: unknown },
  peers: HostBag
) => Record<string, unknown>;
