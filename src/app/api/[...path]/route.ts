import type { NextRequest } from 'next/server'

/**
 * Pass-through to the SecuredPD API (the securedpd-api repo). Every /api/* request from the console, the phone app,
 * the gate and door stations goes to SPD_API_URL unchanged, and the answer (cookies and live streams included)
 * comes back as if this server had sent it. Browsers therefore only ever talk to this address: sign-in cookies stay
 * first-party and no cross-origin requests are needed.
 *
 * The caller's IP address (for the allowlist and the audit trail) is passed on in x-spd-client-ip, together with
 * SPD_EDGE_TOKEN, a secret shared with the API: the API trusts the address only when the secret matches.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// Live-update streams run until the API ends them (shortly before this limit); the browser then reconnects.
export const maxDuration = 300

const API = () => (process.env.SPD_API_URL ?? 'http://localhost:4100').replace(/\/$/, '')

// Headers that belong to this hop only, or that only this server may set.
const DROP_REQUEST = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'content-length', 'x-spd-client-ip', 'x-spd-edge']
const DROP_RESPONSE = ['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length', 'set-cookie']

/** The browser's address. On Vercel the platform sets x-forwarded-for itself; locally Next adds the socket address. */
function clientIp(req: NextRequest) {
  const chain = (req.headers.get('x-forwarded-for') ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  const ip = process.env.VERCEL ? (req.headers.get('x-real-ip') ?? chain[0]) : chain[chain.length - 1]
  return ip ?? '127.0.0.1'
}

async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params
  const url = `${API()}/api/${path.map(encodeURIComponent).join('/')}${req.nextUrl.search}`
  const headers = new Headers(req.headers)
  for (const h of DROP_REQUEST) headers.delete(h)
  headers.set('x-spd-client-ip', clientIp(req))
  if (process.env.SPD_EDGE_TOKEN) headers.set('x-spd-edge', process.env.SPD_EDGE_TOKEN)
  headers.set('x-forwarded-host', req.headers.get('host') ?? '')
  headers.set('x-forwarded-proto', req.nextUrl.protocol.replace(':', ''))

  const hasBody = !['GET', 'HEAD'].includes(req.method)
  let res: Response
  try {
    res = await fetch(url, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      // Streams the upload instead of buffering it (Node's fetch needs this for a stream body).
      ...(hasBody ? { duplex: 'half' } : {}),
      redirect: 'manual',
      cache: 'no-store',
      signal: req.signal,
    } as RequestInit)
  } catch (e) {
    if (req.signal.aborted) return new Response(null, { status: 499 })
    console.error('[securedpd] API unreachable:', (e as Error).message)
    return Response.json({ error: 'The SecuredPD server is not reachable. Try again in a moment.' }, { status: 502 })
  }

  const out = new Headers()
  res.headers.forEach((v, k) => { if (!DROP_RESPONSE.includes(k)) out.set(k, v) })
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out })
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE, forward as HEAD, forward as OPTIONS }
