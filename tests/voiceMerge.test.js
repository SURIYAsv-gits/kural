// Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeResults, removeRepeats, capText, sessionText, combineText, VOICE_MAX } from '../src/voiceMerge.js'

test('Android cumulative results keep only the newest', () => {
  assert.equal(sessionText(['இப்ப', 'இப்ப வந்து', 'இப்ப வந்து நான்']), 'இப்ப வந்து நான்')
})

test('Desktop separate pieces are joined', () => {
  assert.equal(sessionText(['thanni', 'varudhu']), 'thanni varudhu')
  assert.equal(sessionText(['thanni ', ' veetukulla', 'varudhu']), 'thanni veetukulla varudhu')
})

test('Typed text before the mic is kept (replace, never append)', () => {
  const base = 'TEST typed first'
  // each update REPLACES the box with base + session text
  const updates = [['இப்ப'], ['இப்ப', 'இப்ப வந்து'], ['இப்ப', 'இப்ப வந்து', 'இப்ப வந்து நான்']]
  let box = base
  for (const u of updates) box = combineText(base, sessionText(u))
  assert.equal(box, 'TEST typed first இப்ப வந்து நான்')
  assert.equal(combineText('', 'thanni'), 'thanni')
  assert.equal(combineText('  hello ', ''), 'hello')
})

test('Mixed: cumulative after a separate piece', () => {
  assert.equal(mergeResults(['thanni', 'thanni varudhu']), 'thanni varudhu')
  assert.equal(mergeResults(['help', 'thanni', 'thanni varudhu']), 'help thanni varudhu')
})

test('Older shorter copies and empties are ignored', () => {
  assert.equal(mergeResults(['இப்ப வந்து', 'இப்ப', '', '  ']), 'இப்ப வந்து')
})

test('The real Android bug output is cleaned', () => {
  assert.equal(removeRepeats('இப்ப வந்து இப்ப வந்து நான் இப்ப வந்து நான் கொஞ்சம்'), 'இப்ப வந்து நான் கொஞ்சம்')
  assert.equal(removeRepeats('help help me'), 'help me')
  assert.equal(removeRepeats('a b c'), 'a b c')
})

test('Voice part is capped at 200 characters at a word boundary', () => {
  const long = Array.from({ length: 80 }, (_, i) => 'word' + i).join(' ')
  const out = capText(long)
  assert.ok(out.length <= VOICE_MAX)
  assert.ok(long.startsWith(out))
  assert.ok(!out.endsWith(' '))
  assert.ok(sessionText([long]).length <= VOICE_MAX)
})
