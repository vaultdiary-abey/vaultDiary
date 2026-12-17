// Shared limits for every Google Drive request (docs/HIDDEN_STORAGE.md §6): at most four at a
// time, and one backoff for all of them. When Drive answers with a rate limit, every request
// waits, so a burst of transfers slows down instead of failing.

/** Most Drive requests (transfers included) in flight at once. */
export const MAX_PARALLEL = 4

export class Slots {
  private active = 0
  private waiting: (() => void)[] = []
  /** Highest number of requests that ran at the same time (tests check it). */
  peak = 0
  readonly limit: number

  constructor(limit = MAX_PARALLEL) {
    this.limit = limit
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.waiting.push(resolve))
    } else {
      this.active++
    }
    this.peak = Math.max(this.peak, this.active)
    try {
      return await task()
    } finally {
      const next = this.waiting.shift()
      // The slot passes straight to the next waiter (active stays the same).
      if (next) next()
      else this.active--
    }
  }
}

export interface BackoffOptions {
  /** First wait after a rate limit, in ms (doubles each time, with jitter). */
  base?: number
  /** Longest single wait, in ms. */
  max?: number
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  random?: () => number
}

/** One backoff shared by every request: a rate limit on any of them pauses all of them. */
export class SharedBackoff {
  private pausedUntil = 0
  private strikes = 0
  private readonly base: number
  private readonly max: number
  readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly random: () => number
  /** Rate limits seen (tests check it). */
  hits = 0

  constructor(options: BackoffOptions = {}) {
    this.base = options.base ?? 1000
    this.max = options.max ?? 32_000
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.now = options.now ?? Date.now
    this.random = options.random ?? Math.random
  }

  /** Waits until the shared pause (if any) is over. */
  async wait(): Promise<void> {
    for (;;) {
      const left = this.pausedUntil - this.now()
      if (left <= 0) return
      await this.sleep(left)
    }
  }

  /** Drive said "slow down": pause every request for a while, longer each time. */
  strike(): void {
    this.hits++
    this.strikes++
    const delay = Math.min(this.max, this.base * 2 ** (this.strikes - 1))
    const jittered = Math.round(delay * (0.75 + this.random() * 0.5))
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + jittered)
  }

  /** A request went through: the next rate limit starts with a shorter pause. */
  ok(): void {
    if (this.strikes > 0) this.strikes--
  }
}
