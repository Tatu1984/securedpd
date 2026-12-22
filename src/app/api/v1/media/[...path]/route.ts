import { NextResponse, type NextRequest } from 'next/server'
import { readState, personaOf } from '@/securedpd/server/engine'
import { errorResponse } from '@/securedpd/server/http'
import { requireSession } from '@/securedpd/server/caller'
import { mayWatchCameras } from '@/securedpd/server/policy'
import { resolveIngestPath, readFile } from '@/lib/streaming/ingest-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Live video playback for signed-in console users whose role may see cameras (and from an allowed network).
// GET /api/v1/media/<cameraId>/<file>

const TYPES: Record<string, string> = { m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t', m4s: 'video/iso.segment', mp4: 'video/mp4' }

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const s = await requireSession(req)
    const role = personaOf(s.pid)!.role
    if (!(await readState((d) => mayWatchCameras(d, role)))) return NextResponse.json({ error: 'Your role cannot view cameras' }, { status: 403 })
    const parts = (await params).path
    if (parts.length !== 2) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const [cameraId, file] = parts
    const resolved = resolveIngestPath(`spd_${cameraId}`, file)
    if (!resolved.ok) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const data = await readFile(resolved.full)
    if (!data) return NextResponse.json({ error: 'No live video for this camera' }, { status: 404 })
    const ext = file.split('.').pop()!.toLowerCase()
    return new NextResponse(new Uint8Array(data), {
      headers: {
        'Content-Type': TYPES[ext] ?? 'application/octet-stream',
        // Playlists change every few seconds; segments never do. Private: this is security footage.
        'Cache-Control': ext === 'm3u8' ? 'no-store' : 'private, max-age=3600, immutable',
      },
    })
  } catch (e) {
    return errorResponse(e)
  }
}
