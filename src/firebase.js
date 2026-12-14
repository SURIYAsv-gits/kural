// Firebase setup for KURAL.
// The web config is public by design; security comes from Firestore rules (see firestore.rules).
import { initializeApp } from 'firebase/app'
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  setDoc,
  onSnapshot,
  serverTimestamp
} from 'firebase/firestore'

const firebaseConfig = {
  apiKey: 'AIzaSyCFrJH9bZimb0cxd_Er_rNxurLEkojrfg8',
  authDomain: 'kural-b0cc6.firebaseapp.com',
  projectId: 'kural-b0cc6',
  storageBucket: 'kural-b0cc6.firebasestorage.app',
  messagingSenderId: '986964427989',
  appId: '1:986964427989:web:36807be1e24459e8c4ce5c'
}

export const app = initializeApp(firebaseConfig)

// Offline persistence: writes made with no internet are stored in IndexedDB
// on the phone and sent automatically when the network returns.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
})

/**
 * Save an SOS to the "sos" collection.
 * Returns immediately (the write is queued locally). `onSent` is called once
 * the Firebase server has confirmed it, which may be much later if offline.
 * `onError` is called if the server rejects it (e.g. security rules).
 * Returns an unsubscribe function.
 */
export function saveSOS(sos, { onSent, onError } = {}) {
  const ref = doc(db, 'sos', sos.id)

  const data = {
    id: sos.id,
    createdAt: serverTimestamp(),
    location: sos.location ? { lat: sos.location.lat, lng: sos.location.lng } : null,
    peopleCount: sos.people,
    needs: sos.needs,
    message: sos.message,
    status: 'new',
    priority: 'unknown'
  }

  let done = false
  const finish = () => {
    if (done) return
    done = true
    unsub()
    onSent?.()
  }

  // Watch the document: when it no longer has pending writes and comes from
  // the server, Firebase has it.
  const unsub = onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.exists() && !snap.metadata.hasPendingWrites && !snap.metadata.fromCache) finish()
    },
    () => {}
  )

  setDoc(ref, data)
    .then(finish)
    .catch((err) => {
      if (done) return
      done = true
      unsub()
      onError?.(err)
    })

  return () => {
    done = true
    unsub()
  }
}
