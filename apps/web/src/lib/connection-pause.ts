export function connectionPause(hint: string | null, baseMs: number, nowMs: number, deadlineMs: number): number | null {
  if (!Number.isFinite(baseMs) || !Number.isFinite(nowMs) || !Number.isFinite(deadlineMs)) return null
  if (baseMs <= 0 || deadlineMs <= nowMs) return null
  const remaining = deadlineMs - nowMs
  const value = hint?.trim() ?? ""
  let waitMs = 0
  if (/^[0-9]+$/.test(value)) {
    const seconds = Number(value)
    if (!Number.isSafeInteger(seconds) || !Number.isSafeInteger(seconds * 1000)) return null
    waitMs = seconds * 1000
  } else if (value !== "") {
    const dateMs = Date.parse(value)
    if (!Number.isNaN(dateMs) && new Date(dateMs).toUTCString() === value) waitMs = dateMs - nowMs
  }
  const pauseMs = Math.max(baseMs, waitMs)
  return pauseMs >= remaining ? null : pauseMs
}
