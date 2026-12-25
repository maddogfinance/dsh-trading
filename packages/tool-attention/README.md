# @dsh-trading/tool-attention

One read-only tool, `get_attention`: how much a symbol is being talked about,
next to its usual level. Data: the [AssetFeed API](https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=dsh-trading),
daily mention counts and a sentiment index for stocks, ETFs, crypto, forex and
commodities.

It is separate from the `market-data` seam, which carries candles, and it is not
part of the bundle.

## Setup

Set `ASSETFEED_API_KEY` in the environment `dsh` runs in, then add the package
to your profile:

```sh
pnpm install && pnpm build
dsh plugin --profile trading add ./packages/tool-attention
```

```yaml
# your profile's cordis.patch.yml
- insert:
    - id: tool-attention
      name: '@dsh-trading/tool-attention'
```

Then ask in the chat: "how much is AAPL being talked about?"

## What it returns

```
AAPL (stock), 2026-01-12 (UTC): 500 mentions. 2x the usual 250 (median of 4 earlier weekdays).
Mood that day: 65 of 100 (0 very bearish, 100 very bullish). Usual mood: 55 (median of earlier weekdays with a value).
```

(Invented numbers; the real reply also names the source.)

- The date is the latest day the API returned, which can be a couple of days
  behind today.
- "Usual" is the median of the earlier days in the requested window.
- The window is seven days. `ASSETFEED_DAYS` can set 3, 7, 14, 30, 90, 180 or
  365; a key that does not include that many days is refused.
- For everything except crypto, weekdays are compared with weekdays and
  weekends with weekends. A weekend day has only one other weekend day in the
  window, so it gets no usual level.
- Market holidays are not detected; they count as ordinary weekdays.
- A day with too few posts has no mood value. It is reported as unknown and left
  out of the median, never counted as zero.
- Two requests per symbol (mentions and index), kept in memory until the next
  UTC day.
- A rejected key, a key with no requests left and a window the key does not
  include each end the call with an error that says which.

It reports public attention. It is not a price or a trading signal.
