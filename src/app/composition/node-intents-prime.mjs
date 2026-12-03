// Node 测试入口专用：在组合根求值前同步预热 intents 宿主工厂模块。
// 浏览器侧这两个模块是动态分包（首帧后拉取），Node 打包必须保持 app-bundle 表面 100% 同步等价。
// 求值顺序约定：本文件必须由 src/app/main.node.jsx 的依赖链第一个 import，早于 composition/index.mjs。
import { __primeBootIntents } from '../store/intents.mjs';
import { createIntentsApiWithHostFactory } from '../../domain/swap/intents-api-boot.mjs';
import { createBootIntentsHosts } from '../../domain/swap/intents-hosts-boot.mjs';

__primeBootIntents({ createIntentsApiWithHostFactory, createBootIntentsHosts });
