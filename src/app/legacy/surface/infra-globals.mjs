// 发布 NearCAInfra 旧全局（迁移前由 src/infra.js + index.html 脚本提供）。
import * as infra from '../../../infra/index.mjs';
const root = typeof globalThis !== 'undefined' ? globalThis : null;
if (root) {
  root.NearCAInfra = infra;
  root.NearCA = root.NearCA || {};
  root.NearCA.infra = infra;
}
export default infra;
