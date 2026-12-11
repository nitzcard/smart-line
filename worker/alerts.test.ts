import { describe, expect, it } from 'vite-plus/test'
import { compactAlerts } from './alerts.ts'

const NOW = Date.parse('2026-12-11T08:00:00Z')
const sec = (iso: string) => Date.parse(iso) / 1000

describe('compactAlerts', () => {
  it('keeps alerts that name lines or stops, in the app shape', () => {
    const body = {
      alerts: [
        {
          id: '12345',
          header: { he: 'קו 5 משנה מסלול', en: 'Line 5 detour' },
          description: { he: 'בשל עבודות', ar: '...' },
          active_periods: { raw: [[sec('2026-12-10T22:00:00Z'), sec('2026-12-12T22:00:00Z')]] },
          relevant_route_ids: ['10500', '10501'],
          removed_stops: [
            ['21378', 'אבן גבירול/ארלוזורוב'],
            ['', 'ללא קוד'],
          ],
          added_stops: [],
          is_deleted: false,
          is_expired: false,
        },
      ],
    }
    expect(compactAlerts(body, NOW)).toEqual([
      {
        id: '12345',
        header: { he: 'קו 5 משנה מסלול', en: 'Line 5 detour' },
        description: { he: 'בשל עבודות', en: undefined },
        periods: [[Date.parse('2026-12-10T22:00:00Z'), Date.parse('2026-12-12T22:00:00Z')]],
        routes: [10500, 10501],
        removedStops: [21378],
        addedStops: [],
      },
    ])
  })

  it('drops nationwide notices, deleted alerts and ones whose periods are all over', () => {
    const base = { header: { he: 'x' }, description: { he: '' } }
    const body = {
      alerts: [
        { ...base, id: 'national', relevant_route_ids: [], removed_stops: [], added_stops: [] },
        { ...base, id: 'deleted', relevant_route_ids: ['1'], is_deleted: true },
        { ...base, id: 'over', relevant_route_ids: ['1'], active_periods: { raw: [[0, sec('2026-12-01T00:00:00Z')]] } },
        {
          ...base,
          id: 'open',
          relevant_route_ids: ['1'],
          active_periods: { raw: [[sec('2026-12-01T00:00:00Z'), null]] },
        },
      ],
    }
    expect(compactAlerts(body, NOW).map((a) => a.id)).toEqual(['open'])
  })

  it('fails on an answer of another shape', () => {
    expect(() => compactAlerts({ nope: 1 })).toThrow(/unexpected/)
  })
})
