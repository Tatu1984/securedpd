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
    const url = `/gate-station#k=${encodeURIComponent(b.secret)}&gate=${encodeURIComponent(b.gateId)}`
    if (win) win.location.href = url
    else window.location.href = url
    toast.success(`Gate station opened for ${b.gateName}`, { description: 'Its key is listed in Settings → API keys as “Gate station · …”.' })
  } catch (e) {
    win?.close()
    toast.error('Gate station', { description: (e as Error).message })
  }
}
