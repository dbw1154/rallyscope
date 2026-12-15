import { memo } from 'react'
import type { ShotRecord } from '../types/analysis'
import { clock, hand, numberOf } from './TopBar'

export function MetricGrid({ items }: { items: [string, string | number, string][] }) {
  return (
    <dl className="metrics">
      {items.map(([label, value, unit]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            {value}
            <small>{value === '—' ? '' : unit}</small>
          </dd>
        </div>
      ))}
    </dl>
  )
}
export const fmt = (v: number, d = 0) => (Number.isFinite(v) ? v.toFixed(d) : '—')
export const MetricsCard = memo(function MetricsCard({
  shot,
  free,
  demo,
}: {
  shot: ShotRecord
  free: boolean
  demo: boolean
}) {
  const m = shot.metrics
  const measured = shot.trajectory.filter((p) => p.visible).length
  const flight = shot.landingTime === undefined ? NaN : shot.landingTime - shot.contactTime
  const physical = Number.isFinite(m.exitSpeedKmh)
  const spin = Number.isFinite(m.spinMinRpm)
  const source =
    shot.landingSource === 'tracked'
      ? '跟踪反弹'
      : shot.landingSource === 'projected'
        ? '球路推算'
        : shot.landingSource === 'manual'
          ? '手动落点'
          : '未定落点'
  return (
    <div className="measures">
      <div className="row">
        <h2>单视角估算</h2>
        <span className="subtle">
          {numberOf(shot)} {hand(shot)}
        </span>
      </div>
      {physical ? (
        <MetricGrid
          items={[
            ['出球速度', fmt(m.exitSpeedKmh), 'km/h'],
            ['最高点', fmt(m.apexHeightM, 1), '米'],
            ['过网余量', fmt(m.netClearanceCm), 'cm'],
            spin
              ? ['上旋参考', m.spinMinRpm + '–' + m.spinMaxRpm, 'rpm']
              : ['飞行时间', fmt(flight, 2), '秒'],
          ]}
        />
      ) : (
        <MetricGrid
          items={[
            ['触球时刻', clock(shot.contactTime), ''],
            ['跟踪球点', measured, '个'],
            ['手腕峰速', fmt(shot.wristSpeed ?? NaN, 1), '躯干长/秒'],
            ['动作采样', shot.poseFrames.filter((p) => p.landmarks.length).length, '帧'],
          ]}
        />
      )}
      <p>
        {demo
          ? '演示数据，仅用于体验。'
          : free
            ? '跟拍或场线不全时仅分析动作与画面内球路。手腕速度按画面中的躯干长度换算。'
            : physical
              ? source +
                ' · 速度和高度来自飞行模型。' +
                (spin ? '上旋是模型参考，未测旋转。' : '当前画面无法可靠判断上旋。')
              : source + ' · 需要清晰的脚下位置和第一次落地，才能估算速度与高度。'}
      </p>
    </div>
  )
})
