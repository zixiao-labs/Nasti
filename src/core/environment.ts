// NastiEnvironment - Environment API 主干（NASTI_2.0_PLAN.md §1.2）
//
// Vite 8 的分层是 PartialEnvironment→BaseEnvironment→Dev/BuildEnvironment；
// Nasti 当前单图单容器，收敛为一个精简类即可：每个环境自带 name/consumer/
// 过滤后的插件列表/PluginContainer/ModuleGraph/HotChannel。
//
// SSR、完整打包模式、多端/Electron 全部表达为 environment —— 这是其余
// 2.0 特性共同依赖的主干。原生 dev 环境拥有独立的 transform/module graph；
// client consumer 使用浏览器/HMR 管线，server consumer 使用 graph-backed
// module runner；声明 driver 的环境由外部驱动接管。
import type {
  EnvironmentDriver,
  EnvironmentBuildMetadata,
  EnvironmentDriverContext,
  EnvironmentCssModule,
  EnvironmentInstance,
  HotChannel,
  NastiPlugin,
  PluginApi,
  ResolvedConfig,
  ResolvedEnvironmentOptions,
} from '../types.js'
import { PluginContainer } from './plugin-container.js'
import { ModuleGraph } from './module-graph.js'
import { createNoopHotChannel } from './hot-channel.js'
import { createDebugger } from './debug.js'
import { getPluginApi } from './plugin-api.js'
import type { DevToolsObserver } from './devtools.js'

const debug = createDebugger('nasti:environment')

export interface NastiEnvironmentInit {
  hot?: HotChannel
  mode?: 'dev' | 'build'
  /** 环境的候选插件（init 时经 applyToEnvironment 过滤） */
  plugins?: NastiPlugin[]
  /** 配置解析阶段创建的共享插件 API；通常自动从 ResolvedConfig 获取 */
  pluginApi?: PluginApi
  /** @internal Dev hook tracing; disabled for production build environments. */
  devToolsObserver?: DevToolsObserver
}

export class NastiEnvironment implements EnvironmentInstance {
  readonly name: string
  readonly consumer: 'client' | 'server'
  readonly mode: 'dev' | 'build'
  readonly config: ResolvedConfig
  readonly options: ResolvedEnvironmentOptions
  readonly hot: HotChannel
  /** @internal */
  readonly devToolsObserver?: DevToolsObserver
  driver?: EnvironmentDriver

  /** applyToEnvironment 过滤后的插件（init() 后可用） */
  plugins: NastiPlugin[] = []
  /** per-env 插件容器（init() 后可用；dev 管线使用） */
  pluginContainer: PluginContainer | null = null
  /** per-env 模块图（dev 管线使用） */
  moduleGraph: ModuleGraph

  private candidatePlugins: NastiPlugin[]
  private pluginApi: PluginApi
  private buildMetadata: EnvironmentBuildMetadata = {}
  private cssModules = new Map<string, EnvironmentCssModule>()
  private assetModules = new Map<string, string>()
  private transformRequestHandler?: (
    url: string,
  ) => Promise<{ code: string; map?: unknown } | null>
  private initialized = false

  constructor(name: string, config: ResolvedConfig, init: NastiEnvironmentInit = {}) {
    const options = config.environments[name]
    if (!options) {
      throw new Error(
        `[nasti] unknown environment "${name}" — declare it in config.environments`,
      )
    }
    this.name = name
    this.consumer = options.consumer
    this.mode = init.mode ?? (config.command === 'build' ? 'build' : 'dev')
    this.config = config
    this.options = options
    this.hot = init.hot ?? createNoopHotChannel()
    this.devToolsObserver = init.devToolsObserver
    this.moduleGraph = new ModuleGraph(name)
    this.candidatePlugins = init.plugins ?? config.plugins
    this.pluginApi = init.pluginApi ?? getPluginApi(config)
  }

  /** 过滤插件并建 per-env PluginContainer */
  async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    try {
      this.plugins = resolveEnvironmentPlugins(this, this.candidatePlugins)
      this.pluginContainer = new PluginContainer(
        { ...this.config, plugins: this.plugins },
        this,
        this.devToolsObserver,
      )
      if (this.options.driver) {
        const claimed: Array<{ plugin: NastiPlugin; driver: EnvironmentDriver }> = []
        for (const plugin of this.plugins) {
          const driver = await plugin.createEnvironmentDriver?.(this, this.pluginApi)
          if (driver) claimed.push({ plugin, driver })
        }
        if (claimed.length === 0) {
          throw new Error(
            `[nasti] environment "${this.name}" requested driver ` +
              `"${this.options.driver}", but no plugin provided it`,
          )
        }
        if (claimed.length > 1) {
          throw new Error(
            `[nasti] environment "${this.name}" was claimed by multiple drivers: ` +
              claimed.map(({ plugin, driver }) => `${plugin.name} (${driver.name})`).join(', '),
          )
        }
        this.driver = claimed[0].driver
        debug?.(`env "${this.name}" uses driver "${this.driver.name}"`)
      }
      debug?.(`env "${this.name}" initialized (${this.plugins.length} plugins)`)
    } catch (error) {
      this.initialized = false
      throw error
    }
  }

  getDriverContext(): EnvironmentDriverContext {
    return {
      environment: this,
      config: this.config,
      api: this.pluginApi,
      logger: this.config.logger,
    }
  }

  configureDevPipeline(
    transformRequest: (url: string) => Promise<{ code: string; map?: unknown } | null>,
  ): void {
    this.transformRequestHandler = transformRequest
  }

  async transformRequest(url: string): Promise<{ code: string; map?: unknown } | null> {
    if (!this.transformRequestHandler) {
      throw new Error(
        `[nasti] environment "${this.name}" does not have an initialized dev transform pipeline`,
      )
    }
    return this.transformRequestHandler(url)
  }

  setCssModule(module: EnvironmentCssModule): void {
    this.cssModules.set(module.id, { ...module })
  }

  getCssModule(id: string): EnvironmentCssModule | undefined {
    const module = this.cssModules.get(id)
    return module ? { ...module } : undefined
  }

  getCssModules(): Readonly<Record<string, EnvironmentCssModule>> {
    return Object.freeze(
      Object.fromEntries(
        [...this.cssModules].map(([id, module]) => [id, { ...module }]),
      ),
    )
  }

  setAssetModule(id: string, fileName: string): void {
    this.assetModules.set(id, fileName)
  }

  getAssetModules(): Readonly<Record<string, string>> {
    return Object.freeze(Object.fromEntries(this.assetModules))
  }

  setBuildMetadata(metadata: EnvironmentBuildMetadata): void {
    const { entries: currentEntries, ...currentMetadata } = this.buildMetadata
    const { entries, ...nextMetadata } = metadata
    this.buildMetadata = {
      ...currentMetadata,
      ...nextMetadata,
      ...(currentEntries || entries
        ? { entries: { ...currentEntries, ...entries } }
        : {}),
    }
  }

  getBuildMetadata(): EnvironmentBuildMetadata {
    const { entries, ...metadata } = this.buildMetadata
    return {
      ...metadata,
      ...(entries ? { entries: { ...entries } } : {}),
    }
  }

  async close(): Promise<void> {
    try {
      await this.driver?.close?.(this.getDriverContext())
    } finally {
      await this.hot.close?.()
    }
  }
}

/** 按 applyToEnvironment 过滤环境插件（未声明 = 应用于所有环境） */
export function resolveEnvironmentPlugins(
  environment: EnvironmentInstance,
  plugins: NastiPlugin[],
): NastiPlugin[] {
  return plugins.filter((p) => {
    if (!p.applyToEnvironment) return true
    try {
      return p.applyToEnvironment(environment)
    } catch (err: any) {
      environment.config.logger.error(
        `[nasti] plugin "${p.name}" applyToEnvironment threw: ${err.message}`,
        { error: err },
      )
      return false
    }
  })
}
