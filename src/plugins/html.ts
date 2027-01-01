// HTML 入口处理插件 - index.html 处理与脚本注入
import path from 'node:path'
import fs from 'node:fs'
import { parse, parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import type { NastiPlugin, ResolvedConfig, HtmlTagDescriptor } from '../types.js'
import { joinPublicPath } from '../core/build-app-context.js'
import { isPublicFile } from '../core/public-dir.js'

/** 运行在用户脚本之前、安装 React Fast Refresh 全局钩子的 preamble。 */
const REACT_REFRESH_HTML_PREAMBLE = `
import RefreshRuntime from "/@react-refresh";
RefreshRuntime.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (type) => type;
window.__vite_plugin_react_preamble_installed__ = true;
`.trim()

const URL_ATTRIBUTES = new Map([
  ['script', ['src']],
  ['link', ['href']],
  ['a', ['href']],
  ['img', ['src', 'srcset']],
  ['source', ['src', 'srcset']],
  ['audio', ['src']],
  ['video', ['src', 'poster']],
  ['iframe', ['src']],
])

interface HtmlUrl {
  tag: string
  attr: string
  value: string
  quote: string
  start: number
  end: number
}

function* htmlElements(root: DefaultTreeAdapterTypes.ParentNode) {
  const nodes = root.childNodes.slice()
  while (nodes.length) {
    const node = nodes.pop()!
    if (!('tagName' in node)) continue
    yield node
    const children = 'content' in node ? node.content.childNodes : node.childNodes
    for (const child of children) nodes.push(child)
  }
}

/** Let the HTML parser identify tags, but edit only the original value spans.
 * Serializing the tree would also change whitespace, entities and quoting. */
function htmlUrls(html: string, includeNoscript = false) {
  const urls: HtmlUrl[] = []
  function collect(node: DefaultTreeAdapterTypes.Element, offset: number) {
    const tag = node.tagName
    const attributes = URL_ATTRIBUTES.get(tag)
    if (!attributes) return
    for (const { name: attr, value, namespace } of node.attrs) {
      if (namespace || !attributes.includes(attr)) continue
      const location = node.sourceCodeLocation?.attrs?.[attr]
      if (!location) continue
      const startOffset = offset + location.startOffset
      const endOffset = offset + location.endOffset
      const prefix = /^[^=]+=\s*(["']?)/.exec(html.slice(startOffset, endOffset))
      if (!prefix) continue
      const start = startOffset + prefix[0].length
      const quote = prefix[1]
      const end = endOffset - quote.length
      urls.push({ tag, attr, value, quote, start, end })
    }
  }

  // Entry discovery and rewriting must see the same script-enabled document.
  // Parse fallback markup in isolation so it cannot consume subsequent tags.
  const options = { sourceCodeLocationInfo: true }
  for (const node of htmlElements(parse(html, options))) {
    collect(node, 0)
    if (!includeNoscript || node.tagName !== 'noscript') continue
    const text = node.childNodes[0]
    if (text?.nodeName !== '#text' || !text.sourceCodeLocation) continue
    const { startOffset, endOffset } = text.sourceCodeLocation
    const fragment = parseFragment(html.slice(startOffset, endOffset), {
      ...options,
      scriptingEnabled: false,
    })
    for (const child of htmlElements(fragment)) {
      if (child.tagName !== 'script') collect(child, startOffset)
    }
  }
  // HTML tree order can differ from source order (e.g. inside a table).
  return urls.sort((a, b) => a.start - b.start)
}

/** parse5 decodes character references, including quotes and unquoted spaces. */
function escapeHtmlUrl(value: string, quote: string): string {
  const escaped = value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#13;')
  if (quote === '"') return escaped.replaceAll('"', '&quot;')
  if (quote === "'") return escaped.replaceAll("'", '&#39;')
  return escaped.replace(/[\t\n\f "'`=]/g, (char) => `&#${char.charCodeAt(0)};`)
}

export function resolveHtmlEntries(config: ResolvedConfig, html: string): string[] {
  const entries: string[] = []
  for (const { tag, value } of htmlUrls(html)) {
    if (tag !== 'script') continue
    const script = resolveHtmlScript(config, value)
    if (script && !script.publicUrl) entries.push(script.entry)
  }
  return entries
}

/** Resolve scripts against the input HTML, even though the build emits index.html at the root. */
function resolveHtmlScript(config: ResolvedConfig, src: string) {
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(src)) return
  const pathname = src.split(/[?#]/, 1)[0]
  if (!pathname) return
  const htmlFile = config.environments.client?.html
  const entry = pathname.startsWith('/')
    ? path.resolve(config.root, pathname.slice(1))
    : path.resolve(htmlFile ? path.dirname(htmlFile) : config.root, pathname)
  const relative = path.relative(config.root, entry).split(path.sep).join('/')
  const publicUrl = isPublicFile(config.root, relative)
    ? relative + src.slice(pathname.length)
    : null
  return { entry, publicUrl }
}

/** Resolve each original URL exactly once: a rebased public URL can itself
 * look like an entry, and a generated chunk URL must never be rewritten. */
export function rewriteHtmlUrls(
  html: string,
  config: ResolvedConfig,
  entryFileNames: ReadonlyMap<string, string>,
): string {
  const build = config.command === 'build'
  const rebaseAssets = build && config.base !== '/'
  function rebase(url: string) {
    return url.startsWith('/') && !url.startsWith('//') && isPublicFile(config.root, url)
      ? joinPublicPath(config.base, url)
      : url
  }

  let output = ''
  let cursor = 0
  for (const { tag, attr, value, quote, start, end } of htmlUrls(html, rebaseAssets)) {
    let url = value
    if (tag === 'script') {
      const script = resolveHtmlScript(config, value)
      if (!script) continue
      if (script.publicUrl) {
        if (build) url = joinPublicPath(config.base, script.publicUrl)
      } else {
        const fileName = entryFileNames.get(script.entry)
        if (fileName) url = (build ? config.base : '/') + fileName
      }
    } else if (rebaseAssets) {
      // Only trailing commas delimit srcset candidates; commas inside a
      // data URL or query string are part of the URL.
      url =
        attr === 'srcset'
          ? value.replace(/[^,\s]\S*/g, (token) => {
              const candidate = token.replace(/,+$/, '')
              return rebase(candidate) + token.slice(candidate.length)
            })
          : rebase(value)
    }
    if (url === value) continue
    output += html.slice(cursor, start) + escapeHtmlUrl(url, quote)
    cursor = end
  }
  return output + html.slice(cursor)
}

export function htmlPlugin(config: ResolvedConfig): NastiPlugin {
  return {
    name: 'nasti:html',
    enforce: 'post',

    transformIndexHtml(html) {
      const tags: HtmlTagDescriptor[] = []

      if (config.command === 'serve') {
        const isReactLike = config.framework === 'react'

        // 先装 Fast Refresh 钩子（必须在任何用户模块之前，因为 JSX 模块 wrapper
        // 会校验 window.__vite_plugin_react_preamble_installed__）
        if (isReactLike) {
          tags.push({
            tag: 'script',
            attrs: { type: 'module' },
            children: REACT_REFRESH_HTML_PREAMBLE,
            injectTo: 'head-prepend',
          })
        }

        // HMR 客户端（内置 createHotContext 命名导出，供模块 wrapper 调用）
        tags.push({
          tag: 'script',
          attrs: { type: 'module', src: '/@nasti/client' },
          injectTo: 'head-prepend',
        })
      }

      return { html, tags }
    },
  }
}

/** 处理 HTML，注入标签并重写 script src */
export function processHtml(html: string, tags: HtmlTagDescriptor[]): string {
  const headPrepend = tags.filter((t) => t.injectTo === 'head-prepend')
  const head = tags.filter((t) => t.injectTo === 'head' || !t.injectTo)
  const bodyPrepend = tags.filter((t) => t.injectTo === 'body-prepend')
  const body = tags.filter((t) => t.injectTo === 'body')

  if (headPrepend.length) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n${serializeTags(headPrepend)}`)
  }
  if (head.length) {
    html = html.replace(/<\/head>/i, `${serializeTags(head)}\n</head>`)
  }
  if (bodyPrepend.length) {
    html = html.replace(/<body([^>]*)>/i, `<body$1>\n${serializeTags(bodyPrepend)}`)
  }
  if (body.length) {
    html = html.replace(/<\/body>/i, `${serializeTags(body)}\n</body>`)
  }

  return html
}

function serializeTags(tags: HtmlTagDescriptor[]): string {
  return tags.map(serializeTag).join('\n')
}

function serializeTag(tag: HtmlTagDescriptor): string {
  const attrs = tag.attrs
    ? ' ' +
      Object.entries(tag.attrs)
        .map(([k, v]) => (v === true ? k : `${k}="${v}"`))
        .join(' ')
    : ''
  const children =
    typeof tag.children === 'string'
      ? tag.children
      : tag.children
        ? serializeTags(tag.children)
        : ''

  const selfClosing = ['link', 'meta', 'br', 'hr', 'img', 'input'].includes(tag.tag)
  if (selfClosing && !children) {
    return `  <${tag.tag}${attrs} />`
  }
  return `  <${tag.tag}${attrs}>${children}</${tag.tag}>`
}

/** 读取 HTML 入口文件；htmlFile 可为相对 root 或绝对路径。 */
export async function readHtmlFile(
  root: string,
  htmlFile: string = 'index.html',
): Promise<string | null> {
  const htmlPath = path.isAbsolute(htmlFile) ? htmlFile : path.resolve(root, htmlFile)
  if (!fs.existsSync(htmlPath)) return null
  return fs.readFileSync(htmlPath, 'utf-8')
}
