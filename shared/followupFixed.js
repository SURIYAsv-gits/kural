// Follow-up question topics, their quick answers, and the fixed fallback
// questions used when no AI is available (server or phone).
// Questions depend on the kind of emergency (fire, collapse, medical, flood, missing, supplies …).
import { cleanInput } from './sosInput.js'
import { detectEmergency, prepareText } from './triageRules.js'

export const TOPICS = {
  people: {
    ta: 'எத்தனை பேர் உங்களுடன் இருக்கிறார்கள்?',
    en: 'How many people are with you?',
    options: [
      { ta: '1 (நான் மட்டும்)', en: 'Just me', rulesText: '1' },
      { ta: '2 – 5', en: '2 – 5', rulesText: '5' },
      { ta: '6 – 10', en: '6 – 10', rulesText: '10' },
      { ta: '10க்கு மேல்', en: 'More than 10', rulesText: '15' }
    ]
  },
  injury: {
    ta: 'யாருக்காவது காயம் இருக்கிறதா?',
    en: 'Is anyone injured?',
    options: [
      { ta: 'ஆம், காயம்', en: 'Yes, injured', rulesText: 'injured' },
      { ta: 'மூச்சு திணறல்', en: 'Breathing problem', rulesText: 'breathing problem' },
      { ta: 'மயக்கம்', en: 'Unconscious', rulesText: 'unconscious' },
      { ta: 'இல்லை', en: 'No', rulesText: 'no injury' }
    ]
  },
  water: {
    ta: 'தண்ணீர் எவ்வளவு உயரம் இருக்கிறது?',
    en: 'How high is the water?',
    options: [
      { ta: 'கணுக்கால் அளவு', en: 'Ankle', rulesText: 'flood ankle' },
      { ta: 'முழங்கால் அளவு', en: 'Knee', rulesText: 'flood knee level' },
      { ta: 'இடுப்பு அளவு', en: 'Waist', rulesText: 'flood waist level' },
      { ta: 'மார்பு அளவு / மேலே', en: 'Chest or higher', rulesText: 'flood chest level' }
    ]
  },
  fire: {
    ta: 'எல்லோரும் தீயிலிருந்து வெளியே வந்துவிட்டீர்களா?',
    en: 'Is everyone out of the fire?',
    options: [
      { ta: 'ஆம், எல்லோரும் வெளியே', en: 'Yes, all out', rulesText: 'fire everyone out' },
      { ta: 'இல்லை, உள்ளே ஆட்கள்', en: 'No, people inside', rulesText: 'fire people inside trapped' },
      { ta: 'புகையால் மூச்சு திணறல்', en: 'Smoke, hard to breathe', rulesText: 'smoke breathing problem' }
    ]
  },
  trapped: {
    ta: 'நீங்கள் பாதுகாப்பாக வெளியே வர முடியுமா?',
    en: 'Can you get out safely?',
    options: [
      { ta: 'ஆம், முடியும்', en: 'Yes', rulesText: 'can get out' },
      { ta: 'இல்லை, சிக்கியுள்ளோம்', en: 'No, we are trapped', rulesText: 'trapped' },
      { ta: 'ஒருவர் இடிபாட்டின் அடியில்', en: 'Someone is under debris', rulesText: 'trapped under debris' }
    ]
  },
  breathing: {
    ta: 'அவர் மூச்சு விடுகிறாரா? பேசுகிறாரா?',
    en: 'Is the person breathing and awake?',
    options: [
      { ta: 'மூச்சு உண்டு, பேசுகிறார்', en: 'Breathing, awake', rulesText: 'awake talking' },
      { ta: 'மூச்சு உண்டு, மயக்கம்', en: 'Breathing, not awake', rulesText: 'unconscious' },
      { ta: 'மூச்சு இல்லை', en: 'Not breathing', rulesText: 'not breathing' }
    ]
  },
  missing: {
    ta: 'அவரை கடைசியாக எங்கே, எப்போது பார்த்தீர்கள்?',
    en: 'Where and when was the person last seen?',
    options: []
  },
  age: {
    ta: 'அவருக்கு வயது என்ன?',
    en: 'How old is the person?',
    options: [
      { ta: 'குழந்தை (12க்கு கீழ்)', en: 'Child (under 12)', rulesText: 'child' },
      { ta: 'பெரியவர்', en: 'Adult', rulesText: 'adult' },
      { ta: 'முதியவர் (60க்கு மேல்)', en: 'Elderly (60+)', rulesText: 'elderly' }
    ]
  },
  need: {
    ta: 'உங்களுக்கு மிகவும் தேவையானது என்ன?',
    en: 'What do you need most?',
    options: [
      { ta: 'உணவு', en: 'Food', rulesText: 'food' },
      { ta: 'குடிநீர்', en: 'Drinking water', rulesText: 'drinking water' },
      { ta: 'மருந்து', en: 'Medicine', rulesText: 'medicine' },
      { ta: 'குழந்தைக்கு பால்', en: 'Baby milk', rulesText: 'milk child' }
    ]
  },
  landmark: {
    ta: 'அருகில் உள்ள அடையாளம் என்ன? (கோவில், பள்ளி, கடை)',
    en: 'What is a nearby landmark? (temple, school, shop)',
    options: []
  }
}

const NUMBER = /\d|பேர்|per\b|people|persons|family|குடும்ப/

/** Attach the quick answers to a question. */
export function withOptions(q) {
  return { topic: q.topic, ta: q.ta, en: q.en, options: TOPICS[q.topic]?.options || [] }
}

// Best 1–2 questions for each kind of emergency (first matching type wins).
const BY_TYPE = {
  fire: ['fire', 'injury'],
  collapse: ['trapped', 'injury'],
  landslide: ['trapped', 'injury'],
  breathing: ['breathing', 'age'],
  unconscious: ['breathing', 'age'],
  heart: ['breathing', 'age'],
  bleeding: ['breathing', 'injury'],
  seizure: ['breathing', 'age'],
  dying: ['breathing', 'people'],
  electric: ['breathing', 'age'],
  labour: ['breathing', 'people'],
  snake: ['breathing', 'age'],
  missing: ['missing', 'age'],
  accident: ['injury', 'breathing'],
  injury: ['breathing', 'people'],
  minor_injury: ['need', 'people'],
  flood: ['water', 'injury'],
  trapped: ['trapped', 'injury'],
  cyclone: ['injury', 'trapped'],
  electric_wire: ['injury', 'people'],
  supplies: ['need', 'people']
}

/** Fixed questions: at most 2, only for missing information. */
export function fixedQuestions(body) {
  const input = cleanInput(body)
  const e = detectEmergency(input)
  const text = (input.message + ' ' + input.followUps.map((f) => f.answer).join(' ')).toLowerCase()
  const asked = new Set(input.followUps.map((f) => f.topic))
  const ids = e.types.map((t) => t.id)
  const wanted = []
  if (!input.hasLocation) wanted.push('landmark')
  for (const id of ids) for (const t of BY_TYPE[id] || []) wanted.push(t)
  if (!ids.length) wanted.push('injury', 'people') // unclear message
  const clean = prepareText(text)
  const levelGiven = /அளவு|level|ankle|knee|waist|chest|neck|kazhuthu|கழுத்து|feet|அடி/.test(text)
  const skip = (t) =>
    asked.has(t) ||
    (t === 'water' && levelGiven) ||
    (t === 'injury' && clean.includes(' noinj ')) ||
    (t === 'people' && (input.peopleCount > 1 || NUMBER.test(text))) ||
    (t === 'injury' && (input.needs.includes('injury') || ids.some((id) => ['injury', 'bleeding', 'unconscious', 'breathing'].includes(id)))) ||
    (t === 'age' && e.vulnerable.length > 0) ||
    (t === 'breathing' && ids.includes('breathing') && ids.includes('unconscious'))
  const topics = [...new Set(wanted)].filter((t) => !skip(t)).slice(0, 2)
  return topics.map((t) => withOptions({ topic: t, ta: TOPICS[t].ta, en: TOPICS[t].en }))
}
