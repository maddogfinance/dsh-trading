/**
 * `get_attention`: how much a symbol is being talked about, next to its usual
 * level. Read-only, like the rest of dsh-trading. Needs an AssetFeed API key
 * in the `ASSETFEED_API_KEY` environment variable.
 * @module @dsh-trading/tool-attention
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { ApiError, ASSET_CLASSES, fetchSeries, render, summarise, windowDays } from './attention.js'
import type { AssetClass, Point } from './attention.js'

export { ApiError, ASSET_CLASSES, fetchSeries, render, summarise, windowDays } from './attention.js'
export type { AssetClass, Attention, Point } from './attention.js'

export const name = 'tool-attention'
export const inject = ['tools']

export function apply(ctx: Context): void {
  // Daily data: a series is requested once per UTC day.
  const cache = new Map<string, Point[]>()
  let cacheDay = ''

  async function series(
    assetClass: AssetClass, identifier: string, kind: 'mentions' | 'index',
    apiKey: string, signal: AbortSignal, days: number,
  ): Promise<Point[]> {
    const today = new Date().toISOString().slice(0, 10)
    if (today !== cacheDay) {
      cache.clear()
      cacheDay = today
    }
    const id = [assetClass, identifier, kind, days, apiKey].join('|')
    const known = cache.get(id)
    if (known) return known
    const points = await fetchSeries(assetClass, identifier, kind, apiKey, signal, days)
    cache.set(id, points)
    return points
  }

  ctx.tools.register(defineTool({
    name: 'get_attention',
    description: 'How much a stock, coin, ETF, forex pair or commodity is being talked about: mentions on the latest available day next to the usual level of the requested days (7 by default), and the sentiment index (0 very bearish, 100 very bullish). Daily data that can be a couple of days behind; say which date you are quoting. Read-only; not a price or a trading signal.',
    parameters: {
      class: { type: 'string', required: true, enum: [...ASSET_CLASSES], description: 'Asset class.' },
      identifier: {
        type: 'string',
        required: true,
        description: 'Stock or ETF ticker (AAPL), coin or commodity slug (bitcoin, gold), or forex pair (EUR-USD).',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          summary: { type: 'string', required: true },
          data: { type: 'json', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.summary }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const apiKey = process.env['ASSETFEED_API_KEY']
      if (!apiKey) throw new Error('get_attention needs the ASSETFEED_API_KEY environment variable')
      const assetClass = args.class as AssetClass
      const days = windowDays(process.env['ASSETFEED_DAYS'])
      const mentions = await series(assetClass, args.identifier, 'mentions', apiKey, exec.signal, days)

      let index: Point[] = []
      let moodError: string | undefined
      try {
        index = await series(assetClass, args.identifier, 'index', apiKey, exec.signal, days)
      }
      catch (error) {
        // 422: the asset has mentions but no index. Anything else is a real failure.
        if (!(error instanceof ApiError) || error.status !== 422) throw error
        moodError = error.message
      }

      const data = summarise(assetClass, mentions, index)
      return { summary: render(assetClass, args.identifier, data, moodError, days), data: { ...data } }
    },
    presentCall: args => ({ card: 'generic', title: `Attention: ${args.identifier}`, kind: 'read', rawInput: args }),
  }))
}
