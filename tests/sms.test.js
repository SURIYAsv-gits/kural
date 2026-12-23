import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSmsText, parseSmsText, shortId, expandId, smsLink, normalizeSmsNumber, SMS_MAX } from '../shared/sms.js'

const sos = {
  id: 'SOS-1797315091406-8oy1g',
  location: { lat: 13.0827, lng: 80.2707, accuracy: 12 },
  people: 3,
  needs: ['water', 'child'],
  phone: '9876543210',
  message: 'thanni veetukulla varudhu | help'
}

test('short id round trip', () => {
  assert.equal(shortId(sos.id), '18zgk8eem-8oy1g'.replace('18zgk8eem', Number(1797315091406).toString(36)))
  assert.deepEqual(expandId(shortId(sos.id)), { id: sos.id, ms: 1797315091406 })
  assert.equal(expandId(sos.id).id, sos.id)
  assert.equal(expandId('hello'), null)
  assert.equal(expandId('zz-abc'), null)
})

test('build: format and length', () => {
  const t = buildSmsText(sos)
  assert.match(t, /^KURAL SOS [0-9a-z]+-8oy1g \| 13\.08270,80\.27070 \| 3p \| WC \| 9876543210 \| thanni veetukulla varudhu \/ help$/)
  assert.ok(t.length <= SMS_MAX)
  const long = buildSmsText({ ...sos, message: 'x '.repeat(200) })
  assert.ok(long.length <= SMS_MAX, String(long.length))
  assert.ok(long.endsWith('…'))
  const empty = buildSmsText({ id: sos.id, people: 1, needs: [], message: '' })
  assert.match(empty, /\| - \| 1p \| - \| -$/)
})

test('parse what we build (round trip)', () => {
  const { data, errors, warnings } = parseSmsText(buildSmsText(sos))
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings, [])
  assert.equal(data.sosId, sos.id)
  assert.deepEqual(data.location, { lat: 13.0827, lng: 80.2707 })
  assert.equal(data.peopleCount, 3)
  assert.deepEqual(data.needs, ['water', 'child'])
  assert.equal(data.phone, '9876543210')
  assert.equal(data.message, 'thanni veetukulla varudhu / help')
  assert.equal(data.createdAtMs, 1797315091406)
})

test('parse Tamil message and empty fields', () => {
  const t = buildSmsText({ id: sos.id, people: 1, needs: [], message: 'வீட்டுக்குள் தண்ணீர்' })
  const { data, errors } = parseSmsText(t)
  assert.deepEqual(errors, [])
  assert.equal(data.location, null)
  assert.equal(data.phone, '')
  assert.equal(data.message, 'வீட்டுக்குள் தண்ணீர்')
})

test('parse messy pasted text (extra words, spaces, line breaks, +91)', () => {
  const t = `Fwd:\n  kural sos ${shortId(sos.id)}|13.0827 , 80.2707|5 p| wi |+91 98765 43210| roof mela irukkom\n`
  const { data, errors } = parseSmsText(t)
  assert.deepEqual(errors, [])
  assert.equal(data.sosId, sos.id)
  assert.equal(data.peopleCount, 5)
  assert.deepEqual(data.needs, ['water', 'injury'])
  assert.equal(data.phone, '9876543210')
  assert.equal(data.message, 'roof mela irukkom')
})

test('partial / bad SMS keeps what can be read', () => {
  let r = parseSmsText('KURAL SOS ??? | 13.1,80.2 | help us')
  assert.deepEqual(r.errors, [])
  assert.equal(r.data.sosId, null)
  assert.ok(r.warnings.some((w) => w.includes('duplicates')))
  assert.deepEqual(r.data.location, { lat: 13.1, lng: 80.2 })
  assert.equal(r.data.message, 'help us')

  r = parseSmsText('KURAL SOS ' + shortId(sos.id) + ' | 999,80 | 2p')
  assert.ok(r.warnings.some((w) => w.includes('not valid')))
  assert.equal(r.data.location, null)
  assert.equal(r.data.peopleCount, 2)

  r = parseSmsText('please help, water everywhere near Velachery')
  assert.deepEqual(r.errors, [])
  assert.ok(r.warnings.some((w) => w.includes('No "KURAL SOS"')))
  assert.equal(r.data.message, 'please help, water everywhere near Velachery')

  assert.ok(parseSmsText('').errors.length === 1)
  assert.ok(parseSmsText('KURAL SOS').errors.length === 1)
  assert.ok(parseSmsText('?? -- !!').errors.length === 1)
  r = parseSmsText('KURAL SOS ' + shortId(sos.id) + ' | 13.1,80.2 | 1p | - | - | help\nSent 10:42')
  assert.equal(r.data.message, 'help')
  assert.ok(r.warnings.some((w) => w.includes('Extra lines')))
})

test('sms link for Android and iPhone', () => {
  assert.equal(normalizeSmsNumber('98765 43210'), '+919876543210')
  assert.equal(normalizeSmsNumber('+91 98765 43210'), '+919876543210')
  assert.equal(normalizeSmsNumber(''), '')
  assert.equal(smsLink('9876543210', 'a b|c', 'Android'), 'sms:+919876543210?body=a%20b%7Cc')
  assert.equal(smsLink('9876543210', 'hi', 'iPhone OS'), 'sms:+919876543210&body=hi')
  assert.equal(smsLink('', 'hi', 'Android'), 'sms:?body=hi')
})

test('emoji messages never break the SMS text or link', () => {
  for (let pad = 0; pad < 6; pad++) {
    const t = buildSmsText({ ...sos, message: 'A'.repeat(pad) + '💧'.repeat(100) })
    assert.ok(t.length <= 160)
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(t), 'no half emoji')
    assert.doesNotThrow(() => smsLink('', t, 'Android'))
  }
  assert.doesNotThrow(() => smsLink('', 'bad \uD83D end', 'Android'))
})
