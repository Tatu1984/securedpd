'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { Toaster } from '@/components/ui/sonner'
import { useState } from 'react'
import { usePathname } from 'next/navigation'

export function Providers({ children }: { children: React.ReactNode }) {
  // The phone app shows its messages inside the phone frame (its own Toaster), not over the whole window.
  const inPhone = usePathname()?.startsWith('/app') ?? false
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60 * 1000, // 1 minute
            refetchOnWindowFocus: false,
          },
        },
      })
  )

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="light"
        enableSystem={false}
        disableTransitionOnChange
      >
        {children}
        {!inPhone && <Toaster position="bottom-right" closeButton toastOptions={{ classNames: { toast: '!rounded-2xl !border !shadow-xl backdrop-blur-xl' } }} />}
      </ThemeProvider>
    </QueryClientProvider>
  )
}
