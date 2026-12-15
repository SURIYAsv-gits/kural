// Follow-up question topics, their quick answers, and the fixed fallback
// questions used when no AI is available (server or phone).
import { cleanInput } from './sosInput.js'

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
      { ta: 'இல்லை', en: 'No', rulesText: '' }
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
  landmark: {
    ta: 'அருகில் உள்ள அடையாளம் என்ன? (கோவில், பள்ளி, கடை)',
    en: 'What is a nearby landmark? (temple, school, shop)',
    options: []
  }
}

const has = (text, words) => words.some((w) => text.includes(w))
const FLOOD = ['தண்ணி', 'தண்ணீர்', 'வெள்ளம்', 'thanni', 'thani', 'vellam', 'flood', 'water']
const INJURY = ['காயம்', 'ரத்தம்', 'மயக்கம்', 'மூச்சு', 'kaayam', 'kayam', 'ratham', 'mayakkam', 'moochu', 'injur', 'hurt', 'blood', 'unconscious', 'breath']
const NUMBER = /\d|பேர்|per\b|people|persons|family|குடும்ப/

/** Attach the quick answers to a question. */
export function withOptions(q) {
  return { topic: q.topic, ta: q.ta, en: q.en, options: TOPICS[q.topic]?.options || [] }
}

/** Fixed questions: at most 2, only for missing information. */
export function fixedQuestions(body) {
  const input = cleanInput(body)
  const text = (input.message + ' ' + input.followUps.map((f) => f.answer).join(' ')).toLowerCase()
  const asked = new Set(input.followUps.map((f) => f.topic))
  const topics = []
  if (!input.hasLocation) topics.push('landmark')
  if (input.needs.includes('water') || has(text, FLOOD)) topics.push('water')
  if (!input.needs.includes('injury') && !has(text, INJURY)) topics.push('injury')
  if (input.peopleCount === 1 && !NUMBER.test(text)) topics.push('people')
  return topics
    .filter((t) => !asked.has(t))
    .slice(0, 2)
    .map((t) => withOptions({ topic: t, ta: TOPICS[t].ta, en: TOPICS[t].en }))
}
