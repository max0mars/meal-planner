import { describe, expect, it } from 'vitest'
import { newId, seedId, slug } from './ids'

describe('ids', () => {
  it('newId gives a different string each time', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId()))
    expect(ids.size).toBe(200)
    expect(typeof [...ids][0]).toBe('string')
  })
  it('seedId is the same every time for the same food', () => {
    expect(seedId('ing', 'Chicken thigh')).toBe('ing:chicken-thigh')
    expect(seedId('ing', 'Chicken thigh')).toBe(seedId('ing', ' chicken  THIGH '))
  })
  it('slug drops accents and punctuation', () => {
    expect(slug('Crème fraîche (full-fat)')).toBe('creme-fraiche-full-fat')
  })
})
