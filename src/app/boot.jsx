// 浏览器 ESM 唯一入口：动态加载 main.jsx，自身零导出且不被任何 chunk 反向 import，
// 彻底杜绝 `<script src="src/app-main.js?v=...">` 与 `../app-main.js` 之间的双实例求值。
import('./main.jsx');
