// Demo region: India (the original data) or the United States.
// The region lives in settings.region. The US demo data is the India seed passed through usLocalize(): names,
// emails, phones, places, ISPs, plates, cars, holidays and legal terms become American, and the audit chain is
// rebuilt, so both regions come from one seed and stay structurally identical.
import type { AuditRecord, DBState, Persona } from './types'
import { useStore } from './store'
import { hashRecord, HASH_ALG } from './hash'

export type Region = 'IN' | 'US'
export const REGIONS: Record<Region, {
  label: string; flag: string; locale: string; tz: string; tzLabel: string; hour12: boolean; feet: boolean
  phoneExample: string; plateExample: string; plateHelp: string; idTypes: string[]; campusCity: string
}> = {
  IN: {
    label: 'India', flag: '🇮🇳', locale: 'en-IN', tz: 'Asia/Kolkata', tzLabel: 'IST', hour12: false, feet: false,
    phoneExample: '+91 98300 12345', plateExample: 'WB 02 AB 1234', plateHelp: 'Enter a valid Indian plate, e.g. WB 02 AB 1234 or 22 BH 1234 AA',
    idTypes: ['Aadhaar', 'PAN', 'Passport', 'Driving Licence', 'Voter ID'], campusCity: 'Kolkata',
  },
  US: {
    label: 'United States', flag: '🇺🇸', locale: 'en-US', tz: 'America/Chicago', tzLabel: 'CT', hour12: true, feet: true,
    phoneExample: '+1 (312) 555-0142', plateExample: '7ABC123', plateHelp: 'Enter a valid US plate: 2–8 letters and digits, e.g. 7ABC123 or ABC-1234',
    idTypes: ['Driver’s License', 'State ID', 'Passport', 'Military ID'], campusCity: 'Chicago',
  },
}

/** The active region: the data's setting, or (before sign-in) what the server announced. */
export function regionNow(): Region {
  const s = useStore.getState() as { db?: DBState | null; region?: Region }
  return (s.db?.settings?.region as Region | undefined) ?? s.region ?? 'IN'
}
export const regionInfo = () => REGIONS[regionNow()]
export const regionTz = () => REGIONS[regionNow()].tz

/** Minutes the time zone is ahead of UTC at that moment. */
export function tzOffsetMinutes(at: Date, tz: string) {
  const inTz = new Date(at.toLocaleString('en-US', { timeZone: tz }))
  const inUtc = new Date(at.toLocaleString('en-US', { timeZone: 'UTC' }))
  return Math.round((inTz.getTime() - inUtc.getTime()) / 60000)
}
/** A wall-clock date and time (YYYY-MM-DD, HH:mm) in the region's time zone, as an instant. */
export function zonedInstant(dateStr: string, timeStr: string, tz = regionTz()) {
  const guess = new Date(`${dateStr}T${timeStr}:00Z`)
  return new Date(guess.getTime() - tzOffsetMinutes(guess, tz) * 60000)
}
/** The wall clock in the region's time zone, as a Date whose local fields read that wall time. */
export function zonedNow(at = new Date(), tz = regionTz()) {
  return new Date(at.toLocaleString('en-US', { timeZone: tz }))
}
/** Today's date (YYYY-MM-DD) and the hour in the region's time zone. */
export function regionToday(at = new Date(), tz = regionTz()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(at).map((x) => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 }
}

// ---------- US plates ----------
export const US_PLATE_RE = /^(?=(?:[^A-Z0-9]*[A-Z0-9]){2,8}[^A-Z0-9]*$)[A-Z0-9]+(?:[ -][A-Z0-9]+)?$/i
export function normUsPlate(p: string) {
  return p.toUpperCase().trim().replace(/\s+/g, ' ')
}

// ---------- the US translation of the demo data ----------
const US_FIRST = ['James', 'Emily', 'Michael', 'Sarah', 'David', 'Jessica', 'Robert', 'Ashley', 'William', 'Megan', 'Daniel', 'Lauren', 'Matthew', 'Rachel', 'Christopher', 'Hannah', 'Andrew', 'Olivia', 'Joshua', 'Madison', 'Ryan', 'Brittany', 'Brandon', 'Samantha', 'Tyler', 'Nicole', 'Kevin', 'Amanda', 'Justin', 'Stephanie', 'Eric', 'Kayla', 'Jason', 'Rebecca', 'Kyle', 'Jennifer', 'Nathan', 'Allison', 'Zachary', 'Heather', 'Aaron', 'Courtney', 'Patrick', 'Lindsay', 'Sean', 'Abigail', 'Adam', 'Victoria', 'Jacob', 'Grace', 'Ethan', 'Natalie', 'Logan', 'Chloe', 'Caleb', 'Brooke', 'Dylan', 'Morgan', 'Austin', 'Taylor', 'Connor', 'Kelsey', 'Hunter', 'Paige', 'Gavin', 'Alexis', 'Brian', 'Erin', 'Scott', 'Holly']
const US_LAST = ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Miller', 'Davis', 'Wilson', 'Anderson', 'Taylor', 'Thomas', 'Moore', 'Martin', 'Jackson', 'Thompson', 'White', 'Harris', 'Clark', 'Lewis', 'Walker', 'Hall', 'Allen', 'Young', 'King', 'Wright', 'Scott', 'Green', 'Baker', 'Adams', 'Nelson', 'Hill', 'Campbell', 'Mitchell', 'Roberts', 'Carter', 'Phillips', 'Evans', 'Turner', 'Parker', 'Collins', 'Edwards', 'Stewart', 'Morris', 'Murphy', 'Cook', 'Rogers', 'Morgan', 'Cooper', 'Peterson', 'Reed', 'Bailey', 'Bell', 'Kelly', 'Howard', 'Ward', 'Cox', 'Richardson', 'Wood', 'Watson', 'Brooks']
// Fixed names for the sign-in personas (CSO first), so they are stable and memorable.
const US_PERSONA_NAMES: Record<string, string> = {
  'p-cso': 'Michael Carter', 'p-admin': 'Sarah Mitchell', 'p-super': 'David Brooks', 'p-supervisor': 'Robert Hayes',
  'p-officer': 'Marcus Reed', 'p-head': 'Jennifer Walsh', 'p-reception': 'Emily Parker', 'p-auditor': 'Kevin Murphy',
  'p-dpo': 'Rachel Foster', 'p-ero': 'Thomas Bennett', 'p-employee': 'Daniel Brooks',
}

// Places, providers, companies and terms (whole strings or phrases inside text). Longest first when applied.
const PHRASES: [string, string][] = [
  ['Asia/Kolkata (IST, UTC+05:30)', 'America/Chicago (CT, UTC−06:00)'],
  ['Plot 14, Sector V, Salt Lake, Kolkata 700091', '1200 W Fulton Market, Chicago, IL 60607'],
  ['Branch office — Salt Lake', 'Branch office — Oak Brook'],
  ['Tata Consultancy Services', 'IBM'], ['Schneider Electric', 'Honeywell'], ['Ernst & Young', 'EY'],
  ['HDFC Bank', 'JPMorgan Chase'], ['ICICI Bank', 'Bank of America'], ['Wipro', 'Oracle'], ['Infosys', 'Salesforce'], ['L&T', 'Bechtel'],
  ['company.in', 'company.com'], ['@hqcampus.in', '@hqcampus.com'],
  ['AS24560 Bharti Airtel', 'AS7922 Comcast'], ['AS55836 Reliance Jio', 'AS701 Verizon'], ['AS9829 BSNL', 'AS7018 AT&T'], ['AS45609 Airtel', 'AS20115 Spectrum'],
  ['West Bengal', 'Illinois'], ['Karnataka', 'Texas'], ['Maharashtra', 'New York'],
  ['New Delhi', 'Washington'], ['Kolkata', 'Chicago'], ['Bengaluru', 'Austin'], ['Mumbai', 'New York'], ['Delhi', 'Washington'],
  ['DPDP request', 'CCPA request'], ['(DPDP)', '(BIPA)'], ['DPDP', 'CCPA'],
  ['Driving Licence', 'Driver’s License'], ['Aadhaar', 'State ID'], ['PAN', 'Passport'],
  ['Maruti Suzuki', 'Toyota'], ['Innova Crysta', 'Highlander'], ['Redmi Note 13', 'Galaxy S23'], ['OnePlus 12', 'Pixel 8a'],
  ['km/h', 'mph'], ['IST', 'CT'],
]
// Car models (exact field values), Indian → US market.
const CARS: Record<string, [string, string]> = {
  'Maruti Suzuki|Swift': ['Toyota', 'Corolla'], 'Hyundai|Creta': ['Honda', 'CR-V'], 'Tata|Nexon': ['Ford', 'Escape'], 'Mahindra|XUV700': ['Jeep', 'Grand Cherokee'],
  'Honda|City': ['Honda', 'Civic'], 'Toyota|Innova Crysta': ['Toyota', 'Highlander'], 'Kia|Seltos': ['Kia', 'Sportage'], 'Maruti Suzuki|Baleno': ['Nissan', 'Sentra'],
  'Skoda|Slavia': ['Volkswagen', 'Jetta'], 'MG|Hector': ['Chevrolet', 'Equinox'], 'Honda|Activa': ['Vespa', 'Primavera'], 'Royal Enfield|Classic 350': ['Harley-Davidson', 'Sportster'],
  'Hyundai|Verna': ['Hyundai', 'Elantra'], 'Tata|Punch': ['Subaru', 'Crosstrek'], 'Mahindra|Scorpio-N': ['Ford', 'Bronco'], 'Toyota|Fortuner': ['Toyota', '4Runner'],
}
const US_CARS: [string, string][] = [['Toyota', 'Camry'], ['Ford', 'F-150'], ['Tesla', 'Model 3'], ['Chevrolet', 'Malibu'], ['Honda', 'Accord'], ['Jeep', 'Wrangler'], ['Subaru', 'Outback'], ['Nissan', 'Rogue'], ['Hyundai', 'Tucson'], ['BMW', 'X3']]
const US_HOLIDAYS: [string, string][] = [['New Year’s Day', '01-01'], ['Martin Luther King Jr. Day', '01-19'], ['Memorial Day', '05-25'], ['Independence Day', '07-04'], ['Labor Day', '09-07'], ['Thanksgiving Day', '11-26'], ['Christmas Day', '12-25']]

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function hash(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}
/** A US plate for an Indian one, stable per plate; styles of California, Texas, New York and Illinois. */
function usPlateFor(p: string, used: Set<string>) {
  const L = 'ABCDEFGHJKLMNPRSTUVWXYZ'
  for (let salt = 0; ; salt++) {
    const h = hash(p + '#' + salt)
    const l = (k: number) => L[(h >>> (k * 5)) % L.length]
    const d = (k: number) => String((h >>> (k * 3)) % 10)
    const style = h % 4
    const plate = style === 0 ? `${1 + (h % 9)}${l(1)}${l(2)}${l(3)}${d(4)}${d(5)}${d(6)}` // CA 7ABC123
      : style === 1 ? `${l(1)}${l(2)}${l(3)}-${d(4)}${d(5)}${d(6)}${d(7)}` // TX ABC-1234
        : style === 2 ? `${l(2)}${l(3)}${l(4)}-${d(5)}${d(6)}${d(7)}${d(8)}` // NY ABC-1234
          : `${l(3)}${l(4)} ${d(5)}${d(6)}${d(7)}${d(8)}${d(9)}` // IL AB 12345
    if (!used.has(plate)) { used.add(plate); return plate }
  }
}
function usPhone(p: string) {
  const h = hash(p)
  const area = [312, 773, 630, 847, 708][h % 5]
  return `+1 (${area}) 555-01${String(h % 100).padStart(2, '0')}`
}

/** Turns the (India) demo seed into the US demo data, in place. */
export function usLocalize(db: DBState, personas: Persona[]) {
  // 1. Names: every person's first and last name maps to an American one, consistently everywhere.
  const firsts = new Set<string>(), lasts = new Set<string>()
  const people = [...db.employees.map((e) => e.name), ...db.visitors.map((v) => v.name), ...personas.map((p) => p.name)]
  for (const n of people) { const parts = n.split(' '); if (parts.length < 2) continue; parts.slice(0, -1).forEach((x) => firsts.add(x)); lasts.add(parts[parts.length - 1]) }
  const tokenMap = new Map<string, string>()
  ;[...firsts].sort().forEach((t, i) => tokenMap.set(t, US_FIRST[i % US_FIRST.length]))
  ;[...lasts].sort().forEach((t, i) => { if (!tokenMap.has(t)) tokenMap.set(t, US_LAST[i % US_LAST.length]) })
  const fullMap = new Map<string, string>()
  for (const p of personas) if (US_PERSONA_NAMES[p.id]) fullMap.set(p.name, US_PERSONA_NAMES[p.id])
  // Two people may not end up with the same name.
  const usedNames = new Set<string>(fullMap.values())
  for (const n of people) {
    if (fullMap.has(n)) continue
    let us = n.split(' ').map((x) => tokenMap.get(x) ?? x).join(' ')
    for (let k = 0; usedNames.has(us); k++) us = `${US_FIRST[(hash(n) + k) % US_FIRST.length]} ${us.split(' ').pop()}`
    usedNames.add(us); fullMap.set(n, us)
  }
  const emailLocal = (n: string) => n.toLowerCase().replace(/[^a-z ]/g, '').replace(' ', '.')
  const emailMap = new Map<string, string>([...fullMap].map(([a, b]) => [emailLocal(a), emailLocal(b)]))

  // 2. Plates.
  const usedPlates = new Set<string>()
  const plateMap = new Map<string, string>()
  for (const v of db.vehicles) plateMap.set(v.plate, usPlateFor(v.plate, usedPlates))

  // 3. One pass over every string in the data. Identifiers are left alone.
  const alt = (keys: string[]) => new RegExp(keys.sort((a, b) => b.length - a.length).map(escapeRe).join('|'), 'g')
  const reNames = alt([...fullMap.keys()])
  const reTokens = new RegExp(`\\b(${[...tokenMap.keys()].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})\\b`, 'g')
  const rePlates = plateMap.size ? alt([...plateMap.keys()]) : null
  const phraseMap = new Map(PHRASES)
  const rePhrases = new RegExp(PHRASES.map(([a]) => a).sort((a, b) => b.length - a.length).map((a) => (/^[A-Za-z]/.test(a) && /[A-Za-z]$/.test(a) ? `\\b${escapeRe(a)}\\b` : escapeRe(a))).join('|'), 'g')
  const reEmail = /\b([a-z]+\.[a-z]+)@/g
  const rePhone = /\+91[ -]?\d[\d ]{8,12}\d/g
  const reKmh = /([\d,]+) km\/h/g
  const fix = (s: string) => {
    let t = s.replace(reNames, (m) => fullMap.get(m) ?? m)
    t = t.replace(reTokens, (m) => tokenMap.get(m) ?? m)
    if (rePlates) t = t.replace(rePlates, (m) => plateMap.get(m) ?? m)
    // Plates that are not in the register (visitors' cars): any Indian-format plate gets a US one.
    t = t.replace(/\b[A-Z]{2} \d{1,2} [A-Z]{1,3} \d{1,4}\b/g, (m) => { if (!plateMap.has(m)) plateMap.set(m, usPlateFor(m, usedPlates)); return plateMap.get(m)! })
    t = t.replace(reEmail, (m, local: string) => `${emailMap.get(local) ?? local}@`)
    t = t.replace(rePhone, (m) => usPhone(m))
    t = t.replace(reKmh, (_m, n: string) => `${Math.round(Number(n.replace(/,/g, '')) * 0.621371).toLocaleString('en-US')} km/h`)
    t = t.replace(rePhrases, (m) => phraseMap.get(m) ?? m)
    t = t.replace(/\b49\.37\./g, '73.110.').replace(/\b103\.21\.58\./g, '98.206.58.')
    return t
  }
  const skipKey = (k: string) => k === 'id' || /Id$|Ids$/.test(k) || k === 'hash' || k === 'prevHash' || k === 'href' || k === 'hashAlg'
  const walk = (v: unknown, key = ''): unknown => {
    if (typeof v === 'string') return skipKey(key) ? v : fix(v)
    if (Array.isArray(v)) return v.map((x) => walk(x, key))
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      for (const k of Object.keys(o)) {
        if (k === 'country' && o[k] === 'IN') { o[k] = 'US'; continue }
        o[k] = walk(o[k], k)
      }
      if (typeof o.make === 'string' && typeof o.model === 'string') {
        const us = CARS[`${o.make}|${o.model}`] ?? US_CARS[hash(`${o.make}|${o.model}`) % US_CARS.length]
        o.make = us[0]; o.model = us[1]
      }
      return o
    }
    return v
  }
  const audit = db.audit
  db.audit = []
  walk(db)
  db.audit = walk(audit) as AuditRecord[]
  for (const p of personas) walk(p)
  // Geo for the campus city: Chicago.
  const chi = (g: { city: string; lat?: number; lng?: number }) => { if (g.city === 'Chicago') { g.lat = 41.88; g.lng = -87.63 } }
  for (const l of db.logins) if (l.geo) chi(l.geo as { city: string; lat?: number; lng?: number })
  for (const s of db.sessions) if (s.geo) chi(s.geo as { city: string; lat?: number; lng?: number })

  // 4. US federal holidays (same count of records, same ids where they exist).
  const yr = new Date().getUTCFullYear()
  db.holidays = US_HOLIDAYS.map(([name, md], k) => ({ ...(db.holidays[k] ?? db.holidays[0]), id: db.holidays[k]?.id ?? `hol-us-${k}`, name, date: `${md < new Date().toISOString().slice(5, 10) ? yr + 1 : yr}-${md}` }))
  db.settings = { ...db.settings, region: 'US' }

  // 5. The audit chain is rebuilt over the translated records.
  let prev = 'GENESIS'
  db.audit = db.audit.map((rec) => {
    const full = { ...rec, hashAlg: HASH_ALG, prevHash: prev, hash: '' } as AuditRecord
    full.hash = hashRecord(full)
    prev = full.hash
    return full
  })
}

/** Runtime text that names India-specific places or domains (simulation scripts), in the active region. */
export function locText(s: string) {
  if (regionNow() !== 'US') return s
  return PHRASES.reduce((t, [a, b]) => t.split(a).join(b), s)
}

/** A sign-in location in the active region (the simulation's Indian cities become American ones). */
export function locGeo<G extends { city: string; region?: string; country: string; asn?: string }>(g: G): G {
  if (regionNow() !== 'US') return g
  return { ...g, city: locText(g.city), ...(g.region ? { region: locText(g.region) } : {}), country: g.country === 'IN' ? 'US' : g.country, ...(g.asn ? { asn: locText(g.asn) } : {}) }
}
/** All phrase replacements (India → US), for the console's display pass. */
export const US_PHRASES: readonly [string, string][] = PHRASES
