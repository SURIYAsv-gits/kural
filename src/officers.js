// Control room officers (by email). Must match the OFFICERS list in firestore.rules.
// The real protection is in firestore.rules; this list only decides what the app shows.
export const OFFICER_EMAILS = ['suriyavkl235@gmail.com']

export function isOfficerUser(user) {
  return (
    !!user &&
    !user.isAnonymous &&
    !!user.email &&
    OFFICER_EMAILS.includes(user.email.toLowerCase())
  )
}
