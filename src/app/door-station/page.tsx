'use client'

import dynamic from 'next/dynamic'

// Client-only: the station reads its pairing (device key), signed cache and offline queue from this browser.
const DoorStation = dynamic(() => import('./station'), { ssr: false, loading: () => <div className="min-h-screen bg-[#05070b]" /> })

export default function DoorStationPage() {
  return <DoorStation />
}
