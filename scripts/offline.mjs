// Bundle the static build into a portable local HTML file. No server or CDN.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const load = (file) => readFile(join(root, file), 'utf8')
const require = createRequire(import.meta.url)
const dom = createRequire(require.resolve('react-dom'))
const shape = createRequire(require.resolve('d3-shape'))
const components = [
  ['react', require.resolve('react')],
  ['react-dom', require.resolve('react-dom')],
  ['scheduler', dom.resolve('scheduler')],
  ['lucide-react', require.resolve('lucide-react/package.json')],
  ['@radix-ui/colors', require.resolve('@radix-ui/colors')],
  ['IBM Plex Sans', require.resolve('@fontsource-variable/ibm-plex-sans/package.json')],
  ['d3-shape', join(dirname(require.resolve('d3-shape')), '..', 'package.json')],
  ['d3-path', join(dirname(shape.resolve('d3-path')), '..', 'package.json')],
]
const notices = [
  await load('LICENSE'),
  'EnergyStorageLab v1.1.0\n' + (await load('src/core/eslab/LICENSE')),
]
for (const [name, entry] of components) {
  const license = await readFile(join(dirname(entry), 'LICENSE'), 'utf8')
  notices.push(name + '\n\n' + license.trim())
}
const disclaimer = notices.join('\n\n==========\n\n')
const svg =
  'data:image/svg+xml;base64,' + (await readFile(join(root, 'dist', 'mark.svg'))).toString('base64')
let doc = await load('dist/index.html')
const tag = /<script [^>]*src="([^"]+)"[^>]*><\/script>/,
  style = /<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/
if (!tag.test(doc) || !style.test(doc)) throw Error('Expected a single Vite entry and stylesheet.')
const js = await load('dist/' + tag.exec(doc)[1])
const css = await load('dist/' + style.exec(doc)[1])
// Before inlining JS, since it includes a separate report HTML document.
// Preserve the original license text including double hyphens.
doc = doc.replace(
  '</body>',
  () =>
    '<pre hidden id="licenses">' +
    disclaimer.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
    '</pre>\n</body>',
)
doc = doc
  .replace(style, () => '<style>' + css + '</style>')
  .replace(
    tag,
    () => '<script type="module">' + js.replaceAll('</script', '<\\/script') + '</script>',
  )
  .replaceAll('./mark.svg', svg)
if (
  /(?:src|href)="\.\/assets\//.test(doc) ||
  !doc.includes(svg) ||
  /url\(["']?(?!data:)[^)]*\.woff/.test(css)
)
  throw Error('Unresolved local asset')
await mkdir(join(root, 'release'), { recursive: true })
const artifact = 'WattShift.html'
const digest = createHash('sha256').update(doc, 'utf8').digest('hex')
await writeFile(join(root, 'release', artifact), doc)
await writeFile(join(root, 'release/SHA256SUMS.txt'), digest + '  ' + artifact + '\n')
await writeFile(join(root, 'dist/NOTICE.txt'), disclaimer)
await writeFile(join(root, 'dist/.nojekyll'), '')
console.log('Portable release/WattShift.html · ' + Buffer.byteLength(doc) + ' bytes')
console.log('SHA-256 ' + digest)
