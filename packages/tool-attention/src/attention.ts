/**
 * Reads AssetFeed's daily series and puts the latest day next to the earlier
 * days of the same window. Pure apart from the one request function.
 * @module @dsh-trading/tool-attention/attention
 */

export const ASSET_CLASSES = ['crypto', 'stock', 'etf', 'forex', 'commodity'] as const
export type AssetClass = (typeof ASSET_CLASSES)[number]

/** Days requested per series unless ASSETFEED_DAYS says otherwise. */
const DEFAULT_DAYS = 7
/** The windows the API accepts. */
const ALLOWED_DAYS = [3, 7, 14, 30, 90, 180, 365]
/** What to tell the user when the key is the reason a request was refused. */
const REFUSALS: Record<number, string> = {
  401: 'the API key was not accepted. Check ASSETFEED_API_KEY.',
  403: 'this key does not include that many days. Set ASSETFEED_DAYS to 7 or fewer.',
  429: 'this key has no requests left for now.',
}
/** Fewer earlier days than this is not a "usual level". */
const MIN_COMPARED_DAYS = 2
const BASE_URL = 'https://api.assetfeed.com/api/v2/get_chart_data'
const TIMEOUT_MS = 15_000

export interface Point {
  date: string
  value: number | null
}

export interface Attention {
  /** Latest day that has a mention count, or null when the window has none. */
  date: string | null
  mentions: number | null
  usualMentions: number | null
  ratio: number | null
  comparedDays: number
  comparedWith: 'days' | 'weekdays' | 'weekend days'
  /** Sentiment index on {@link Attention.date}; null means unknown, never zero. */
  mood: number | null
  usualMood: number | null
}

export class ApiError extends Error {
  constructor(readonly status: number, reason: string) {
    super(`AssetFeed ${status}: ${reason}`)
    this.name = 'ApiError'
  }
}

export function windowDays(raw: string | undefined): number {
  const value = raw?.trim()
  if (!value) return DEFAULT_DAYS
  const days = Number(value)
  if (!ALLOWED_DAYS.includes(days)) {
    throw new Error(`ASSETFEED_DAYS must be one of ${ALLOWED_DAYS.join(', ')}`)
  }
  return days
}

/** Text from the server ends up in the model's context: keep it short and plain. */
function plain(text: unknown): string {
  return typeof text === 'string' ? text.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 160) : ''
}

export async function fetchSeries(
  assetClass: AssetClass,
  identifier: string,
  kind: 'mentions' | 'index',
  apiKey: string,
  signal: AbortSignal,
  days: number = DEFAULT_DAYS,
): Promise<Point[]> {
  const url = new URL(BASE_URL)
  url.search = new URLSearchParams({ class: assetClass, identifier, kind, days: String(days) }).toString()
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  })
  const body = await response.json().catch(() => null) as {
    data?: { series?: unknown }
    error?: { message?: unknown }
    message?: unknown
  } | null
  if (!response.ok) {
    throw new ApiError(response.status, REFUSALS[response.status] || plain(body?.error?.message ?? body?.message) || 'request failed')
  }
  const series = body?.data?.series
  if (!Array.isArray(series)) throw new Error('AssetFeed: the reply has no series')
  return series
    .flatMap((row: { date?: unknown, value?: unknown } | null) =>
      typeof row?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date)
        ? [{ date: row.date, value: typeof row.value === 'number' && Number.isFinite(row.value) ? row.value : null }]
        : [])
    .sort((a, b) => a.date.localeCompare(b.date))
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  return day === 0 || day === 6
}

function median(values: number[]): number | null {
  if (values.length < MIN_COMPARED_DAYS) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

export function summarise(assetClass: AssetClass, mentions: Point[], index: Point[]): Attention {
  // Markets that close at the weekend are talked about much less then, so a
  // weekend day is only compared with weekend days, and a weekday with weekdays.
  const split = assetClass !== 'crypto'
  const counted = mentions.filter((p): p is { date: string, value: number } => p.value !== null)
  const latest = counted.at(-1)
  if (latest === undefined) {
    return {
      date: null, mentions: null, usualMentions: null, ratio: null,
      comparedDays: 0, comparedWith: 'days', mood: null, usualMood: null,
    }
  }
  const weekend = isWeekend(latest.date)
  const comparable = (date: string): boolean =>
    date < latest.date && (!split || isWeekend(date) === weekend)

  const earlier = counted.filter(p => comparable(p.date))
  const usualMentions = median(earlier.map(p => p.value))
  return {
    date: latest.date,
    mentions: latest.value,
    usualMentions,
    ratio: usualMentions === null || usualMentions === 0 ? null : Math.round(latest.value / usualMentions * 100) / 100,
    comparedDays: earlier.length,
    comparedWith: !split ? 'days' : weekend ? 'weekend days' : 'weekdays',
    mood: index.find(p => p.date === latest.date)?.value ?? null,
    usualMood: median(index.flatMap(p => p.value !== null && comparable(p.date) ? [p.value] : [])),
  }
}

/** The text the model reads. `moodError` is the API's reason for having no index. */
export function render(
  assetClass: AssetClass,
  identifier: string,
  a: Attention,
  moodError?: string,
  days: number = DEFAULT_DAYS,
): string {
  const title = `${identifier} (${assetClass})`
  if (a.date === null) return `${title}: AssetFeed has no mention counts for this asset in the last ${days} days.`

  const usual = a.usualMentions === null
    ? `No usual level: too few earlier ${a.comparedWith} in the ${days}-day window to compare with.`
    : `${a.ratio === null ? 'Next to' : `${a.ratio}x`} the usual ${a.usualMentions} (median of ${a.comparedDays} earlier ${a.comparedWith}).`

  let mood: string
  if (moodError !== undefined) mood = `Mood: not available. ${moodError}`
  else if (a.mood === null) mood = 'Mood that day: unknown, too few posts to tell.'
  else mood = `Mood that day: ${a.mood} of 100 (0 very bearish, 100 very bullish).`
  if (a.usualMood !== null) mood += ` Usual mood: ${a.usualMood} (median of earlier ${a.comparedWith} with a value).`

  return [
    `${title}, ${a.date} (UTC): ${a.mentions} mentions. ${usual}`,
    mood,
    'Latest day available, which can be behind today. Source: AssetFeed (assetfeed.com). This counts public posts; it is not a price or a trading signal.',
  ].join('\n')
}
