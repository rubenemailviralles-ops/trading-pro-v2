export interface Template { name: string; blurb: string; description: string; script: string }
export const TEMPLATES: Template[] = [
  {
    name: "Trend pullback", blurb: "Buys dips and sells rallies in the direction of the hourly trend.",
    description: "When the 1h trend is up, buy when RSI crosses back above 40. Shorts are the mirror. Stop 1.5 ATR, target 2.5R, London and New York only.",
    script: `strategy "Trend pullback"

trend_fast = ema(close, 20) on 1h
trend_slow = ema(close, 50) on 1h
rsi14      = rsi(close, 14)
atr14      = atr(14)

long when trend_fast > trend_slow and rsi14 crosses above 40
short when trend_fast < trend_slow and rsi14 crosses below 60

stop 1.5 * atr14
target 2.5R

session london, newyork
max 3 trades per day
risk 1%
`,
  },
  {
    name: "Channel breakout, no target", blurb: "Rides breakouts with a trailing stop. Shows peak profit in replay.",
    description: "Buy a close above the 40 bar high, short a close below the 40 bar low, only when ADX is above 22. Stop 2 ATR, trail 3 ATR after 1R.",
    script: `strategy "Channel breakout, no target"

channel_top    = highest(high, 40)[1]
channel_bottom = lowest(low, 40)[1]
trend_strength = adx(14)
atr14          = atr(14)

long when close crosses above channel_top and trend_strength > 22
short when close crosses below channel_bottom and trend_strength > 22

# No target: the trail decides, and replay marks how far each trade ran
stop 2 * atr14
trail 3 * atr14 after 1R

risk 1%
`,
  },
  {
    name: "Asian range breakout", blurb: "Marks the overnight range, trades the London break of it.",
    description: "Take the high and low from 00:00 to 07:00 UTC. In London, buy a close above the range and short a close below it. Stop at the other side of the 12 bar swing, target 2R, flat by the end of the session.",
    script: `strategy "Asian range breakout"

range_top    = range_high(00:00, 07:00, utc)
range_bottom = range_low(00:00, 07:00, utc)

long when close crosses above range_top
short when close crosses below range_bottom

stop long at lowest(low, 12)
stop short at highest(high, 12)
target 2R
breakeven at 1R
close at session end

session london
max 1 trade per day
risk 1%
`,
  },
  {
    name: "Bollinger reversal", blurb: "Fades stretched moves in quiet markets, exits at the middle band.",
    description: "Buy when price closes below the lower Bollinger band while ADX is below 20. Exit at the 20 SMA. Mirror for shorts. Stop 2 ATR.",
    script: `strategy "Bollinger reversal"

band_top    = bb_upper(close, 20, 2)
band_middle = sma(close, 20)
band_bottom = bb_lower(close, 20, 2)
quiet       = adx(14)

long when close crosses below band_bottom and quiet < 20
short when close crosses above band_top and quiet < 20
exit long when close > band_middle
exit short when close < band_middle

stop 2 * atr(14)
exit after 30 bars

risk 0.5%
`,
  },
];
export const BLANK = `strategy "New strategy"

fast = ema(close, 20)
slow = ema(close, 50)

long when fast crosses above slow
short when fast crosses below slow

stop 2 * atr(14)
target 2R

risk 1%
`;
