import { it, expect, vi } from 'vitest'
import type { ShotRecord, ShotTrace } from '../../types/analysis'
import { linesFor, paintPath } from '../../components/BallOverlay'

it('keeps the same geometry and estimated dashes without allocating gradient shaders in motion', () => {
  const trace: ShotTrace = {
    camera: [],
    segments: [
      {
        part: 'outgoing',
        points: [
          { time: 1, x: 0.25, y: 0.54, visible: true },
          { time: 1.18, x: 0.52, y: 0.46, visible: true },
          { time: 1.22, x: 0.55, y: 0.42, visible: true },
        ],
      },
    ],
  }
  const shot = { contactTime: 1 } as ShotRecord
  function draw(playing: boolean) {
    const context = {
      canvas: { width: 720, height: 1080 },
      save: vi.fn(),
      restore: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      beginPath: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    }
    paintPath(
      context as unknown as CanvasRenderingContext2D,
      shot,
      trace,
      linesFor(trace),
      '#cdefa4',
      1.25,
      true,
      playing,
    )
    return context
  }
  const moving = draw(true),
    still = draw(false)
  expect(moving.lineTo.mock.calls).toEqual(still.lineTo.mock.calls)
  expect(moving.lineTo.mock.calls.length).toBeGreaterThan(10)
  expect(moving.setLineDash.mock.calls).toEqual(still.setLineDash.mock.calls)
  expect(moving.setLineDash.mock.calls[0][0]).toHaveLength(2)
  expect(still.createLinearGradient).toHaveBeenCalled()
  expect(moving.createLinearGradient).not.toHaveBeenCalled()
})
