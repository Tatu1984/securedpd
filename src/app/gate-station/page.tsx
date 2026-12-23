'use client'

import dynamic from 'next/dynamic'

// Client-only: the station reads its pairing (device key) from the link and this browser's storage.
const GateStation = dynamic(() => import('./station'), { ssr: false, loading: () => <div className="min-h-screen bg-[#05070b]" /> })

export default function GateStationPage() {
  return <GateStation />
}
