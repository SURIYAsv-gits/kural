// API mock tests: Gemini → Groq → rules/fixed chain, rate limit, limits. Run: npm test
// No real keys or network: fetch is mocked.
process.env.GEMINI_API_KEY = 'AQ.FAKE_GEMINI_KEY'
process.env.GROQ_API_KEY = 'gsk_FAKE_GROQ_KEY'
const { triage, default: handler } = await import('../api/triage.js')
const { followup, default: fhandler } = await import('../api/followup.js')
const good = { priority: 'critical', people: 3, vulnerable: ['elderly', 'bogus'], danger: 'Breathing difficulty', summary_en: 'Elderly woman cannot breathe, water entering house.', summary_ta: 'வயதான பெண் மூச்சு விட முடியவில்லை.' }
const geminiOK = (obj = good) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }) })
const groqOK = (txt) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: txt } }] }) })
const http = (s) => ({ ok: false, status: s, json: async () => ({}) })
const slow = (signal) => new Promise((_, rej) => { signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e) }) })
const sos = { message: 'paati ku moochu vida mudiyala, thanni veetukulla', needs: ['water', 'elderly'], peopleCount: 3 }
const calls = []
function mock(fn) { return async (url, opts) => { calls.push({ url, headers: opts.headers, body: JSON.parse(opts.body) }); return fn(url, opts) } }
const isG = (u) => u.includes('generativelanguage')
let pass = 0, fail = 0
const check = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(cond ? 'PASS' : 'FAIL', name, extra) }

let r = await triage(sos, { fetchImpl: mock(() => geminiOK()) })
check('gemini ok', r.source === 'gemini' && r.priority === 'critical' && r.vulnerable.join() === 'elderly', JSON.stringify(r))
const g = calls.at(-1)
check('gemini native endpoint + header', g.url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent') && g.headers['x-goog-api-key'] === 'AQ.FAKE_GEMINI_KEY' && !g.url.includes('key=') && g.body.generationConfig.responseMimeType === 'application/json')

calls.length = 0
r = await triage(sos, { fetchImpl: mock((u) => u.includes('3.1-flash-lite') ? http(404) : geminiOK()) })
check('gemini 404 -> alias model', r.source === 'gemini' && calls[1].url.includes('gemini-flash-lite-latest'))

calls.length = 0
let t0 = Date.now()
r = await triage(sos, { timeoutMs: 300, fetchImpl: mock((u, o) => isG(u) ? slow(o.signal) : groqOK(JSON.stringify({ ...good, priority: 'high' }))) })
check('gemini timeout -> groq', r.source === 'groq' && r.priority === 'high' && r.tried.join() === 'gemini:timeout', `${Date.now() - t0}ms ${r.tried}`)
const q = calls.at(-1)
check('groq request', q.url === 'https://api.groq.com/openai/v1/chat/completions' && q.headers.Authorization === 'Bearer gsk_FAKE_GROQ_KEY' && q.body.model === 'openai/gpt-oss-20b' && q.body.response_format.type === 'json_object')

r = await triage(sos, { fetchImpl: mock((u) => isG(u) ? http(429) : groqOK('```json\n' + JSON.stringify(good) + '\n```')) })
check('gemini 429 -> groq with fenced json', r.source === 'groq' && r.tried.join() === 'gemini:http_429')

r = await triage(sos, { fetchImpl: mock((u) => isG(u) ? geminiOK({ priority: 'super urgent' }) : groqOK('not json')) })
check('both bad output -> rules', r.source === 'rules' && r.priority === 'critical' && r.tried.join() === 'gemini:bad_output,groq:bad_output', r.tried.join())

t0 = Date.now()
r = await triage(sos, { timeoutMs: 300, fetchImpl: mock((u, o) => slow(o.signal)) })
check('both timeout -> rules', r.source === 'rules' && r.tried.join() === 'gemini:timeout,groq:timeout', `${Date.now() - t0}ms`)

r = await triage(sos, { fetchImpl: mock(() => { throw new TypeError('fetch failed') }) })
check('network error -> rules', r.source === 'rules' && r.tried.join() === 'gemini:network,groq:network')

delete process.env.GEMINI_API_KEY
r = await triage(sos, { fetchImpl: mock(() => groqOK(JSON.stringify(good))) })
check('no gemini key -> groq', r.source === 'groq' && r.tried.join() === 'gemini:no_key')
delete process.env.GROQ_API_KEY
r = await triage({ message: 'sapadu illa', peopleCount: 'abc' }, { fetchImpl: mock(() => geminiOK()) })
check('no keys -> rules, bad peopleCount cleaned', r.source === 'rules' && r.priority === 'medium' && r.people === 1)

// handler (Node req/res style)
const { Readable } = await import('node:stream')
async function callHandler(method, bodyStr) {
  const req = Readable.from(bodyStr ? [Buffer.from(bodyStr)] : []); req.method = method
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } }
  await handler(req, res); return res
}
let h = await callHandler('POST', JSON.stringify(sos))
check('handler POST', h.statusCode === 200 && JSON.parse(h.body).source === 'rules')
h = await callHandler('GET'); check('handler GET -> 405', h.statusCode === 405)
h = await callHandler('POST', 'not json'); check('handler bad json -> 400', h.statusCode === 400)
const all = JSON.stringify(calls.map(c => c.url))
check('key never in URLs', !all.includes('FAKE'))

// ---- Part 5 ----
process.env.GEMINI_API_KEY = 'AQ.FAKE_GEMINI_KEY'; process.env.GROQ_API_KEY = 'gsk_FAKE_GROQ_KEY'
calls.length = 0
r = await triage({ message: '  ', needs: [], peopleCount: 2 }, { fetchImpl: mock(() => geminiOK()) })
check('empty SOS -> medium + noDetails, no AI call', r.priority === 'medium' && r.noDetails === true && r.source === 'rules' && calls.length === 0, JSON.stringify(r))
r = await triage({ message: 'help', needs: [], followUps: [{ topic: 'water', q_en: 'How high is the water?', answer: 'Chest or higher', rulesText: 'flood chest level' }] }, { fetchImpl: mock(() => geminiOK()) })
check('followUps sent to AI', r.source === 'gemini' && r.noDetails === false && calls.at(-1).body.contents[0].parts[0].text.includes('Chest or higher'))
r = await triage({ message: 'help', followUps: [{ topic: 'water', answer: 'மார்பு அளவு', rulesText: 'flood chest level' }] }, { fetchImpl: mock(() => http(500)) })
check('followUps used by rules', r.source === 'rules' && r.priority === 'critical')

const fqOK = (qs) => geminiOK({ questions: qs })
const sos2 = { message: 'thanni varudhu', needs: [], peopleCount: 1, hasLocation: false }
r = await followup(sos2, { fetchImpl: mock(() => fqOK([
  { topic: 'landmark', ta: 'அருகில் என்ன இருக்கு?', en: 'What is nearby?' },
  { topic: 'landmark', ta: 'dup', en: 'dup' },
  { topic: 'bogus', ta: 'x', en: 'x' },
  { topic: 'water', ta: 'தண்ணீர் எவ்வளவு?', en: 'Water level?' },
  { topic: 'people', ta: 'எத்தனை பேர்?', en: 'How many?' }])) })
check('followup gemini: valid, deduped, max 2, options attached', r.source === 'gemini' && r.questions.map(q => q.topic).join() === 'landmark,water' && r.questions[1].options.length === 4 && r.questions[0].options.length === 0, JSON.stringify(r.questions.map(q=>q.topic)))
r = await followup(sos2, { fetchImpl: mock((u) => isG(u) ? http(503) : groqOK(JSON.stringify({ questions: [{ topic: 'injury', ta: 'காயம் இருக்கா?', en: 'Anyone hurt?' }] }))) })
check('followup gemini fail -> groq', r.source === 'groq' && r.questions[0].topic === 'injury' && r.questions[0].options.length === 4)
r = await followup(sos2, { timeoutMs: 200, fetchImpl: mock((u, o) => slow(o.signal)) })
check('followup both timeout -> fixed', r.source === 'fixed' && r.questions.map(q => q.topic).join() === 'landmark,water', r.tried.join())
r = await followup({ ...sos2, followUps: [{ topic: 'landmark', answer: 'near temple' }] }, { fetchImpl: mock(() => fqOK([{ topic: 'landmark', ta: 'a', en: 'b' }])) })
check('followup never re-asks answered topic', r.questions.length === 0)
r = await followup({ message: '5 per, kaayam illa, knee level water', needs: ['water'], peopleCount: 5, hasLocation: true }, { fetchImpl: mock(() => fqOK([])) })
check('followup AI says nothing missing -> []', r.source === 'gemini' && r.questions.length === 0)
h = await (async () => { const req = Readable.from([Buffer.from(JSON.stringify(sos2))]); req.method = 'POST'; const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } }; delete process.env.GEMINI_API_KEY; delete process.env.GROQ_API_KEY; await fhandler(req, res); return res })()
check('followup handler, no keys -> fixed', h.statusCode === 200 && JSON.parse(h.body).source === 'fixed')
check('key never in URLs (final)', !JSON.stringify(calls.map(c => c.url)).includes('FAKE'))

// ---- Part 6: limits + rate limit ----
const { rateLimit, resetRateLimit, RATE_LIMIT } = await import('../api/_ai.js')
const { cleanInput } = await import('../shared/sosInput.js')
check('message capped at 1000 chars', cleanInput({ message: 'x'.repeat(5000) }).message.length === 1000)
calls.length = 0
process.env.GEMINI_API_KEY = 'AQ.FAKE_GEMINI_KEY'
await triage({ message: 'y'.repeat(3000) }, { fetchImpl: mock(() => geminiOK()) })
check('AI receives at most 1000 chars', JSON.parse(calls.at(-1).body.contents[0].parts[0].text).message.length === 1000)
delete process.env.GEMINI_API_KEY
resetRateLimit()
let allowed = 0
for (let i = 0; i < RATE_LIMIT + 3; i++) if (rateLimit('1.2.3.4', 1000) === 0) allowed++
check('rate limit allows 10 per minute per IP', allowed === RATE_LIMIT)
check('other IPs not affected', rateLimit('5.6.7.8', 1000) === 0)
check('limit resets after a minute', rateLimit('1.2.3.4', 1000 + 61000) === 0)
resetRateLimit()
async function hit(ip) {
  const req = Readable.from([Buffer.from(JSON.stringify(sos))]); req.method = 'POST'; req.headers = { 'x-forwarded-for': ip + ', 10.0.0.1' }
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } }
  await handler(req, res); return res
}
let last
for (let i = 0; i < 11; i++) last = await hit('9.9.9.9')
const lb = JSON.parse(last.body)
check('11th request -> 429 friendly error', last.statusCode === 429 && lb.error.includes('wait a minute') && !!lb.error_ta && last.headers['Retry-After'])
check('429 body has no keys', !last.body.includes('FAKE') && !last.body.includes('AQ.'))
resetRateLimit()
// demo phrases (keyword backup) + "never low"
{
  const { triageByRules } = await import('../shared/triageRules.js')
  const { normalize } = await import('../api/triage.js')
  const pr = (m) => triageByRules({ message: m, needs: [], peopleCount: 1, followUps: [] }).priority
  check('rules: water inside house (Tamil) = high', pr('தண்ணீர் வீட்டுக்குள் வருகிறது') === 'high')
  check('rules: water entering house = high', pr('water entering house') === 'high')
  check('rules: thanni kazhuthu varai = critical', pr('thanni kazhuthu varai') === 'critical')
  check('rules: we are on roof = critical', pr('we are on roof') === 'critical')
  check('rules: need drinking water stays medium', pr('need drinking water') === 'medium')
  const ci = (message) => ({ message, needs: [], peopleCount: 1, followUps: [] })
  check('AI "low" kept when really safe', normalize({ priority: 'low', people: 1 }, ci('we are safe now'), 'gemini').priority === 'low')
  check('AI "low" on a real emergency -> rules priority', normalize({ priority: 'low', people: 1 }, ci('fire, people inside'), 'gemini').priority === 'critical')
}
console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)

