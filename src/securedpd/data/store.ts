'use client'

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { useShallow } from 'zustand/react/shallow'
import type { AuditChange, AuditRecord, CollectionName, Collections, DBState, Notification, Persona, Role } from './types'
import { buildSeed } from './seed'
import { hashRecord } from './hash'

export class ValidationError extends Error {}
export class PermissionError extends Error {}

type Rec = { id: string; deletedAt?: string | null; deletedBy?: string | null; deleteReason?: string | null; updatedAt?: string }

interface Store {
  db: DBState | null
  personas: Persona[]
  personaId: string
  signedIn: boolean
  simulation: boolean
  hydrated: boolean
  setHydrated: () => void
  ensureSeed: () => void
  resetDemo: () => void
  signIn: (personaId: string) => void
  signOut: () => void
  setSimulation: (on: boolean) => void
}

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      db: null,
      personas: [],
      personaId: 'p-cso',
      signedIn: false,
      simulation: true,
      hydrated: false,
      setHydrated: () => set({ hydrated: true }),
      ensureSeed: () => {
        if (!get().db) {
          const { db, personas } = buildSeed()
          set({ db, personas })
        }
      },
      resetDemo: () => {
        const { db, personas } = buildSeed()
        set({ db, personas })
      },
      signIn: (personaId) => {
        set({ personaId, signedIn: true })
        const p = get().personas.find((x) => x.id === personaId)
        if (p) {
          recordAudit({ action: 'LOGIN', entity: { type: 'session', id: `ses-${Date.now()}`, label: `${p.name} signed in` }, changes: [] })
          const db = get().db!
          const now = new Date().toISOString()
          set({
            db: {
              ...db,
              logins: [
                { id: `lg-${Date.now()}`, createdAt: now, updatedAt: now, userId: p.employeeId, username: `${p.name.toLowerCase().replace(' ', '.')}@hqcampus.in`, at: now, result: 'success', reason: null, method: 'passkey', channel: 'web', ip: p.ip, geo: { city: p.geo.city, region: 'West Bengal', country: p.geo.country, asn: p.ip.startsWith('10.') ? 'Private network' : 'AS24560 Bharti Airtel', lat: 22.5, lng: 88.4 }, userAgent: navigator.userAgent, deviceId: p.device.id, deviceLabel: p.device.label, risk: [] },
                ...db.logins,
              ],
            },
          })
        }
      },
      signOut: () => {
        const p = getActor()
        recordAudit({ action: 'LOGOUT', entity: { type: 'session', id: `ses-${Date.now()}`, label: `${p.name} signed out` }, changes: [] })
        set({ signedIn: false })
      },
      setSimulation: (on) => set({ simulation: on }),
    }),
    {
      name: 'securedpd-demo-v1',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ db: s.db, personas: s.personas, personaId: s.personaId, signedIn: s.signedIn, simulation: s.simulation }),
      onRehydrateStorage: () => (state) => {
        state?.ensureSeed()
        state?.setHydrated()
      },
    },
  ),
)

// ---------- selectors ----------
/** Select from the demo DB. Arrays/objects are compared shallowly, so filtered lists don't cause render loops. */
export function useDB<T>(selector: (db: DBState) => T): T {
  return useStore(useShallow((s) => selector(s.db as DBState)))
}
export function useCollection<K extends CollectionName>(name: K, opts: { includeDeleted?: boolean } = {}): Collections[K] {
  return useStore(
    useShallow((s) => {
      const list = (s.db?.[name] ?? []) as Collections[K]
      return opts.includeDeleted ? list : (list.filter((r: Rec) => !r.deletedAt) as Collections[K])
    }),
  )
}
export function db(): DBState {
  return useStore.getState().db as DBState
}
export function getActor(): Persona {
  const s = useStore.getState()
  return s.personas.find((p) => p.id === s.personaId) ?? s.personas[0]
}
export function usePersona(): Persona {
  return useStore((s) => s.personas.find((p) => p.id === s.personaId) ?? s.personas[0])
}

// ---------- audit ----------
export interface AuditInput {
  action: string
  entity: { type: string; id: string; label: string }
  changes?: AuditChange[]
  reason?: string | null
  sensitive?: boolean
  result?: AuditRecord['result']
}
export function recordAudit(input: AuditInput): AuditRecord {
  const s = useStore.getState()
  const d = s.db as DBState
  const a = getActor()
  const last = d.audit[d.audit.length - 1]
  const rec: AuditRecord = {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    seq: (last?.seq ?? 0) + 1,
    at: new Date().toISOString(),
    actor: { id: a.employeeId, name: a.name, role: a.role },
    action: input.action,
    entity: input.entity,
    changes: input.changes ?? [],
    reason: input.reason ?? null,
    ip: a.ip,
    geo: a.geo,
    deviceId: a.device.id,
    deviceLabel: a.device.label,
    site: a.site,
    result: input.result ?? 'success',
    sensitive: !!input.sensitive,
    prevHash: last?.hash ?? 'GENESIS',
    hash: '',
  }
  rec.hash = hashRecord(rec)
  useStore.setState({ db: { ...(useStore.getState().db as DBState), audit: [...(useStore.getState().db as DBState).audit, rec] } })
  return rec
}

export function diff(before: Record<string, unknown>, after: Record<string, unknown>): AuditChange[] {
  const skip = new Set(['updatedAt', 'createdAt'])
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const out: AuditChange[] = []
  keys.forEach((k) => {
    if (skip.has(k)) return
    const b = before[k], c = after[k]
    if (JSON.stringify(b) !== JSON.stringify(c)) out.push({ field: k, before: b ?? null, after: c ?? null })
  })
  return out
}

// ---------- generic mutations ----------
function setCollection<K extends CollectionName>(name: K, list: Collections[K]) {
  const d = useStore.getState().db as DBState
  useStore.setState({ db: { ...d, [name]: list } })
}

export function insert<K extends CollectionName>(name: K, rec: Collections[K][number], audit: { type: string; label: string; action?: string; reason?: string }) {
  const list = db()[name] as Collections[K][number][]
  setCollection(name, [rec, ...list] as Collections[K])
  recordAudit({ action: audit.action ?? 'CREATE', entity: { type: audit.type, id: (rec as Rec).id, label: audit.label }, changes: [], reason: audit.reason })
  return rec
}

export function patch<K extends CollectionName>(
  name: K,
  id: string,
  changes: Partial<Collections[K][number]>,
  audit: { type: string; label?: string; action?: string; reason?: string | null; sensitive?: boolean; silent?: boolean },
) {
  const list = db()[name] as Collections[K][number][]
  const idx = list.findIndex((r) => (r as Rec).id === id)
  if (idx < 0) throw new ValidationError('Record not found')
  const before = list[idx] as unknown as Record<string, unknown>
  const after = { ...before, ...changes, updatedAt: new Date().toISOString() }
  const next = [...list]
  next[idx] = after as unknown as Collections[K][number]
  setCollection(name, next as Collections[K])
  if (!audit.silent) {
    recordAudit({ action: audit.action ?? 'UPDATE', entity: { type: audit.type, id, label: audit.label ?? labelOf(before) }, changes: diff(before, after), reason: audit.reason ?? null, sensitive: audit.sensitive })
  }
  return after as unknown as Collections[K][number]
}

export function softDelete<K extends CollectionName>(name: K, id: string, reason: string, type: string) {
  if (!reason || !reason.trim()) throw new ValidationError('A reason is required to delete a record')
  const a = getActor()
  return patch(name, id, { deletedAt: new Date().toISOString(), deletedBy: a.name, deleteReason: reason.trim() } as Partial<Collections[K][number]>, { type, action: 'DELETE', reason: reason.trim() })
}

export function restoreRecord<K extends CollectionName>(name: K, id: string, type: string, reason: string) {
  return patch(name, id, { deletedAt: null, deletedBy: null, deleteReason: null } as Partial<Collections[K][number]>, { type, action: 'RESTORE', reason })
}

export function hardRemove<K extends CollectionName>(name: K, id: string) {
  const list = db()[name] as Collections[K][number][]
  setCollection(name, list.filter((r) => (r as Rec).id !== id) as Collections[K])
}

export function labelOf(r: Record<string, unknown>): string {
  return String(r.name ?? r.title ?? r.plate ?? r.label ?? r.cidr ?? r.code ?? r.id)
}

export function notify(n: Omit<Notification, 'id' | 'createdAt' | 'updatedAt' | 'read'> & { read?: boolean }) {
  const now = new Date().toISOString()
  const rec: Notification = { id: `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, createdAt: now, updatedAt: now, read: false, ...n }
  setCollection('notifications', [rec, ...db().notifications])
  return rec
}

export const ROLE_LABEL: Record<Role, string> = {
  super_admin: 'Super Administrator',
  institution_admin: 'Institutional Administrator',
  cso: 'Chief Security Officer',
  security_supervisor: 'Security Supervisor',
  security_officer: 'Security Officer',
  department_head: 'Department Head',
  reporting_manager: 'Reporting Manager',
  employee: 'Employee',
  receptionist: 'Receptionist',
  auditor: 'Auditor',
  emergency_officer: 'Emergency Response Officer',
  dpo: 'Data Protection Officer',
}

export function uid(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}
export function nowIso() {
  return new Date().toISOString()
}
