import { formatDistanceToNowStrict, format } from 'date-fns'
import { regionInfo } from '../data/locale'

export function ago(iso: string | null | undefined) {
  if (!iso) return '—'
  const d = new Date(iso)
  const diff = Date.now() - d.getTime()
  if (diff < 45_000 && diff > -45_000) return 'just now'
  return diff > 0 ? `${formatDistanceToNowStrict(d)} ago` : `in ${formatDistanceToNowStrict(d)}`
}

/** The instant as wall-clock time at the campus (the demo region's time zone). */
function local(iso: string) {
  return new Date(new Date(iso).toLocaleString('en-US', { timeZone: regionInfo().tz }))
}
const us = () => regionInfo().hour12

export function dt(iso: string | null | undefined) {
  if (!iso) return '—'
  return format(local(iso), us() ? 'MMM d, yyyy, h:mm a' : 'dd MMM yyyy, HH:mm')
}
export function dts(iso: string | null | undefined) {
  if (!iso) return '—'
  return format(local(iso), us() ? 'MMM d, yyyy, h:mm:ss a' : 'dd MMM yyyy, HH:mm:ss')
}
export function time(iso: string | null | undefined) {
  if (!iso) return '—'
  return format(local(iso), us() ? 'h:mm a' : 'HH:mm')
}
export function timeS(iso: string | null | undefined) {
  if (!iso) return '—'
  return format(local(iso), us() ? 'h:mm:ss a' : 'HH:mm:ss')
}
export function date(iso: string | null | undefined) {
  if (!iso) return '—'
  return format(local(iso), us() ? 'MMM d, yyyy' : 'dd MMM yyyy')
}
/** Time zone label of the demo region (IST / CT). */
export function tzLabel() {
  return regionInfo().tzLabel
}
/** A distance given in metres, in the region's unit (metres, or feet in the US). */
export function distance(m: number, digits = 0) {
  return regionInfo().feet ? `${(m * 3.28084).toFixed(digits)} ft` : `${m.toFixed(digits)} m`
}
/** Date and time in the region's style, for exports and screens that format a Date directly. */
export function localeString(d: Date, opts?: Intl.DateTimeFormatOptions) {
  return d.toLocaleString(regionInfo().locale, { timeZone: regionInfo().tz, ...opts })
}
export function pct(n: number, d = 0) {
  return `${(n * 100).toFixed(d)}%`
}
export function titleCase(s: string) {
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}
export function sentence(s: string) {
  const t = s.replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}
export function initials(name: string) {
  return name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase()
}
export function num(n: number) {
  return n.toLocaleString(regionInfo().locale)
}

export function downloadFile(name: string, content: string | Blob, type = 'text/csv') {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n')
}
