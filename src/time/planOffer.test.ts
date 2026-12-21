import { describe, expect, it } from 'vitest'
import { atTime } from './blocks'
import { planOffer } from './planOffer'

const at = (hhmm: string) => atTime('2026-12-21', hhmm)

describe('when to offer planning', () => {
  it('offers today when today is empty, in the morning', () => {
    expect(planOffer({ now: at('08:00'), planned: new Set() })).toEqual({ date: '2026-12-21', label: 'today' })
  })
  it('offers tomorrow in the evening', () => {
    expect(planOffer({ now: at('19:00'), planned: new Set(['2026-12-21']) })).toEqual({ date: '2026-12-22', label: 'tomorrow' })
    expect(planOffer({ now: at('18:59'), planned: new Set(['2026-12-21']) })).toBeNull()
  })
  it('uses the time you chose', () => {
    expect(planOffer({ now: at('17:00'), promptTime: '16:30', planned: new Set(['2026-12-21']) })?.label).toBe('tomorrow')
  })
  it('prefers tomorrow in the evening, then today if tomorrow is already planned', () => {
    expect(planOffer({ now: at('20:00'), planned: new Set() })?.label).toBe('tomorrow')
    expect(planOffer({ now: at('20:00'), planned: new Set(['2026-12-22']) })?.label).toBe('today')
  })
  it('never offers a day that has a plan or that you dismissed', () => {
    expect(planOffer({ now: at('20:00'), planned: new Set(['2026-12-21', '2026-12-22']) })).toBeNull()
    expect(planOffer({ now: at('20:00'), planned: new Set(['2026-12-21']), dismissed: ['2026-12-22'] })).toBeNull()
    expect(planOffer({ now: at('08:00'), planned: new Set(), dismissed: ['2026-12-21'] })).toBeNull()
  })
})
