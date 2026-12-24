#!/usr/bin/env node
// The console and the API share one set of business rules: data model, actions, services and the simulation
// (src/securedpd/{data,services,sim,lib}). The API repo (securedpd-api) owns them; this repo keeps an exact copy,
// because in the browser each action becomes a call to the API (src/securedpd/data/action.ts).
//
//   node scripts/sync-shared.mjs           copy the shared folders from the API repo into this one
//   node scripts/sync-shared.mjs --check   fail if the copies differ (run before committing or deploying)
//
// The API repo is looked for at ../securedpd-api, or wherever SPD_API_DIR points.
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const API = path.resolve(process.env.SPD_API_DIR ?? path.join(ROOT, '..', 'securedpd-api'))
const SHARED = ['src/securedpd/data', 'src/securedpd/services', 'src/securedpd/sim', 'src/securedpd/lib']
const check = process.argv.includes('--check')

if (!fs.existsSync(path.join(API, 'src/securedpd/server'))) {
  console.error(`securedpd-api not found at ${API} (set SPD_API_DIR)`)
  process.exit(2)
}
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => fs.statSync(path.join(dir, f)).isFile()).map(String).sort() : [])

let differences = 0
for (const rel of SHARED) {
  const from = path.join(API, rel), to = path.join(ROOT, rel)
  const a = list(from), b = list(to)
  for (const f of new Set([...a, ...b])) {
    const src = path.join(from, f), dst = path.join(to, f)
    const same = fs.existsSync(src) && fs.existsSync(dst) && fs.readFileSync(src).equals(fs.readFileSync(dst))
    if (same) continue
    differences++
    if (check) { console.log(`differs: ${rel}/${f}`); continue }
    if (fs.existsSync(src)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); console.log(`updated: ${rel}/${f}`) }
    else { fs.rmSync(dst); console.log(`removed: ${rel}/${f}`) }
  }
}
if (check && differences) { console.error(`${differences} shared file(s) differ from securedpd-api: run pnpm sync-shared`); process.exit(1) }
console.log(differences ? `${differences} file(s) synced from ${API}` : 'shared code matches securedpd-api')
