import { describe, expect, it } from 'vite-plus/test'
import { PAY_APPS, payTarget, phoneOf } from './pay'

const app = (id: string) => PAY_APPS.find((a) => a.id === id)!

describe('payTarget', () => {
  it('opens an app that has a link of its own directly', () => {
    expect(payTarget(app('moovit'), 'android')).toEqual({
      url: 'intent://nearby?partner_id=smart-line#Intent;scheme=moovit;package=com.tranzmate;end',
      direct: true,
    })
    expect(payTarget(app('moovit'), 'ios')).toEqual({ url: 'moovit://nearby?partner_id=smart-line', direct: true })
  })

  it("opens Cello's public transport screen on Android, its store page on an iPhone", () => {
    expect(payTarget(app('cello'), 'android')).toEqual({
      url: 'intent://www.cellopark.co.il/rav-pass/#Intent;scheme=https;package=air.com.cellogroup.Cellopark;end',
      direct: true,
    })
    expect(payTarget(app('cello'), 'ios')).toEqual({ url: 'https://apps.apple.com/il/app/id499993633', direct: false })
  })

  it('opens Rav-Pass and egg on their bus QR scanner', () => {
    expect(payTarget(app('ravpass'), 'android')).toEqual({
      url: 'intent://app.ravpass.co.il/app_actions/pay/bus#Intent;scheme=https;package=co.hopon.client;end',
      direct: true,
    })
    expect(payTarget(app('egg'), 'android')).toEqual({
      url: 'intent://egg.hopon.co/app_actions/pay/bus#Intent;scheme=https;package=com.egged.egg;end',
      direct: true,
    })
    expect(payTarget(app('egg'), 'ios')).toEqual({ url: 'https://egg.hopon.co/app_actions/pay/bus', direct: true })
  })

  it("goes to the phone's own store for the rest", () => {
    expect(payTarget(app('pango'), 'android').url).toBe(
      'https://play.google.com/store/apps/details?id=com.unicell.pangoandroid',
    )
    expect(payTarget(app('pango'), 'ios').url).toBe('https://apps.apple.com/il/app/id434818173')
  })

  it('never uses an app link on a computer', () => {
    for (const a of PAY_APPS) expect(payTarget(a, null)).toMatchObject({ direct: false })
  })
})

it('tells the phones apart, an iPad that says it is a Mac included', () => {
  const nav = (userAgent: string, maxTouchPoints = 5) => ({ userAgent, maxTouchPoints })
  expect(phoneOf(nav('Mozilla/5.0 (Linux; Android 16; Pixel 10)'))).toBe('android')
  expect(phoneOf(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)'))).toBe('ios')
  expect(phoneOf(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'))).toBe('ios')
  expect(phoneOf(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0))).toBe(null)
})
