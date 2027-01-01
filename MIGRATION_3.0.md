# Nasti 3.0 迁移指南

从 Nasti 2.x 升级时，**使用原生 TanStack Start 或 Router 适配的项目必须同步更新 TanStack 依赖**。其他项目不需要安装 TanStack。Nasti 发布包的 Node.js 要求不变：`^20.19.0 || >=22.12.0`；原生 Start 仍要求 Node.js `>=22.12.0`。

## 原生 TanStack Start

如果配置中用了 `tanstackStart()`，请在**应用自己的** `package.json` 中一次修改下表对应的条目，再在工作区根目录运行 `pnpm install`（或 `npm install`）。不要先单独安装 Nasti 3，再更新旧的 peer 依赖。下表版本都用精确版本，不加 `^` 或 `~`。

| 依赖 | React Start | Solid Start |
| --- | --- | --- |
| 开发依赖：`@nasti-toolchain/nasti` | `3.0.0` | `3.0.0` |
| 开发依赖：`@tanstack/start-plugin-core` | `1.173.1` | `1.173.1` |
| 开发依赖：`@tanstack/router-generator` | `1.169.1` | `1.169.1` |
| 应用依赖：Start | `@tanstack/react-start@1.170.1` | `@tanstack/solid-start@1.170.1` |
| 应用依赖：Router | `@tanstack/react-router@1.171.0` | `@tanstack/solid-router@1.170.44` |

Nasti 会检查 Start 的私有编译器版本。`@tanstack/start-plugin-core@1.173.1` 会带入 `@tanstack/router-plugin@1.170.1`，不必另行安装 router plugin；如果项目通过 `overrides` 固定了旧版本，请移除冲突的固定项。无需改写 `tanstackStart()` 配置，也不要添加 Vite 插件来绕过版本检查。React 项目如果已经使用 Redact，可以保留 `0.2.1`，也可以一起升级到已验证的 `0.3.1`。

安装完成后，**切换到应用目录**，运行应用的类型检查和生产构建，再运行 `pnpm exec nasti preview`（npm 项目用 `npx nasti preview`）。预览默认读取应用目录下的 `dist`；如果构建使用了其他输出目录，请传入相同的路径，例如 `pnpm exec nasti preview --outDir dist-custom`。

在预览中直接访问嵌套路由，确认 SSR 和 hydration 正常，并验证至少一个 `createServerFn` 调用。若暂时不能升级整组依赖，请保留原编译器组合并使用 [2.x LTS](./SECURITY.md) 最新安全补丁。升级到 3.4 时也可使用[新版依赖组合](./playground/tanstack-react/README.md)，不要混用两组编译器版本。

## 原生 TanStack Router（不使用 Start）

如果只用了 `tanstackRouter()`，同步更新 `@nasti-toolchain/nasti` 和 `@tanstack/router-generator`，Router 运行时参考上表的对应版本。无需安装 `@tanstack/start-plugin-core` 或 Start 运行时。启动开发服务器并增删一个文件路由，确认生成的路由树会更新。

## Vue Vapor 和其他应用

- **Vue Vapor：**请将运行时 `vue` 和开发依赖 `@vue/compiler-sfc` 一起锁定到 `3.6.0-rc.18`，不要混用不同 RC。Vapor 仍为测试版，不适用于 SSR；普通 Vue 项目不需要为了升级 Nasti 而启用 Vapor。
- **其他应用：**可直接升级 `@nasti-toolchain/nasti` 到 `3.0.0`。构建内核已升级到 Rolldown `1.4.0`；如果配置透传了 `build.rolldownOptions` 或使用自定义打包插件，请重跑生产构建并检查产物。
