import type { ShotRecord } from '../types/analysis'
import { accent, card, hand, numberOf } from './TopBar'

export function MetricGrid({items}: {items: [string,string | number,string][]}) {
  return <dl className="grid grid-cols-2 gap-2 @max-[245px]:gap-1">
    {items.map(([name,value,unit])=><div key={name} className="rounded-xl bg-[#1B1F27] p-2 @max-[245px]:px-1">
      <dt className="text-[11px] text-slate-400 @max-[145px]:text-[10px]">{name}</dt>
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-1 text-[clamp(16px,5cqw,25px)] font-bold tracking-tight @max-[245px]:flex-col">
        <span className={unit==='rpm'?'text-[clamp(10px,7.9cqw,20px)] leading-6 tracking-tighter':'break-all'}>{value}</span>
        <small className="text-[10px] font-medium text-slate-400">{unit}</small>
      </dd>
    </div>)}
  </dl>
}

export function MetricsCard({shot}: {shot: ShotRecord}) {
  const m = shot.metrics
  const color = accent(shot.type)
  return <section className={card+' @container'}>
    <header className="mb-2 flex min-h-10 flex-wrap items-center justify-between gap-1">
      <h2 className="font-bold" style={{color}}><span className="rounded-md px-1.5 py-1 text-bg" style={{background:color}}>{numberOf(shot)}</span> {hand(shot.type)}</h2>
      <span className="rounded-md bg-white/5 px-1.5 py-1 text-[10px] text-slate-400">单视角估算</span>
    </header>
    <MetricGrid items={[
      ['出球速度',m.exitSpeedKmh,'km/h'],['上旋估算',m.spinMinRpm+'-'+m.spinMaxRpm,'rpm'],
      ['拱顶高度',m.apexHeightM.toFixed(1),'m'],['过网余量',m.netClearanceCm,'cm'],
    ]}/>
  </section>
}
