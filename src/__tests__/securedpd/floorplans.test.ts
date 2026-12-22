// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildSeed } from '@/securedpd/data/seed'
import { installCampusPlans, placeInZone, floorRank } from '@/securedpd/data/floorplans'
import { area, centroid, doorOnEdge, edgeDistance, headingTo, inside, rect, round, randomInside } from '@/securedpd/data/geometry'

describe('geometry', () => {
  const sq = rect(0, 0, 10, 4)
  it('measures and tests rectangles', () => {
    expect(area(sq)).toBe(40)
    expect(centroid(sq)).toEqual([5, 2])
    expect(inside([5, 2], sq)).toBe(true)
    expect(inside([11, 2], sq)).toBe(false)
  })
  it('puts random points inside, away from the walls', () => {
    for (let k = 0; k < 50; k++) {
      const p = randomInside(sq)
      expect(inside(p, sq)).toBe(true)
      expect(edgeDistance(p, sq)).toBeGreaterThanOrEqual(0.7)
    }
  })
  it('puts a door on the wall that touches the corridor', () => {
    const corridor = rect(0, 4, 30, 3)
    const room = rect(20, 7, 10, 8) // below the corridor, wider than tall
    const d = doorOnEdge(room, corridor)
    expect(d[1]).toBe(7) // top wall, shared with the corridor
  })
  it('rounds without float noise and keeps headings in 0–359', () => {
    expect(round(12.2000000001)).toBe(12.2)
    expect(headingTo([0, 0], [-1, -0.3])).toBeGreaterThanOrEqual(0)
    expect(headingTo([0, 0], [-1, -0.3])).toBeLessThan(360)
  })
  it('orders floors from the roof down', () => {
    expect(['G', 'B1', '3', 'R', '1'].sort((a, b) => floorRank(b) - floorRank(a))).toEqual(['R', '3', '1', 'G', 'B1'])
  })
})

describe('campus floor plans', () => {
  const { db } = buildSeed()
  it('draws every zone and places every door, camera and person', () => {
    expect(db.floorPlans.length).toBe(15)
    expect(db.zones.filter((z) => !z.shape?.length)).toEqual([])
    expect(db.accessPoints.filter((a) => !a.pos)).toEqual([])
    expect(db.cameras.filter((c) => c.zoneId && !c.pos)).toEqual([])
    expect(db.presence.filter((p) => p.x === undefined)).toEqual([])
  })
  it('puts each zone on its own building floor plan', () => {
    for (const z of db.zones) expect(db.floorPlans.some((p) => p.building === z.building && p.floor === z.floor)).toBe(true)
  })
  it('keeps doors on their room wall and people inside their room', () => {
    for (const a of db.accessPoints) {
      const z = db.zones.find((x) => x.id === a.zoneId)!
      expect(edgeDistance(a.pos!, z.shape!)).toBeLessThan(0.05)
    }
    for (const p of db.presence) {
      const z = db.zones.find((x) => x.id === p.zoneId)!
      expect(inside([p.x!, p.y!], z.shape!) || edgeDistance([p.x!, p.y!], z.shape!) < 0.2).toBe(true)
    }
  })
  it('records sightings whose method matches their confidence', () => {
    for (const p of db.presence) {
      if (p.source === 'Wi-Fi') expect(p.confidence).toBe('estimated')
      if (p.source === 'Access point') expect(p.confidence).toBe('confirmed')
    }
  })
  it('places a badge tap just inside the door, and a Wi-Fi guess with a wide radius', () => {
    const z = db.zones.find((x) => x.code === 'TA-VLT')!
    const tap = placeInZone(z, 'confirmed', 'Access point', db.accessPoints)
    const door = db.accessPoints.find((a) => a.zoneId === z.id)!.pos!
    expect(Math.hypot(tap.x! - door[0], tap.y! - door[1])).toBeLessThan(3)
    expect(tap.accuracy).toBeLessThan(1)
    expect(placeInZone(z, 'estimated', 'Wi-Fi', db.accessPoints).accuracy).toBeGreaterThan(5)
  })
  it('leaves zones that already have an outline alone when installing again', () => {
    const moved = db.zones.map((z) => (z.code === 'TA-FIN' ? { ...z, shape: rect(1, 1, 5, 5) } : z))
    const again = installCampusPlans({ zones: moved, accessPoints: db.accessPoints, cameras: db.cameras, presence: db.presence }, new Date().toISOString())
    expect(again.zones.find((z) => z.code === 'TA-FIN')!.shape).toEqual(rect(1, 1, 5, 5))
  })
})
