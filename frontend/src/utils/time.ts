import { formatDistanceToNow } from 'date-fns'

/**
 * Returns a relative time string for an ISO timestamp.
 * If the date is in the future (e.g. due to server/browser clock skew),
 * it is clamped to the current instant so the display reads "just now"
 * instead of "in X minutes".
 */
export function relativeTime(isoString: string): string {
  const d = new Date(isoString)
  const now = new Date()
  return formatDistanceToNow(d > now ? now : d, { addSuffix: true })
}
