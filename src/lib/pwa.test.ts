import { describe, expect, it } from 'vite-plus/test'
import { watchForUpdates } from './pwa'

/** A service worker that can be moved through its states. */
class FakeWorker extends EventTarget {
  state = 'installing'
  to(state: string) {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

/** A registration whose next version can be found. */
class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null
  waiting: FakeWorker | null = null
  find(worker: FakeWorker) {
    this.installing = worker
    this.dispatchEvent(new Event('updatefound'))
  }
}

const watch = (reg: FakeRegistration, controlled: boolean) => {
  const ready: unknown[] = []
  watchForUpdates(
    reg as unknown as ServiceWorkerRegistration,
    { controller: controlled ? {} : null } as unknown as ServiceWorkerContainer,
    (w) => ready.push(w),
  )
  return ready
}

describe('watchForUpdates', () => {
  it('tells once a new version has installed while an older one runs the page', () => {
    const reg = new FakeRegistration()
    const ready = watch(reg, true)
    const next = new FakeWorker()
    reg.find(next)
    expect(ready).toEqual([])
    next.to('installed')
    expect(ready).toEqual([next])
  })

  it('tells at once about a version already waiting when the page opens', () => {
    const reg = new FakeRegistration()
    reg.waiting = new FakeWorker()
    expect(watch(reg, true)).toEqual([reg.waiting])
  })

  it('follows a version already installing when the page starts watching (the app opened cold)', () => {
    const reg = new FakeRegistration()
    const next = new FakeWorker()
    reg.installing = next
    const ready = watch(reg, true)
    next.to('installed')
    expect(ready).toEqual([next])
  })

  it('says nothing for the first install: there is no older version to replace', () => {
    const reg = new FakeRegistration()
    const ready = watch(reg, false)
    const first = new FakeWorker()
    reg.find(first)
    first.to('installed')
    expect(ready).toEqual([])
  })
})
