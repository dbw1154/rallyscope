import { useLayoutEffect } from 'react'

// One clock for video, ball path, speed, skeleton and graphs. Rendering a
// decoded frame does not require diffing the screen or the glass controls.
export class PlaybackClock {
  private listeners = new Set<(time: number) => void>()
  current: number
  constructor(time: number) {
    this.current = time
  }

  present(time: number) {
    this.current = time
    for (const render of this.listeners) render(time)
  }
  subscribe(render: (time: number) => void) {
    this.listeners.add(render)
    render(this.current)
    return () => {
      this.listeners.delete(render)
    }
  }
}

export function usePlayhead(clock: PlaybackClock, render: (time: number) => void) {
  useLayoutEffect(() => clock.subscribe(render), [clock, render])
}
