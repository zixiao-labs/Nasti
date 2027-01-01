<div align="center">

<h1>
  <img alt="Nasti" src="./design/logo/assets/nasti-readme.svg" width="320" height="100">
</h1>

**基于 [Rolldown](https://rolldown.rs) + [OXC](https://oxc.rs) 的高性能 Web 打包器**

*兼容 Vite 插件生态，内置 React、Vue、Solid、Svelte 和 Preact 支持*

[![CI](https://github.com/zixiao-labs/Nasti/actions/workflows/ci.yml/badge.svg)](https://github.com/zixiao-labs/Nasti/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@nasti-toolchain%2Fnasti)](https://www.npmjs.com/package/@nasti-toolchain/nasti)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English](#features) | [文档](https://nasti.zixiaolabs.com) | [快速开始](#quick-start) | [3.0 迁移指南](./MIGRATION_3.0.md)

</div>

---

## Features

- **Rolldown 驱动** - Rust 编写的打包内核，生产构建速度比 Rollup 快 10-30x
- **OXC 转译** - Rust 编写的 TS/JSX/TSX 转译器，比 Babel 快 20-50x
- **Vite 插件兼容** - 直接使用现有 Vite/Rollup 插件（resolveId / load / transform）
- **内置 React 支持** - JSX 自动转换 + React Fast Refresh HMR
- **内置 Vue 支持** - SFC 编译 + Vue HMR；测试版支持 Vue 3.6 Vapor Mode 和 Vize 编译器
- **内置 Solid 支持** - 原生 DOM / SSR JSX 编译、`solid` 条件导出与 Solid Refresh
- **内置 Svelte 5 支持** - 组件 / runes 模块编译、CSS 抽取、HMR 与 SSR
- **内置 Preact 支持** - OXC JSX/TSX 自动运行时、Prefresh HMR 与 SSR
- **原生 TanStack** - Router 文件路由、React / Solid Start 双环境构建与 HTTP，以及可选 Redact；不转调 Vite
- **Electron 41+ 支持** - React/Vue renderer + 主进程 / Preload，支持 ESM 主进程
- **Environment Driver** - 可桥接 Rspeedy 等非 Rolldown 工具链，含 build/dev/watch 生命周期
- **Monaco Editor 集成** - 内置 `monacoEditorPlugin`，预打包 Web Worker，修复 HMR 期间的 EMFILE
- **WebGPU / vgpu** - 原生 WGSL 字符串导入，兼容 Vercel Labs `vgpu` 官方编译插件及跨 workspace shader 热更新
- **Dev Server + HMR** - 开发服务器 + WebSocket 热模块替换
- **TypeScript 优先** - 原生 TS 支持，零配置

## Quick Start

Requires Node.js `^20.19.0` or `>=22.12.0`.

```bash
# 安装
npm install -D @nasti-toolchain/nasti

# 启动开发服务器
npx nasti dev

# 生产构建
npx nasti build
```

3.x 是当前功能版本；2.x 进入 [LTS 安全维护](./SECURITY.md)，保留旧版 TanStack 编译器基线。

### Agent Skill（pnpm）

从 2.11.0 起，Nasti 随 npm 包提供 [`nasti` Agent Skill](./skills/nasti/SKILL.md)，供编码 Agent 查阅配置、命令、框架用法和 Vite 迁移注意事项。3.3.1 还补充了 `--bundle` 代理配置、HMR 和插件诊断、Vue Vize、TanStack 迁移及 Rolldown 分块指南。使用 [pnpm 12.11.0 或更新版本](https://pnpm.io/agent-skills)：

```bash
pnpm add -D @nasti-toolchain/nasti
```

在使用 Nasti 的应用中将它装为直接开发依赖。然后在工作区根目录（单包项目就在项目根目录）准备 Agent 的技能目录，例如 `mkdir -p .agents/skills`，或用 `pnpm-workspace.yaml` 中的 `skills.dirs` 指定目录。

在根目录运行 `pnpm approve`，审阅 Skill 后在提示中批准 `@nasti-toolchain/nasti`。pnpm 会把 Skill 链接到相应目录。

## 项目结构

Nasti 期望的项目结构与 Vite 一致：

```
my-project/
├── index.html          # 入口 HTML
├── src/
│   ├── main.tsx        # JS 入口（在 index.html 中引用）
│   └── App.tsx
├── public/             # 静态资源（原样复制）
└── nasti.config.ts     # 配置文件（可选）
```

项目根目录的 `public/` 无需配置。用 `/icons/logo.svg` 引用 `public/icons/logo.svg`，
不要加 `/public/` 前缀。开发时直接提供原文件；构建时将目录内容原样复制到客户端输出目录
（默认 `dist/`），保留子目录和文件名，不加哈希。入口 HTML 中的相对脚本路径按原 HTML
所在目录解析。公共脚本不打包，输出到 `index.html` 时按 `base` 改写；指向公共文件的
根路径（包括 `img` 和 `source` 的 `srcset` 候选项）也按 `base` 改写。
`public/` 根目录本身不能是符号链接，否则开发服务器和构建都会报错。构建跳过目录内的
符号链接、`.env`、私钥及保留名称 `nasti-start.json`、`server/server.mjs`、
`.nasti-public.json` 和 `.nasti-public.tmp`。输出目录与 `public/` 不能相互包含。

使用 `emptyOutDir: false` 时，请保留 `.nasti-public.json`。复制报错后可修复原因并重试；
下次构建会移除已从 `public/` 删除且未在输出中修改的副本，包括上次报错前已复制的文件。
如果进程被强制终止或清单写入失败，输出中可能残留 `.nasti-public.tmp`。此时不能继续
复用或预览该目录；请在空目录重新构建，不要只删除标记。只部署成功构建的产物。

## Configuration

```ts
// nasti.config.ts
import { defineConfig } from '@nasti-toolchain/nasti'

export default defineConfig({
  // 框架: 'react' | 'vue' | 'solid' | 'svelte' | 'preact' | 'auto'（自动检测）
  framework: 'react',

  server: {
    port: 3000,
    host: true,       // 监听所有地址
    open: true,        // 自动打开浏览器
  },

  build: {
    outDir: 'dist',
    sourcemap: true,
    minify: true,
  },

  resolve: {
    alias: {
      '@': '/src',
    },
  },

  // 直接使用 Vite 插件
  plugins: [],
})
```

### 生产构建：手动代码拆分 & Tree-shaking

`build.rolldownOptions` 透传 Rolldown 底层选项：input 侧（如 `treeshake`、`resolve`、`external`）合并进打包，`output` 合并进产物写出阶段，用于手动控制 vendor 分包与 Tree-shaking。`input` / `plugins` 由 Nasti 接管，`output.dir` 始终由 `build.outDir` 决定。

分包统一使用 `output.codeSplitting`：默认 `true` 自动分包；单入口设置 `false` 可内联动态导入；传对象配置手动分包（原 `advancedChunks` 配置请迁移到此处，`groups` 等选项保持不变）。

```ts
export default defineConfig({
  build: {
    rolldownOptions: {
      // Tree-shaking（input 选项）
      treeshake: { moduleSideEffects: [{ test: /\/barrel\//, sideEffects: false }] },
      // 代码拆分（output 选项）
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/]react/, priority: 20 },
            { name: 'vendor', test: /node_modules/, priority: 10 },
          ],
        },
        chunkFileNames: 'assets/chunks/[name].[hash].js',
      },
    },
  },
})
```

Rolldown 1.6 支持标准装饰器和 `accessor` 字段。默认 `build.target: 'es2022'`
会转译它们；`'esnext'` 会保留语法。可通过 `build.rolldownOptions.transform.decorator.lower`
显式选择转译或保留。旧版 TypeScript 装饰器仍由 `experimentalDecorators` 或 `decorator.legacy` 控制。

升级注意：CJS、IIFE 和 UMD 入口同时有默认导出和 `export * from '外部包'` 时，
现在会保留外部命名导出，请通过 `.default` 读取默认值。可设置 `output.exports: 'named'`，
不能使用 `'default'`；IIFE / UMD 还应配置 `output.globals`。
带 `with { type: 'json' }` 的 JSON 导入请使用默认导出。

Rolldown 1.5 将 `experimentalInlineCommonChunks` 改名为 `inlineChunks`。
它会把符合条件的小型公共 chunk 复制到引用方，保留动态导入边界。此优化默认关闭；
启用时需使用 ESM 输出，显式设置 `preserveEntrySignatures: false` 或 `'exports-only'`，
不要启用 `preserveModules`、`experimental.onDemandWrapping` 或关闭 `strictExecutionOrder`。
例如，仅为浏览器构建开启：

```ts
export default defineConfig({
  environments: {
    client: {
      build: {
        rolldownOptions: {
          preserveEntrySignatures: 'exports-only',
          output: { codeSplitting: { inlineChunks: { maxSize: 10 * 1024 } } },
        },
      },
    },
  },
})
```

可从 `@nasti-toolchain/nasti` 导入 `CodeSplittingOptions`、`CodeSplittingGroup`、`CodeSplittingNameFunction`、`ChunkingContext`、`InlineChunksOptions` 类型，与 Rolldown 的定义保持一致：

```ts
import type { CodeSplittingOptions } from '@nasti-toolchain/nasti'

const codeSplitting: CodeSplittingOptions = {
  groups: [{ name: 'vendor', test: /node_modules/ }],
}
```

### 产物压缩：类名 / 属性名最小化

`build.minify` 接受 `boolean`、`'oxc'`、`'dce-only'` 或一个 OXC Minifier 选项对象（Rolldown 内置 OXC minifier）。历史值 `'oxc'` 等同于 `true`，保留用于兼容旧配置：

```ts
export default defineConfig({
  build: {
    minify: {
      // 保留类名（依赖 Class.prototype.name 做注册 / 依赖注入的框架需要）；
      // 函数名照常最小化。默认二者都会被压缩。
      mangle: { keepNames: { class: true, function: false } },

      // 最小化属性名 —— Rolldown 1.2.6 · OXC 0.147 新增。
      // 与 mangle 平级：它独立于标识符重命名之外单独处理属性名（含类成员）。
      mangleProps: {
        include: /^_/,        // 只压缩下划线前缀的「私有」属性
        exclude: /^__/,       // 排除双下划线约定
        reserved: ['_id'],    // 精确豁免
      },
    },
  },
})
```

> `mangleProps` 只按名字匹配、不做类型分析。凡是被未压缩代码、模块命名空间、
> 全局对象或宿主 API 持有的属性，都必须用 `exclude` / `reserved` 摘出去，
> 否则访问路径会被改坏。
> 仅支持最终生成一个 JavaScript chunk；分包产生多个 JS chunk 时 Rolldown 会报错。
> 单入口可设置 `build.rolldownOptions.output.codeSplitting: false` 内联动态导入。

`nasti build` 与 `nasti electron-build` 提供对应的粗粒度开关：`--minify` 显式启用压缩（可覆盖配置中的 `build.minify: false`），`--no-minify` 则显式关闭压缩。另有 `--keep-names`（同时保函数名与类名）、`--mangle-props <regex>`。未传这些 flag 时完全交由配置文件决定（默认开启压缩）。

## CLI

```bash
# 开发服务器
nasti dev [root] [--port 3000] [--host] [--open]

# 生产构建（Web / Electron）
nasti build [root] [--outDir dist] [--sourcemap] [--minify | --no-minify] [--keep-names] [--mangle-props <regex>] [--target web|electron]

# 预览构建产物
nasti preview [root] [--port 4173]

# Electron 开发模式（需预装 electron ^41）
nasti electron [root] [--port 3000] [--no-spawn] [--no-restart]

# Electron 生产构建（等价于 nasti build --target electron）
nasti electron-build [root] [--outDir dist] [--minify | --no-minify]
```

`nasti dev --bundle`（或 `experimental.bundledDev: true`）使用 Rolldown 1.6 的实验开发引擎。
动态导入按需编译，默认运行时收到变更后刷新整页，不保留组件状态。若使用反向代理，
请转发 WebSocket、`GET /__rolldown_hmr_patch.js` 和 `POST /__rolldown_hmr_have`，
不要缓存响应。旧版 `id` / `clientId` 懒编译接口已移除。默认开发模式不受影响。

开发服务器默认监听 `localhost`，默认不允许跨域读取。`--host` 会监听所有网卡，
`server.cors: true` 会允许任意来源读取响应。仅在可信网络中按需开启，勿将开发服务器
直接暴露到公网。项目源码、`public/` 和可访问的依赖可能被提供给浏览器；不要把密钥放在其中。
内置开发服务会检查文件真实路径，拒绝 `.env`、`.env.*`、`.git`、`.npmrc` 和常见证书/私钥文件。
自定义中间件和插件仍是受信任的服务端代码，需自行校验请求并安全序列化虚拟模块中的数据。

## WebGPU / vgpu

两种 WGSL 工作流任选其一；**不要在同一环境同时启用两个 shader 插件**。
Nasti 负责模块打包和更新，不提供 WebGPU polyfill，也不自动修改 Electron GPU flags。
运行时仍需支持 WebGPU 的浏览器以及 HTTPS 或 localhost，并处理 `navigator.gpu` /
adapter 不可用的情况。

### 原生 WebGPU：WGSL 字符串

```ts
// nasti.config.ts
import { defineConfig, webgpuPlugin } from '@nasti-toolchain/nasti'

export default defineConfig({
  plugins: [webgpuPlugin()],
})
```

```ts
import code from './compute.wgsl'

// 在取得 GPUDevice 后：
const shader = device.createShaderModule({ code })
```

普通 `.wgsl` 默认导出原始字符串，dev/build 保持一致；`?raw` 显式导入源码，
`?url` 返回可 `fetch()` 的资源 URL（build 中带内容 hash 并遵循 `base`）。
相对路径、配置 alias 与 linked workspace package 中的 shader 均可使用。
TypeScript 项目可创建 `webgpu-env.d.ts`：

```ts
/// <reference types="@nasti-toolchain/nasti/webgpu" />
/// <reference types="@webgpu/types" />
```

`@webgpu/types` 由应用自行作为 devDependency 安装。
原生模式不解析 WGSL 内的 import/export 扩展语法；模块化 shader 请使用 vgpu。

### Vercel Labs vgpu：官方 WGSL 编译器

在 **消费 shader 的应用 workspace** 安装依赖，而不是依赖 monorepo 根目录的提升：

```sh
pnpm --filter <app> add vgpu
pnpm --filter <app> add -D @vgpu/wgsl @webgpu/types
```

```ts
// nasti.config.ts
import { defineConfig } from '@nasti-toolchain/nasti'
import { wgslVitePlugin } from '@vgpu/wgsl/loader-vite'

export default defineConfig({
  plugins: [wgslVitePlugin()],
})
```

使用 vgpu 时，`.wgsl` 默认导出官方编译器生成的 `ShaderSource`，不是原生模式的字符串。
类型声明改用 `/// <reference types="@vgpu/wgsl/wgsl-types" />`，不要同时引用
`@nasti-toolchain/nasti/webgpu`。WGSL 模块解析、反射与 shader minify 选项由官方插件负责；
Nasti 跟踪 `addWatchFile` 输入，修改共享 shader 会使对应入口失效并沿 JS 的 HMR
accept 边界传播，无边界时刷新页面。

完整示例在 [`playground/webgpu`](./playground/webgpu)，使用 `vgpu` / `@vgpu/wgsl` 0.6：

```sh
pnpm build
pnpm --filter playground-webgpu dev
pnpm --filter playground-webgpu build
```

集成测试 `node --test test/webgpu.test.mjs` 不需要 GPU，验证模块输出、生产资源、
错误处理以及跨 workspace 的 shader 依赖更新；不代表实际 GPU 渲染验证。
浏览器 API 和运行时要求以 [vgpu 官方文档](https://vgpu.sh/docs/get-started/web) 为准。

## Programmatic API

```ts
import { build, createServer, defineConfig } from '@nasti-toolchain/nasti'

// 开发服务器
const server = await createServer({
  root: '.',
  server: { port: 3000 },
})
await server.listen()

// 生产构建
await build({
  root: '.',
  build: { outDir: 'dist' },
})
```

## Plugin API

Nasti 提供 Vite 风格的插件接口，支持函数钩子，以及 Rolldown 的对象式构建钩子：

```ts
import type { NastiPlugin } from '@nasti-toolchain/nasti'

function myPlugin(): NastiPlugin {
  return {
    name: 'my-plugin',
    enforce: 'pre',  // 'pre' | 'post'（可选）
    apply: 'build',  // 'build' | 'serve'（可选）

    resolveId(source, importer) {
      // 解析模块 ID
    },

    load(id) {
      // 加载模块内容
    },

    transform(code, id) {
      // 转换模块代码
      return { code: transformedCode }
    },
  }
}
```

对象式钩子可声明每个钩子的执行顺序和过滤条件：

```ts
const transformPlugin: NastiPlugin = {
  name: 'transform-selected-files',
  transform: {
    order: 'pre',
    filter: {
      id: { include: /\.tsx?$/, exclude: /\.d\.ts$/ },
      code: { include: /__TRANSFORM_ME__/, exclude: /__SKIP_TRANSFORM__/ },
    },
    async handler(code, id) {
      return code.replace('__TRANSFORM_ME__', `transformed:${id}`)
    },
  },
}
```

构建时，`resolveId`、`load`、`transform`、`buildStart`、`buildEnd`、
`closeBundle`、`renderChunk`、`renderBundle`、`augmentChunkHash`、`generateBundle` 和 `onLog` 的对象式
metadata 会转发给 Rolldown；开发管线对 `resolveId`、`load`、`transform` 应用
`order` 和过滤条件。`renderChunk` 是构建期钩子。请移除 `sequential`，钩子始终按顺序执行。
Rolldown 管线的 `resolveId` 可读取 `options.importerPhase`，`load` 和 `transform`
可读取 `options.phase`。默认开发管线不提供这些额外信息，请使用可选链。

Rolldown 1.6 的实验钩子 `renderBundle(options, bundle)` 可在所有 `renderChunk` 结束后、
压缩和计算哈希之前查看本轮输出的全部 chunk。例如，跨 chunk 收集预加载信息时，
返回以临时 `chunk.fileName` 为键、`{ code, map? }` 为值的 `Map`，不要原地修改
`bundle`、替换哈希占位符或改变导入导出关系。需要最终文件名时使用 `generateBundle`。
可从 `@nasti-toolchain/nasti` 导入 `RenderedBundle` 类型。

### 开发工具接口

在插件的 `configureServer(server)` 中使用 `server.devtools`，可实现模块图面板、
插件检查器或 HMR 时间线，无需接触内部缓存或替换 HMR 发送函数。

| 接口 | 用途 |
| --- | --- |
| `getSnapshot()` | 读取各环境的插件名称和当前原生模块图。依赖、导入者、HMR 接受边以同环境的模块 ID 表示；返回可序列化的独立快照，不触发编译，也不包含源代码。 |
| `subscribe(listener)` | 订阅后续事件：`plugin-hook` 报告 `resolveId`、`load`、`transform` 调用的耗时与结果；`hmr` 报告原生开发服务器广播的消息，不代表浏览器已应用更新。监听器应快速、同步地返回；调用返回的函数即可取消订阅。 |
| `mount(path, middleware)` | 为工具挂载自己的 UI 或 HTTP API，优先于应用中间件，包括原生 TanStack Start 的 SSR 中间件。 |
| `server.httpServer` | 现有的 Node HTTP 服务器。需要独立 WebSocket 等传输时可自行接入；插件用 `closeServer` 释放自有资源。 |

下面的示例只返回各环境的模块数量，不把本地文件路径交给浏览器：

```ts
import type { NastiPlugin } from '@nasti-toolchain/nasti'

export const moduleInspector: NastiPlugin = {
  name: 'example:module-inspector',
  apply: 'serve',
  configureServer({ devtools }) {
    devtools.mount('/__module-inspector', (req, res, next) => {
      if (req.method !== 'GET' || req.url !== '/') return next()
      const summary = devtools.getSnapshot().map(({ name, modules }) => ({
        name,
        modules: modules.length,
      }))
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-store')
      res.end(JSON.stringify(summary))
    })
  },
}
```

默认不开放调试路由，也不注入 UI。快照元数据可能包含本地绝对路径；工具若将数据或
RPC 暴露给浏览器，应限制在受信的开发环境并自行做访问控制。事件不提供历史回放；
原生模块图不包含 Rolldown `--bundle` 或第三方驱动内部的图，`hmr` 也不包含
`--bundle` 的独立传输。构建产物和分块元数据可继续通过 `afterBuildApp` 获取。

## TanStack Start / Router / Redact 与 Solid（2.8）

这些适配随 Nasti 主包提供，按需启用；**不启动 Vite，不使用 Vite driver**。
框架运行时和可选编译器必须安装在消费它们的应用 workspace，不能依赖 monorepo
根目录的提升。示例和完整边界见
[`playground/tanstack-react/README.md`](playground/tanstack-react/README.md)。

```ts
import { defineConfig, tanstackStart, redact } from '@nasti-toolchain/nasti'

export default defineConfig({
  framework: 'react',
  plugins: [tanstackStart(), redact()], // 不使用 Redact 时省略 redact()
})
```

Start 的当前验证基线为 React / Solid Start `1.170.3`，需要 Node `>=22.12`，
以及应用内显式安装的 `@tanstack/start-plugin-core@1.173.3`、
`@tanstack/router-generator@1.169.3`。保留 [3.0 原有版本组合](./MIGRATION_3.0.md) 的支持。
原生适配复用上游的**私有编译器 host**，
而非其 Vite 插件；编译器版本不匹配会立即报错，升级前须重跑集成测试。
从 Nasti 2.x 升级时，请按 [3.0 迁移指南](./MIGRATION_3.0.md) 一次更新整组依赖。
默认查找 `src/router.ts[x]` 的 `getRouter()`、`src/routes/`，
自动提供 client / server / start 默认入口，不需要 `index.html`。

`nasti build` 输出 `dist/client/` 和 `dist/server/server.mjs`；
后者导出 `{ fetch(request) }`。`nasti preview` 根据服务端构建生成的
`dist/server/nasti-start.json` 启用 SSR，只对外服务 client 文件。`dist/client/nasti-start.json`
仅用于阻止旧版 Preview 将整个 `dist/` 当作静态站点，不授权加载服务端代码。请保留两个文件，
用同一版本构建和预览。升级或回滚时，请用目标版本在空目录重新构建，或同时恢复对应版本的
完整产物；不要混用不同版本的 CLI 和产物，也不要直接静态托管 `dist/` 或 `dist/server/`。
开发浏览器使用经过 Start 编译隔离的原生客户端模块图：
兼容的 React / Solid 组件与手工 lazy route 更新走 Fast Refresh，保留组件状态；
`createServerFn` 和服务端依赖变化会更新服务端 bundle / RPC 清单并刷新 loader 数据，
不重载整个页面。路由增删、环境变量变化、不兼容的 HMR 边界或构建错误恢复仍可能
全页重载。服务端与清单仍按代次串行重建，尚非完全增量的 SSR 编译器。
当前不包括 Start RSC、自动 route code splitting、prerender / SPA mode、
第三方部署插件或 Vite 插件的框架专用钩子；手工 lazy routes 可以照常使用。

开发构建只显示简短汇总，不计算 gzip 或对未压缩包打印生产体积告警。
Rolldown 默认诊断遵循 Nasti 的 `logLevel` / `customLogger`。请使用 `onLog`
处理日志或将警告升级为错误，旧配置中的 `onwarn` 仅作为兼容回调。浏览器默认可见
`[nasti] connected.`、`[Fast Refresh] rebuilding` 和 `[Fast Refresh] done in …ms`；
全页重载或更新失败不会输出刷新成功。
`DEBUG=nasti:start` 可查看失效文件与 404 请求路径。应用应在根路由配置
`notFoundComponent` 或在 Router 配置 `defaultNotFoundComponent`，而非屏蔽 404 告警。

独立 Router SPA 使用 `plugins: [tanstackRouter()]`，保留自己的 `index.html` /
客户端入口，不要与 `tanstackStart()` 重复注册。Solid 应用改为
`framework: 'solid'`，Start 使用 `tanstackStart({ framework: 'solid' })`，
并在应用内安装 `solid-js@1`、`@babel/core@7`、`babel-preset-solid`、`solid-refresh`。
普通 Solid SPA 使用原生模块服务与 Solid Refresh，服务端 JSX 则编译为 SSR。

Redact 适配目前支持 React 19，示例使用 `@tanstack/redact@0.5.1`，转发 `preset` 和
`features`。与官方 Start 集成一致，**普通 SSR 与客户端使用同一套 Redact
语义**，RSC / `react-server` 环境仍保留真实 React；不能用于 Solid。
独立 Redact SPA 自动使用 Nasti 的原生 bundled-dev 引擎，避免独立预打包的
React 子路径产生多份 dispatcher。普通 SSR 依赖会内联，确保第三方包内部的 React
导入也由 Redact 解析。Start 必须保留 `hydration`、`context` 和 `classComponents`
features，`nano` preset 下需显式开启。
Redact 同步渲染的调度取舍与兼容性边界仍由上游定义，不等同于 React 全量替代保证。

## React pipeline

React projects keep the existing automatic JSX and Fast Refresh behavior. The transform is now
configured through a dedicated pipeline whose option names follow `@vitejs/plugin-react`:

```ts
export default defineConfig({
  framework: 'react',
  react: {
    include: /\.[tj]sx?$/,
    exclude: /node_modules/,
    jsxRuntime: 'automatic',
    jsxImportSource: 'react',
  },
})
```

The pipeline stays in the legacy transform slot: existing plugins still receive the same source
shape and run in the same order in development and production.

### React Compiler (experimental)

Install the optional native compiler and enable it explicitly:

```bash
npm install -D oxc-transform-react
```

```ts
export default defineConfig({
  framework: 'react',
  react: {
    compiler: true,
    // Or: compiler: { compilationMode: 'annotation', target: '19' },
  },
})
```

Compiler optimization is limited to `client` consumers. Server environments still use the same
JSX runtime transform without compiling component memoization, which keeps server/client graphs
explicit for full-stack frameworks.

### RSC reference generator (experimental)

The opt-in `rsc()` plugin provides the low-level bundler generation needed by React Server
Components: `"use client"` proxies in the RSC graph, file-level `"use server"` references,
automatic client-boundary entries, the `react-server` condition, and an inspectable chunk
manifest.

```bash
npm install react-server-dom-webpack
```

```ts
import { defineConfig, rsc } from '@nasti-toolchain/nasti'

export default defineConfig({
  framework: 'react',
  plugins: [
    rsc({
      entries: {
        client: 'src/entry.client.tsx',
        ssr: 'src/entry.ssr.tsx',
        rsc: 'src/entry.rsc.tsx',
      },
    }),
  ],
})
```

Production builds emit `rsc-manifest.json`, mapping stable `/<root-relative-module>#<export>`
reference IDs to real client/RSC chunks. A framework remains responsible for request routing,
Flight streaming, and installing its server-function dispatcher at
`globalThis[Symbol.for('nasti.rsc.callServer')]`. This split lets Kunlun Next.js own application
conventions without coupling Nasti to a specific runtime.

## Svelte 5 支持

在应用 workspace 安装 Svelte（编译器从该 workspace 的 `svelte/compiler` 加载）：

```bash
npm install svelte@^5
```

```ts
import { defineConfig } from '@nasti-toolchain/nasti'

export default defineConfig({ framework: 'svelte' })
```

```ts
// src/main.ts
import { mount } from 'svelte'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
```

支持 `.svelte`（含可直接擦除的 TypeScript 语法）、`.svelte.js` / `.svelte.ts`
runes 模块和 scoped CSS。开发模式使用 Svelte 5 编译器的 HMR，生产构建抽取 CSS；
server consumer 使用 `generate: 'server'`，不会注入客户端 HMR。
SSR 默认内联 Svelte 及其运行时依赖，确保开发编译与运行时的模式一致，也不依赖 pnpm 提升传递依赖。
不内置 SCSS / Less 或非可擦除 TypeScript 语法的预处理；这类项目需先产出标准 Svelte 源码。
这不包含 SvelteKit 的路由、服务端约定或适配器。

## Preact 支持

```bash
npm install preact
npm install -D @prefresh/core @prefresh/utils
```

```ts
import { defineConfig } from '@nasti-toolchain/nasti'

export default defineConfig({ framework: 'preact' })
```

JSX/TSX 使用 `preact/jsx-runtime`，无需导入 `h`。开发模式通过 OXC 注册组件与
Hook 签名，并使用 Prefresh 保留兼容组件的状态；生产构建、server consumer 和
`server.hmr: false` 不加载 Prefresh。不会自动将 React 依赖 alias 到 Preact；
React 兼容库需要应用自行配置 `preact/compat`。TypeScript 配置：

```json
{ "compilerOptions": { "jsx": "react-jsx", "jsxImportSource": "preact" } }
```

两个完整示例位于 `playground/svelte-basic` 和 `playground/preact-basic`：

```bash
pnpm build
pnpm --filter playground-svelte-basic dev
pnpm --filter playground-preact-basic dev
```

`framework: 'auto'` 优先检测 `src` 下最多五层目录内的 `.vue`，其次是 `.svelte`；
未找到组件时按 React > Vue > Solid > Svelte > Preact 的依赖优先级选择，覆盖
dependencies、devDependencies、peerDependencies 和 optionalDependencies。
未识别到框架时仍回退 React；多框架项目应显式设置 `framework`。

## Vue 支持

Vue 支持需要安装可选依赖：

```bash
npm install -D @vue/compiler-sfc
```

```ts
// nasti.config.ts
export default defineConfig({
  framework: 'vue',
})
```

### Vapor Mode（测试版，需 Vue / `@vue/compiler-sfc` ≥ 3.6）

请安装同版本的 Vue 和编译器。当前验证版本为 `3.6.0-rc.21`（详见 [Vue 文档](./website/pages/vue.html)）：

```bash
npm install --save-exact vue@3.6.0-rc.21
npm install --save-dev --save-exact @vue/compiler-sfc@3.6.0-rc.21
```

[Vapor Mode](https://github.com/vuejs/core/releases) 是 Vue 3.6 的 opt-in 编译模式，跳过 Virtual DOM，生成直接 DOM 操作。Nasti 支持单文件标记与环境级强制：

```vue
<!-- 单文件 opt-in -->
<script setup vapor>
import { ref } from 'vue'
const count = ref(0)
</script>
```

```ts
// 环境级强制：对 <script setup> / 纯 template SFC 启用 Vapor
export default defineConfig({
  framework: 'vue',
  environments: {
    client: {
      vue: { features: { vapor: true } },
    },
  },
})
```

启用后，终端 stdout 与浏览器控制台各打印一次：

> Vapor is currently a beta feature in Vue and may contain bugs; the current beta version is v3.6.0-rc.21.

终端提示遵循 `logLevel`。如果检测到应用安装的 `vue` 与 Nasti 使用的 `@vue/compiler-sfc` 版本不同，终端会另外告警，提示将 Vue 运行时锁定到编译器的版本；普通 Vue SFC 不受影响。
Vapor Mode **不适合 SSR**，仅建议用于试验或局部性能热点。

### Vize 编译器（Beta）

默认仍使用 `@vue/compiler-sfc`。[Vize](https://vizejs.dev/zh-CN/index.html) 是可按环境启用的 Rust SFC 编译器，不替换 Vue 运行时。需要 Node.js **22.12+**；在应用目录显式安装原生包：

```bash
npm install -D --save-exact @vizejs/native@0.935.0
```

```ts
export default defineConfig({
  framework: 'vue',
  environments: {
    client: {
      vue: { compiler: 'vize' },
    },
  },
})
```

Beta 支持客户端 VDOM SFC、JS/TS、普通与 scoped CSS、`transformSfc` 和 JS sourcemap。热更新会重新挂载组件（不保留局部状态），不会重载页面。尚不支持 SSR、Vapor、CSS sourcemap、预处理器、CSS Modules、外部 `src` 块、自定义块或 `compiler-sfc` 专用选项及 `transformTemplate` / `transformStyle`。模板中的静态资源 URL 不会转换为导入，需要时请在脚本中显式导入。遇到不支持的配置或原生包无法加载时不会静默回退；移除 `compiler` 或改回 `'vue'` 即可恢复默认编译器。

在 Nasti 源码仓库运行 `pnpm build && pnpm benchmark:vue` 可复现基准测试。脚本默认用 300 个含 `<script setup lang="ts">`、模板和 scoped CSS 的 SFC，预热后交替测量两种编译器各 7 次，报告 dev 首次转换（SFC + CSS）和完整生产构建的中位数与范围。

本机参考结果（Apple M1 Pro、Node.js 24.15.0、关闭 sourcemap）：

| 场景 | `@vue/compiler-sfc` 3.6.0-rc.18 | Vize 0.878.0 | 速度比 |
| --- | ---: | ---: | ---: |
| dev 首次转换 | 1364.1 ms | 886.8 ms | 1.54× |
| 完整生产构建 | 192.0 ms | 135.5 ms | 1.42× |

这是合成项目的单机结果，不包含浏览器启动，也不代表所有应用的提速幅度。

## Electron 支持

Nasti 原生支持 Electron，默认最低版本为 **Electron 41**。Electron 原生 ESM 支持始于
[28](https://www.electronjs.org/docs/latest/tutorial/esm)，不是 41；选择更旧的运行时时，
需同时调整 `minVersion` 与 `nodeTarget`，使编译目标匹配其内置 Node 版本。

```bash
# 安装 Electron（按需选择版本，支持 41、42、43+）
npm install -D electron@^41
```

```ts
// nasti.config.ts
import { defineConfig } from '@nasti-toolchain/nasti'

export default defineConfig({
  target: 'electron',
  framework: 'auto',                    // 自动识别 React / Vue
  electron: {
    main: 'src/electron/main.ts',        // 主进程入口
    preload: 'src/electron/preload.ts',  // Preload 脚本（可传数组）
    renderer: 'src/renderer/index.html', // React / Vue renderer HTML
    mainFormat: 'esm',                   // 输出 main.mjs；未配置时仍默认 cjs
    preloadFormat: 'cjs',                // 保持 sandbox 兼容，不必随主进程改为 ESM
    nodeTarget: 'node22',                // 保守的编译目标，可按 Electron 运行时调整
    autoRestart: true,                   // 主/preload 变更后自动重启
    minVersion: 41,                      // 最低 Electron 版本
  },
})
```

Vue renderer 直接使用标准 SFC：

```ts
// src/renderer/main.ts
import { createApp } from 'vue'
import App from './App.vue'

createApp(App).mount('#app')
```

生产 renderer 默认使用 `base: './'`，因此 `BrowserWindow.loadFile()` 可以正确加载
hashed JS/CSS；显式配置其他 `base` 时保留用户值。

主进程和 preload 的开发/生产编译共用 Node 解析规则，分别匹配依赖的 `import` /
`require` 及开发/生产条件导出，并继承自定义 Node 条件（排除 `browser`）；
支持相对路径和 alias 的 `.mjs` → `.mts`、`.cjs` → `.cts`、`.js` → `.ts` /
`.tsx` 源码解析。ESM 输出保留顶层 `await`、`import.meta.url`，由 Rolldown 提供
CJS 依赖需要的 `createRequire` 桥接，不注入可能与用户变量冲突的全局 banner。
`electron.external` 外部化整个包及其子路径；这些运行时依赖仍需随应用分发。

开发：

```bash
# 同时启动渲染进程 dev server + Electron，主/preload 变更自动重启
nasti electron

# 一次性编译主/preload 后关闭服务器并退出（适合 CI）
nasti electron --no-spawn
```

自动重启会监听主/preload 导入的本地模块，而不仅是入口文件；编译失败时不结束旧进程。

生产构建（产物结构）：

```text
dist/
├── renderer/            # Web 渲染层
├── main.mjs             # 上述 ESM 配置；默认 CJS 配置输出 main.cjs
└── preload.cjs          # Preload 脚本
```

主进程示例：

```ts
// src/electron/main.ts
import { app, BrowserWindow } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// ESM 没有隐式 __dirname；此处路径相对于最终输出文件。
const currentDir = path.dirname(fileURLToPath(import.meta.url))

async function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(currentDir, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  })

  // 开发模式下 Nasti 会通过环境变量传入 dev server URL
  if (process.env.NASTI_DEV_SERVER_URL) {
    await win.loadURL(process.env.NASTI_DEV_SERVER_URL)
  } else {
    await win.loadFile(path.join(currentDir, 'renderer/index.html'))
  }
}

app.whenReady().then(createWindow)
```

需要在 `app.ready` 前执行的异步初始化，应在 ESM 入口显式 `await`，不要只调用
`import('./setup.mjs')` 后立即注册窗口启动。**不要在入口顶层 `await app.whenReady()`**，
应使用 `app.whenReady().then(createWindow)`，避免入口加载与 ready 互相等待。
Preload 若选择 `esm`，必须使用 `.mjs`
且设置 `sandbox: false`；动态 Node 导入还要求 `contextIsolation: true`。
Nasti 不会为了 ESM 自动降低 `BrowserWindow` 的安全配置，沙箱 preload 建议保持 CJS。

### 应用封装与实验性 Rust 后端

`nasti electron-build` 编译代码，不生成安装包。正式分发仍建议使用 electron-builder，
并让应用入口与输出格式一致：

```json
{
  "main": "dist/main.mjs",
  "scripts": {
    "build": "nasti electron-build && electron-builder"
  },
  "build": {
    "files": ["dist/**"],
    "directories": { "output": "release" }
  }
}
```

如果瓶颈在文件归档而非 JS 编译，可以试用独立的
[`packages/electron-packager`](packages/electron-packager/README.md)。
这是**私有、实验性 Rust / napi-rs ASAR 后端**，不是 electron-builder 的 drop-in 替代品，
也不会默认进入 Nasti 构建链路。它针对已经暂存好的完整应用目录，并行计算 SHA-256
完整性数据、流式写入 ASAR，支持显式解包文件/目录。Node API 通过 `napi-rs`
的 `AsyncTask` 返回 Promise，文件与 CPU 工作不占用 Node 主线程，也不再默认启动
CLI 子进程；共享 Rust 核心的 CLI 保留用于手工使用和诊断。

```bash
# 显式构建本机原生绑定与可选 CLI，不在安装依赖时自动编译/下载
pnpm --filter @nasti-toolchain/electron-packager build
```

```js
// 在已链接该 workspace package 的构建工具中使用
import { pack } from '@nasti-toolchain/electron-packager'

await pack({
  input: '/absolute/staged-app',   // 已包含 package.json、main 和运行时依赖
  output: '/absolute/release/app.asar', // 父目录须存在；不覆盖已有输出
  unpack: ['node_modules/native-addon'],
})
```

完整重写 electron-builder 涉及跨平台安装包、依赖收集与 ABI 重建、签名、公证、
自动更新及发布，不宜只为归档性能把这些能力一起重写。当前工具不负责这些步骤，
也不直接接受未暂存的 pnpm 符号链接依赖树。用包内的兼容性测试和基准确认收益后，
再考虑集成后续分发流程；**Rust 实现不等于端到端打包一定更快**。

> 详细说明见 [Electron 指南](https://nasti.zixiaolabs.com/pages/electron.html)。

## External Environment Driver

Rspeedy 等外部工具链可以接管单个环境，同时保留 Nasti 的 CLI、日志与多环境编排：

```ts
export default defineConfig({
  environments: {
    lynx: {
      consumer: 'client',
      driver: 'rspeedy',
    },
  },
  plugins: [pluginRspeedyBridge()],
})
```

bridge 插件通过 `createEnvironmentDriver()` 提供 `build`、`serve`、`watchChange`
和 `close`，并可使用 `setup(api)`、`api.expose/useExposed` 与
`afterBuildApp(results, api, context)` 协调多个插件或环境。

## 原生多环境聚合（Lynx BG / MT）

纯 Lynx 应用可以禁用默认 Web client，把同一入口交给两套独立的 client-consumer
Rolldown 环境。每套环境都有独立 module graph、resolve conditions、插件上下文和输出目录：

```ts
export default defineConfig({
  environments: {
    client: { buildEnabled: false },
    'lynx-background': {
      consumer: 'client',
      entry: 'src/index.ts',
      resolve: { conditions: ['lynx-background', 'browser', 'import'] },
    },
    'lynx-main-thread': {
      consumer: 'client',
      entry: 'src/index.ts',
      resolve: { conditions: ['lynx-main-thread', 'browser', 'import'] },
      build: {
        target: 'es2019',
        // 保留 CSS 模块图与 chunk 所有权，但不生成浏览器副作用/文件。
        css: { inject: false, emit: false },
      },
      vue: {
        template: { compilerOptions: { whitespace: 'condense' } },
        transformTemplate(source, context) {
          return transformLynxTemplate(source, context.environmentName)
        },
      },
    },
  },
  plugins: [pluginVueLynxNative()],
})
```

Environment API 是 `conditionNames` 和 `mainFields` 的唯一高层配置入口：
请使用 `environments.<name>.resolve.conditions` / `mainFields`（client 也可使用
top-level `resolve`）。这些值会无条件覆盖
`build.rolldownOptions.resolve.conditionNames` / `mainFields` 中的对应底层选项。

生产与 dev 插件钩子的 `this.environment` 都会准确指向当前 BG/MT 环境。
每个 client-consumer 环境拥有独立的 module graph、transform 缓存和命名 HMR
通道；工具链可以调用 `server.transformEnvironmentRequest(name, url)`（或
`server.environments[name].transformRequest(url)`）取得特定环境的转换结果。
`handleHotUpdateApp` 在一个文件完成所有环境的失效与重转后只调用一次：

```ts
const pluginVueLynxNative = () => ({
  name: 'vue-lynx:native',

  async handleHotUpdateApp({ environments }) {
    for (const [name, update] of Object.entries(environments)) {
      await reencodeAffectedSections(name, update.transformed)
    }
  },
})
```

CSS 原文/转换结果可从 `environment.getCssModule(id)` /
`environment.getCssModules()` 读取，无需解析浏览器 `<style>` 注入代码。
生产插件还可登记结构化 manifest，并在 app 级 finalizer 中直接查询
entry、chunk、CSS、asset 和 source map，最后写出聚合 bundle：

```ts
const pluginVueLynxNative = () => ({
  name: 'vue-lynx:native',

  generateBundle() {
    this.environment.setBuildMetadata({
      manifest: { thread: this.environment.name },
    })
  },

  afterBuildApp(_results, _api, app) {
    const background = app.getEntry('lynx-background', 'index')
    const mainThread = app.getEntry('lynx-main-thread', 'index')
    if (!background || !mainThread) throw new Error('Missing Lynx thread entry')

    app.emitFile({
      type: 'asset',
      fileName: 'main.native.lynx.bundle',
      source: encodeLynxBundle({ background, mainThread }),
    })
  },
})
```

`build()` 的 `environmentResults` 会包含原生环境自动推导的 `entries`、插件登记的
`manifest/stats`、`chunks/assets/css/sourceMaps` 及完整 `output`；对应的
`BuildAppContext.getChunk/getCss/getSourceMap/resolvePublicPath` 可跨环境关联初始与
lazy chunk。app 级产物同时出现在 `BuildResult.appOutput`。高层
`environments.<name>.build.target` 会同时应用于 OXC 的 TS/JSX 转换和 Rolldown
的最终输出，无需再设置底层 `rolldownOptions.transform.target`。

## SSR 依赖内联与开发失效

SSR 默认将 bare imports 交给 Node 原生加载。需要编译插件处理的 ESM 依赖可使用
`environments.ssr.resolve.noExternal`（也可从 top-level `resolve` 继承）：

```ts
export default defineConfig({
  environments: {
    ssr: {
      consumer: 'server',
      entry: 'src/server.ts',
      resolve: {
        noExternal: ['@tanstack/start*', '@tanstack/react-start*', /^my-framework(?:\/|$)/],
      },
    },
  },
})
```

`true` 内联全部依赖；字符串匹配包和子路径，`*` 匹配任意字符。Node 内建始终
external，alias 和 `virtual:` 模块会进入 resolve/load/transform 管线。内联的
SSR dev 依赖使用当前环境的 ESM conditions（忽略 `require`，补齐 `node/import`）；
虚拟 importer 的 bare 依赖从项目根目录解析，内联解析同时保留环境 `mainFields`。
生产 server 构建也使用 `node/import`，保留自定义 conditions 并移除 `require`；
ESM 输入的条件选择不因最终产物输出为 CJS 而改变。包内 `#imports` 按所属包解析，
不作为输出目录的 native import；导出 `.js` 路径的 TypeScript 源包遵循 NodeNext 扩展名映射。

显式 `build.rolldownOptions.external` **整体替换**默认 bare-import 策略，并优先于
`noExternal`；数组中未匹配的依赖会内联，函数也可自行决定外部化。客户端行为不变。
开发 runner 是 ESM 求值器，不提供通用 CommonJS 转换；需要 native CJS 的依赖应保留
external。`noExternal` 不等于已实现特定框架的完整适配。

原生 server-consumer dev 环境支持 `transformRequest`，无需先启动 HTTP listener：

```ts
const server = await createServer({ /* Nasti config */ })
const transformed = await server.transformEnvironmentRequest('ssr', '/src/server.ts')
// 等价入口：server.environments.ssr.transformRequest('/src/server.ts')
const exports = await server.ssrLoadModule('/src/server.ts')
const graph = server.environments.ssr.moduleGraph
const entry = graph.getModuleByUrl('/src/server.ts')
// entry.importedModules / dependency.importers 是真实的双向依赖关系
await server.close()
```

返回值是 **runner-ready 代码**（含 `__vite_ssr_*` runner helpers），不是可直接发送到
浏览器的 ESM；外部化模块返回 `null`。转换和 SSR 求值共用环境的转换缓存、插件、
consumer 派生的 env define 及 module graph，不注入浏览器 HMR/React Refresh。
静态导入与字面量动态导入在转换时建边，非字面量动态导入在实际执行时补边；
外部化依赖不作为本地图节点。规范 ID、根相对 URL 与扩展名/virtual alias 共用节点，
语义 query 保持独立，HMR 时间戳 `t` 不改变模块身份。声明 driver 的环境仍由驱动接管。

静态循环依赖按求值组等待：对外导入在整个循环及其依赖完成后才返回，
组内任一模块失败会使所有成员的对外导入失败并移除其求值缓存。
动态 `import()` 不参与静态循环解锁，也不会返回部分 exports；
顶层 `await import()` 形成的循环可能持续等待，与普通异步依赖死锁一样。
runner 没有完整的 ESM 实例化/linking 阶段：支持直接循环导入中延迟读取已建立的
live exports，但不保证循环中的提前读取/TDZ 语义，也不支持依赖尚未建立的 exports
的循环 `export *` 或具名 re-export 链；这类代码应打破循环或交给原生 ESM 执行。

文件 `change/add/unlink` 会同步失效 server-consumer 环境的 transform graph，
runner 根据图版本在下一次 `ssrLoadModule` 前丢弃旧求值缓存；插件直接调用 graph
失效 API 也遵循同一规则。旧的进行中转换不能覆盖新缓存或依赖边。当前采用保守全量失效，
可能重新执行无关模块；client HMR 仍按原有边界运行。外部依赖的 Node 原生模块缓存
不由 Nasti 清理，需要热更新的源码应交给 runner 内联并处于 watcher 监听范围。
这些底层能力本身不代表完整框架适配；2.8 的内置 Start 支持范围与验收见上文
TanStack 章节及对应 playground。

开发 watcher 对原生事件命中的已监听文件执行一次尾随 inode/size/mtime 检查，
补足快速保存或 SSR 读取后即时编辑被 Chokidar 节流丢弃的 `change`。这不是定时轮询，
也不递归重扫文件树；只读 access-time 变化不触发失效。正常事件和尾随检查共用快照，
`unwatch` / `close` 会取消相关检查，不改变忽略目录及 workspace 的监听范围。
原生 raw event / atomic 状态适配依赖固定的 Chokidar `5.0.0`；升级该依赖须重跑监听回归。

## Monaco Editor 支持

内置 `monacoEditorPlugin`（对标 `vite-plugin-monaco-editor`），解决两个老大难问题：

1. Monaco 的 Web Worker 是独立入口，必须单独打包
2. `monaco-editor` 包含 2000+ 源文件，按 ESM 逐文件服务会在 HMR 时触发 **EMFILE（too many open files）** — 本插件将 Worker 预打包到磁盘缓存，并把 `monaco-editor` 目录显式从 watcher 中剔除

```bash
npm install monaco-editor
```

```ts
// nasti.config.ts
import { defineConfig, monacoEditorPlugin } from '@nasti-toolchain/nasti'

export default defineConfig({
  plugins: [
    monacoEditorPlugin({
      // 默认全部启用：editorWorkerService / css / html / json / typescript
      languageWorkers: ['editorWorkerService', 'json', 'typescript'],

      // 自定义 Worker（如 monaco-graphql）
      customWorkers: [
        { label: 'graphql', entry: 'monaco-graphql/esm/graphql.worker' },
      ],

      // Worker URL 前缀，可指向 CDN 绝对 URL
      publicPath: 'monacoeditorwork',

      // 兼容旧 API：将 monaco 暴露到 window.monaco
      globalAPI: false,
    }),
  ],
})
```

应用代码无需任何胶水：

```ts
import * as monaco from 'monaco-editor'

monaco.editor.create(document.getElementById('editor')!, {
  value: 'function hi() { console.log("hello monaco") }',
  language: 'typescript',
  theme: 'vs-dark',
  automaticLayout: true,
})
```

> 详细说明见 [Monaco Editor 指南](https://nasti.zixiaolabs.com/pages/monaco.html)。

## 本地开发与代码风格

使用 Node.js 24.11+ 和 `package.json` 指定的 pnpm 版本，在仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm lint          # Oxlint 检查；pnpm lint:fix 自动修复可安全处理的问题
pnpm format        # Oxfmt 写回格式，使用两空格、单引号、无分号
pnpm format:check  # 只检查，不改文件
pnpm exec tsc --noEmit
pnpm test
```

CI 会检查代码和格式。提交前请在根目录运行命令，以便覆盖源码、测试、脚本和
workspace 示例。生成的路由、原生绑定声明和构建目录不参与检查。

## 发布与 Context7

通过 `v*` 标签或手动触发的 [npm 发布流程](./.github/workflows/publish.yml) 成功发布后，同一个发布作业会请求刷新 [Nasti 的 Context7 文档索引](https://context7.com/zixiao-labs/nasti)，无需再次审批。
首次启用时，从 [Context7 Dashboard](https://context7.com/dashboard) 获取有权刷新该索引的 API 密钥，在 GitHub 仓库的 **Settings → Environments → npm-publish → Environment secrets** 中添加 `CONTEXT7_API_KEY`。
未配置或刷新请求失败时，流程只会告警，不会把已成功的 npm 发布标记为失败。需要重试时可在 Context7 Dashboard 手动刷新，无需重新发布 npm 包。

## License

[MIT](./LICENSE) - Made by [zixiao-labs](https://github.com/zixiao-labs)

> Nasti - 明日方舟干员命名 :
