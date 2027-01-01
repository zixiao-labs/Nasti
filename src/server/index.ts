// Dev Server 主逻辑
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import connect from 'connect'
import { serveDevStatic } from './static.js'
import { watchFiles } from './watcher.js'
import pc from 'picocolors'
import type { EnvironmentServeResult, NastiConfig, ResolvedConfig, DevServer } from '../types.js'
import { resolveConfig } from '../config/index.js'
import { NastiEnvironment } from '../core/environment.js'
import { createWsHotChannel } from '../core/hot-channel.js'
import { printServerUrls } from '../core/logger.js'
import { createDevTools } from './devtools.js'
import { createWebSocketServer } from './ws.js'
import type { BundledDevServer } from './bundled/dev-engine.js'
import {
  transformMiddleware,
  transformRequest as runTransformRequest,
  type TransformMiddlewareContext,
} from './middleware.js'
import { handleFileChange } from './hmr.js'
import { resolvePluginList } from '../plugins/builtins.js'
import { getPluginApi } from '../core/plugin-api.js'
import { buildEnvDefine, loadEnv, ssrDefineOverrides } from '../core/env.js'
import { checkPublicSource } from '../core/public-dir.js'
import { clearLinkedPackageRootsCache, getLinkedPackageRoots, isUnderRoot } from './fs-allow.js'

/**
 * Create a development server with per-environment transforms and module graphs.
 * Native server transforms and SSR loads are available before calling `listen()`.
 * Call `close()` to release watchers, runners, and environment resources.
 * @param inlineConfig Configuration overrides merged with the project config.
 * @returns The configured server, with HTTP listening deferred to `listen()`.
 */
export async function createServer(inlineConfig: NastiConfig = {}): Promise<DevServer> {
  const startTime = performance.now()
  const config = await resolveConfig(inlineConfig, 'serve')
  checkPublicSource(config.root)
  const logger = config.logger

  // 组装内置插件 + 用户插件（per-env 统一拼装函数）
  const allPlugins = resolvePluginList(config, config.plugins, {
    environmentName: 'client',
  })
  const configWithPlugins: ResolvedConfig = { ...config, plugins: allPlugins }

  // HTTP 服务
  const app = connect()
  const httpServer = http.createServer(app)
  const environments: Record<string, NastiEnvironment> = {}
  // Tools own only their mounted prefixes. Register the router before any
  // bundled/driver/framework middleware can take over the request.
  const toolsApp = connect()
  app.use(toolsApp)
  const devtools = createDevTools(logger, environments, (route, middleware) => {
    toolsApp.use(route, middleware)
  })
  const ws = createWebSocketServer(httpServer, (data) => {
    if (devtools.observer.active) {
      devtools.observer.emit({ type: 'hmr', payload: JSON.parse(data) })
    }
  })

  // ── Environment API：client 环境承载 dev 运行时（per-env 容器/图/热通道）──
  // server consumer 的插件列表带 consumer 标记（css 无 DOM stub），
  // 容器/runner 在首次转换或求值时初始化；不使用浏览器转换/HMR 管线。
  const pluginApi = getPluginApi(config)
  const clientEnv = new NastiEnvironment('client', config, {
    hot: createWsHotChannel(ws, 'client'),
    mode: 'dev',
    plugins: allPlugins,
    pluginApi,
    devToolsObserver: devtools.observer,
  })
  await clientEnv.init()
  environments.client = clientEnv
  for (const name of Object.keys(config.environments)) {
    if (name === 'client') continue
    const consumer = config.environments[name].consumer
    const envPlugins = resolvePluginList(config, config.plugins, {
      consumer,
      environmentName: name,
    })
    environments[name] = new NastiEnvironment(name, config, {
      hot: consumer === 'client' ? createWsHotChannel(ws, name) : undefined,
      mode: 'dev',
      plugins: envPlugins,
      pluginApi,
      devToolsObserver: devtools.observer,
    })
  }
  for (const [name, environment] of Object.entries(environments)) {
    if (name === 'client' || environment.consumer === 'client' || environment.options.driver) {
      await environment.init()
    }
  }

  const transformContexts = new Map<string, TransformMiddlewareContext>()
  for (const environment of Object.values(environments)) {
    if (environment.consumer !== 'client' || environment.driver) continue
    const environmentConfig: ResolvedConfig = {
      ...configWithPlugins,
      // Compare real file targets to the real root (e.g. /var → /private/var).
      root: fs.realpathSync.native(config.root),
      resolve: environment.options.resolve,
      build: environment.options.build,
      plugins: environment.plugins,
    }
    const context: TransformMiddlewareContext = {
      config: environmentConfig,
      pluginContainer: environment.pluginContainer!,
      moduleGraph: environment.moduleGraph,
      environment,
      envDefine: buildEnvDefine(
        loadEnv(environmentConfig.mode, environmentConfig.root, environmentConfig.envPrefix),
        environmentConfig.mode,
        ssrDefineOverrides(environment.consumer),
      ),
      onPrune: (paths) => environment.hot.send({ type: 'prune', paths }),
    }
    transformContexts.set(environment.name, context)
    environment.configureDevPipeline((url) => runTransformRequest(url, context))
  }

  // Public server transforms and SSR evaluation share one graph-backed runner
  // per environment. Store the promise before awaiting initialization so parallel
  // first requests cannot create disconnected runners/caches.
  const serverRunners = new Map<
    string,
    Promise<import('./runnable-environment.js').NastiModuleRunner>
  >()
  /**
   * Lazily initialize an environment and share its runner between transforms and
   * SSR evaluation. Concurrent callers reuse the same initialization promise.
   */
  async function getServerRunner(environment: NastiEnvironment) {
    let runner = serverRunners.get(environment.name)
    if (!runner) {
      runner = (async () => {
        await environment.init()
        const { createModuleRunner } = await import('./runnable-environment.js')
        return createModuleRunner(environment)
      })()
      serverRunners.set(environment.name, runner)
    }
    try {
      return await runner
    } catch (error) {
      if (serverRunners.get(environment.name) === runner) {
        serverRunners.delete(environment.name)
      }
      throw error
    }
  }
  for (const environment of Object.values(environments)) {
    if (environment.consumer !== 'server' || environment.options.driver) continue
    environment.configureDevPipeline(async (url) => {
      const runner = await getServerRunner(environment)
      return runner.transformRequest(url)
    })
  }

  const moduleGraph = clientEnv.moduleGraph

  // ── 完整打包模式（opt-in，experimental.bundledDev / --bundle）──────────
  // DevEngine 整体打包 client 环境，产物从内存服务；中间件注册在
  // transformMiddleware 之前（接管 '/'、/assets/*、懒编译端点）。
  // unbundled 管线保持默认 —— 不开启时下面这段完全不执行。
  let bundledServer: Promise<BundledDevServer> | undefined
  // Rolldown embeds the WebSocket port in its runtime. Wait for listen(0)
  // and port retries to resolve, and gate early requests on the same build.
  const startBundledServer = config.experimental.bundledDev
    ? () =>
        (bundledServer ??= import('./bundled/dev-engine.js').then(({ createBundledDevServer }) =>
          createBundledDevServer({ config: configWithPlugins, clientEnv, httpServer }),
        ))
    : undefined
  if (startBundledServer) {
    app.use((req, res, next) => {
      void startBundledServer().then((server) => server.middleware(req, res, next), next)
    })
  }

  // 文件监听
  // chokidar v4 不再把 `ignored` 字符串当作 glob 处理，而是按字面值精确匹配
  // （见 chokidar/esm/index.js 的 createPattern），原先的 `**/node_modules/**`
  // 等模式根本不会命中任何路径，导致 watcher 递归进入 node_modules 并对每个
  // 子目录调用 fs.watch，在 macOS 上很快耗尽 fd 触发 EMFILE。改用函数 matcher
  // 显式判定相对段。
  //
  // pnpm/yarn/npm workspaces：直接依赖以 symlink 出现在 node_modules，realpath
  // 落在 apps/web 之外的 packages/*。只 watch config.root 时这些包的改动永远
  // 进不了 HMR —— 把 discover 到的 linked package roots 一并纳入。
  const ignoredSegments = new Set(['node_modules', '.git', '.nasti'])
  const outDirAbs = path.resolve(config.root, config.build.outDir)
  // Skip linked roots that are config.root itself or an ancestor of it — watching
  // those would duplicate (and amplify) the config.root watch tree.
  const linkedPackageRoots = getLinkedPackageRoots(config.root).filter(
    (r) => r !== config.root && !isUnderRoot(config.root, r),
  )
  const watchTargets = [config.root, ...linkedPackageRoots]
  const watcher = watchFiles(watchTargets, {
    ignored: (filePath: string) => {
      // Chokidar passes slash-normalized paths to ignored callbacks on Windows.
      filePath = path.normalize(filePath)
      if (filePath === outDirAbs || filePath.startsWith(outDirAbs + path.sep)) return true
      for (const watchRoot of watchTargets) {
        if (filePath === watchRoot) return false
        const rel = path.relative(watchRoot, filePath)
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue
        for (const seg of rel.split(path.sep)) {
          if (ignoredSegments.has(seg)) return true
        }
        return false
      }
      return false
    },
    ignoreInitial: true,
  })

  // Wait until the initial scan finishes so getWatched() / unwatch() are usable
  // immediately after createServer resolves (avoids races under parallel tests).
  await new Promise<void>((resolve, reject) => {
    const onReady = () => {
      watcher.off('error', onError)
      resolve()
    }
    const onError = (err: unknown) => {
      watcher.off('ready', onReady)
      reject(err)
    }
    watcher.once('ready', onReady)
    watcher.once('error', onError)
  })

  for (const environment of Object.values(environments)) {
    environment.pluginContainer?.setWatchFileHandler((file) => watcher.add(file))
  }

  // 先声明 server 变量，再赋值
  let server: DevServer
  const environmentServices: Record<string, EnvironmentServeResult> = {}
  let environmentDriversStarted = false
  let devPipelinesStarted = false

  const startDevPipelines = async () => {
    if (devPipelinesStarted) return
    devPipelinesStarted = true
    for (const environment of Object.values(environments)) {
      if (!transformContexts.has(environment.name)) continue
      await environment.pluginContainer!.buildStart()
    }
  }

  const logCloseError = (target: string, error: unknown) => {
    const normalized = error instanceof Error ? error : new Error(String(error))
    logger.error(`[nasti] failed to close ${target}`, { error: normalized })
  }

  const startEnvironmentDrivers = async () => {
    if (environmentDriversStarted) return
    environmentDriversStarted = true
    const started: Array<{
      name: string
      environment: NastiEnvironment
      service: EnvironmentServeResult
    }> = []
    const attempted: NastiEnvironment[] = []
    try {
      for (const [name, environment] of Object.entries(environments)) {
        if (!environment.driver?.serve) continue
        attempted.push(environment)
        const result = await environment.driver.serve({
          ...environment.getDriverContext(),
          server,
        })
        started.push({ name, environment, service: result ?? {} })
      }
      for (const { name, service } of started) {
        environmentServices[name] = service
        if (service.middleware) app.use(service.middleware)
      }
    } catch (error) {
      environmentDriversStarted = false
      for (const { name } of started) {
        delete environmentServices[name]
      }
      for (const environment of attempted.reverse()) {
        try {
          await environment.driver?.close?.(environment.getDriverContext())
        } catch (closeError) {
          logCloseError(`environment driver "${environment.driver!.name}"`, closeError)
        }
      }
      throw error
    }
  }

  const notifyEnvironmentDrivers = (file: string, event: 'add' | 'change' | 'unlink') => {
    for (const environment of Object.values(environments)) {
      if (!environment.driver?.watchChange) continue
      void Promise.resolve(
        environment.driver.watchChange(file, event, environment.getDriverContext()),
      ).catch((error) => {
        logger.error(
          `[nasti] environment driver "${environment.driver!.name}" watchChange failed`,
          { error },
        )
      })
    }
  }

  const updateClientEnvironments = async (file: string) => {
    const timestamp = Date.now()
    const results: Record<string, NonNullable<Awaited<ReturnType<typeof handleFileChange>>>> = {}
    for (const environment of Object.values(environments)) {
      if (environment.consumer !== 'client' || environment.driver) continue
      try {
        const result = await handleFileChange(file, server, environment.name, timestamp)
        if (result) results[environment.name] = result
      } catch (error) {
        const normalized = error instanceof Error ? error : new Error(String(error))
        logger.error(
          `[nasti] HMR failed for environment "${environment.name}": ${normalized.message}`,
          { error: normalized },
        )
        try {
          environment.hot.send({
            type: 'error',
            err: { message: normalized.message, stack: normalized.stack },
          })
        } catch (channelError) {
          const channelFailure =
            channelError instanceof Error ? channelError : new Error(String(channelError))
          logger.error(`[nasti] failed to deliver HMR error to environment "${environment.name}"`, {
            error: channelFailure,
          })
        }
      }
    }
    if (Object.keys(results).length === 0) return
    const context = {
      file,
      timestamp,
      environments: Object.freeze({ ...results }),
      server,
    }
    for (const plugin of config.plugins) {
      await plugin.handleHotUpdateApp?.(context)
    }
  }

  const queueClientEnvironmentUpdate = (file: string) => {
    void updateClientEnvironments(file).catch((error) => {
      const normalized = error instanceof Error ? error : new Error(String(error))
      logger.error(`[nasti] multi-environment HMR failed: ${normalized.message}`, {
        error: normalized,
      })
    })
  }

  // Server environments do not use client HMR acceptance boundaries. Keep the
  // conservative full invalidation policy, including unresolved/added imports.
  // Runner evaluation caches observe graph versions on their next import.
  const invalidateServerCaches = () => {
    for (const environment of Object.values(environments)) {
      if (environment.consumer === 'server') environment.moduleGraph.invalidateAll()
    }
  }

  watcher.on('all', (event, file) => {
    if (
      !['add', 'change', 'unlink'].includes(event) ||
      path.dirname(file) !== config.root ||
      !/^\.env(?:\.|$)/.test(path.basename(file))
    )
      return
    const env = loadEnv(config.mode, config.root, config.envPrefix)
    for (const ctx of transformContexts.values()) {
      ctx.envDefine = buildEnvDefine(
        env,
        config.mode,
        ssrDefineOverrides(ctx.environment!.consumer),
      )
      ctx.moduleGraph.invalidateAll()
    }
  })

  watcher.on('change', (file: string) => {
    if (
      file.includes(`${path.sep}node_modules${path.sep}`) ||
      file.endsWith(`${path.sep}node_modules`)
    ) {
      clearLinkedPackageRootsCache()
    }
    invalidateServerCaches()
    queueClientEnvironmentUpdate(file)
    notifyEnvironmentDrivers(file, 'change')
  })

  watcher.on('add', (file: string) => {
    if (
      file.includes(`${path.sep}node_modules${path.sep}`) ||
      file.endsWith(`${path.sep}node_modules`)
    ) {
      clearLinkedPackageRootsCache()
    }
    invalidateServerCaches()
    queueClientEnvironmentUpdate(file)
    notifyEnvironmentDrivers(file, 'add')
  })

  watcher.on('unlink', (file: string) => {
    if (
      file.includes(`${path.sep}node_modules${path.sep}`) ||
      file.endsWith(`${path.sep}node_modules`)
    ) {
      clearLinkedPackageRootsCache()
    }
    invalidateServerCaches()
    queueClientEnvironmentUpdate(file)
    notifyEnvironmentDrivers(file, 'unlink')
  })

  server = {
    config: configWithPlugins,
    middlewares: app,
    httpServer,
    devtools: devtools.api,
    moduleGraph: moduleGraph as any,
    watcher,
    ws,
    environments,
    environmentServices,

    async listen(port?: number) {
      const finalPort = port ?? config.server.port
      const host = config.server.host === true ? '0.0.0.0' : config.server.host || 'localhost'

      await startDevPipelines()
      await startEnvironmentDrivers()

      await new Promise<void>((resolve, reject) => {
        let currentPort = finalPort

        const onListening = () => {
          const address = httpServer.address()
          config.server.port = address && typeof address !== 'string' ? address.port : currentPort
          resolve()
        }

        httpServer.once('listening', onListening)
        httpServer.on('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE') {
            currentPort++
            logger.info(pc.yellow(`Port ${currentPort - 1} is in use, trying ${currentPort}...`))
            httpServer.listen(currentPort, host)
          } else {
            reject(err)
          }
        })

        httpServer.listen(currentPort, host)
      })
      try {
        await startBundledServer?.()
      } catch (error) {
        await server.close()
        throw error
      }
      const actualPort = config.server.port
      const localUrl = `http://localhost:${actualPort}/`
      const networkUrl = host === '0.0.0.0' ? `http://${getNetworkAddress()}:${actualPort}/` : null
      const driverLocalUrls = Object.values(environmentServices).flatMap(
        (service) => service.localUrls ?? [],
      )
      const driverNetworkUrls = Object.values(environmentServices).flatMap(
        (service) => service.networkUrls ?? [],
      )

      logger.clearScreen('info')
      if (host === '0.0.0.0' || host === '::') {
        logger.warn(
          '[nasti] Dev server listening on all interfaces. Only expose it to trusted networks.',
        )
      }
      const readyIn = Math.ceil(performance.now() - startTime)
      logger.info(
        `\n  ${pc.cyan(pc.bold('NASTI'))} ${pc.cyan(`v${__NASTI_VERSION__}`)}  ${pc.dim('ready in')} ${pc.bold(readyIn)} ${pc.dim('ms')}\n`,
      )
      printServerUrls(
        {
          local: [localUrl, ...driverLocalUrls],
          network: [...(networkUrl ? [networkUrl] : []), ...driverNetworkUrls],
        },
        logger.info,
      )
      logger.info('')

      return server
    },

    async transformRequest(url: string) {
      return clientEnv.transformRequest(url)
    },

    async transformEnvironmentRequest(environmentName: string, url: string) {
      const environment = environments[environmentName]
      if (!environment) {
        throw new Error(`[nasti] unknown dev environment "${environmentName}"`)
      }
      return environment.transformRequest(url)
    },

    async ssrLoadModule(url: string) {
      const environment = environments.ssr
      if (!environment) {
        throw new Error('[nasti] no "ssr" environment configured (config.environments.ssr)')
      }
      const runner = await getServerRunner(environment)
      return runner.import(url)
    },

    async close() {
      devtools.close()
      let pluginCloseError: unknown
      for (const plugin of [...config.plugins].reverse()) {
        try {
          await plugin.closeServer?.()
        } catch (error) {
          pluginCloseError ??= error
          logCloseError(`plugin "${plugin.name}"`, error)
        }
      }
      for (const runner of serverRunners.values()) {
        const initialized = await runner.catch(() => null)
        initialized?.invalidateAll()
      }
      if (devPipelinesStarted) {
        for (const environment of Object.values(environments).reverse()) {
          if (!transformContexts.has(environment.name)) continue
          await environment.pluginContainer!.buildEnd()
        }
      }
      const bundled = await bundledServer?.catch(() => undefined)
      await bundled?.close()
      let environmentCloseFailed = false
      let firstEnvironmentCloseError: unknown
      for (const environment of Object.values(environments).reverse()) {
        try {
          await environment.close()
        } catch (error) {
          if (!environmentCloseFailed) {
            environmentCloseFailed = true
            firstEnvironmentCloseError = error
          }
          logCloseError(`environment "${environment.name}"`, error)
        }
      }
      await watcher.close()
      ws.close()
      httpServer.close()
      if (environmentCloseFailed) {
        throw firstEnvironmentCloseError
      }
      if (pluginCloseError) throw pluginCloseError
    },
  }

  try {
    await startEnvironmentDrivers()
  } catch (error) {
    try {
      await watcher.close()
    } catch (closeError) {
      logCloseError('file watcher after driver startup failure', closeError)
    }
    try {
      ws.close()
    } catch (closeError) {
      logCloseError('WebSocket server after driver startup failure', closeError)
    }
    try {
      httpServer.close()
    } catch (closeError) {
      logCloseError('HTTP server after driver startup failure', closeError)
    }
    throw error
  }

  // Vite-compatible pre phase: server is initialized, but native source/static
  // handlers have not been registered. Frameworks can own HTTP without mutating
  // Connect's private stack or exposing server sources through the static root.
  const postMiddlewares: Array<() => void> = []
  for (const plugin of allPlugins) {
    if (plugin.configureServer) {
      const result = await plugin.configureServer(server)
      if (typeof result === 'function') {
        postMiddlewares.push(result)
      }
    }
  }
  // 外部环境驱动与插件 pre 中间件优先于 Nasti 的转换和静态文件服务。
  app.use(transformMiddleware(transformContexts.get('client')!))
  app.use(serveDevStatic(config.root, true))
  app.use(serveDevStatic(config.root))

  // 插件返回的函数会在内置中间件之后执行
  for (const run of postMiddlewares) run()

  return server
}

function getNetworkAddress(): string {
  const interfaces = os.networkInterfaces()
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address
      }
    }
  }
  return 'localhost'
}
