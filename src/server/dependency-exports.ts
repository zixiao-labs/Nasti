import fs from 'node:fs'
import path from 'node:path'
import { parseSync, Visitor, type ParseResult } from 'rolldown/utils'
import type { OutputChunk } from 'rolldown'
import type { ResolvedConfig } from '../types.js'
import { resolveClientDependency, resolveClientDependencySync } from '../core/client-resolve.js'
import { findNearestPackageRoot, isUnderRoot, resolveDevFile } from './fs-allow.js'

const identifier = /^[a-zA-Z_$][\w$]*$/
type StaticExportEntry = ParseResult['module']['staticExports'][number]['entries'][number]

/**
 * Share context singletons between pkg and pkg/sub only when the subpath is
 * purely a re-export of the same bindings. Never import either entry in Node to
 * compare values: even a failed import can already have run side effects.
 */
export async function tryGenerateSubpathShim(
  entry: string,
  config: ResolvedConfig,
): Promise<string | null> {
  if (!entry.includes(`${path.sep}node_modules${path.sep}`) || !/\.m?[jt]s$/.test(entry))
    return null
  const dir = findNearestPackageRoot(entry)
  if (!dir) return null
  const manifest = resolveDevFile(path.join(dir, 'package.json'), config.root)
  if (!manifest) return null
  const { name } = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  if (typeof name !== 'string' || !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)) return null
  const resolved = await resolveClientDependency(config.root, config.resolve, name, entry)
  const main = resolved && resolveDevFile(resolved, config.root)
  if (!main || main === entry || !isUnderRoot(main, dir)) return null

  const sub = parseSync(entry, fs.readFileSync(entry, 'utf8'))
  if (
    sub.errors.length ||
    !sub.program.body.every(
      (node) => node.type === 'ExportNamedDeclaration' && node.source && node.specifiers.length,
    )
  )
    return null
  const parent = parseSync(main, fs.readFileSync(main, 'utf8'))
  if (parent.errors.length) return null
  const mainExports = new Map(
    parent.module.staticExports.flatMap((statement) =>
      statement.entries.map((binding) => [binding.exportName.name, binding] as const),
    ),
  )
  const target = (binding: StaticExportEntry, from: string) => {
    const spec = binding.moduleRequest?.value
    return spec && resolveClientDependencySync(config.root, config.resolve, spec, from)
  }
  const names: string[] = []
  for (const statement of sub.module.staticExports) {
    for (const binding of statement.entries) {
      const key = binding.exportName.name
      const other = mainExports.get(key)
      if (!key || !identifier.test(key) || !other || other.isType || binding.isType) return null
      const source = target(binding, entry)
      if (!source || !binding.importName.name) return null
      if (source === main) {
        if (binding.importName.name !== key) return null
      } else if (
        binding.importName.name !== other.importName.name ||
        source !== target(other, main)
      ) {
        return null
      }
      names.push(key)
    }
  }
  if (!names.length) return null
  const fromRoot = await resolveClientDependency(config.root, config.resolve, name)
  const url = `/@modules/${name}` + (fromRoot === main ? '' : `?id=${encodeURIComponent(main)}`)
  return `export { ${names.join(', ')} } from ${JSON.stringify(url)};\n`
}

/** Rolldown tracks exports.foo and forwarded exports, but not all literal
 * module.exports objects or defineProperty getters. Inspect syntax, not values. */
function collectCjsNames(code: string, names: Set<string>): void {
  if (!code.includes('module.exports') && !code.includes('Object.defineProperty')) return
  const parsed = parseSync('entry.js', code)
  if (parsed.errors.length) return
  const text = (node: { start: number; end: number }) => code.slice(node.start, node.end)
  new Visitor({
    AssignmentExpression({ left, right }) {
      if (text(left) === 'module.exports' && right.type === 'ObjectExpression') {
        for (const prop of right.properties) {
          if (prop.type !== 'Property' || prop.computed) continue
          if (prop.key.type === 'Identifier') names.add(prop.key.name)
          if (prop.key.type === 'Literal' && typeof prop.key.value === 'string')
            names.add(prop.key.value)
        }
      } else if (
        left.type === 'MemberExpression' &&
        text(left.object) === 'module.exports' &&
        !left.computed &&
        left.property.type === 'Identifier'
      ) {
        names.add(left.property.name)
      }
    },
    CallExpression({ callee, arguments: args }) {
      const [object, key] = args
      if (
        text(callee) === 'Object.defineProperty' &&
        object &&
        ['exports', 'module.exports'].includes(text(object)) &&
        key?.type === 'Literal' &&
        typeof key.value === 'string'
      )
        names.add(key.value)
    },
  }).visit(parsed.program)
}

export function injectCjsNamedExports(code: string, chunk: OutputChunk): string {
  if (!chunk.facadeModuleId || !code.includes('__commonJSMin')) return code
  const entry = chunk.modules[chunk.facadeModuleId]
  const source = entry?.code
  if (!source?.includes('__commonJSMin')) return code
  return code.replace(/\nexport default (require_[\w$]+\(\));?\s*$/, (_, call) => {
    const names = new Set(entry.renderedExports)
    collectCjsNames(source, names)
    // Only the browser calls the generated wrapper. Alias exports so even a
    // property named "class" doesn't become a reserved local binding.
    const lines = [
      `const __nasti_cjs = ${call};`,
      `export default __nasti_cjs?.__esModule === true && "default" in __nasti_cjs ? __nasti_cjs.default : __nasti_cjs;`,
    ]
    for (const name of names) {
      if (name === 'default' || name === '__esModule' || !identifier.test(name)) continue
      const local = `__nasti_cjs_${lines.length}`
      lines.push(
        `const ${local} = __nasti_cjs?.[${JSON.stringify(name)}]; export { ${local} as ${name} };`,
      )
    }
    return '\n' + lines.join('\n') + '\n'
  })
}
