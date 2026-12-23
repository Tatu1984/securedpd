// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest'
import { randomBytes } from 'crypto'
import { matchConfidence, bestMatches, seal, open, cosine, validEmbedding } from '@/securedpd/server/biometrics'

beforeAll(() => { process.env.SPD_BIOMETRIC_KEY = randomBytes(32).toString('base64') })

const vec = (seed: number) => Array.from({ length: 128 }, (_, i) => Math.sin(seed * 13.7 + i * 0.91))
const blend = (a: number[], b: number[], t: number) => a.map((v, i) => v * (1 - t) + b[i] * t)

describe('match confidence', () => {
  it('maps SFace cosine onto the 0.80 default threshold', () => {
    expect(matchConfidence(0.363)).toBeCloseTo(0.8, 5)
    expect(matchConfidence(0.2)).toBe(0)
    expect(matchConfidence(-0.5)).toBe(0)
    expect(matchConfidence(0.6)).toBe(1)
    expect(matchConfidence(0.9)).toBe(1)
    const mid = matchConfidence(0.48)
    expect(mid).toBeGreaterThan(0.8)
    expect(mid).toBeLessThan(1)
  })
})

describe('best matches', () => {
  it('keeps the best score per person, highest first', () => {
    const a = vec(1), b = vec(2)
    const probe = blend(a, b, 0.1)
    const out = bestMatches(probe, [{ employeeId: 'emp-a', embedding: blend(a, b, 0.4) }, { employeeId: 'emp-a', embedding: a }, { employeeId: 'emp-b', embedding: b }])
    expect(out.map((x) => x.employeeId)).toEqual(['emp-a', 'emp-b'])
    expect(out[0].cosine).toBeCloseTo(cosine(probe, a), 6)
  })
  it('validates embeddings', () => {
    expect(validEmbedding(vec(1))).toBe(true)
    expect(validEmbedding(vec(1).slice(0, 127))).toBe(false)
    expect(validEmbedding([...vec(1).slice(0, 127), NaN])).toBe(false)
  })
})

describe('encryption', () => {
  it('round-trips and detects tampering', () => {
    const plain = Buffer.from('face template bytes')
    const sealed = seal(plain)
    expect(sealed.includes(plain)).toBe(false)
    expect(open(sealed).equals(plain)).toBe(true)
    const bad = Buffer.from(sealed)
    bad[bad.length - 1] ^= 1
    expect(() => open(bad)).toThrow()
  })
  it('refuses without a proper key', () => {
    const k = process.env.SPD_BIOMETRIC_KEY
    process.env.SPD_BIOMETRIC_KEY = 'short'
    expect(() => seal(Buffer.from('x'))).toThrow(/SPD_BIOMETRIC_KEY/)
    process.env.SPD_BIOMETRIC_KEY = k
  })
})
