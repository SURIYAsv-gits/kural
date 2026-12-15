import { useEffect, useState } from 'react'
import { onOfficerAuthChanged } from './officerFirebase.js'

/** Officer session. undefined = still restoring, null = signed out, otherwise the Firebase user. */
export function useAuthUser() {
  const [user, setUser] = useState(undefined)
  useEffect(() => onOfficerAuthChanged((u) => setUser(u || null)), [])
  return user
}
