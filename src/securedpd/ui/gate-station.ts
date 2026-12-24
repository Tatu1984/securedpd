import { toast } from 'sonner'

/**
 * Opens the gate station screen for a gate in a new window, paired with a fresh device key (gates:write).
 * The key is passed in the link's #fragment, which browsers never send to a server; the station stores it
 * and removes it from the address bar. Revoke it any time in Settings → API keys.
 */
export async function openGateStation(gateId: string) {
  const win = window.open('about:blank', '_blank') // opened now, before the await, so popup blockers allow it
  try {
    const r = await fetch('/api/v1/gate-camera/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gateId }) })
    const b = await r.json()
    if (!r.ok) throw new Error(b.error ?? 'Could not pair a gate station')
    const url = new URL(`/gate-station#k=${encodeURIComponent(b.secret)}&gate=${encodeURIComponent(b.gateId)}`, location.origin).href
    if (win) win.location.href = url
    else window.location.href = url
    toast.success(`Gate station opened for ${b.gateName}`, { description: 'Its key is listed in Settings → API keys as “Gate station · …”.' })
  } catch (e) {
    win?.close()
    toast.error('Gate station', { description: (e as Error).message })
  }
}

/** Opens the door station screen for a door or turnstile, paired with a fresh device key (access:decide, cameras:write). */
export async function openDoorStation(accessPointId: string) {
  const win = window.open('about:blank', '_blank')
  try {
    const r = await fetch('/api/v1/door-station/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accessPointId }) })
    const b = await r.json()
    if (!r.ok) throw new Error(b.error ?? 'Could not pair a door station')
    const url = new URL(`/door-station#k=${encodeURIComponent(b.secret)}&door=${encodeURIComponent(b.accessPointId)}`, location.origin).href
    if (win) win.location.href = url
    else window.location.href = url
    toast.success(`Door station opened for ${b.name}`, { description: 'Its key is listed in Settings → API keys as “Door station · …”.' })
  } catch (e) {
    win?.close()
    toast.error('Door station', { description: (e as Error).message })
  }
}
