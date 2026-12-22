import { NextResponse, type NextRequest } from 'next/server'
import { execute, readState } from '@/securedpd/server/engine'
import { contextFor, errorResponse } from '@/securedpd/server/http'
import { requireApiKey } from '@/securedpd/server/api-keys'
import { resolveIngestPath, atomicWrite, removeFile } from '@/lib/streaming/ingest-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Live video from the edge agent: ffmpeg uploads HLS playlists and segments over outbound HTTP (works behind
// NAT). PUT/POST/DELETE /api/v1/ingest/video/<cameraId>/<file>, with an API key that has the video:write
// scope. <cameraId> is the SecuredPD camera id. Playback is /api/v1/media/<cameraId>/index.m3u8 (signed in).

const MAX = 25 * 1024 * 1024 // per file
const streamDir = (cameraId: string) => `spd_${cameraId}`

async function target(req: NextRequest, parts: string[]) {
  const key = await requireApiKey(req, 'video:write')
  if (parts.length !== 2) throw Object.assign(new Error('Path must be /<cameraId>/<file>'), { kind: 'validation' })
  const [cameraId, file] = parts
  const exists = await readState((d) => d.cameras.some((c) => c.id === cameraId && !c.deletedAt))
  if (!exists) throw Object.assign(new Error(`Unknown camera ${cameraId} — use the SecuredPD camera id`), { kind: 'validation' })
  const resolved = resolveIngestPath(streamDir(cameraId), file)
  if (!resolved.ok) throw Object.assign(new Error('Only .m3u8, .ts, .m4s and .mp4 file names are accepted'), { kind: 'validation' })
  return { key, cameraId, file, full: resolved.full }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const t = await target(req, (await params).path)
    const len = Number(req.headers.get('content-length') ?? 0)
    if (len > MAX) return NextResponse.json({ error: 'File too large (25 MB max)' }, { status: 413 })
    const body = Buffer.from(await req.arrayBuffer())
    if (body.length > MAX) return NextResponse.json({ error: 'File too large (25 MB max)' }, { status: 413 })
    await atomicWrite(t.full, body)
    if (t.file.endsWith('.m3u8')) {
      const ctx = { ...contextFor(req, `system:integration (${t.key.name})`, null), deviceLabel: `API key ${t.key.prefix}…`, deviceId: t.key.id }
      execute('ingest.videoArrived', [t.cameraId], ctx, { internal: true }).catch(() => {})
      execute('ingest.keyUsed', [t.key.id], ctx, { internal: true }).catch(() => {})
    }
    return new NextResponse(null, { status: 201 })
  } catch (e) {
    return errorResponse(e)
  }
}
// Some ffmpeg builds POST rather than PUT.
export const POST = PUT

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const t = await target(req, (await params).path)
    await removeFile(t.full)
    return new NextResponse(null, { status: 204 })
  } catch (e) {
    return errorResponse(e)
  }
}
