import { expect, it } from 'vitest'
import { readPackage, readPackedBytes } from '../localAssets'
import { PlaybackClock } from '../../components/playback'
it('reads only bounded model data from an offline application', async () => {
  const pack = await readPackage(
    new Blob([
      '<script id="rallyscope-models" type="application/json">{"test":"AQID"}</script><script>throw Error("must never run")</script>',
    ]),
  )
  expect(new Uint8Array(readPackedBytes(pack, 'test', 3))).toEqual(new Uint8Array([1, 2, 3]))
  expect(() => readPackedBytes(pack, 'unknown', 3)).toThrow()
  expect(() => readPackedBytes(pack, 'test', 4)).toThrow()
  await expect(readPackage(new Blob(['<script id="practice">[]</script>']))).rejects.toThrow()
})
it('keeps playhead subscribers synchronized across pause, seek and remount', () => {
  const clock = new PlaybackClock(4)
  const ticks: number[] = []
  const a = clock.subscribe((t) => ticks.push(t))
  clock.present(4.05)
  a()
  clock.present(4.08)
  const c = clock.subscribe((t) => ticks.push(t))
  clock.present(0.2)
  c()
  expect(ticks).toEqual([4, 4.05, 4.08, 0.2])
})
