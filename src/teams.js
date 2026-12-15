export const TEAMS = [
  { id: 'Boat team', ta: 'படகு குழு', icon: '🚤' },
  { id: 'Ambulance', ta: 'ஆம்புலன்ஸ்', icon: '🚑' },
  { id: 'Rescue team', ta: 'மீட்பு குழு', icon: '🦺' }
]
export const findTeam = (id) => TEAMS.find((t) => t.id === id)
