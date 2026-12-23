// Every emergency type, in Tamil and English: expected priority on the keyword-rules path
// and on the AI path (Gemini / Groq mocked), plus follow-up questions and "all AI fails".
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.GEMINI_API_KEY = 'AQ.FAKE_GEMINI_KEY'
process.env.GROQ_API_KEY = 'gsk_FAKE_GROQ_KEY'
const { triage } = await import('../api/triage.js')
const { followup } = await import('../api/followup.js')
const { triageByRules, detectEmergency } = await import('../shared/triageRules.js')

// [type, message, expected priority]
export const CASES = [
  ['flood', 'தண்ணீர் வீட்டுக்குள் வருகிறது', 'high'],
  ['flood', 'water entering house', 'high'],
  ['flood + trapped', 'தண்ணீர் உயருது, வீட்டுக்குள் சிக்கி இருக்கோம்', 'critical'],
  ['flood + trapped', 'water rising, we are trapped inside', 'critical'],
  ['flood (Tanglish)', 'thanni kazhuthu varai', 'critical'],
  ['fire', 'தீ பிடிச்சிருச்சு', 'high'],
  ['fire', 'fire in the shop next door', 'high'],
  ['fire (Tanglish)', 'theeppidichu', 'high'],
  ['fire + people inside', 'வீட்டில் தீ, உள்ளே மாட்டிக்கொண்டோம்', 'critical'],
  ['fire + people inside', 'house on fire, people inside', 'critical'],
  ['collapse', 'சுவர் இடிந்து விழுந்தது', 'high'],
  ['collapse', 'wall collapsed near our house', 'high'],
  ['collapse + trapped', 'கட்டிடம் இடிந்தது, அடியில் ஆட்கள்', 'critical'],
  ['collapse + trapped', 'building collapsed, people trapped under debris', 'critical'],
  ['breathing', 'மூச்சு விட முடியல', 'critical'],
  ['breathing', 'he cannot breathe', 'critical'],
  ['heart attack', 'அப்பாவுக்கு நெஞ்சு வலி', 'critical'],
  ['heart attack', 'heart attack, please come fast', 'critical'],
  ['unconscious', 'பாட்டி மயங்கி விழுந்துட்டாங்க', 'critical'],
  ['unconscious', 'my father is unconscious', 'critical'],
  ['bleeding', 'காலில் ரத்தம் நிக்கல', 'critical'],
  ['bleeding', 'heavy bleeding from the head', 'critical'],
  ['labour', 'மனைவிக்கு பிரசவ வலி', 'critical'],
  ['labour', 'my wife is in labour pain', 'critical'],
  ['injury', 'கால் உடைந்துவிட்டது, காயம்', 'high'],
  ['injury', 'he is injured but talking', 'high'],
  ['accident', 'விபத்து நடந்தது', 'high'],
  ['accident', 'bike accident on the bridge', 'high'],
  ['minor injury', 'சின்ன காயம் தான்', 'medium'],
  ['minor injury', 'small cut on my hand', 'medium'],
  ['landslide', 'நிலச்சரிவு ஏற்பட்டது', 'high'],
  ['landslide', 'landslide near our village', 'high'],
  ['landslide + buried', 'மண் சரிவு, வீடு புதைந்தது', 'critical'],
  ['cyclone / tree', 'மரம் விழுந்தது, யாருக்கும் காயம் இல்லை', 'medium'],
  ['cyclone / tree', 'tree fell on the road, all safe', 'medium'],
  ['electric shock', 'கரண்ட் ஷாக் அடிச்சிருச்சு', 'critical'],
  ['electric shock', 'my son got an electric shock', 'critical'],
  ['snake bite', 'பாம்பு கடி', 'high'],
  ['snake bite', 'snake bite on his leg', 'high'],
  ['missing person', 'என் அம்மாவை காணவில்லை', 'high'],
  ['missing person', 'my brother is missing since morning', 'high'],
  ['elderly alone', 'பாட்டி தனியா இருக்காங்க', 'high'],
  ['child alone', 'child alone at home', 'high'],
  ['food / water / medicine', 'சாப்பாடு வேண்டும்', 'medium'],
  ['food / water / medicine', 'need food and drinking water', 'medium'],
  ['medicine', 'insulin மருந்து தேவை', 'medium'],
  ['medicine', 'need medicine for fever', 'medium'],
  ['stuck but safe', 'வீட்டில் இருக்கோம், பாதுகாப்பா இருக்கோம், வெளியே போக முடியல', 'medium'],
  ['stuck but safe', 'stuck at home but safe', 'medium'],
  ['safe / info', 'நாங்கள் பாதுகாப்பாக இருக்கிறோம்', 'low'],
  ['safe / info', 'where is the relief camp?', 'low'],
  ['unclear', 'உதவி', 'medium'],
  ['unclear', 'help', 'medium'],
  // misspellings and words that must NOT trigger the wrong type
  ['false positive: neck pain', 'kazhuthu vali, doctor venum', 'medium'],
  ['false positive: no water', 'thanni illa saapadu illa', 'medium'],
  ['false positive: fire station', 'fire station near us, we are safe', 'low'],
  ['false positive: blood donation', 'blood donation needed', 'medium'],
  ['false positive: no one injured', 'no one is injured, just stuck at home', 'medium'],
  ['misspelt: trapped by water', 'thanni veetukulla varudhu, maatikittom', 'critical'],
  ['misspelt: accident', 'bike accidnt', 'high'],
  ['misspelt: heart attack', 'nenjuvali', 'critical'],
  ['misspelt: unconscious', 'unconcious', 'critical'],
  ['misspelt: electric shock', 'electrik shock', 'critical'],
  ['misspelt: missing', 'amma kaanavilla', 'high'],
  ['heart (Tanglish)', 'en appa ku nenjula vali', 'critical'],
  ['tree on house', 'maram veedu mela vizhundhuchu', 'high'],
  ['gas leak', 'gas leak in kitchen', 'high'],
  ['electric post', 'electric post fell on the road', 'high'],
  ['info', 'just want to know relief camp address', 'low'],
  // one level up: more people, child, elderly, pregnant (never above critical)
  ['bump: snake bite + elderly', 'தாத்தாவுக்கு பாம்பு கடி', 'critical'],
  ['bump: food + children', 'need food, 3 small children', 'high'],
  ['bump: food + 6 people', '6 பேருக்கு சாப்பாடு வேண்டும்', 'high'],
  ['bump: flood + baby', 'water rising, baby with us', 'critical'],
  ['bump: critical stays critical', 'heart attack, grandmother', 'critical']
]

const input = (message) => ({ message, needs: [], peopleCount: 1, followUps: [] })

test('keyword rules: every emergency type in Tamil and English', () => {
  const bad = CASES.filter(([, m, exp]) => triageByRules(input(m)).priority !== exp).map(
    ([t, m, exp]) => `${t}: "${m}" expected ${exp}, got ${triageByRules(input(m)).priority}`
  )
  assert.deepEqual(bad, [])
})

test('keyword rules: every result has a danger and a summary (card never empty)', () => {
  for (const [, m] of CASES) {
    const r = triageByRules(input(m))
    assert.ok(r.danger && r.summary_en && r.summary_ta, m)
  }
  assert.match(triageByRules(input('help')).summary_en, /Help is being arranged/)
})

const geminiReply = (obj) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }) })
const groqReply = (obj) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }] }) })
const fail = (s) => ({ ok: false, status: s, json: async () => ({}) })

test('AI path (mocked Gemini): priority, prompt and hints for every type', async () => {
  for (const [type, m, exp] of CASES) {
    let sent
    const fetchImpl = async (url, opts) => {
      sent = JSON.parse(opts.body)
      return geminiReply({ priority: exp, people: 1, vulnerable: [], danger: type, summary_en: 'x', summary_ta: 'y' })
    }
    const r = await triage(input(m), { fetchImpl })
    assert.equal(r.source, 'gemini', m)
    assert.equal(r.priority, exp, `${type}: ${m}`)
    const sys = sent.systemInstruction.parts[0].text
    assert.ok(sys.includes('PRIORITY RULES') && sys.includes('people inside a fire') && sys.includes('electric shock'))
    assert.ok(Array.isArray(sent.safetySettings) && sent.safetySettings.length >= 4, 'safety settings sent')
    const user = JSON.parse(sent.contents[0].parts[0].text)
    const hints = detectEmergency(input(m)).types.map((t) => t.en)
    assert.deepEqual(user.keywordHints, hints)
  }
})

test('AI path (mocked Groq after Gemini blocks): priority for every type', async () => {
  for (const [type, m, exp] of CASES) {
    const fetchImpl = async (url) =>
      url.includes('generativelanguage')
        ? { ok: true, status: 200, json: async () => ({ promptFeedback: { blockReason: 'SAFETY' } }) }
        : groqReply({ priority: exp, people: 1, vulnerable: [], danger: type, summary_en: 'x', summary_ta: 'y' })
    const r = await triage(input(m), { fetchImpl })
    assert.equal(r.source, 'groq', m)
    assert.equal(r.priority, exp, `${type}: ${m}`)
    assert.ok(r.tried.includes('gemini:blocked'))
  }
})

test('AI says "low" for a real emergency → rules priority wins', async () => {
  for (const [type, m, exp] of CASES) {
    if (exp === 'low') continue
    const fetchImpl = async () => geminiReply({ priority: 'low', people: 1, vulnerable: [], danger: '', summary_en: '', summary_ta: '' })
    const r = await triage(input(m), { fetchImpl })
    const rules = triageByRules(input(m))
    if (detectEmergency(input(m)).types.length) assert.equal(r.priority, rules.priority, `${type}: ${m}`)
    assert.ok(r.summary_en, 'never an empty summary')
  }
})

test('all AI fails → every SOS still gets the right priority and a reply', async () => {
  for (const [type, m, exp] of CASES) {
    const r = await triage(input(m), { fetchImpl: async () => fail(500) })
    assert.equal(r.source, 'rules')
    assert.equal(r.priority, exp, `${type}: ${m}`)
    assert.ok(r.summary_en && r.summary_ta)
  }
  const r = await triage(input('asdf qwer'), { fetchImpl: async () => fail(503) })
  assert.equal(r.priority, 'medium')
  assert.match(r.summary_en, /Help is being arranged/)
})

test('follow-up: 1–2 sensible Tamil questions for every type, even when AI fails', async () => {
  const expectTopic = {
    fire: 'fire', collapse: 'trapped', landslide: 'trapped', breathing: 'breathing', 'heart attack': 'breathing',
    unconscious: 'breathing', bleeding: 'breathing', labour: 'breathing', 'electric shock': 'breathing',
    'snake bite': 'breathing', 'missing person': 'missing', flood: 'water', 'food / water / medicine': 'need',
    injury: 'breathing', accident: 'injury'
  }
  for (const [type, m] of CASES) {
    const r = await followup({ ...input(m), hasLocation: true }, { fetchImpl: async () => fail(500) })
    assert.equal(r.source, 'fixed')
    if (type === 'safe / info') continue
    assert.ok(r.questions.length >= 1 && r.questions.length <= 2, `${type}: ${m} → ${r.questions.length}`)
    for (const q of r.questions) assert.match(q.ta, /[\u0B80-\u0BFF]/, 'Tamil text')
    const want = expectTopic[type]
    if (want) assert.equal(r.questions[0].topic, want, `${type}: ${m}`)
  }
})

test('follow-up: AI answers with only unknown topics → fixed questions for the type', async () => {
  const fetchImpl = async () => geminiReply({ questions: [{ topic: 'weather', ta: 'அ', en: 'a' }] })
  const r = await followup({ ...input('house on fire'), hasLocation: true }, { fetchImpl })
  assert.equal(r.questions[0].topic, 'fire')
})
