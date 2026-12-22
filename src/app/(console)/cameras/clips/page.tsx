'use client'

import { Film, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDB, db } from '@/securedpd/data/store'
import { DataTable } from '@/securedpd/ui/data-table'
import { ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { clipActions, playClip } from '@/securedpd/ui/camera-forms'
import { openForm, run } from '@/securedpd/ui/dialogs'
import { newClip } from '@/securedpd/services/incidents'
import { dts } from '@/securedpd/lib/format'
import type { Clip } from '@/securedpd/data/types'
import Link from 'next/link'

export default function ClipsPage() {
  const clips = useDB((d) => d.clips.filter((c) => !c.deletedAt))
  const cams = useDB((d) => d.cameras)
  const incidents = useDB((d) => d.incidents)
  return (
    <div>
      <PageHeader title="Clips & evidence" description="Saved footage with integrity hashes. Clips attached to incidents are on legal hold. Every view and export is logged." actions={<Button onClick={() => openForm({ title: 'Save a clip', fields: [{ name: 'cam', label: 'Camera', type: 'select', required: true, options: db().cameras.filter((c) => !c.deletedAt).map((c) => ({ value: c.id, label: c.name })) }, { name: 'label', label: 'Label', required: true }, { name: 'min', label: 'Minutes before now', type: 'number', required: true, min: 1, max: 60 }], initial: { min: 2 }, onSubmit: (v) => run(() => newClip(String(v.cam), String(v.label), Number(v.min)), { success: 'Clip saved' }) })}><Plus className="size-4" />Save clip</Button>}>
        <ModuleNav base="/cameras" />
      </PageHeader>
      <DataTable<Clip>
        rows={clips}
        exportName="clips"
        exportRow={(c) => ({ label: c.label, camera: cams.find((x) => x.id === c.cameraId)?.name, from: c.from, to: c.to, savedBy: c.savedBy, hash: c.hash, legalHold: c.legalHold, incident: incidents.find((i) => i.id === c.incidentId)?.number })}
        search={{ placeholder: 'Search clips…', text: (c) => `${c.label} ${cams.find((x) => x.id === c.cameraId)?.name}` }}
        filters={[{ key: 'hold', label: 'Hold', options: [{ value: 'yes', label: 'Legal hold' }, { value: 'no', label: 'No hold' }], predicate: (c, v) => (v === 'yes' ? c.legalHold : !c.legalHold) }]}
        columns={[
          { key: 'label', header: 'Clip', cell: (c) => <button onClick={(e) => { e.stopPropagation(); playClip(c) }} className="flex items-center gap-2 text-left"><span className="grid size-8 place-items-center rounded-lg bg-muted"><Film className="size-4" /></span><span className="font-medium hover:underline">{c.label}</span></button> },
          { key: 'cam', header: 'Camera', cell: (c) => <Link href={`/cameras/${c.cameraId}`} className="text-sm hover:underline" onClick={(e) => e.stopPropagation()}>{cams.find((x) => x.id === c.cameraId)?.name}</Link> },
          { key: 'when', header: 'Recorded', cell: (c) => <span className="text-xs">{dts(c.from)}</span>, sort: (c) => c.from },
          { key: 'inc', header: 'Incident', cell: (c) => (c.incidentId ? <Link href={`/incidents/${c.incidentId}`} className="text-sm text-primary hover:underline" onClick={(e) => e.stopPropagation()}>#{incidents.find((i) => i.id === c.incidentId)?.number}</Link> : '—') },
          { key: 'hash', header: 'Hash', cell: (c) => <span className="mono text-xs text-muted-foreground">{c.hash}</span>, hideable: true },
          { key: 'hold', header: '', cell: (c) => (c.legalHold ? <Pill tone="warn">legal hold</Pill> : null) },
        ]}
        onRowClick={(c) => playClip(c)}
        rowActions={(c) => clipActions(c)}
        empty={{ title: 'No clips saved', description: 'Save clips from any camera’s ⋮ menu.' }}
      />
    </div>
  )
}
