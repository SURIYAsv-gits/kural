// Keyword-based triage for ALL emergency types. Used as the last backup on the server, and on
// the phone when there is no internet. Understands Tamil, Tanglish and English.
// No dependencies, so it runs in the browser and in the Vercel function.
//
// Priority rules (the AI prompt uses the same PRIORITY_GUIDE text, so both agree):
//   critical  life in danger right now
//   high      serious but not dying right now
//   medium    needs supplies / minor problem / stuck but safe / unclear
//   low       information only, or already safe
// More people (5+), a child, an elderly person, a pregnant woman or a disabled person → one level up
// (never above critical).
import { cleanInput, isEmptySOS } from './sosInput.js'

export const PRIORITY_GUIDE = `PRIORITY RULES (follow exactly):
- "critical": life in danger RIGHT NOW: cannot breathe, unconscious, heavy bleeding, heart attack / chest pain,
  seizure, poisoning, drowning or water at chest/neck/roof level, trapped while water is rising, people inside a fire,
  trapped under a collapsed building or landslide, electric shock, pregnancy labour / delivery.
- "high": serious but not dying right now: injured but conscious, accident with injuries, trapped but safe for now,
  water rising or entering the house, fire or smoke (no one known to be inside), building collapse or landslide
  (no one known to be trapped), snake or scorpion bite, missing person, elderly / child / disabled person alone,
  live electric wire fallen.
- "medium": needs food, drinking water, medicine, milk or shelter; minor injury; fallen tree or cyclone damage with no
  one hurt; stuck at home but safe. ALSO use "medium" when the message is unclear or too short to judge.
- "low": ONLY when the person clearly says they are already safe, or is only asking for information.
- Then move ONE level up (never above "critical") if there are 5 or more people, or a child, infant, elderly person,
  pregnant woman or disabled person in danger. Do not move up when that person being alone IS the emergency.
- If unsure between two levels, choose the HIGHER one.`

// ---------- helpers ----------
const PUNCT = /[.,!?;:'"()[\]{}\-/\\|*_~`@#%^&+=<>…“”‘’]/g
const normalize = (t) => ' ' + String(t || '').toLowerCase().replace(PUNCT, ' ').replace(/\s+/g, ' ').trim() + ' '
// "=word" matches a whole word only (e.g. "=தீ" must not match "தீர்ந்தது"); others match anywhere.
const hit = (text, w) => (w[0] === '=' ? text.includes(' ' + w.slice(1).toLowerCase() + ' ') : text.includes(w.toLowerCase()))
const has = (text, words) => words.some((w) => hit(text, w))

// Phrases replaced by one token BEFORE matching, so they don't trigger the wrong type.
const MASKS = [
  [' drinkwater ', ['kudikka thanni', 'kudikka thani', 'kudi thanni', 'kudineer', 'kudi neer', 'குடிக்க தண்ணீர்', 'குடிக்க தண்ணி',
    'குடிநீர்', 'drinking water', 'water to drink', 'water bottle', 'need water', 'thanni venum', 'thanni vendum',
    'தண்ணீர் வேண்டும்', 'தண்ணி வேணும்', 'தண்ணீர் தேவை', 'thanni illa', 'thanni ille', 'thani illa', 'தண்ணி இல்ல',
    'தண்ணீர் இல்லை', 'no water', 'no drinking water']],
  [' fstation ', ['fire station', 'fire service', 'fire engine', 'fire brigade']],
  [' bdonate ', ['blood donation', 'blood donor', 'blood bank', 'need blood']],
  [' nopower ', ['current illa', 'current ille', 'current illai', 'கரண்ட் இல்ல', 'power cut', 'no power', 'no electricity',
    'மின்சாரம் இல்லை', 'மின்சாரம் இல்ல']],
  [' notsafe ', ['not safe', 'safe illa', 'safe ille', 'safe illai', 'பாதுகாப்பு இல்லை', 'பாதுகாப்பு இல்ல', 'unsafe']],
  [' noinj ', ['no one is injured', 'nobody is injured', 'no one is hurt', 'nobody is hurt', 'no injury', 'no injuries', 'no one injured', 'nobody injured', 'no one hurt', 'nobody hurt', 'not injured',
    'kaayam illa', 'kayam illa', 'காயம் இல்லை', 'காயம் இல்ல']],
  [' minorwnd ', ['minor injury', 'minor injuries', 'small injury', 'small cut', 'minor cut', 'small wound', 'scratch',
    'சிறிய காயம்', 'சின்ன காயம்', 'chinna kaayam', 'chinna kayam', 'chinna adi', 'sprain', 'சுளுக்கு', 'sulukku']],
  [' bthok ', ['breathing fine', 'breathing normally', 'breathing ok', 'breathing okay', 'breathing is fine',
    'மூச்சு விடுகிறார்', 'moochu vidraanga', 'moochu vidranga']],
  [' bpressure ', ['blood pressure', 'blood sugar', 'bp tablet', 'bp maathirai']]
]

// ---------- emergency types ----------
const TRAPPED = ['சிக்கி', 'மாட்டி', 'sikki', 'maatti', 'matti', 'maatik', 'mattik', 'trapped', 'stuck', 'cannot get out', 'cant get out',
  'can t get out', 'unable to get out', 'veliya vara mudiyala', 'veliya poga mudiyala', 'வெளியே வர முடிய', 'வெளியே போக முடிய']
const INSIDE = [...TRAPPED, 'inside', '=ulla', '=ulle', '=ullae', '=உள்ளே', '=உள்ள', 'people in the house', 'kids inside']
const UNDER = ['under', 'அடியில்', 'கீழே', 'adiyil', 'adila', '=keezha', 'buried', 'புதைந்', 'pudhanju', 'pudhainju', 'mann moodi']

const FLOOD_HIGH = ['தண்ணி', 'தண்ணீர் உயர', 'தண்ணீர் வீட்டு', 'வெள்ளம்', 'thanni', '=thani', 'vellam', 'water rising', 'flood',
  'வீட்டுக்குள்', 'veetukulla', 'veetukkulla', 'water entering', 'water inside', 'water in house', 'water in the house',
  'water coming in', 'water came in', 'இடுப்பு அளவு', 'முழங்கால் அளவு', 'waist level', 'knee level', 'water level']
const FLOOD_CRIT = ['மார்பு அளவு', 'கழுத்து அளவு', 'கழுத்து வரை', 'கழுத்துக்கு', 'தலைக்கு மேல்', 'chest level', 'neck level',
  'above head', 'kazhuthu alavu', 'kazhuthu varai', 'kaluthu alavu', 'kaluthu varai', 'kazhuthu mattam',
  'neck deep', 'up to neck', 'மூழ்கு', 'மூழ்கி', 'அடித்து செல்', 'moozh', 'muzhg', 'drown', 'washed away', 'on roof',
  'on the roof', 'stuck on roof', 'rooftop', 'roof top', 'koorai mela', 'கூரை மேல்', 'கூரையில்']
const FIRE = ['=தீ', 'தீ பிடி', 'தீப்பிடி', 'தீ விபத்து', 'தீயில்', 'தீ எரி', 'நெருப்பு', 'புகை', 'theeppidi', 'theepidi',
  'thee pidi', 'thee pudi', 'theepudi', '=thee', 'neruppu', '=pugai', '=pogai', 'fire', 'smoke', 'burning', 'flames',
  'gas leak', 'cylinder blast', 'cylinder vedi', 'சிலிண்டர் வெடி', 'explosion', 'blast']
const COLLAPSE = ['இடிந்து', 'இடிஞ்சு', 'இடிந்த', 'இடிபாடு', 'idinju', 'idinjuchu', 'idindhu', 'collaps', 'debris', 'rubble',
  'building fell', 'wall fell', 'roof fell', 'சுவர் விழுந்', 'suvar vizhundhu', 'house fell', 'veedu vizhundhu']
const LANDSLIDE = ['நிலச்சரிவு', 'மண் சரிவு', 'மண்சரிவு', 'landslide', 'land slide', 'mudslide', 'nilacharivu', 'nilachaarivu', 'man sarivu',
  'mann sarivu']
const CYCLONE = ['புயல்', 'puyal', 'cyclone', 'storm', 'strong wind', 'heavy wind', 'மரம் விழுந்', 'மரம் சாய்ந்',
  'maram vizhundhu', 'maram vizhunthu', 'maram veedu mela', 'maram saanju', 'fallen tree', 'tree fell', 'tree fallen', 'tree has fallen']
const CYCLONE_HIGH = ['maram veedu mela', 'tree on house', 'tree on the house', 'tree fell on', 'roof blown', 'roof flew', 'koorai paranthu',
  'கூரை பறந்']
const ELECTRIC_CRIT = ['கரண்ட் ஷாக்', 'கரண்ட் அடி', 'மின்சாரம் தாக்', 'மின் அதிர்ச்சி', 'current shock', 'current adi',
  'karant shock', 'shock adi', 'electric shock', 'electrik shock', 'current shok', 'shok adi', 'electrocut', 'got shock', 'got a shock', 'shock aayiduchu']
const ELECTRIC_HIGH = ['live wire', 'power line', 'electric post', 'current post', 'current kambam', 'மின் கம்பம்', 'மின் கம்பி', 'min kambi', 'current wire', 'wire fell', 'கம்பி அறுந்',
  'kambi arundhu']
const SNAKE = ['பாம்பு', 'paambu', 'pambu', 'snake', 'தேள்', '=thel', 'scorpion', 'விஷப்பூச்சி']
const MISSING = ['காணவில்லை', 'காணோம்', 'காணாமல்', 'kaanom', '=kanom', 'kaanavillai', 'kaanavilla', 'kanavilla', 'kaanala', 'missing', 'lost child',
  'cannot find', 'cant find', 'can t find', 'not found']
const ACCIDENT = ['விபத்து', 'accid', 'acident', 'aksident', 'vibathu', 'vibaththu', 'vibatthu', 'crash', 'hit by', 'collision', 'vandi idich']
const INJURY = ['காயம்', 'அடிபட்', 'எலும்பு', 'kaayam', '=kayam', 'adipattu', 'adi pattu', 'injur', 'hurt', 'fracture',
  'broken leg', 'broken hand', 'broken arm', 'wound', 'burns', 'burnt', 'கால் உடைந்', 'kai odanju', 'kaal odanju']
const BREATHING = ['மூச்சு', 'சுவாச', 'moochu', 'mochu', 'breath', 'choking', 'suffocat']
const UNCONSCIOUS = ['மயக்கம்', 'மயங்கி', 'நினைவில்லை', 'நினைவு இல்லை', 'mayakkam', 'mayakam', 'mayangi', 'unconscious', 'unconcious', 'unconsious',
  'fainted', 'not responding', 'not waking', 'pesa maatengiraar', 'பேச்சு மூச்சு இல்லை']
const BLEEDING = ['ரத்தம்', 'இரத்தம்', 'ratham', 'rattham', 'blood', 'bleed', 'bleding']
const HEART = ['நெஞ்சு வலி', 'நெஞ்சுவலி', 'நெஞ்சுல வலி', 'nenjula vali', 'nenjil vali', 'மாரடைப்பு', 'heart attack', 'heartattack', 'nenjuvali', 'hart attack', 'chest pain', 'nenju vali', 'maaradaippu', 'heart pain']
const SEIZURE = ['வலிப்பு', 'valippu', 'seizure', '=fits']
const LABOUR = ['பிரசவ', 'prasavam', 'prasava vali', 'labour', 'labor pain', 'delivery pain', 'water broke', 'baby coming']
const DYING = ['dying', '=dead', 'இறந்', 'சாகப்', 'சாகும்', 'சாக போ', '=saaga', '=chaaga', 'poison', 'விஷம்', '=visham']
const SUPPLIES = ['உணவு', 'சாப்பாடு', 'பசி', 'மருந்து', 'மாத்திரை', '=பால்', 'sapadu', 'saapadu', 'saappadu', 'unavu', '=pasi',
  'marundhu', 'marunthu', 'mathirai', 'maathirai', '=paal', 'food', 'hungry', 'medicine', 'tablet', 'insulin', 'milk',
  'drinkwater', 'bdonate', 'blanket', 'shelter', 'nopower', 'bpressure', 'groceries', 'ration']
const SAFE = ['we are safe', 'naanga safe', 'all safe', 'everyone safe', 'everyone is safe', 'all are safe', 'safe now',
  'safe aa', 'safe ah', 'safe a irukom', 'பாதுகாப்பாக', 'பாதுகாப்பா', 'no problem', 'problem illa', 'prachanai illa',
  'பிரச்சனை இல்லை', 'reached camp', 'reached safely', 'all fine', '=safe']
const INFO = ['information', '=info', 'enquiry', 'inquiry', 'want to know', 'camp address', 'where is the camp', 'where is camp', 'where is the relief camp', 'nearest camp', 'enga camp',
  'camp enga', 'முகாம் எங்கே', 'முகாம் எங்கு', 'just asking', 'thagaval', 'தகவல்', 'helpline number', 'weather update',
  'is it safe to']

// level: 3 critical, 2 high, 1 medium.  combo: extra words that raise the type to `comboLevel`.
const TYPES = [
  { id: 'breathing', level: 3, words: BREATHING, en: 'Breathing problem', ta: 'மூச்சு திணறல்' },
  { id: 'unconscious', level: 3, words: UNCONSCIOUS, en: 'Unconscious person', ta: 'மயக்கமான நபர்' },
  { id: 'heart', level: 3, words: HEART, en: 'Heart attack / chest pain', ta: 'நெஞ்சு வலி' },
  { id: 'bleeding', level: 3, words: BLEEDING, en: 'Heavy bleeding', ta: 'ரத்தப்போக்கு' },
  { id: 'seizure', level: 3, words: SEIZURE, en: 'Seizure', ta: 'வலிப்பு' },
  { id: 'labour', level: 3, words: LABOUR, en: 'Pregnancy labour', ta: 'பிரசவ வலி' },
  { id: 'dying', level: 3, words: DYING, en: 'Life in danger', ta: 'உயிருக்கு ஆபத்து' },
  { id: 'electric', level: 3, words: ELECTRIC_CRIT, en: 'Electric shock', ta: 'மின் அதிர்ச்சி' },
  { id: 'electric_wire', level: 2, words: ELECTRIC_HIGH, en: 'Live electric wire', ta: 'மின் கம்பி ஆபத்து' },
  { id: 'flood', level: 2, words: FLOOD_HIGH, crit: FLOOD_CRIT, combo: TRAPPED, comboLevel: 3, en: 'Flood / water rising', ta: 'வெள்ளம் / தண்ணீர் உயர்கிறது' },
  { id: 'fire', level: 2, words: FIRE, combo: INSIDE, comboLevel: 3, en: 'Fire / smoke', ta: 'தீ / புகை' },
  { id: 'collapse', level: 2, words: COLLAPSE, combo: [...UNDER, ...TRAPPED], comboLevel: 3, en: 'Building collapse', ta: 'கட்டிடம் இடிந்தது' },
  { id: 'landslide', level: 2, words: LANDSLIDE, combo: [...UNDER, ...TRAPPED], comboLevel: 3, en: 'Landslide', ta: 'நிலச்சரிவு' },
  { id: 'snake', level: 2, words: SNAKE, en: 'Snake / scorpion bite', ta: 'பாம்பு / தேள் கடி' },
  { id: 'missing', level: 2, words: MISSING, en: 'Missing person', ta: 'காணாமல் போனவர்' },
  { id: 'accident', level: 2, words: ACCIDENT, en: 'Accident', ta: 'விபத்து' },
  { id: 'injury', level: 2, words: INJURY, en: 'Injury', ta: 'காயம்' },
  { id: 'trapped', level: 2, words: TRAPPED, en: 'Trapped', ta: 'சிக்கியுள்ளனர்' },
  { id: 'cyclone', level: 1, words: CYCLONE, crit: CYCLONE_HIGH, critLevel: 2, combo: TRAPPED, comboLevel: 2, en: 'Cyclone / fallen tree', ta: 'புயல் / மரம் விழுந்தது' },
  { id: 'minor_injury', level: 1, words: [' minorwnd '], en: 'Minor injury', ta: 'சிறிய காயம்' },
  { id: 'supplies', level: 1, words: SUPPLIES, en: 'Needs food / water / medicine', ta: 'உணவு / தண்ணீர் / மருந்து தேவை' }
]
const TYPE_BY_ID = Object.fromEntries(TYPES.map((t) => [t.id, t]))

const VULNERABLE = [
  { tag: 'child', words: ['குழந்தை', 'கைக்குழந்தை', 'kuzhandhai', 'kuzhanthai', 'kozhandha', 'kolandha', 'baby', 'child', '=kid', '=kids', 'infant', 'பையன்', 'பொண்ணு', 'paiyan', 'ponnu', '=son', '=daughter'] },
  { tag: 'elderly', words: ['பாட்டி', 'தாத்தா', 'முதியவர்', 'வயசான', 'வயதான', 'paati', '=patti', 'thatha', 'thaatha', 'vayasana', 'elderly', 'old man', 'old woman', 'old lady', 'grandma', 'grandmother', 'grandfather', 'grandpa'] },
  { tag: 'pregnant', words: ['கர்ப்பிணி', 'பிரசவ', 'karbini', 'karpini', 'prasavam', 'pregnant', 'labour', 'labor pain'] },
  { tag: 'disabled', words: ['மாற்றுத்திறனாளி', 'நடக்க முடியா', 'nadakka mudiyala', 'disabled', 'wheelchair', 'bedridden', 'cannot walk', 'cant walk', 'paralys'] }
]
const VULN_EN = { child: 'child', elderly: 'elderly person', pregnant: 'pregnant woman', disabled: 'disabled person' }
const VULN_TA = { child: 'குழந்தை', elderly: 'முதியவர்', pregnant: 'கர்ப்பிணி', disabled: 'மாற்றுத்திறனாளி' }
const NEED_TO_TYPE = { water: 'flood', injury: 'injury', food: 'supplies' }
const NEED_TO_VULN = { child: 'child', elderly: 'elderly' }

/** Clean text for matching: lowercased, punctuation removed, masked phrases replaced. */
export function prepareText(raw) {
  let text = normalize(raw)
  for (const [token, phrases] of MASKS) for (const p of phrases) text = text.split(normalize(p).slice(0, -1)).join(token)
  return text
}

/**
 * What kind of emergency is this? Returns
 * { types: [{id, level, en, ta}], vulnerable: [tags], people, safe, info, notSafe }.
 */
export function detectEmergency(body = {}) {
  const input = cleanInput(body)
  const answers = input.followUps.map((f) => f.rulesText || f.answer).join(' ')
  const text = prepareText(input.message + ' ' + answers)
  const found = new Map()
  for (const t of TYPES) {
    if (!has(text, t.words) && !(t.crit && has(text, t.crit))) continue
    let level = t.level
    if (t.crit && has(text, t.crit)) level = Math.max(level, t.critLevel || 3)
    if (t.combo && has(text, t.combo)) level = Math.max(level, t.comboLevel)
    found.set(t.id, level)
  }
  for (const n of input.needs) {
    const id = NEED_TO_TYPE[n]
    if (id && !found.has(id)) found.set(id, TYPE_BY_ID[id].level)
  }
  // "trapped" on its own only counts when no other type explains it
  if (found.size > 1 && found.has('trapped')) found.delete('trapped')
  // a minor injury is not also an injury
  if (found.has('minor_injury') && found.has('injury') && !has(text, INJURY)) found.delete('injury')
  if (has(text, [' noinj ']) && found.get('injury') === 2 && !input.needs.includes('injury')) found.delete('injury')

  const vulnerable = new Set()
  VULNERABLE.forEach((v) => has(text, v.words) && vulnerable.add(v.tag))
  input.needs.forEach((n) => NEED_TO_VULN[n] && vulnerable.add(NEED_TO_VULN[n]))

  let people = input.peopleCount
  // "50 people", "5 பேர்", "family of 6" in the message
  const m = String(input.message).match(/(\d{1,4})\s*(people|persons|members|per\b|பேர|நபர|nabar|peru|families)/i) ||
    String(input.message).match(/family of (\d{1,4})/i)
  if (m) {
    const num = parseInt(m[1], 10)
    if (num > people && num < 10000) people = num
  }
  input.followUps
    .filter((f) => f.topic === 'people')
    .forEach((f) => {
      const num = parseInt(String(f.rulesText || f.answer).match(/\d+/)?.[0], 10)
      if (num > people && num < 10000) people = num
    })

  const types = [...found]
    .map(([id, level]) => ({ id, level, en: TYPE_BY_ID[id].en, ta: TYPE_BY_ID[id].ta }))
    .sort((a, b) => b.level - a.level)
  const notSafe = has(text, [' notsafe '])
  const stuckHome = has(text, ['stuck at home', 'stuck in house', 'stuck in the house', 'stuck inside the house', 'just stuck',
    'veetla maatik', 'veetla sikki', 'வீட்டில் சிக்கி', 'வீட்டில் மாட்டி'])
  return { types, vulnerable: [...vulnerable], people, safe: !notSafe && has(text, SAFE), info: has(text, INFO), notSafe, stuckHome }
}

const NO_DETAILS = {
  priority: 'medium',
  vulnerable: [],
  danger: 'Not clear',
  summary_en: 'No details given – call back.',
  summary_ta: 'விவரம் இல்லை – திரும்ப அழைக்கவும்.',
  noDetails: true,
  source: 'rules'
}
const LEVELS = ['low', 'medium', 'high', 'critical']

/** Keyword triage. Never throws; always returns a full result. */
export function triageByRules(body = {}) {
  const input = cleanInput(body)
  if (isEmptySOS(input)) return { ...NO_DETAILS, people: input.peopleCount }

  const e = detectEmergency(input)
  const ids = e.types.map((t) => t.id)
  let level
  let bumped = false
  if (e.types.length) {
    level = e.types[0].level
    // "stuck but safe": safe + only water / trapped / cyclone → medium
    if (e.safe && level === 2 && ids.every((id) => ['flood', 'trapped', 'cyclone'].includes(id))) level = 1
    // "just stuck at home" with no danger named → medium
    if (level === 2 && ids.length === 1 && ids[0] === 'trapped' && e.stuckHome) level = 1
    // more people / vulnerable person → one level up (never above critical)
    if (level >= 1 && level < 3 && (e.vulnerable.length || e.people >= 5)) {
      level++
      bumped = true
    }
  } else if (e.vulnerable.length) {
    level = 2 // child / elderly / disabled person alone or in need: high (no extra bump)
  } else if ((e.safe || e.info) && !e.notSafe) {
    level = 0 // already safe, or information only
  } else {
    level = 1 // unclear → medium, help is being arranged
  }

  const priority = LEVELS[level]
  const vulnerable = [...new Set([...e.vulnerable, ...(ids.some((id) => ['injury', 'bleeding', 'accident'].includes(id)) ? ['injured'] : [])])]
  const danger = e.types.map((t) => t.en).join(', ') || (level === 0 ? 'None – safe / information' : e.vulnerable.length ? 'Vulnerable person' : 'Not clear')

  const people = e.people
  const who = `${people} ${people === 1 ? 'person' : 'people'}`
  const vEn = e.vulnerable.map((v) => VULN_EN[v]).filter(Boolean)
  const vTa = e.vulnerable.map((v) => VULN_TA[v]).filter(Boolean)
  let summary_en, summary_ta
  if (e.types.length) {
    summary_en = `${who} – ${e.types.map((t) => t.en.toLowerCase()).join(', ')}` + (vEn.length ? `; ${vEn.join(', ')}` : '') + (level === 3 ? '. Urgent.' : '.')
    summary_ta = `${people} நபர் – ${e.types.map((t) => t.ta).join(', ')}` + (vTa.length ? `; ${vTa.join(', ')}` : '') + (level === 3 ? '. மிக அவசரம்.' : '.')
  } else if (level === 0) {
    summary_en = `${who} – safe or asking for information. Call back when free.`
    summary_ta = `${people} நபர் – பாதுகாப்பாக உள்ளனர் / தகவல் கேட்கிறார்கள்.`
  } else if (e.vulnerable.length) {
    summary_en = `${who} – ${vEn.join(', ')} needs help. Help is being arranged.`
    summary_ta = `${people} நபர் – ${vTa.join(', ')} உதவி தேவை. உதவி ஏற்பாடு செய்யப்படுகிறது.`
  } else {
    summary_en = `${who} – details not clear. Help is being arranged.`
    summary_ta = `${people} நபர் – விவரம் தெளிவில்லை. உதவி ஏற்பாடு செய்யப்படுகிறது.`
  }

  return { priority, people, vulnerable, danger, summary_en, summary_ta, noDetails: false, source: 'rules', bumped }
}
