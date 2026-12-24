'use client'

import * as React from 'react'
import { useStore } from '@/securedpd/data/store'
import { regionNow, US_PHRASES } from '@/securedpd/data/locale'

/**
 * Demo region at runtime, on every screen (console, stations, phone app, workstation, passes):
 * 1. learns the region from the server before sign-in (auth/config), so formats are right from the first paint;
 * 2. in the United States region, rewrites rendered text into US English (Center, Authorized, Enroll, License plate …)
 *    and any India-specific place or domain left in generated text. Form fields, editable content and elements marked
 *    data-no-terms are left alone.
 */
const TERMS: [string, string][] = [
  ['Command Centre', 'Command Center'], ['Data Centre', 'Data Center'], ['Centres', 'Centers'], ['Centre', 'Center'],
  ['Unauthorised', 'Unauthorized'], ['Authorisation', 'Authorization'], ['Authorisations', 'Authorizations'], ['Authorised', 'Authorized'], ['Authorise', 'Authorize'], ['Authorising', 'Authorizing'],
  ['Organisations', 'Organizations'], ['Organisation', 'Organization'], ['Organised', 'Organized'],
  ['Colours', 'Colors'], ['Colour', 'Color'], ['Grey', 'Gray'], ['Licences', 'Licenses'], ['Licence', 'License'],
  ['Re-enrolment', 'Re-enrollment'], ['Re-enrol', 'Re-enroll'], ['Enrolments', 'Enrollments'], ['Enrolment', 'Enrollment'], ['Enrolling', 'Enrolling'], ['Enrol', 'Enroll'],
  ['Number plates', 'License plates'], ['Number plate', 'License plate'], ['Car parks', 'Parking lots'], ['Car park', 'Parking lot'],
  ['Two-wheeler', 'Motorcycle'], ['Two wheeler', 'Motorcycle'], ['Lifts', 'Elevators'], ['Lift', 'Elevator'], ['Annexe', 'Annex'],
  ['Analysed', 'Analyzed'], ['Analysing', 'Analyzing'], ['Analyse', 'Analyze'], ['Recognised', 'Recognized'], ['Recognise', 'Recognize'], ['Unrecognised', 'Unrecognized'],
  ['Synchronised', 'Synchronized'], ['Synchronising', 'Synchronizing'], ['Synchronisation', 'Synchronization'], ['Summarise', 'Summarize'], ['Prioritise', 'Prioritize'], ['Customise', 'Customize'], ['Minimise', 'Minimize'], ['Visualise', 'Visualize'], ['Categorise', 'Categorize'], ['Normalised', 'Normalized'],
  ['Cancelled', 'Canceled'], ['Cancelling', 'Canceling'], ['Behaviour', 'Behavior'], ['Favourite', 'Favorite'], ['Catalogue', 'Catalog'], ['Programme', 'Program'], ['Defence', 'Defense'], ['Labelled', 'Labeled'], ['Travelling', 'Traveling'], ['Neighbouring', 'Neighboring'],
  ['Metres', 'Meters'], ['Mobile number', 'Cell phone number'], ['Pincode', 'ZIP code'], ['PIN code', 'ZIP code'],
]

function variants(a: string, b: string): [string, string][] {
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
  return [[a, b], [lower(a), lower(b)], [a.toUpperCase(), b.toUpperCase()]]
}
const MAP = new Map<string, string>([...TERMS.flatMap(([a, b]) => variants(a, b)), ...US_PHRASES])
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const RE = new RegExp([...MAP.keys()].sort((a, b) => b.length - a.length).map((k) => (/^\w/.test(k) && /\w$/.test(k) ? `\\b${esc(k)}\\b` : esc(k))).join('|'), 'g')
const fix = (t: string) => t.replace(RE, (m) => MAP.get(m) ?? m)
const SKIP = 'input, textarea, select, script, style, code, [contenteditable="true"], [data-no-terms]'

function fixNode(n: Node) {
  if (n.nodeType === Node.TEXT_NODE) {
    const p = (n as Text).parentElement
    if (!p || p.closest(SKIP)) return
    const v = n.nodeValue ?? ''
    const f = fix(v)
    if (f !== v) n.nodeValue = f
    return
  }
  if (n.nodeType !== Node.ELEMENT_NODE) return
  const el = n as Element
  if (el.closest(SKIP) && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return
  for (const attr of ['placeholder', 'title', 'aria-label']) {
    const v = el.getAttribute(attr)
    if (v) { const f = fix(v); if (f !== v) el.setAttribute(attr, f) }
  }
  if (el.closest(SKIP)) return
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let c = w.nextNode(); c; c = w.nextNode()) {
    if (c.nodeType === Node.ELEMENT_NODE) {
      const e = c as Element
      for (const attr of ['placeholder', 'title', 'aria-label']) { const v = e.getAttribute(attr); if (v) { const f = fix(v); if (f !== v) e.setAttribute(attr, f) } }
    } else fixNode(c)
  }
}

export function RegionRuntime() {
  const region = useStore((s) => (s.db?.settings?.region as 'IN' | 'US' | undefined) ?? s.region)
  React.useEffect(() => {
    fetch('/api/v1/auth/config').then((r) => (r.ok ? r.json() : null)).then((c) => { if (c?.region) useStore.setState({ region: c.region }) }).catch(() => {})
  }, [])
  React.useEffect(() => {
    document.documentElement.lang = region === 'US' ? 'en-US' : 'en-IN'
    if (regionNow() !== 'US') return
    fixNode(document.body)
    const mo = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'characterData') fixNode(m.target)
        else if (m.type === 'attributes') fixNode(m.target)
        else m.addedNodes.forEach(fixNode)
      }
    })
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] })
    return () => mo.disconnect()
  }, [region])
  return null
}
