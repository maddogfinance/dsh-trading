/**
 * `normaliseSymbol`: crypto tickers people type, mapped onto Yahoo's spelling.
 */
import { describe, expect, it } from 'vitest'
import { normaliseSymbol } from '../src/index.js'

describe('normaliseSymbol', () => {
  it('maps bare crypto tickers onto the USD pair', () => {
    expect(normaliseSymbol('btc')).toBe('BTC-USD')
    expect(normaliseSymbol('LTC')).toBe('LTC-USD')
    // Bare "XNO" on Yahoo is an unrelated Nasdaq ECN quote, not Nano.
    expect(normaliseSymbol('xno')).toBe('XNO-USD')
  })

  it('maps exchange notation onto the same pair', () => {
    expect(normaliseSymbol('XNO/USDT')).toBe('XNO-USD')
    expect(normaliseSymbol('XNOUSDT')).toBe('XNO-USD')
    expect(normaliseSymbol('BTC/USD')).toBe('BTC-USD')
    expect(normaliseSymbol('BTC/USDT')).toBe('BTC-USD')
    expect(normaliseSymbol('ETHUSDT')).toBe('ETH-USD')
  })

  it('leaves equities alone', () => {
    expect(normaliseSymbol('aapl')).toBe('AAPL')
  })
})
