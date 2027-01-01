# Changelog

## 3.4.0

- Update Rolldown to `1.6.0` (Oxc `0.164.0`). Expose the experimental
  `renderBundle` hook for cross-chunk edits before minification and hashing.
  Standard decorators and auto-accessors lower at the default ES2022 target;
  the dev server and SSR use the runtime helpers embedded in Rolldown.
- Copy `public/` into the client output without hashing. Serve static HTML
  pages directly in dev and keep public scripts out of the bundle entry list.
  Public file URLs in the entry HTML respect `base` in production.
- **Start preview:** Only the server build's manifest enables SSR. Keep both
  `nasti-start.json` files. The client marker cannot prevent all older Preview
  versions from serving server files: Nasti 2.7.0 Preview ignores it and serves
  the entire output directory as static content. On upgrade or rollback,
  rebuild into a clean directory with the same version used for preview.
- **Compatibility:** CJS, IIFE and UMD entries with both a default export and
  `export *` from an external now expose the default as `.default`. JSON
  imports with `with { type: 'json' }` expose only the default export.
- Support React Compiler `0.164.x`, Vize `0.935.0`, Redact `0.5.1` and the
  TanStack Start `1.170.3` compiler pair alongside the previous 3.x baseline.
  Update Vue and compiler-sfc together to `3.6.0-rc.21`.
- **Vue:** Only add a scope ID to components with scoped styles. Adding or
  removing `scoped` during HMR now reloads the component so the DOM attributes
  match the new styles without a page refresh.
- Update the workspace to TypeScript 7 and Preact 11. Keep the published
  Node.js requirements unchanged.
- **Security:** Raise the runtime `ws` minimum to `8.23.4`. Patch workspace-only
  dependencies in the Solid and WebGPU playgrounds, `js-yaml` in both TanStack
  playgrounds, and `glob` and `minimatch` in the private ASAR compatibility tests.
- Maintain [2.x LTS](./SECURITY.md) separately for security backports.

## 3.3.1

- Update the bundled `nasti` Agent Skill for Nasti 3.3, including bundled dev
  proxy routes, HMR and plugin diagnostics, Vue Vize, TanStack migration and
  Rolldown chunk options. No runtime changes.

## 3.3.0

- Upgrade to Rolldown `1.5.1`. Use its `rolldown/utils` parser and transformer
  (Oxc `0.163.0`) instead of installing separate native bindings. TypeScript
  config syntax errors now fail before evaluation.
- Let Rolldown load JSON directly in builds and bundled dev. Unbundled dev and
  the SSR module runner still receive JavaScript modules for JSON imports.
- Migrate experimental `--bundle` to pull-based lazy compilation. The default
  runtime reloads on changes, connects to the actual listening port and gets
  fresh output even when no browser was connected during an edit. Proxies must
  forward `GET /__rolldown_hmr_patch.js` and `POST /__rolldown_hmr_have`
  instead of the old `/@vite/lazy` and `/@nasti/lazy` endpoints.
- Export `InlineChunksOptions` and expose Rolldown import phases to plugin
  hooks. Use `output.codeSplitting.inlineChunks` instead of
  `experimentalInlineCommonChunks`. Drop `sequential` from hook metadata and
  prefer `onLog` for diagnostics; existing `onwarn` callbacks still work.
- Support the optional `oxc-transform-react` compiler on `0.162.x` and `0.163.x`
  in addition to `0.152.x`–`0.158.x`. Update `ws`, tsdown and workspace tooling.
  The supported Node.js versions are unchanged.

## 3.2.3

- Reduce macOS dev server startup time in worker-based tools. New worker
  threads inherit the open-file limit if their parent has already checked it.
  Otherwise, Nasti queries `getconf OPEN_MAX` and falls back to a Node.js
  diagnostic report only if the query fails. The polling threshold of 1024
  and explicit `CHOKIDAR_USEPOLLING` overrides are unchanged.

## 3.2.2

- Avoid `EMFILE` during dev server startup and project growth on macOS by
  using polling when the soft open-file limit is 1024 or lower. Explicit
  `CHOKIDAR_USEPOLLING` settings still take precedence. Polling also detects
  file replacements that preserve size and modification time, so SSR caches
  reflect the new content.
- Harden dev server file access across module transforms, static assets and
  dependency bundles. Check resolved paths, deny sensitive files, and restrict
  lazy compilation to entries registered by the current build.
- Stop running client dependencies in Node.js to discover exports. CommonJS
  properties that cannot be inferred statically are not available as named
  imports. They can be read from the default import when it exposes the full
  `module.exports` object. If `__esModule` is `true` and a `default` property
  exists, the default import exposes only `module.exports.default` instead.
- **Compatibility:** Dev server CORS is now off by default. Set
  `server.cors: true` only if you intend to allow reads from any origin.

## 3.2.1

- Update Vue and `@vue/compiler-sfc` together to `3.6.0-rc.19` for Vapor Mode,
  and warn when a Vapor app's installed Vue runtime version differs from the
  compiler. The check is skipped if `resolve.alias.vue` is configured or the
  installed runtime version cannot be read.
- Request a Context7 documentation refresh after a successful npm publish.

## 3.2.0

- Add the opt-in Vize Vue SFC compiler beta via
  `environments.<name>.vue.compiler: 'vize'`. It uses the consuming project's
  `@vizejs/native@0.878.0` on Node.js 22.12+ and supports client-side VDOM SFCs,
  JS/TS, scoped CSS, and JS source maps. SSR and Vapor are not supported with
  Vize, and hot updates reset component-local state without refreshing the
  page. `@vue/compiler-sfc` remains the default, including on Node.js 20.
- Add `pnpm benchmark:vue` to compare first dev transforms and complete
  production builds with both Vue compilers. See the [Vue documentation](./README.md#vize-编译器beta)
  for setup, limitations, and reference results.
- Refresh the Nasti branding in the README and documentation, and correct the
  copyright holder in `LICENSE`.

## 3.1.0

- Fix a TanStack Start development failure where a browser dependency bundle
  could reuse a closed Rolldown plugin context, returning HTTP 500 instead of
  loading the dependency with HMR enabled.
- Add `server.devtools` for native per-environment module graph snapshots,
  plugin hook timing and outcomes, native HMR broadcasts, and opt-in tool
  middleware. Expose `server.httpServer` for custom transports. No debug
  endpoint or UI is enabled by default. The module graph and HMR events do not
  include Rolldown `--bundle` internals or third-party driver internals.

## 3.0.1

- Address eight Dependabot alerts in workspace-only dependencies. Update the
  Electron packager's ASAR test dependency to `@electron/asar` 4.3.4 (using
  `glob` 14.0.7 and `minimatch` 11.0.10), and use
  `@modelcontextprotocol/server` 2.3.1 for the WebGPU playground's `vgpu` dependency.
- Match the updated official ASAR integrity format: empty files retain one empty
  block hash, and non-empty files no longer append an extra empty block hash.
  Nasti's published runtime dependencies and Node.js requirements are unchanged.

## 3.0.0

**Breaking:** The native TanStack adapters no longer support the previous
compiler baseline. See the [Nasti 3.0 migration guide](./MIGRATION_3.0.md)
for the complete dependency matrix and upgrade steps.

- Update Vue and `@vue/compiler-sfc` together to `3.6.0-rc.18` for Vapor Mode.
- Update Rolldown to `1.4.0` and refresh the compiler and workspace dependencies.
  Nasti's published Node.js version requirements are unchanged.
- Upgrade the native TanStack Start baseline to React/Solid Start `1.170.1`
  and `@tanstack/start-plugin-core` `1.173.1`. Both Start and Router-only
  apps that use Nasti's adapters need `@tanstack/router-generator` `1.169.1`.
  Redact `0.3.1` is now supported.

## 2.11.1

- Fix a race where parallel loads of `nasti.config.ts` or `nasti.config.mts`
  could overwrite or remove each other's temporary module and fail with `ENOENT`.

## 2.11.0

### Ship a pnpm-discoverable Nasti Agent Skill

- Bundle the `nasti` Agent Skill with the npm package. It covers setup, common
  CLI commands, framework configuration, Vite migration, and troubleshooting.
- pnpm 12.11.0 or later can discover the Skill when Nasti is a direct dependency
  and link it after approval. Nasti's runtime requirements are unchanged.
- Verify that the published tarball includes `skills/nasti/SKILL.md` in the
  packed-package smoke test.

## 2.10.1

### Use the current Rolldown code-splitting API

- Re-export `CodeSplittingOptions`, `CodeSplittingGroup`,
  `CodeSplittingNameFunction` and `ChunkingContext` from the package entry.
- Update configuration examples, type documentation and large-chunk warnings to
  recommend `output.codeSplitting` instead of the legacy `advancedChunks` option.

## 2.10.0

### Native Svelte and Preact support

- Add built-in Svelte 5 component/runes compilation, scoped CSS extraction,
  compiler HMR, server-consumer compilation and workspace-local compiler loading.
- Add Preact JSX/TSX compilation with the automatic runtime and optional
  Prefresh HMR, without injecting React Refresh into client or server graphs.
- Extend framework auto-detection and component resolution; add Svelte/Preact
  playgrounds and dev/build/SSR/browser regression coverage.
- Upgrade Vue and compiler-sfc to 3.6.0-rc.15. Shorten the Vapor beta notice,
  print it once in browser consoles and on stdout, and preserve logLevel controls.
- Validate Svelte dev style requests against realpath filesystem allowlists while
  preserving build access to explicitly imported components outside the dev root.
  Restrict pnpm sibling discovery to actual snapshot layouts and honor configured
  extension ordering in dev import rewriting.

SvelteKit routing/adapters, SCSS/Less preprocessing and automatic React-to-Preact
compatibility aliases are not included. Svelte and Prefresh tools remain optional
and are resolved from the consuming workspace.

## 2.9.0

### Reduce development log noise and preserve Start state

- Route Rolldown diagnostics through Nasti's logger without losing user handlers
  or fatal escalation. Filter only redundant non-RSC TanStack client directives.
  Keep gzip/output tables and minified-size warnings out of Start dev rebuilds.
- Serve Start's isolated client graph with React/Solid Refresh, including manual
  lazy routes. Preserve state for compatible component and server-function edits;
  refresh loader data on server-only changes. Retain reload fallbacks for route
  topology/env changes and incompatible boundaries. Server compilation remains a
  serialized full build, not a fully incremental SSR evaluator.
- Restore visible connection logs and add timed Refresh lifecycle logs that await
  actual update application. Ignore unrelated documentation changes and expose
  debug-only invalidation/404 diagnostics. Configure 404 components in examples.
- Track native bundler-loaded dependency files as client HMR inputs, including
  linked-package internals, without invalidating client entries for server-only
  edits. Preserve explicit plugin watch inputs alongside native inputs.

## 2.8.1

### Fix npm installation with optional React Compiler peers

- Accept both `oxc-transform-react` 0.152.x and 0.153.x as optional peers.
  Nasti's compiler adapter supports both; the compiler is independent of the
  regular `oxc-transform` / `oxc-parser` pipeline, which remains on 0.153.x.
  This avoids npm's `ERESOLVE` when it explores Redact's optional
  `vinext` → `@vitejs/plugin-react` chain, whose compiler peer requires 0.152.x,
  even in applications that do not enable Redact or React Compiler.
- Keep compiler installation opt-in and peer validation enabled. Add packed-package
  npm 10/11 smoke checks for plain React and both supported compiler versions,
  including production builds and development transforms outside the workspace.

## 2.8.0

### Native TanStack and Solid integrations

- Add built-in `tanstackStart()` for React and Solid using Nasti's native
  client/SSR Rolldown pipelines, not a Vite environment driver. Provide default
  entries, compiler transforms, hydration/CSS manifests, server-function lookup,
  streaming development HTTP and SSR-aware `nasti preview`.
- Pin and check the private upstream compiler host contract at
  `@tanstack/start-plugin-core@1.171.55` and its router compiler at `1.168.48`.
  The tested Start runtime baseline is `1.169.4`; this optional integration
  requires Node >=22.12 without raising the main package's existing engine.
- Add `tanstackRouter()` using the official file-route generator, with per-app
  state and native add/change/unlink watching. Support React/Solid targets and
  manual lazy routes; automatic component extraction/code splitting is not included.
- Add `framework: 'solid'`, dependency-based auto-detection, `solid` export
  conditions, DOM/SSR JSX generation and Solid Refresh via Nasti's HMR protocol.
- Add opt-in `redact()` with upstream preset/feature resolution, React 19 and
  Redact 0.2.1 coverage. Ordinary SSR and browser graphs use consistent Redact
  semantics; RSC/react-server graphs retain React. Standalone Redact SPAs use
  Nasti's native bundled-dev engine to preserve runtime identity.
- Remove route-only server properties from the client graph with upstream AST/DCE,
  reject live `.server`/server-only imports and client server-function resolver
  access, and omit original client source-map contents that may contain server
  function bodies. Dev and preview expose only public/client assets.
- Give `configureServer` a pre-internal-middleware phase and add `closeServer`
  cleanup, retaining returned callbacks as post-internal hooks.
- Add private React/Solid Start playgrounds and a shared workspace source package,
  explicit app-local dependencies, native build/typecheck CI and a Chromium
  hydration/RPC/navigation/HMR gate. No framework tools become mandatory runtime
  dependencies of ordinary Nasti applications.

Local validation on Node 24: all 184 tests passed; all 14 native integration tests
also passed with browser assertions enabled using system Chrome through Playwright.
Root/React/Solid/WebGPU typechecks and the three playground builds passed. Node
20/22 and the Linux Chromium job remain CI checks, not locally verified results.

Start development is a correctness-first, whole-application native rebuild with
full-page refresh, not state-preserving Start HMR. The integration does not yet
implement RSC, prerender/SPA mode, automatic route splitting, advanced
`hydrateWhen` compilation, custom compiler/serialization adapter plugins or
third-party deployment plugins. See the playground guide for exact boundaries.

## 2.7.0

### WebGPU and Vercel Labs vgpu

- Add opt-in `webgpuPlugin()` for importing plain `.wgsl` shaders as strings in
  development and production, with TypeScript declarations at
  `@nasti-toolchain/nasti/webgpu`.
- Support the official `@vgpu/wgsl/loader-vite` plugin and its compiled
  `ShaderSource` modules without adding GPU packages to Nasti's runtime dependencies.
- Track plugin `addWatchFile` inputs in development, including transitive WGSL
  dependencies in prebundled and linked workspace packages. Propagate shader
  changes through HMR boundaries, discard removed dependencies, isolate concurrent
  transforms, and recover after deleted shader inputs are recreated.
- Resolve shader `?raw` and `?url` imports relative to their importer and through
  aliases. Emit content-hashed, base-prefixed resource URLs in production and serve
  raw shader bytes separately from JavaScript import wrappers in development.
- Preserve import-like text inside shader strings instead of rewriting it as
  JavaScript module dependencies, and retain filesystem allowlist checks for
  outside-root shader resources.
- Add a browser-only `playground/webgpu` workspace with direct application
  dependencies, usage documentation, and CI build/typecheck coverage. Disable
  install scripts for vgpu's unused headless Node backend in this workspace.
- Add GPU-independent regressions covering shader output, assets, types,
  workspace resolution, HMR, real file watching, JavaScript template interpolations,
  and playground render failure recovery.

Validation on Node 24: all 170 tests, root and playground typechecks, the playground
production build, and a development HTTP module-loading smoke check passed.
Actual GPU rendering and the headless Node backend were not exercised; this
integration does not provide a WebGPU polyfill or change Electron GPU flags.

**Full changelog**: https://github.com/zixiao-labs/Nasti/compare/v2.6.8...v2.7.0

## 2.6.6

### Native client dependency pipeline

- Compile on-demand dependency bundles through the owning client environment's
  ordered resolve/load/transform hooks, preserving plugin context and hook filters.
- Use native browser/package resolution with environment conditions and main fields
  for dependency entries and transitive edges. Resolve package-private `#` imports
  inside their owning package instead of emitting invalid browser URLs.
- Apply environment and user defines before tree shaking; reject live Node builtin
  imports rather than stubbing server implementations. Isolate bundle caches by
  server/environment and discard failed or invalidated entry generations.
- Preserve inherited Rolldown transform/define options when an environment overrides
  output options. Keep application aliases out of dependency bundles, and normalize
  compiler-generated absolute imports and semantic-query loader IDs.
- Add browser-condition, compiler-hook, private-import, transitive dependency,
  environment define isolation, and server-secret/Node-boundary regressions.

The real Wuling Start development HTTP/Chrome reproduction was run against packed
local candidates. The original `node:async_hooks`, private-import, missing define,
and absolute split-import failures were removed, but the hydration click assertion
still timed out. This release does **not** certify Wuling OpenSpec task 4.1.

Publication follows PR review/CI and the `npm-publish` environment approval gate;
a version bump or PR is not evidence that npm publication completed.

**Full changelog**: https://github.com/zixiao-labs/Nasti/compare/v2.6.5...v2.6.6

## 2.6.5

### SSR development module loading

- Fix circular module evaluation deadlocks, including cycles spanning concurrent
  `ssrLoadModule` calls. Only cycle-closing importer waits receive partial exports;
  other callers still await evaluation and top-level await.
- Keep active evaluation waits scoped to cache-entry generations so invalidated
  in-flight loads cannot create false cycles in replacement evaluations.
- Wait for whole static evaluation groups before resolving public imports, and
  propagate cyclic failures to every dependent member. Dynamic imports remain
  separate from static cycle progress and never receive partial exports.
- Resolve external dependencies relative to their importing filesystem module,
  preserving nested package versions in non-hoisted installations. Virtual
  importers retain the application-root fallback.
- Add ESM/CJS cycle, concurrent evaluation, top-level await, invalidation, and
  transitive external-dependency regression coverage.
- Verify the real Wuling Start server-entry loader against the local candidate;
  document the runner's existing cyclic re-export/linking limitations.

These runner fixes do not by themselves implement or certify Wuling's development
HTTP host or browser hydration (OpenSpec task 4.1).

**Full changelog**: https://github.com/zixiao-labs/Nasti/compare/v2.6.4...v2.6.5

## 2.6.4

本次更新包含 [PR #48](https://github.com/zixiao-labs/Nasti/pull/48)，让 production build 和自定义 dev pipeline 支持 Rolldown object-form plugin hooks。

### Plugin API

- Support Rolldown object-form hooks with per-hook `order`, `filter`, and `sequential` metadata in production builds.
- Apply object-form `resolveId`, `load`, and `transform` handlers, filters, and per-hook ordering in the custom dev pipeline.
- Preserve the Nasti environment as hook `this`, including for object-form hooks; carry loaded module types into dev transform filters.

**完整变更**：https://github.com/zixiao-labs/Nasti/compare/v2.6.3...v2.6.4

## 2.6.3

### 原生文件监听与 SSR 开发失效

- 修复 Chokidar 原生事件节流窗口可能丢弃最后一次源码修改的问题：SSR 读取后的即时编辑及连续快速保存不再漏发 `change`，ESM/CJS 公共入口采用同一规则。
- 仅对原生事件命中的已监听文件执行一次尾随 metadata 检查；正常事件与补发事件共用 inode/size/mtime 快照，避免重复更新及 access-time-only 读取导致的 SSR 失效循环。不是定时轮询，也不增加第二套文件监听器。
- 保留 Chokidar 的 add/unlink、atomic save、忽略目录及 workspace 监听范围；`unwatch` / `close` 清理待执行检查，旧的异步 stat 不能覆盖更新后的快照。
- 动态 `watcher.add()` 保留 `ignoreInitial` 语义；恢复 atomic replacement 时同步清理待发的旧 unlink。此适配依赖原生 raw event 与 atomic 状态，Chokidar 固定为 `5.0.0`，后续升级须重新验证监听回归。
- 添加真实磁盘快速编辑、SSR 传递依赖/图失效、删除重建、只读 metadata 及 unwatch/close 的 ESM/CJS 回归。核心监听修复不代表完整 TanStack Start SSR/HTTP/浏览器集成已验收。

**完整变更**：https://github.com/zixiao-labs/Nasti/compare/v2.6.2...v2.6.3

## 2.6.2

本次更新包含 [PR #47](https://github.com/zixiao-labs/Nasti/pull/47)，修复 SSR server transform/module graph 生命周期及初始化失败后的重试。

### SSR server transform/module graph 生命周期

- 为原生 server-consumer dev 环境提供 `transformEnvironmentRequest` /
  `environment.transformRequest`，无需先 `listen()`；返回 runner-ready 代码，不复用浏览器 HMR 管线。
- SSR 求值与公开转换共用真实环境 module graph 和转换缓存，记录静态、字面量及实际执行的动态导入双向依赖边；外部化模块不进入本地图。
- 规范 ID、URL/扩展名/virtual alias 共用节点，保留语义 query，移除 HMR 时间戳；各 server 环境的 runner/graph 独立并在首次请求时并发去重初始化。
- 图版本同步求值缓存失效，保留 `change/add/unlink` 保守全量策略；旧的进行中转换不能覆盖新图或缓存。保留 Node ESM conditions、`noExternal` 和 client HMR 行为。
- runtime dynamic import 经已返回的 exports 再次调用也遵循图失效；已解析的内联依赖不再丢失 importer 上下文后二次外部化，保留 external callback 的逐导入边决策。
- 环境或 runner 初始化失败后清理失败状态，后续转换与 SSR 加载可正常重试，不永久复用被拒绝的初始化 promise。
- 增加 ESM/CJS 核心能力、隔离、依赖替换、动态导入、并发、失效及初始化重试回归；这不是完整 TanStack Start SSR/HTTP/浏览器集成验收。

**完整变更**：https://github.com/zixiao-labs/Nasti/compare/v2.6.1...v2.6.2

## 2.6.1

本次更新包含 [PR #46](https://github.com/zixiao-labs/Nasti/pull/46)，修复 SSR 开发缓存失效并统一开发/构建依赖内联规则。

### SSR 开发与编译边界

- 修复文件 `change` / `add` / `unlink` 后 SSR 入口及传递依赖仍返回旧 exports 的问题：同步清理 runner cache 与所有 server-consumer 环境的 transform graph。当前采用保守全量失效，不改变 client HMR 边界。
- 防止失效前尚未完成的旧加载失败时删除新的 runner cache entry。
- 新增 `resolve.noExternal`，支持 `true`、包/子路径字符串、`*` 通配符和 RegExp 数组，统一 SSR dev/build 的内联规则。Node 内建始终 external；显式 `build.rolldownOptions.external` 保留整体覆盖默认策略的优先级。
- SSR 内联依赖保留环境 `mainFields` 与自定义 conditions，dev/build 使用一致的 ESM 导入条件，不因最终输出为 CJS 而选择 `require` 分支。alias 与虚拟 ID 进入真实 resolve/load/transform 管线，虚拟 importer 的 bare 依赖从项目根解析；公开/规范虚拟 ID 共用同一求值缓存。
- 修复无扩展名虚拟模块及 query ID 的 runner parser 选择，并显式报告转换错误，不再静默返回空 exports。真实 module/cache ID 保持不变。
- 添加真实 watcher、传递依赖、server graph、并发失效、dev/build 外部化及 ESM/CJS 公共入口回归测试。

### 下游补丁迁移

本版本用于替代 Wuling 的 `@nasti-toolchain/nasti@2.6.0` SSR 能力补丁。**PR 合并或版本号更新不等于 npm 已发布**。请先确认正式 `2.6.1` 可从 npm 安装，再执行以下迁移：

1. 将 Nasti 依赖和适配器的严格版本基线更新为 `2.6.1`。
2. 移除 `patchedDependencies` 中的 `@nasti-toolchain/nasti@2.6.0` 登记及对应 `.patch` 文件，正常更新锁文件；不要手工编辑 `node_modules`。
3. 保留独立的 `@vue/compiler-sfc` package extension、dedupe/define 适配器桥接；它们不属于本次运行补丁。
4. 通过干净的冻结安装及补丁覆盖的能力回归后，再验收运行补丁已移除并升级完成；Start 桥接测试独立验收，不得将尚未通过的 gate 标记完成。

**2.6.1 发布时仍未覆盖的能力**：server-consumer 环境尚未提供 `transformRequest` dev pipeline，runner 也未自动填充依赖 module graph（后续修复见 2.6.2）。本版本不代表完整 Start SSR、HTTP 或浏览器集成已通过。

**完整变更**：https://github.com/zixiao-labs/Nasti/compare/v2.6.0...v2.6.1

## 2.6.0

本次更新包含 [PR #45](https://github.com/zixiao-labs/Nasti/pull/45)，增强 Electron ESM 构建与开发流程，保留 CommonJS 默认配置。

### Electron

- 统一主进程与 preload 的开发/生产编译规则，按输出格式和构建模式选择 Node `import` / `require`、`development` / `production` 条件导出，并继承自定义 Node 条件。
- 支持 NodeNext 风格的源码解析：`.mjs` → `.mts`、`.cjs` → `.cts`、`.js` → `.ts` / `.tsx`；默认解析扩展名增加 `.mts` 和 `.cts`。
- 改进 ESM-only 依赖和 ESM / CommonJS 混合加载，保留顶层 `await` 与 `import.meta.url`，使用 Rolldown 的 `createRequire` 桥接。
- `electron.external` 同时外部化指定包及其子路径；外部依赖仍需随应用分发。
- 开发模式监听主进程/preload 导入的本地模块；编译失败时保留旧进程，缺失模块补齐后可自动恢复构建与重启。
- 修复 `nasti electron --no-spawn` 一次性编译后未关闭 renderer server 的问题，使命令可正常退出。

### 依赖与文档

- 升级 Rolldown 至 `1.2.13`、OXC 至 `0.153`，以及 cac `7`、chokidar `5`、dotenv `18` 等运行时依赖；Vue 与可选 SFC 编译器锁定为 `3.6.0-rc.10`。
- 更新 Electron ESM、sandboxed preload、应用分发及实验性 ASAR 后端的使用说明。

### 实验性工具（不随主 npm 包发布）

- 新增私有 workspace 包 `@nasti-toolchain/electron-packager`：共享 Rust ASAR 核心、异步 napi-rs `pack()` API 和可选诊断 CLI。
- 面向已暂存完整的应用目录，支持并行 SHA-256 完整性计算、流式归档和显式解包路径；增加官方 `@electron/asar` 互操作测试、基准及 Linux/macOS/Windows 原生 CI。
- 不默认接入 Nasti 构建链路，也不是 electron-builder 的替代品；不负责依赖收集/重建、安装包、签名、公证、自动更新或发布。

### 升级注意事项

- Nasti 的 Node 要求仍为 `^20.19.0 || >=22.12.0`；本仓库构建工具链的 Node 要求与发布包运行时要求不同。
- Electron 主进程与 preload 仍默认输出 CJS；ESM 主进程需显式配置 `electron.mainFormat: 'esm'`。
- 默认最低 Electron 版本仍为 `41`；ESM 至少需要 Electron `28`。使用旧版运行时时需同时调整 `minVersion` 和 `nodeTarget`。
- Sandboxed preload 建议继续使用 CJS；ESM preload 输出 `.mjs`，需显式设置 `sandbox: false`，动态 Node 导入还要求 `contextIsolation: true`。Nasti 不会自动降低安全配置。
- 若此前仅外部化包根、依赖其子路径被打包，需检查 `electron.external` 的新行为，并确保这些子路径依赖可在应用运行时解析。
- 启用实验性 React Compiler 的项目需同步升级可选 peer `oxc-transform-react` 至 `^0.153.0`；可选 RSC peer `react-server-dom-webpack` 的 `^19.0.0` 范围保持不变。

**完整变更**：https://github.com/zixiao-labs/Nasti/compare/v2.5.2...v2.6.0
