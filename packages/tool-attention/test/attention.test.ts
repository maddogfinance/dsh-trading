import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { apply } from "../src/index.js"

// Invented numbers. The clock is pinned to Wednesday 2026-01-14, and the mocked
// seven-day window ends the day before yesterday (Monday 2026-01-12).
const DATES = [
  "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09",
  "2026-01-10", "2026-01-11", "2026-01-12",
]

type Values = (number | null)[]

const reply = (kind: string, values: Values, dates = DATES): Response => Response.json({
  success: true,
  data: {
    asset: { class: "stock", identifier: "DEMO", name: "Demo Corp" },
    kind,
    days: 7,
    series: values.map((value, i) => ({ date: dates[i], value })),
  },
  meta: null,
})

const failure = (status: number, message: string): Response =>
  Response.json({ success: false, error: { code: "x", message } }, { status })

const fetchMock = vi.fn()

function serve(mentions: Values, index: Values, dates = DATES): void {
  fetchMock.mockImplementation(async (url: URL) => url.searchParams.get("kind") === "mentions"
    ? reply("mentions", mentions, dates)
    : reply("index", index, dates))
}

async function ask(assetClass = "stock", identifier = "DEMO") {
  let tool: any
  apply({ tools: { register: (definition: unknown) => { tool = definition } } } as any)
  const args = { class: assetClass, identifier }
  const value = await tool.execute(args, { signal: new AbortController().signal })
  const text: string = tool.output.render(args, value)[0].text
  return { tool, value, text }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-01-14T09:00:00Z"))
  vi.stubGlobal("fetch", fetchMock)
  vi.stubEnv("ASSETFEED_API_KEY", "test-key")
  serve([100, 200, 300, 400, 20, 30, 500], [40, 50, 60, 70, 10, 20, 65])
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe("get_attention", () => {
  it("registers one read-only tool", async () => {
    const { tool } = await ask()
    expect(tool.name).toBe("get_attention")
    expect(tool.isConcurrencySafe({ class: "stock", identifier: "DEMO" })).toBe(true)
  })

  it("asks for seven days of mentions and of the index, with the key as a bearer token", async () => {
    await ask()
    const calls = fetchMock.mock.calls.map(([url, init]) => [String(url), init.headers.Authorization])
    const base = "https://api.assetfeed.com/api/v2/get_chart_data?class=stock&identifier=DEMO"
    expect(calls).toEqual([
      [`${base}&kind=mentions&days=7`, "Bearer test-key"],
      [`${base}&kind=index&days=7`, "Bearer test-key"],
    ])
  })

  it("compares a weekday with the earlier weekdays only", async () => {
    const { value, text } = await ask()
    expect(value.data).toMatchObject({
      date: "2026-01-12", mentions: 500, usualMentions: 250, ratio: 2,
      comparedDays: 4, comparedWith: "weekdays", mood: 65, usualMood: 55,
    })
    expect(text).toContain("2026-01-12")
    expect(text).toContain("500 mentions")
    expect(text).toContain("2x the usual 250")
    expect(text).toContain("65")
  })

  it("compares every day of the window for crypto", async () => {
    const { value } = await ask("crypto", "demo-coin")
    expect(value.data).toMatchObject({ comparedDays: 6, comparedWith: "days", usualMentions: 150 })
  })

  // A week that ends on each day in turn: stocks are quiet on Saturday and Sunday.
  it.each([
    "2026-01-12", "2026-01-13", "2026-01-14", "2026-01-15",
    "2026-01-16", "2026-01-17", "2026-01-18",
  ])("shows no false jump or drop in a steady week ending %s", async (end) => {
    const dates = Array.from({ length: 7 }, (_, i) =>
      new Date(Date.parse(end) - (6 - i) * 86_400_000).toISOString().slice(0, 10))
    const values = dates.map(date => [0, 6].includes(new Date(date).getUTCDay()) ? 250 : 1000)
    serve(values, [50, 50, 50, 50, 50, 50, 50], dates)

    const { value, text } = await ask()
    if ([0, 6].includes(new Date(end).getUTCDay())) {
      expect(value.data).toMatchObject({ mentions: 250, usualMentions: null, ratio: null, usualMood: null })
      expect(text).toContain("No usual level")
    }
    else {
      expect(value.data).toMatchObject({ mentions: 1000, usualMentions: 1000, ratio: 1 })
    }
  })

  it("does not count a null mood as zero, on the latest day or among the earlier ones", async () => {
    serve([100, 200, 300, 400, 20, 30, 500], [40, null, 60, 70, 10, 20, null])
    const { value, text } = await ask()
    expect(value.data).toMatchObject({ mood: null, usualMood: 60 })
    expect(text).toContain("too few posts to tell")
    expect(text).not.toMatch(/mood[^.]*\b0 of 100/i)
  })

  it("gives no usual mood when fewer than two earlier days have a value", async () => {
    serve([100, 200, 300, 400, 20, 30, 500], [null, null, null, 70, 10, 20, 65])
    const { value } = await ask()
    expect(value.data).toMatchObject({ mood: 65, usualMood: null })
  })

  it("falls back to the latest day that has a mention count", async () => {
    serve([100, 200, 300, 400, 20, 30, null], [40, 50, 60, 70, 10, 20, 65])
    const { value } = await ask("crypto", "demo-coin")
    expect(value.data).toMatchObject({ date: "2026-01-11", mentions: 30 })
  })

  it("says so when the window has no mention counts", async () => {
    serve([null, null, null, null, null, null, null], [null, null, null, null, null, null, null])
    const { value, text } = await ask()
    expect(value.data).toMatchObject({ date: null, mentions: null, ratio: null })
    expect(text).toContain("no mention counts")
  })

  it("still reports mentions when the asset has no index", async () => {
    fetchMock.mockImplementation(async (url: URL) => url.searchParams.get("kind") === "mentions"
      ? reply("mentions", [100, 200, 300, 400, 20, 30, 500])
      : failure(422, "No index for this asset."))
    const { value, text } = await ask()
    expect(value.data).toMatchObject({ mentions: 500, mood: null })
    expect(text).toContain("No index for this asset.")
  })

  it("passes on the reason when the API refuses the request", async () => {
    fetchMock.mockImplementation(async () => failure(422, "Unknown asset."))
    await expect(ask()).rejects.toThrow("422: Unknown asset.")
  })

  it("asks for the key without calling the API", async () => {
    vi.stubEnv("ASSETFEED_API_KEY", "")
    await expect(ask()).rejects.toThrow("ASSETFEED_API_KEY")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [401, "was not accepted"],
    [403, "does not include that many days"],
    [429, "no requests left"],
  ])("says what happened on HTTP %i", async (status, words) => {
    fetchMock.mockImplementation(async () => failure(status as number, "server text"))
    await expect(ask()).rejects.toThrow(words as string)
  })

  it("asks for more days when ASSETFEED_DAYS is set", async () => {
    vi.stubEnv("ASSETFEED_DAYS", "30")
    await ask()
    expect(fetchMock.mock.calls.map(([url]) => url.searchParams.get("days"))).toEqual(["30", "30"])
  })

  it("rejects a window the API does not have, without calling it", async () => {
    vi.stubEnv("ASSETFEED_DAYS", "10")
    await expect(ask()).rejects.toThrow("ASSETFEED_DAYS")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("requests a symbol once a day", async () => {
    let tool: any
    apply({ tools: { register: (definition: unknown) => { tool = definition } } } as any)
    const run = () => tool.execute({ class: "stock", identifier: "DEMO" }, { signal: new AbortController().signal })
    await run()
    await run()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    vi.setSystemTime(new Date("2026-01-15T09:00:00Z"))
    await run()
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
})
