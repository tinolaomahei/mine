// Turns the Lucide icons the window uses into plain SVG paths for the phone
// (resources/mobile-icons.json: name → path data). mine sends a page's icons
// along with it, so any icon works without the app knowing it beforehand.
// Run again after updating lucide-react: node scripts/mobile-icons.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(import.meta.dirname, '..', 'node_modules', 'lucide-react', 'dist', 'esm', 'icons')
const n = Number
const path = ([tag, a]) => {
  switch (tag) {
    case 'path':
      return a.d
    case 'line':
      return `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`
    case 'polyline':
    case 'polygon':
      return `M${a.points.trim().split(/[\s,]+/).join(' ')}${tag === 'polygon' ? 'z' : ''}`
    case 'circle':
    case 'ellipse': {
      const rx = n(a.rx ?? a.r)
      const ry = n(a.ry ?? a.r)
      return `M${n(a.cx) - rx} ${a.cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`
    }
    case 'rect': {
      const [x, y, w, h] = [n(a.x ?? 0), n(a.y ?? 0), n(a.width), n(a.height)]
      const r = Math.min(n(a.rx ?? a.ry ?? 0), w / 2, h / 2)
      if (!r) return `M${x} ${y}h${w}v${h}h${-w}z`
      const c = (dx, dy) => `a${r} ${r} 0 0 1 ${dx} ${dy}`
      return `M${x + r} ${y}h${w - 2 * r}${c(r, r)}v${h - 2 * r}${c(-r, r)}h${-(w - 2 * r)}${c(-r, -r)}v${-(h - 2 * r)}${c(r, -r)}z`
    }
  }
  throw new Error(`An icon has a <${tag}>, which this can't turn into a path`)
}

const out = {}
for (const f of readdirSync(dir).filter((x) => x.endsWith('.mjs')).sort()) {
  const src = readFileSync(join(dir, f), 'utf8')
  const m = /const __iconData = (\{[\s\S]*?\n\});/.exec(src)
  if (!m) continue // an alias file, re-exporting another
  const icon = new Function(`return ${m[1]}`)()
  const paths = icon.node.map(path)
  for (const name of [icon.name, ...(icon.aliases ?? [])]) out[name] ??= paths
}
writeFileSync(join(import.meta.dirname, '..', 'resources', 'mobile-icons.json'), JSON.stringify(out) + '\n')
console.log(`${Object.keys(out).length} icons`)
