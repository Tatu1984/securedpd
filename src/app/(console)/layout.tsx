import { ConsoleShell } from '@/securedpd/ui/shell/console-shell'

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return <ConsoleShell>{children}</ConsoleShell>
}
