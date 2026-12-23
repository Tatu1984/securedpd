'use client'

import * as React from 'react'
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Search, SlidersHorizontal, X, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Empty, Glass, RowMenu, type MenuAction } from './kit'
import { downloadFile, toCsv } from '../lib/format'
import { recordAudit, useDB } from '../data/store'
import { useResetOn } from '@/securedpd/ui/use-now'

export interface Column<T> {
  key: string
  header: string
  cell: (row: T) => React.ReactNode
  sort?: (row: T) => string | number
  className?: string
  hideable?: boolean
  defaultHidden?: boolean
}
export interface FilterDef<T> {
  key: string
  label: string
  options: { value: string; label: string }[]
  predicate: (row: T, value: string) => boolean
}
export interface BulkAction<T> {
  label: string
  icon?: LucideIcon
  destructive?: boolean
  run: (rows: T[]) => unknown
}

export function DataTable<T extends { id: string }>({
  rows, columns, search, filters = [], bulk = [], rowActions, onRowClick, exportName, exportRow, empty, toolbar, pageSize = 12, initialSort, dense, getRowClass, title, initialFilters, initialQuery,
}: {
  rows: T[]
  columns: Column<T>[]
  search?: { placeholder: string; text: (row: T) => string }
  filters?: FilterDef<T>[]
  bulk?: BulkAction<T>[]
  rowActions?: (row: T) => MenuAction[]
  onRowClick?: (row: T) => void
  exportName?: string
  exportRow?: (row: T) => Record<string, unknown>
  empty?: { title: string; description?: string; action?: React.ReactNode }
  toolbar?: React.ReactNode
  pageSize?: number
  initialSort?: { key: string; dir: 'asc' | 'desc' }
  dense?: boolean
  getRowClass?: (row: T) => string
  title?: React.ReactNode
  initialFilters?: Record<string, string>
  initialQuery?: string
}) {
  const compact = useDB((d) => d.settings.appearance.density === 'compact')
  const isDense = dense || compact
  const [q, setQ] = React.useState(initialQuery ?? '')
  const [fv, setFv] = React.useState<Record<string, string>>(initialFilters ?? {})
  const [sort, setSort] = React.useState(initialSort ?? null)
  const [page, setPage] = React.useState(0)
  const [sel, setSel] = React.useState<Set<string>>(new Set())
  const [hidden, setHidden] = React.useState<Set<string>>(() => new Set(columns.filter((c) => c.defaultHidden).map((c) => c.key)))

  const filtered = React.useMemo(() => {
    let out = rows
    if (q.trim() && search) {
      const s = q.trim().toLowerCase()
      out = out.filter((r) => search.text(r).toLowerCase().includes(s))
    }
    for (const f of filters) {
      const v = fv[f.key]
      if (v && v !== '__all') out = out.filter((r) => f.predicate(r, v))
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key)
      if (col?.sort) {
        const k = col.sort
        out = [...out].sort((a, b) => {
          const x = k(a), y = k(b)
          return (x < y ? -1 : x > y ? 1 : 0) * (sort.dir === 'asc' ? 1 : -1)
        })
      }
    }
    return out
  }, [rows, q, fv, sort, columns, filters, search])

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const cur = Math.min(page, pages - 1)
  const slice = filtered.slice(cur * pageSize, cur * pageSize + pageSize)
  const visibleCols = columns.filter((c) => !hidden.has(c.key))
  // Selections of rows that no longer exist are ignored (derived, not cleaned up in an effect).
  const selectedRows = rows.filter((r) => sel.has(r.id))
  const selCount = selectedRows.length
  const allOnPage = slice.length > 0 && slice.every((r) => sel.has(r.id))
  const activeFilters = Object.entries(fv).filter(([, v]) => v && v !== '__all').length

  useResetOn(`${q}|${JSON.stringify(fv)}`, () => setPage(0))

  const doExport = (subset?: T[]) => {
    const data = (subset ?? filtered).map((r) => (exportRow ? exportRow(r) : (r as unknown as Record<string, unknown>)))
    downloadFile(`${exportName ?? 'export'}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(data))
    recordAudit({ action: 'EXPORT', entity: { type: 'export', id: exportName ?? 'export', label: `${exportName ?? 'Export'} (${data.length} rows)` }, sensitive: true })
    toast.success(`Exported ${data.length} rows`, { description: 'CSV downloaded · export recorded in the audit trail' })
  }

  return (
    <Glass className="overflow-visible">
      {title && <div className="border-b px-4 pt-4 pb-3">{title}</div>}
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        {search && (
          <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={search.placeholder} className="h-9 rounded-lg pl-9" />
            {q && <button className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted" onClick={() => setQ('')} aria-label="Clear search"><X className="size-3.5" /></button>}
          </div>
        )}
        {filters.map((f) => (
          <Select key={f.key} value={fv[f.key] ?? '__all'} onValueChange={(v) => setFv((s) => ({ ...s, [f.key]: v }))}>
            <SelectTrigger className="h-9 w-auto min-w-[140px] rounded-lg"><SelectValue placeholder={f.label} /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all">All {f.label.toLowerCase()}</SelectItem>
              {f.options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
            </SelectContent>
          </Select>
        ))}
        {activeFilters > 0 && <Button variant="ghost" size="sm" onClick={() => setFv({})}><X className="size-3.5" />Clear filters</Button>}
        <div className="ml-auto flex items-center gap-2">
          {toolbar}
          {columns.some((c) => c.hideable) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="sm" className="h-9 rounded-lg"><SlidersHorizontal className="size-4" />Columns</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>Show columns</DropdownMenuLabel>
                {columns.filter((c) => c.hideable).map((c) => (
                  <DropdownMenuCheckboxItem key={c.key} checked={!hidden.has(c.key)} onCheckedChange={(v) => setHidden((s) => { const n = new Set(s); if (v) n.delete(c.key); else n.add(c.key); return n })}>{c.header}</DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {exportName && <Button variant="outline" size="sm" className="h-9 rounded-lg" onClick={() => doExport()}><Download className="size-4" />Export</Button>}
        </div>
      </div>

      {bulk.length > 0 && selCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b bg-accent/60 px-3 py-2 text-sm">
          <span className="font-medium">{selCount} selected</span>
          <Button variant="ghost" size="sm" onClick={() => setSel(new Set())}>Clear</Button>
          <div className="ml-auto flex flex-wrap gap-2">
            {exportName && <Button size="sm" variant="outline" onClick={() => doExport(selectedRows)}><Download className="size-4" />Export selected</Button>}
            {bulk.map((b) => (
              <Button key={b.label} size="sm" variant={b.destructive ? 'destructive' : 'outline'} onClick={async () => { await b.run(selectedRows); setSel(new Set()) }}>
                {b.icon && <b.icon className="size-4" />}{b.label}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-x-auto scrollbar-thin">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              {bulk.length > 0 && (
                <th className="w-10 px-3 py-2.5">
                  <Checkbox aria-label="Select page" checked={allOnPage} onCheckedChange={(c) => setSel((s) => { const n = new Set(s); slice.forEach((r) => (c ? n.add(r.id) : n.delete(r.id))); return n })} />
                </th>
              )}
              {visibleCols.map((c) => (
                <th key={c.key} className={cn('px-3 py-2.5 font-medium whitespace-nowrap', c.className)}>
                  {c.sort ? (
                    <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' }))}>
                      {c.header}
                      {sort?.key === c.key && (sort.dir === 'asc' ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
                    </button>
                  ) : c.header}
                </th>
              ))}
              {rowActions && <th className="w-12 px-3 py-2.5" />}
            </tr>
          </thead>
          <tbody>
            {slice.map((r) => (
              <tr
                key={r.id}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={cn('border-b border-border/60 transition last:border-0', onRowClick && 'cursor-pointer hover:bg-muted/60', sel.has(r.id) && 'bg-accent/40', getRowClass?.(r))}
              >
                {bulk.length > 0 && (
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <Checkbox aria-label="Select row" checked={sel.has(r.id)} onCheckedChange={(c) => setSel((s) => { const n = new Set(s); if (c) n.add(r.id); else n.delete(r.id); return n })} />
                  </td>
                )}
                {visibleCols.map((c) => <td key={c.key} className={cn('px-3', isDense ? 'py-1.5' : 'py-2.5', c.className)}>{c.cell(r)}</td>)}
                {rowActions && <td className="px-2 py-1 text-right" onClick={(e) => e.stopPropagation()}><RowMenu actions={rowActions(r)} /></td>}
              </tr>
            ))}
          </tbody>
        </table>
        {slice.length === 0 && (
          <Empty
            title={rows.length === 0 ? empty?.title ?? 'Nothing here yet' : 'No results match'}
            description={rows.length === 0 ? empty?.description : 'Try a different search or clear the filters.'}
            action={rows.length === 0 ? empty?.action : <Button variant="outline" size="sm" onClick={() => { setQ(''); setFv({}) }}>Clear search & filters</Button>}
          />
        )}
      </div>

      {filtered.length > pageSize && (
        <div className="flex items-center justify-between border-t px-3 py-2 text-xs text-muted-foreground">
          <span>{cur * pageSize + 1}–{Math.min(filtered.length, cur * pageSize + pageSize)} of {filtered.length}</span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" className="size-8" disabled={cur === 0} onClick={() => setPage(cur - 1)} aria-label="Previous page"><ChevronLeft className="size-4" /></Button>
            <span className="px-2">Page {cur + 1} of {pages}</span>
            <Button variant="ghost" size="icon" className="size-8" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)} aria-label="Next page"><ChevronRight className="size-4" /></Button>
          </div>
        </div>
      )}
    </Glass>
  )
}
