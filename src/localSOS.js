// Backup copies of SOS on the phone (localStorage) + the last SOS id.
const LIST_KEY = 'kural_sos_list'
const LAST_KEY = 'kural_last_sos'

export function getList() {
  try {
    return JSON.parse(localStorage.getItem(LIST_KEY) || '[]')
  } catch {
    return []
  }
}

export function addLocal(sos) {
  try {
    localStorage.setItem(LIST_KEY, JSON.stringify([...getList(), sos]))
  } catch {
    /* storage full / blocked – Firebase still has its own offline queue */
  }
}

export function updateLocal(id, patch) {
  try {
    const list = getList()
    const i = list.findIndex((x) => x.id === id)
    if (i >= 0) {
      list[i] = { ...list[i], ...patch }
      localStorage.setItem(LIST_KEY, JSON.stringify(list))
    }
  } catch {
    /* ignore */
  }
}

export function setLastId(id) {
  try {
    localStorage.setItem(LAST_KEY, id)
  } catch {
    /* ignore */
  }
}

export function clearLastId() {
  try {
    localStorage.removeItem(LAST_KEY)
  } catch {
    /* ignore */
  }
}

/** The last SOS sent from this phone (full local copy), or null. */
export function getLastSOS() {
  try {
    const id = localStorage.getItem(LAST_KEY)
    return id ? getList().find((x) => x.id === id) || null : null
  } catch {
    return null
  }
}
