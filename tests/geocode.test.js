import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatAddress, requestAddress, getAddress, subscribeAddresses, _setTestHooks, GAP_MS, keyOf } from '../src/geocode.js'

test('formatAddress gives "area, town, state"', () => {
  assert.equal(
    formatAddress({ address: { suburb: 'Gandhi Nagar', city: 'Erode', state_district: 'Erode', state: 'Tamil Nadu', country: 'India' } }),
    'Gandhi Nagar, Erode, Tamil Nadu'
  )
  assert.equal(formatAddress({ address: { village: 'Kodiveri', county: 'Gobichettipalayam', state: 'Tamil Nadu' } }), 'Kodiveri, Gobichettipalayam, Tamil Nadu')
  assert.equal(formatAddress({ address: { state: 'Tamil Nadu' }, display_name: 'Anna Salai, Chennai, Tamil Nadu, 600002, India' }), 'Anna Salai, Chennai, Tamil Nadu')
  assert.equal(formatAddress({}), '')
})

test('queue: max 1 request per second, cache, failure → coordinates', async () => {
  const calls = []
  let clock = 0
  const realNow = Date.now
  Date.now = () => clock
  _setTestHooks({
    reset: true,
    sleep: async (ms) => { clock += ms },
    fetch: async (url) => {
      calls.push({ url, at: clock })
      if (url.includes('lat=1&')) return { ok: false, status: 429, json: async () => ({}) }
      return { ok: true, json: async () => ({ address: { suburb: 'Area' + calls.length, city: 'Erode', state: 'Tamil Nadu' } }) }
    }
  })
  try {
    const done = new Promise((resolve) => {
      const un = subscribeAddresses(() => {
        if (['11.3,77.7', '11.4,77.7', '1,2'].every((k) => { const [a, b] = k.split(','); return getAddress(+a, +b)?.status !== 'loading' })) { un(); resolve() }
      })
    })
    requestAddress(11.3, 77.7)
    requestAddress(11.4, 77.7)
    requestAddress(11.30001, 77.70001) // same place (cache key) → no extra request
    requestAddress(1, 2)
    assert.equal(getAddress(11.3, 77.7).status, 'loading')
    await done
    assert.equal(calls.length, 3)
    for (let i = 1; i < calls.length; i++) assert.ok(calls[i].at - calls[i - 1].at >= GAP_MS, 'at least 1.1 s apart')
    assert.equal(getAddress(11.3, 77.7).text, 'Area1, Erode, Tamil Nadu')
    assert.equal(getAddress(1, 2).status, 'error')
    assert.equal(getAddress(1, 2).text, '1.00000, 2.00000')
    assert.ok(calls[0].url.includes('accept-language=en') && calls[0].url.includes('format=jsonv2'))
    requestAddress(11.3, 77.7)
    assert.equal(calls.length, 3, 'cached: no new request')
    assert.equal(keyOf(11.30001, 77.70001), keyOf(11.3, 77.7))
  } finally {
    Date.now = realNow
  }
})
