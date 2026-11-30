import { describe, expect, it } from 'vite-plus/test'
import { MAX_TRAFFIC_PATHS, MAX_VIA } from '../../shared/engine.ts'
import { answer } from './operations.ts'

const FROM = { lat: 32.08, lon: 34.78 }
const TO = { lat: 32.07, lon: 34.79 }

describe('answer', () => {
  it('fails an Operation whose arguments break a rule with bad-input, before fetching anything', async () => {
    const via = Array.from({ length: MAX_VIA + 1 }, (_, i) => String(i + 1))
    expect(await answer('plan', { from: FROM, to: TO, via })).toMatchObject({ ok: false, error: { code: 'bad-input' } })
    expect(await answer('plan', { from: FROM, to: TO, time: 'tomorrow' })).toMatchObject({
      ok: false,
      error: { code: 'bad-input' },
    })
    expect(await answer('nextLines', { from: FROM, to: TO, via: [], time: 'soon' })).toMatchObject({ ok: false })
  })

  it('answers a broken /plan link (NaN ends) with bad-input', async () => {
    const nan = { lat: Number.NaN, lon: Number.NaN }
    expect(await answer('plan', { from: nan, to: TO })).toMatchObject({ ok: false, error: { code: 'bad-input' } })
  })

  it('refuses more traffic paths than the limit', async () => {
    const paths = Array.from({ length: MAX_TRAFFIC_PATHS + 1 }, () => [])
    expect(await answer('trafficPath', { paths })).toMatchObject({ ok: false, error: { code: 'bad-input' } })
  })

  it('answers an unknown Operation with bad-input instead of throwing', async () => {
    expect(await answer('nope' as 'plan', { from: FROM, to: TO })).toMatchObject({
      ok: false,
      error: { code: 'bad-input' },
    })
  })
})
