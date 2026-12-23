'use client'
import * as React from 'react'

/** The current time, read outside render (React keeps render pure) and refreshed every `everyMs`. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(t)
  }, [everyMs])
  return now
}

/** Runs `reset` during render when `key` changes (React's pattern instead of setState in an effect). */
export function useResetOn(key: unknown, reset: () => void) {
  const [prev, setPrev] = React.useState(key)
  if (prev !== key) {
    setPrev(key)
    reset()
  }
}
