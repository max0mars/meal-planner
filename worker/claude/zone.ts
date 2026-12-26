// The planner works in "the time on the wall": new Date(...).getHours() and so on. A Cloudflare Worker's clock is UTC, so
// moments are moved into the Worker's own time before the planner's code sees them, and back before they are saved. 9:00 where
// you live becomes 9:00 here.

const formatters = new Map<string, Intl.DateTimeFormat>()
const formatter = (tz: string) => {
  let f = formatters.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
    formatters.set(tz, f)
  }
  return f
}

const QUARTER = 15 * 60_000
const offsets = new Map<string, number>()

/** How far a zone is ahead of UTC at a moment, in ms. Clocks only change on a quarter hour, so each is worked out once. */
function offsetAt(at: number, tz: string): number {
  const ms = Math.floor(at / QUARTER) * QUARTER
  const key = `${tz}|${ms}`
  let o = offsets.get(key)
  if (o == null) {
    if (offsets.size > 20_000) offsets.clear()
    o = computeOffset(ms, tz)
    offsets.set(key, o)
  }
  return o
}

function computeOffset(ms: number, tz: string): number {
  const p = Object.fromEntries(formatter(tz).formatToParts(ms).map((x) => [x.type, Number(x.value)]))
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms
}

/** The moment that reads the same on this machine's clock as `ms` does in the zone. */
export function toWall(ms: number, tz: string): number {
  const d = new Date(ms + offsetAt(ms, tz))
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()).getTime()
}

/** The other way: the real moment for a time on this machine's clock. */
export function fromWall(wall: number, tz: string): number {
  const d = new Date(wall)
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
  // twice, because the offset at the first guess is wrong within hours of a clock change
  const guess = utc - offsetAt(utc, tz)
  return utc - offsetAt(guess, tz)
}

export function validZone(tz: string | undefined): tz is string {
  if (!tz) return false
  try {
    formatter(tz)
    return true
  } catch {
    return false
  }
}
