// Indian mobile numbers: 10 digits starting 6–9. Accepts "+91 98765 43210", "098765 43210" etc.
export function cleanPhone(input) {
  let d = String(input || '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return d
}

export function isValidPhone(input) {
  return /^[6-9]\d{9}$/.test(cleanPhone(input))
}

/** "9876543210" → "+91 98765 43210" */
export function formatPhone(p) {
  const d = cleanPhone(p)
  return d.length === 10 ? `+91 ${d.slice(0, 5)} ${d.slice(5)}` : p
}
