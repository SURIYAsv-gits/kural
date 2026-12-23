// Keyword-based triage. Used as the last backup on the server, and on the
// phone when there is no internet. Understands Tamil, Tanglish and English.
// No dependencies, so it runs in the browser and in the Vercel function.
import { cleanInput, isEmptySOS } from './sosInput.js'

const CRITICAL = [
  // Tamil
  'மூச்சு', 'சுவாச', 'ரத்தம்', 'இரத்தம்', 'மயக்கம்', 'மயங்கி', 'நினைவில்லை', 'நினைவு இல்லை',
  'நெஞ்சு வலி', 'மூழ்கு', 'மூழ்கி', 'அடித்து செல்', 'சாக', 'இறந்', 'பிரசவ', 'வலிப்பு',
  'கூரை மேல்', 'கூரையில்', 'மாட்டி', 'சிக்கி',
  // Tanglish
  'moochu', 'mochu', 'ratham', 'rattham', 'mayakkam', 'mayakam', 'mayangi', 'nenju vali',
  'moozh', 'muzhg', 'saaga', 'chaaga', 'prasavam', 'valippu', 'maatti', 'sikki',
  // English
  'breath', 'not breathing', 'cant breathe', "can't breathe", 'blood', 'bleeding', 'unconscious',
  'fainted', 'chest pain', 'heart attack', 'drown', 'dying', 'dead', 'labour', 'labor pain',
  'seizure', 'fits', 'trapped', 'stuck on roof', 'on the roof', 'electric shock', 'snake bite',
  // water level answers
  'மார்பு அளவு', 'கழுத்து', 'தலைக்கு மேல்', 'chest level', 'neck level', 'above head',
  'kazhuthu', 'kaluthu', 'neck deep', 'up to neck', 'on roof', 'rooftop', 'roof top', 'koorai'
]

const HIGH = [
  // Tamil
  'தண்ணி', 'தண்ணீர் உயர', 'வெள்ளம்', 'காயம்', 'அடிபட்', 'எலும்பு', 'குழந்தை', 'கைக்குழந்தை',
  'பாட்டி', 'தாத்தா', 'முதியவர்', 'வயசான', 'கர்ப்பிணி', 'மாற்றுத்திறனாளி', 'நடக்க முடியா', 'காய்ச்சல்',
  'வீடு இடிந்', 'சுவர் இடிந்', 'மின்சாரம்',
  // Tanglish
  'thanni', 'thani', 'vellam', 'kaayam', 'kayam', 'adipattu', 'kuzhandhai', 'kuzhanthai', 'kozhandha',
  'kolandha', 'baby', 'paati', 'patti', 'thatha', 'thaatha', 'vayasana', 'karbini', 'karpini',
  'nadakka mudiyala', 'kaichal',
  // English
  'water rising', 'flood', 'injur', 'hurt', 'fracture', 'broken', 'child', 'kid', 'infant', 'elderly',
  'old man', 'old woman', 'old lady', 'grandma', 'grandmother', 'grandfather', 'pregnant', 'disabled',
  'wheelchair', 'fever', 'house collapse', 'wall collapse', 'live wire', 'power line',
  'இடுப்பு அளவு', 'முழங்கால் அளவு', 'waist level', 'knee level',
  // water inside the house
  'வீட்டுக்குள்', 'வீட்டுக்குள்ள', 'veetukulla', 'veetukkulla', 'water entering', 'water inside',
  'water in house', 'water in the house', 'water coming in', 'water came in'
]

const VULNERABLE = [
  { tag: 'child', words: ['குழந்தை', 'கைக்குழந்தை', 'kuzhandhai', 'kuzhanthai', 'kozhandha', 'kolandha', 'baby', 'child', 'kid', 'infant'] },
  { tag: 'elderly', words: ['பாட்டி', 'தாத்தா', 'முதியவர்', 'வயசான', 'paati', 'patti', 'thatha', 'thaatha', 'vayasana', 'elderly', 'old man', 'old woman', 'old lady', 'grandma', 'grandmother', 'grandfather'] },
  { tag: 'pregnant', words: ['கர்ப்பிணி', 'பிரசவ', 'karbini', 'karpini', 'prasavam', 'pregnant', 'labour', 'labor pain'] },
  { tag: 'disabled', words: ['மாற்றுத்திறனாளி', 'நடக்க முடியா', 'nadakka mudiyala', 'disabled', 'wheelchair'] },
  { tag: 'injured', words: ['காயம்', 'அடிபட்', 'ரத்தம்', 'kaayam', 'kayam', 'adipattu', 'ratham', 'injur', 'hurt', 'blood', 'bleeding', 'fracture'] }
]

const DANGERS = [
  { en: 'Flood / water rising', ta: 'வெள்ளம் / தண்ணீர் உயர்கிறது', words: ['தண்ணி', 'தண்ணீர்', 'வெள்ளம்', 'thanni', 'thani', 'vellam', 'flood', 'water', 'அளவு'] },
  { en: 'Breathing problem', ta: 'மூச்சு திணறல்', words: ['மூச்சு', 'சுவாச', 'moochu', 'mochu', 'breath'] },
  { en: 'Bleeding / injury', ta: 'ரத்தப்போக்கு / காயம்', words: ['ரத்தம்', 'இரத்தம்', 'காயம்', 'ratham', 'kaayam', 'blood', 'bleed', 'injur'] },
  { en: 'Unconscious person', ta: 'மயக்கமான நபர்', words: ['மயக்கம்', 'மயங்கி', 'mayakkam', 'mayakam', 'mayangi', 'unconscious', 'fainted'] },
  { en: 'Trapped', ta: 'சிக்கியுள்ளனர்', words: ['மாட்டி', 'சிக்கி', 'கூரை', 'maatti', 'sikki', 'trapped', 'stuck', 'roof'] },
  { en: 'Building collapse', ta: 'கட்டிடம் இடிந்தது', words: ['இடிந்', 'collapse'] },
  { en: 'Electric danger', ta: 'மின்சார ஆபத்து', words: ['மின்சாரம்', 'live wire', 'power line', 'electric'] }
]

const NEED_TO_VULN = { child: 'child', elderly: 'elderly', injury: 'injured' }
const NEED_EN = { water: 'water rising', injury: 'injury', elderly: 'elderly person', child: 'child', food: 'needs food' }
const NEED_TA = { water: 'தண்ணீர் உயர்கிறது', injury: 'காயம்', elderly: 'முதியவர்', child: 'குழந்தை', food: 'உணவு தேவை' }

const has = (text, words) => words.some((w) => text.includes(w.toLowerCase()))

const NO_DETAILS = {
  priority: 'medium',
  vulnerable: [],
  danger: 'Not clear',
  summary_en: 'No details given – call back.',
  summary_ta: 'விவரம் இல்லை – திரும்ப அழைக்கவும்.',
  noDetails: true,
  source: 'rules'
}

export function triageByRules(body = {}) {
  const input = cleanInput(body)
  if (isEmptySOS(input)) return { ...NO_DETAILS, people: input.peopleCount }

  const answers = input.followUps.map((f) => f.rulesText || f.answer).join(' ')
  const text = (input.message + ' ' + answers).toLowerCase()
  const n = input.needs
  let people = input.peopleCount
  input.followUps
    .filter((f) => f.topic === 'people')
    .forEach((f) => {
      const num = parseInt(String(f.rulesText || f.answer).match(/\d+/)?.[0], 10)
      if (num > people && num < 10000) people = num
    })

  // Rules cannot judge "safe", so they never say low: unclear → medium.
  let level = 1 // 1 medium, 2 high, 3 critical
  if (has(text, HIGH) || n.includes('water') || n.includes('injury') || n.includes('elderly') || n.includes('child')) level = 2
  if (has(text, CRITICAL)) level = 3
  // water rising + someone vulnerable, or a big group in danger → critical
  if (level === 2 && n.includes('water') && (n.includes('child') || n.includes('elderly') || n.includes('injury'))) level = 3
  if (level === 2 && people >= 10) level = 3

  const vulnerable = new Set()
  VULNERABLE.forEach((v) => has(text, v.words) && vulnerable.add(v.tag))
  n.forEach((id) => NEED_TO_VULN[id] && vulnerable.add(NEED_TO_VULN[id]))

  const dangerHits = DANGERS.filter((d) => has(text, d.words))
  if (n.includes('water') && !dangerHits.includes(DANGERS[0])) dangerHits.unshift(DANGERS[0])
  const danger = dangerHits.map((d) => d.en).join(', ') || 'Not clear'

  const priority = ['low', 'medium', 'high', 'critical'][level]
  const extra = n.filter((id) => id !== 'water') // water is already in the danger text
  const partsEn = extra.map((id) => NEED_EN[id]).filter(Boolean)
  const partsTa = extra.map((id) => NEED_TA[id]).filter(Boolean)
  const summary_en =
    `${people} ${people === 1 ? 'person' : 'people'}` +
    (dangerHits.length ? ` – ${dangerHits.map((d) => d.en.toLowerCase()).join(', ')}` : '') +
    (partsEn.length ? `; ${partsEn.join(', ')}` : '') +
    (level === 3 ? '. Urgent.' : '.')
  const summary_ta =
    `${people} நபர்` +
    (dangerHits.length ? ` – ${dangerHits.map((d) => d.ta).join(', ')}` : '') +
    (partsTa.length ? `; ${partsTa.join(', ')}` : '') +
    (level === 3 ? '. மிக அவசரம்.' : '.')

  return { priority, people, vulnerable: [...vulnerable], danger, summary_en, summary_ta, noDetails: false, source: 'rules' }
}
