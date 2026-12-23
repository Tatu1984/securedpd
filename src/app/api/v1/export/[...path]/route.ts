import { NextResponse, type NextRequest } from 'next/server'
import { readState, execute } from '@/securedpd/server/engine'
import { contextFor, errorResponse } from '@/securedpd/server/http'
import { requireApiKey } from '@/securedpd/server/api-keys'
import { auditPage } from '@/securedpd/server/db'
import type { AuditRecord } from '@/securedpd/data/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// SIEM feed (AUD-013): audit records after a sequence number, oldest first, with their hash-chain fields so
// the receiver can verify nothing was altered or left out. JSON (default) or CEF lines (?format=cef).

const cefEsc = (s: unknown, header = false) => String(s ?? '').replace(/\\/g, '\\\\').replace(header ? /\|/g : /=/g, header ? '\\|' : '\\=').replace(/[\r\n]+/g, ' ')
const SEV: Record<string, number> = { denied: 6, failure: 7, success: 3 }

function cef(a: AuditRecord) {
  const ext = {
    rt: new Date(a.at).getTime(), suser: a.actor.name, suid: a.actor.id, spriv: a.actor.role, src: a.ip, outcome: a.result,
    cs1Label: 'entityType', cs1: a.entity.type, cs2Label: 'entityId', cs2: a.entity.id, cs3Label: 'entity', cs3: a.entity.label,
    cs4Label: 'reason', cs4: a.reason ?? '', cs5Label: 'hash', cs5: a.hash, cs6Label: 'prevHash', cs6: a.prevHash, cn1Label: 'seq', cn1: a.seq,
  }
  return `CEF:0|Infinititech|SecuredPD|1.0|${cefEsc(a.action, true)}|${cefEsc(`${a.action} ${a.entity.label}`, true)}|${SEV[a.result] ?? 3}|${Object.entries(ext).map(([k, v]) => `${k}=${cefEsc(v)}`).join(' ')}`
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const path = (await params).path.join('/')
  try {
    if (path === 'cameras') return cameras(req)
    if (path === 'metrics') return metrics(req)
    if (path === 'audit-anchors') {
      // Signed chain heads and the public key, so the SIEM or an auditor can check the chain independently.
      await requireApiKey(req, 'audit:read')
      const { exportAnchors } = await import('@/securedpd/server/anchors')
      return NextResponse.json(await exportAnchors())
    }
    if (path !== 'audit') return NextResponse.json({ error: 'Not found', endpoints: ['audit', 'audit-anchors', 'cameras', 'metrics'] }, { status: 404 })
    const key = await requireApiKey(req, 'audit:read')
    const after = Math.max(0, Number(req.nextUrl.searchParams.get('after') ?? 0) || 0)
    const limit = Math.min(1000, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? 500) || 500))
    const mem = await readState((d) => ({ first: d.audit[0]?.seq ?? 1, list: d.audit.filter((a) => a.seq > after).slice(0, limit), last: d.audit.length ? d.audit[d.audit.length - 1].seq : 0 }))
    // A receiver catching up from before the in-memory window reads from the archive (Postgres).
    const records = after + 1 < mem.first ? await auditPage({ after, limit }) : mem.list
    const last = mem.last
    const ctx = { ...contextFor(req, `system:integration (${key.name})`, null), deviceLabel: `API key ${key.prefix}…`, deviceId: key.id }
    execute('ingest.keyUsed', [key.id], ctx, { internal: true }).catch(() => {})
    const next = records.length ? records[records.length - 1].seq : after
    if (req.nextUrl.searchParams.get('format') === 'cef') {
      return new NextResponse(records.map(cef).join('\n') + (records.length ? '\n' : ''), { headers: { 'content-type': 'text/plain; charset=utf-8', 'x-next-after': String(next), 'x-more': String(next < last) } })
    }
    return NextResponse.json({ records, next, more: next < last })
  } catch (e) {
    return errorResponse(e)
  }
}

/** Camera list for analytics pipelines (Node-RED maps Metro camera indexes to these ids). No stream credentials. */
async function cameras(req: NextRequest) {
  await requireApiKey(req, 'cameras:read')
  const list = await readState((d) => d.cameras.filter((c) => !c.deletedAt).sort((a, b) => a.id.localeCompare(b.id)).map((c) => {
    const z = d.zones.find((x) => x.id === c.zoneId)
    return { id: c.id, name: c.name, kind: c.kind, status: c.status, location: c.location, zoneId: c.zoneId, zone: z?.name ?? null, accessPointId: c.accessPointId, analytics: c.analytics, slots: [] as unknown[] }
  }))
  return NextResponse.json(list)
}

/** Prometheus text exposition of live counts, for Prometheus to scrape (then Grafana). */
async function metrics(req: NextRequest) {
  await requireApiKey(req, 'metrics:read')
  const body = await readState((d) => {
    const lines: string[] = []
    const g = (name: string, help: string, rows: [Record<string, string>, number][]) => {
      lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`)
      for (const [labels, v] of rows) {
        const l = Object.entries(labels).map(([k, x]) => `${k}="${String(x).replace(/["\\\n]/g, '_')}"`).join(',')
        lines.push(`${name}${l ? `{${l}}` : ''} ${v}`)
      }
    }
    const count = <T,>(list: T[], key: (x: T) => string) => { const m = new Map<string, number>(); for (const x of list) m.set(key(x), (m.get(key(x)) ?? 0) + 1); return [...m.entries()] }
    const live = d.presence.filter((p) => !p.deletedAt)
    g('securedpd_people_on_site', 'Employees currently on site', [[{}, live.filter((p) => p.personId).length]])
    g('securedpd_visitors_on_site', 'Visitors currently on site', [[{}, live.filter((p) => p.visitId).length]])
    g('securedpd_presence', 'People by confidence of their last sighting', count(live, (p) => p.confidence).map(([k, v]) => [{ confidence: k }, v]))
    g('securedpd_incidents_open', 'Open incidents by severity', count(d.incidents.filter((i) => !i.deletedAt && !['closed', 'false_positive', 'confirmed'].includes(i.status)), (i) => i.severity).map(([k, v]) => [{ severity: k }, v]))
    g('securedpd_cameras', 'Cameras by status', count(d.cameras.filter((c) => !c.deletedAt), (c) => c.status).map(([k, v]) => [{ status: k }, v]))
    g('securedpd_access_points', 'Doors and gates by status', count(d.accessPoints.filter((a) => !a.deletedAt), (a) => a.status).map(([k, v]) => [{ status: k }, v]))
    g('securedpd_vehicle_sessions', 'Vehicle gate sessions held in the current window, by decision', count(d.vehicleSessions, (v) => v.status).map(([k, v]) => [{ status: k }, v]))
    g('securedpd_sessions_active', 'Signed-in sessions by channel', count(d.sessions.filter((s) => !s.endedAt), (s) => s.channel).map(([k, v]) => [{ channel: k }, v]))
    g('securedpd_risks_open', 'Open account-risk detections', [[{}, d.risks.filter((r) => r.status === 'open').length]])
    g('securedpd_audit_records', 'Records in the audit trail', [[{}, d.audit.length ? d.audit[d.audit.length - 1].seq : 0]])
    return lines.join('\n') + '\n'
  })
  return new NextResponse(body, { headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' } })
}
