export function Label({ ta, en }) {
  return (
    <>
      <span className="ta">{ta}</span>
      <span className="en">{en}</span>
    </>
  )
}

export function Row({ ta, en, value }) {
  return (
    <div className="row">
      <div className="row-label">
        <Label ta={ta} en={en} />
      </div>
      <div className="row-value">{value}</div>
    </div>
  )
}
