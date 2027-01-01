import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolve } from 'import-meta-resolve'

/**
 * Resolve an optional tool relative to the consuming workspace's package.json.
 * @returns The resolved module URL.
 * @throws An error with the original cause when resolution fails.
 */
export function resolveProjectImport(root: string, specifier: string): string {
  try {
    return resolve(specifier, pathToFileURL(path.join(root, 'package.json')).href)
  } catch (cause) {
    throw new Error(
      `[nasti] Cannot resolve "${specifier}" from ${root}. Install it in the consuming workspace.`,
      { cause },
    )
  }
}

/**
 * Import an optional tool from the consuming workspace and return its namespace.
 * Rejects on resolution, loading, or module evaluation errors.
 */
export async function importProjectPackage(root: string, specifier: string): Promise<any> {
  return import(resolveProjectImport(root, specifier))
}

// The private host and its route compiler must be validated as a pair.
const startCompilerVersions = new Map([
  ['1.173.3', '1.170.3'],
  ['1.173.1', '1.170.1'],
])

/**
 * Load Start's private compiler host and expose the route compiler as `compileRoute`.
 * Rejects on version mismatches or resolution, manifest reading/parsing, and
 * module loading/evaluation errors.
 */
export async function importStartCompiler(root: string): Promise<any> {
  const manifest = new URL(resolveProjectImport(root, '@tanstack/start-plugin-core/package.json'))
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  const routerVersion = startCompilerVersions.get(pkg.version)
  if (!routerVersion) {
    throw new Error(
      `[nasti:start] Expected @tanstack/start-plugin-core@${[...startCompilerVersions.keys()].join(' or ')}, received ${pkg.version}. ` +
        'The native compiler host contract must be revalidated before upgrading.',
    )
  }
  const routerManifest = new URL(resolve('@tanstack/router-plugin/package.json', manifest.href))
  const routerPkg = JSON.parse(fs.readFileSync(routerManifest, 'utf8'))
  if (routerPkg.version !== routerVersion) {
    throw new Error(
      `[nasti:start] Expected @tanstack/router-plugin@${routerVersion} for route isolation.`,
    )
  }
  const [host, compiler, routes, hmr, babelModule] = await Promise.all([
    import(new URL('./dist/esm/start-compiler/host.js', manifest).href),
    import(new URL('./dist/esm/start-compiler/compiler.js', manifest).href),
    import(new URL('./dist/esm/core/code-splitter/compilers.js', routerManifest).href),
    import(
      new URL('./dist/esm/core/code-splitter/plugins/framework-plugins.js', routerManifest).href
    ),
    import(resolve('@babel/core', routerManifest.href)),
  ])
  const babel = babelModule.default ?? babelModule
  return {
    ...host,
    detectKindsInCode: compiler.detectKindsInCode,
    compileRoute(options: any) {
      let lazy = false
      if (options.addHmr && /\bcreateLazyFileRoute\b/.test(options.code)) {
        // The pinned reference compiler recognizes createFileRoute, not the lazy
        // factory. Rename the local binding only; its imported runtime factory
        // remains createLazyFileRoute. Reuse upstream HMR/Refresh handling.
        const settings = {
          filename: options.filename,
          configFile: false,
          babelrc: false,
          parserOpts: { plugins: ['typescript', 'jsx'] },
        }
        const ast = babel.parseSync(options.code, settings)
        let renamed = false
        babel.traverse(ast, {
          ImportDeclaration(importPath: any) {
            if (
              !/^@tanstack\/(?:react|solid)-router$/.test(importPath.node.source.value) ||
              importPath.scope.hasBinding('createFileRoute')
            )
              return
            for (const specifier of importPath.node.specifiers) {
              if (
                specifier.type === 'ImportSpecifier' &&
                specifier.imported.name === 'createLazyFileRoute'
              ) {
                importPath.scope.rename(specifier.local.name, 'createFileRoute')
                renamed = true
              }
            }
          },
        })
        if (renamed) {
          lazy = true
          options = {
            ...options,
            code: babel.transformFromAstSync(ast, options.code, settings).code,
          }
        }
      }
      const result = routes.compileCodeSplitReferenceRoute(options)
      // LazyRoute stores its ID in options. Set the compatibility ID after the
      // initial HMR setup, so first loading a lazy route is not mistaken for an
      // update of the live route while its navigation is still in flight.
      return lazy && result
        ? { ...result, code: result.code + '\nRoute.id ??= Route.options.id;\n' }
        : result
    },
    routeHmrPlugins: hmr.getFrameworkHmrCompilerPlugins,
  }
}
