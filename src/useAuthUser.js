import { useEffect, useState } from 'react'
import { auth, onAuthStateChanged } from './firebase.js'

/** undefined = still loading, null = signed out, otherwise the Firebase user. */
export function useAuthUser() {
  const [user, setUser] = useState(undefined)
  useEffect(() => onAuthStateChanged(auth, (u) => setUser(u || null)), [])
  return user
}
