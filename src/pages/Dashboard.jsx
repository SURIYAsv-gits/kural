import { Link } from 'react-router-dom'

export default function Dashboard() {
  return (
    <main className="page center">
      <h1 className="ta">கட்டுப்பாட்டு அறை</h1>
      <p className="en">Control room – coming in Part 3</p>
      <Link className="btn ghost" to="/">
        <span className="ta">SOS திரைக்கு திரும்பு</span>
        <span className="en">Back to SOS screen</span>
      </Link>
    </main>
  )
}
