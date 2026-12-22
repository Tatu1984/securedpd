'use client'

import { Palette, Sun, Moon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Switch } from '@/components/ui/switch'
import { useDB } from '@/securedpd/data/store'
import { CardTitle, Glass } from '@/securedpd/ui/kit'
import { ToggleGroup } from '@/securedpd/ui/toggle-group'
import { run } from '@/securedpd/ui/dialogs'
import { updateSettings } from '@/securedpd/services/ops'

export default function Appearance() {
  const a = useDB((d) => d.settings.appearance)
  const { resolvedTheme, setTheme } = useTheme()
  const save = (p: Partial<typeof a>, label: string) => run(() => updateSettings('appearance', { ...a, ...p }, label), { success: 'Appearance updated' })
  return (
    <Glass className="max-w-2xl space-y-4 p-5">
      <CardTitle icon={Palette}>Appearance</CardTitle>
      <div className="flex items-center justify-between rounded-xl border p-3"><div><div className="text-sm font-medium">Theme</div><div className="text-xs text-muted-foreground">Daylight for admin work, Obsidian for dark rooms</div></div><ToggleGroup value={resolvedTheme ?? 'light'} onChange={setTheme} items={[{ value: 'light', label: 'Daylight', icon: Sun }, { value: 'dark', label: 'Obsidian', icon: Moon }]} /></div>
      <label className="flex items-center justify-between rounded-xl border p-3"><span><span className="block text-sm font-medium">Live screens always dark</span><span className="text-xs text-muted-foreground">Command Centre, cameras, incidents, location and emergency use Obsidian (wall displays)</span></span><Switch checked={a.liveScreensDark} onCheckedChange={(c) => save({ liveScreensDark: c }, 'Live screens dark')} /></label>
      <label className="flex items-center justify-between rounded-xl border p-3"><span><span className="block text-sm font-medium">Reduce motion</span><span className="text-xs text-muted-foreground">Calmer animations for control rooms</span></span><Switch checked={a.reduceMotion} onCheckedChange={(c) => save({ reduceMotion: c }, 'Reduce motion')} /></label>
      <div className="flex items-center justify-between rounded-xl border p-3"><div className="text-sm font-medium">Table density</div><ToggleGroup value={a.density} onChange={(v) => save({ density: v as typeof a.density }, 'Density')} items={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} /></div>
    </Glass>
  )
}
