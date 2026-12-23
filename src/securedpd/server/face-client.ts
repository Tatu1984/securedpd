import { BiometricError } from './biometrics'

// Client for the local face service (face-service/, default http://127.0.0.1:8091).

export interface FaceResult {
  box: { x: number; y: number; w: number; h: number }
  detScore: number
  quality: number
  liveness: number
  embedding: number[]
}

export async function analyzeImage(image: Buffer, contentType = 'image/jpeg'): Promise<{ faces: FaceResult[]; width: number; height: number }> {
  const url = process.env.FACE_URL ?? 'http://127.0.0.1:8091'
  const key = process.env.FACE_API_KEY ?? ''
  if (!key) throw new BiometricError('The face service is not configured (FACE_API_KEY)')
  const form = new FormData()
  form.append('image', new Blob([new Uint8Array(image)], { type: contentType }), 'capture.jpg')
  let r: Response
  try {
    r = await fetch(`${url}/analyze`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) })
  } catch {
    throw new BiometricError('The face service is not reachable — start it with scripts/gate-ai.sh start')
  }
  if (r.status === 400) throw new BiometricError('That photo could not be read')
  if (!r.ok) throw new BiometricError(`The face service refused the photo (${r.status})`)
  return r.json()
}

/** The main face, or why the photo can't be used. A second face at least 40% as large as the main one is refused. */
export function mainFace(faces: FaceResult[]): { face: FaceResult | null; reason: string | null } {
  if (!faces.length) return { face: null, reason: 'No face found — face the camera, in good light' }
  const area = (f: FaceResult) => f.box.w * f.box.h
  if (faces.length > 1 && area(faces[1]) >= 0.4 * area(faces[0])) return { face: null, reason: 'More than one face in the photo' }
  return { face: faces[0], reason: null }
}

/** Decodes a data URL (jpeg/png/webp), at most 4 MB. */
export function fromDataUrl(dataUrl: unknown): { buf: Buffer; type: string } {
  const m = typeof dataUrl === 'string' ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) : null
  if (!m) throw new BiometricError('Send the photo as a JPEG, PNG or WebP data URL')
  const buf = Buffer.from(m[2], 'base64')
  if (buf.length > 4 * 1024 * 1024) throw new BiometricError('Photo too large (4 MB max)')
  return { buf, type: m[1] }
}

export interface SceneResult {
  people: { box: { x: number; y: number; w: number; h: number }; score: number }[]
  faces: FaceResult[]
  health: { status: 'online' | 'degraded' | 'obstructed'; reason: string | null; brightness: number; sharpness: number; flat: number }
  width: number
  height: number
}

/** One CCTV snapshot: people, faces and image health (face service /scene). */
export async function analyzeScene(image: Buffer, contentType = 'image/jpeg'): Promise<SceneResult> {
  const url = process.env.FACE_URL ?? 'http://127.0.0.1:8091'
  const key = process.env.FACE_API_KEY ?? ''
  if (!key) throw new BiometricError('The face service is not configured (FACE_API_KEY)')
  const form = new FormData()
  form.append('image', new Blob([new Uint8Array(image)], { type: contentType }), 'snapshot.jpg')
  let r: Response
  try {
    r = await fetch(`${url}/scene`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30_000) })
  } catch {
    throw new BiometricError('The vision service is not reachable — start it with scripts/gate-ai.sh start')
  }
  if (r.status === 400) throw new BiometricError('That snapshot could not be read')
  if (r.status === 501) throw new BiometricError('The vision service has no person detector — update and restart it')
  if (!r.ok) throw new BiometricError(`The vision service refused the snapshot (${r.status})`)
  return r.json()
}
