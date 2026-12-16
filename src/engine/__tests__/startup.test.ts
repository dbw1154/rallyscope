import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { withIdleLimit } from '../abort'
import { optionalSound } from '../sound'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('does not hold the video hostage to a hung audio decoder', async () => {
  const session = new AbortController()
  let child: AbortSignal | undefined
  const data = optionalSound(session.signal, (signal) => {
    child = signal
    return new Promise(() => {})
  })
  await vi.advanceTimersByTimeAsync(4500)
  expect(await data).toBeUndefined()
  expect(child?.aborted).toBe(true)
  expect(session.signal.aborted).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps available sound cues and does not turn cancellation into silent analysis', async () => {
  const controller = new AbortController()
  const cues = [{ time: 1.2, strength: 5 }]
  expect(await optionalSound(controller.signal, async () => cues)).toEqual(cues)
  const result = optionalSound(controller.signal, () => new Promise(() => {}))
  controller.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(vi.getTimerCount()).toBe(0)
})

it('allows slow progress but stops a stalled read even when it ignores cancellation', async () => {
  const controller = new AbortController()
  let pulse = () => {}
  const reading = withIdleLimit(controller.signal, 8000, (_, advance) => {
    pulse = advance
    return new Promise(() => {})
  })
  let settled = false
  const failure = reading.catch((e: Error) => {
    settled = true
    return e.name
  })
  for (let i = 0; i < 7; i++) {
    await vi.advanceTimersByTimeAsync(6000)
    pulse()
  }
  expect(settled).toBe(false)
  await vi.advanceTimersByTimeAsync(8100)
  expect(await failure).toBe('TimeoutError')
  pulse()
  expect(vi.getTimerCount()).toBe(0)
})
