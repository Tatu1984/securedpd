// Part of dr-drill.sh: signs in to the restored SecuredPD and compares it with the backup manifest.
import { readFileSync } from 'fs'
const [url, manifestFile] = process.argv.slice(2)
const m = JSON.parse(readFileSync(manifestFile, 'utf8').trim().split('\n').pop())
const fail = (msg) => { console.error('   FAIL: ' + msg); process.exit(1) }
const login = await fetch(url + '/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ personaId: 'p-cso' }) })
if (login.status !== 200) fail(`sign-in returned ${login.status}`)
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
const st = await (await fetch(url + '/api/v1/state', { headers: { cookie } })).json()
if (!st.db) fail('no state after sign-in')
console.log(`   signed in as the Chief Security Officer; ${st.db.employees.length} employees, ${st.db.incidents.length} incidents, ${st.db.vehicles.length} vehicles`)
const v = await (await fetch(url + '/api/v1/audit/verify-archive', { method: 'POST', headers: { cookie } })).json()
if (!v.chainOk) fail(`audit chain broken at #${v.brokenAtSeq}`)
if (!v.anchors?.ok) fail(`signed anchors: ${v.anchors?.problem}`)
if (m.auditHead && v.lastSeq < m.auditHead.seq) fail(`audit trail ends at #${v.lastSeq}, backup had #${m.auditHead.seq}`)
console.log(`   audit chain intact: ${v.checked} records; ${v.anchors.anchors} signed anchor(s) match`)
