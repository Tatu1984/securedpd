'use client'

import * as React from 'react'
import { Plus, Grid2x2, LayoutGrid, Grid3x3, Cctv } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDB } from '@/securedpd/data/store'
import { Empty, ModuleNav, PageHeader, Pill } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { CameraTile, openCameraFullscreen } from '@/securedpd/ui/camera-tile'
import { cameraForm } from '@/securedpd/ui/camera-forms'
import { cn } from '@/lib/utils'
import { useResetOn } from '@/securedpd/ui/use-now'

export default function CameraWall() {
  const cams = useDB((d) => d.cameras.filter((c) => !c.deletedAt))
  const zones = useDB((d) => d.zones)
  const [layout, setLayout] = React.useState('9')
  const [building, setBuilding] = React.useState('all')
  const [kind, setKind] = React.useState('all')
  const [page, setPage] = React.useState(0)
  const filtered = cams.filter((c) => (building === 'all' || zones.find((z) => z.id === c.zoneId)?.building === building) && (kind === 'all' || c.kind === kind))
  const per = Number(layout)
  const pages = Math.max(1, Math.ceil(filtered.length / per))
  const cur = Math.min(page, pages - 1)
  const shown = filtered.slice(cur * per, cur * per + per)
  useResetOn(`${layout}|${building}|${kind}`, () => setPage(0))
  const buildings = [...new Set(zones.map((z) => z.building))]
  return (
    <div>
      <PageHeader title="Camera wall" description={`${cams.filter((c) => c.status === 'online').length} of ${cams.length} cameras online · AI detections overlaid live`} actions={<Button onClick={() => cameraForm()}><Plus className="size-4" />Add camera</Button>}>
        <ModuleNav base="/cameras" counts={{ '/cameras/health': cams.filter((c) => c.status !== 'online').length }} />
      </PageHeader>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={building} onValueChange={setBuilding}><SelectTrigger className="h-9 w-44"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All buildings</SelectItem>{buildings.map((b) => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent></Select>
        <Select value={kind} onValueChange={setKind}><SelectTrigger className="h-9 w-40"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All types</SelectItem><SelectItem value="cctv">CCTV</SelectItem><SelectItem value="face">Face</SelectItem><SelectItem value="anpr">ANPR</SelectItem></SelectContent></Select>
        <Pill>{filtered.length} cameras</Pill>
        <div className="ml-auto flex items-center gap-2">
          {pages > 1 && <><Button size="sm" variant="outline" disabled={cur === 0} onClick={() => setPage(cur - 1)}>Previous</Button><span className="text-xs text-muted-foreground">Page {cur + 1}/{pages}</span><Button size="sm" variant="outline" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next</Button></>}
          <ToggleGroup value={layout} onChange={setLayout} items={[{ value: '4', label: '2 × 2', icon: Grid2x2 }, { value: '9', label: '3 × 3', icon: Grid3x3 }, { value: '16', label: '4 × 4', icon: LayoutGrid }]} />
        </div>
      </div>
      {shown.length === 0 ? <Empty icon={Cctv} title="No cameras match" /> : (
        <div className={cn('grid gap-2.5', layout === '4' ? 'grid-cols-2' : layout === '9' ? 'grid-cols-3' : 'grid-cols-4')}>
          {shown.map((c) => <CameraTile key={c.id} cam={c} className="aspect-video" compact={layout === '16'} onFullscreen={() => openCameraFullscreen(c)} />)}
        </div>
      )}
    </div>
  )
}
