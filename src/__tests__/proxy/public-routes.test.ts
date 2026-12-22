// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'
import { signToken } from '@/lib/auth/jwt'

const BASE = 'https://sparking.example.com'

describe('proxy: legacy SParking API', () => {
  beforeAll(() => { delete process.env.SPD_LEGACY_API })
  afterAll(() => { process.env.SPD_LEGACY_API = 'on' })
  it('is closed by default', async () => {
    const res = await proxy(new NextRequest(BASE + '/api/auth/register', { method: 'POST' }))
    expect(res.status).toBe(404)
  })
  it('leaves the SecuredPD API alone', async () => {
    const res = await proxy(new NextRequest(BASE + '/api/v1/health'))
    expect(res.status).not.toBe(404)
  })
})

// The remaining tests cover the legacy endpoints' behaviour when they are re-enabled.
beforeAll(() => { process.env.SPD_LEGACY_API = 'on' })
afterAll(() => { delete process.env.SPD_LEGACY_API })
const call = (path: string, method = 'GET', base = BASE) => proxy(new NextRequest(base + path, { method }))

describe('proxy: read-only data behind public pages', () => {
  it('lets anonymous GET /api/find-car through', async () => {
    const res = await call('/api/find-car?token=PMC1016')
    expect(res.status).not.toBe(401)
  })

  it('lets anonymous GET /api/parking-lots/:id/status through (kiosk)', async () => {
    const res = await call('/api/parking-lots/lot123/status')
    expect(res.status).not.toBe(401)
  })

  it('still requires auth for other parking-lot endpoints', async () => {
    const res = await call('/api/parking-lots/lot123')
    expect(res.status).toBe(401)
  })

  it('still requires auth for non-GET requests to /api/find-car', async () => {
    const res = await call('/api/find-car', 'POST')
    expect(res.status).toBe(401)
  })

  it('keeps rate limiting on /api/find-car', async () => {
    const res = await call('/api/find-car?plate=MH01AB1234')
    expect(res.headers.get('x-ratelimit-limit')).not.toBeNull()
  })
})

describe('proxy: login page for a signed-in user', () => {
  const signedInAt = async (url: string) => {
    const token = await signToken({ userId: 'u1', email: 'op@example.com', role: 'OPERATOR', organizationId: 'o1' })
    return proxy(new NextRequest(url, { headers: { cookie: `auth-token=${token}` } }))
  }

  it('returns to the page in ?from', async () => {
    const res = await signedInAt('http://localhost:3001/login?from=%2F')
    expect(res.headers.get('location')).toBe('http://localhost:3001/')
  })

  it('goes to the Command Centre without ?from', async () => {
    const res = await signedInAt('https://sparking.example.com/login')
    expect(res.headers.get('location')).toBe('https://sparking.example.com/command-centre')
  })

  it('ignores an off-site ?from', async () => {
    const res = await signedInAt('https://sparking.example.com/login?from=%2F%2Fevil.example.com')
    expect(res.headers.get('location')).toBe('https://sparking.example.com/command-centre')
  })
})
