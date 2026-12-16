import type {
  AnalysisSession,
  CoachingAdvice,
  PoseFrame,
  ShotMetrics,
  ShotRecord,
  PhaseTimestamps,
  ShotType,
} from '../types/analysis'

function posture(frames: PoseFrame[]) {
  const lean: number[] = [],
    turn: number[] = []
  for (const { landmarks: l, phase } of frames) {
    if (phase === 'ready' || phase === 'recovery') continue
    const [a, b, c, d] = [l[11], l[12], l[23], l[24]]
    if (![a, b, c, d].every((p) => p && (p.visibility ?? 1) >= 0.55)) continue
    const height = Math.abs(c.y + d.y - a.y - b.y)
    if (height < 0.04) continue
    lean.push((a.x + b.x - c.x - d.x) / height)
    if (a.z !== undefined && b.z !== undefined) {
      turn.push(Math.atan2(b.z - a.z, Math.abs(b.x - a.x)))
    }
  }
  const range = (xs: number[]) => Math.max(...xs) - Math.min(...xs)
  return {
    unstable: lean.length >= 3 && range(lean) > 0.35,
    limited: turn.length >= 3 && range(turn) < 0.25,
  }
}

export function generateShotCoaching(
  type: ShotType,
  m: ShotMetrics,
  frames: PoseFrame[],
  context?: Context,
): CoachingAdvice {
  if (context) return personalCue(frames, context)
  const hand = type === 'forehand' ? '正手' : '反手'
  const { unstable, limited } = posture(frames)
  const low = m.netClearanceCm < 30,
    high = m.netClearanceCm > 150
  const short = m.distanceFromBaselineM > 5.5,
    deep = m.distanceFromBaselineM < 2.5
  const flat = (m.spinMinRpm + m.spinMaxRpm) / 2 < 1000
  const slow = m.exitSpeedKmh < 85
  const cue = unstable
    ? '先用小碎步站稳，再转身送拍'
    : low
      ? '拍头先降到球下方，再向前上方送'
      : high
        ? '多向前送一段，再自然绕肩'
        : short
          ? '让重心跟着拍头向前走'
          : limited
            ? '引拍时让双肩随髋部转动'
            : flat
              ? '保持前送，增加向上摩擦'
              : slow
                ? '从蹬地转髋开始，放松手臂加速'
                : deep
                  ? '保留这拍的深度，收拍后及时回位'
                  : '保持挥拍节奏，收拍后回到准备位'
  const detailPoints = [
    `过网约 ${m.netClearanceCm} 厘米，${low ? '容错偏小，瞄准网带上方一米。' : high ? '弧线偏高，试着把发力方向调向对场。' : '留出了过网空间。'}`,
    `落点距底线约 ${m.distanceFromBaselineM.toFixed(1)} 米，${short ? '回球偏浅，下一组瞄准底线内三米。' : deep ? '压得够深，注意留出界内余量。' : '可以尝试连续打到同一区域。'}`,
    `估算上旋 ${m.spinMinRpm}–${m.spinMaxRpm} 转/分，${flat ? '加一点向上刷球的动作。' : slow ? '保持摩擦的同时加快前送。' : '保持拍面稳定，避免手腕突然翻转。'}`,
  ]
  for (let i = detailPoints.length - 1; i >= 0; i--)
    if (detailPoints[i].includes('NaN')) detailPoints.splice(i, 1)
  if (unstable) detailPoints.push('肩部相对髋部横移较多，回看触球前支撑脚是否踩稳。')
  if (limited) detailPoints.push('肩部转动幅度较小，试着让非持拍肩先指向来球。')
  const penalty =
    (low ? 15 : high ? 8 : 0) +
    (short ? 12 : deep ? 0 : 3) +
    (flat ? 5 : 0) +
    (slow ? 4 : 0) +
    (unstable ? 9 : 0) +
    (limited ? 6 : 0)
  return {
    headline: hand + ' · ' + cue,
    subtext: !Number.isFinite(m.exitSpeedKmh)
      ? '回看触球时的脚步和挥拍。'
      : `估算出球速度 ${m.exitSpeedKmh} km/h，${slow ? '先练顺发力顺序。' : '下一组看能否稳定复现。'}`,
    detailPoints,
    drillSuggestion: `做 5 次慢速${hand}空挥，默念「${cue}」。再接 10 球，数一数有几球过网后落在底线内四米区域。`,
    score: Math.max(60, 98 - penalty),
  }
}

type Context = {
  idx: number
  ratio: number
  contact: number
  phaseTimes: PhaseTimestamps
  free: boolean
}

function personalCue(frames: PoseFrame[], c: Context): CoachingAdvice {
  const rows = frames.flatMap(({ time, landmarks: l }) => {
    const visible = (i: number) => l[i] && (l[i].visibility ?? 1) > 0.3
    if (![11, 12, 23, 24].every(visible)) return []
    const x = (l[23].x + l[24].x) / 2,
      y = (l[23].y + l[24].y) / 2
    const torso = Math.hypot(((l[11].x + l[12].x) / 2 - x) * c.ratio, (l[11].y + l[12].y) / 2 - y)
    if (torso < 0.04) return []
    const w = l[c.idx]
    return [
      {
        dt: time - c.contact,
        lean: (Math.abs((l[11].x + l[12].x - 2 * x) / 2) * c.ratio) / torso,
        reach: visible(c.idx) ? (Math.abs(w.x - x) * c.ratio) / torso : NaN,
        hand: visible(c.idx) ? (y - w.y) / torso : NaN,
        base: visible(27) && visible(28) ? (Math.abs(l[27].x - l[28].x) * c.ratio) / torso : NaN,
        shoulders: (Math.abs(l[11].x - l[12].x) * c.ratio) / torso,
      },
    ]
  })
  const median = (key: 'lean' | 'hand' | 'base' | 'reach' | 'shoulders', a: number, b: number) => {
    const values = rows
      .filter((p) => p.dt >= a && p.dt <= b)
      .map((p) => p[key])
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    return values.length >= 2 ? values[Math.floor(values.length / 2)] : NaN
  }
  const height = median('hand', -0.12, 0.09),
    stance = median('base', -0.42, -0.14)
  const reach = median('reach', -0.16, 0.04),
    finish = median('hand', 0.2, 0.44)
  const drift = median('lean', 0.22, 0.46),
    recovery = median('base', 0.44, 0.75)
  const turn = median('shoulders', -0.5, -0.22),
    front = median('shoulders', 0.08, 0.31)
  // Pool neighboring samples to reduce the influence of a single bad point.
  // Only describe image-space observations. Depth and joint torque are unknown.
  function at(key: Parameters<typeof median>[0], phase: keyof PhaseTimestamps) {
    const t = c.phaseTimes[phase] - c.contact
    return median(key, t - 0.105, t + 0.105)
  }
  const coil = at('shoulders', 'backswing'),
    feet = at('base', 'backswing')
  const drive = at('hand', 'forward'),
    extension = at('reach', 'forward')
  const follow = at('hand', 'followThrough'),
    lean = at('lean', 'finish')
  const phaseNotes = {
    backswing:
      !c.free && feet < 0.55
        ? '双脚在画面中靠得较近，先看支撑脚落稳没有。'
        : !c.free && coil < front - 0.16
          ? '引拍时肩线较窄，保持转肩带动球拍。'
          : !c.free && Math.abs(front - coil) < 0.085
            ? '肩线宽度变化小，回看转肩是否充分。'
            : Number.isFinite(coil)
              ? '跟着肩线看引拍，留意肩和手是否一起动。'
              : '肩线不清楚，慢放检查转肩和引拍。',
    forward:
      extension > 1.25
        ? '手腕离躯干较远，试着用小步调距离。'
        : drive < -0.12
          ? '手腕已低于髋部，接着向前上方送拍。'
          : drive > 0.98
            ? '手腕已接近肩线，留意高球的迎击时机。'
            : Number.isFinite(drive)
              ? '手腕在髋部和肩线之间，观察转身怎样带动手臂。'
              : '手腕被遮挡，先看肘部和躯干的移动。',
    contact: !Number.isFinite(height)
      ? '手腕跟踪不稳，慢放核对触球位置。'
      : height < -0.12
        ? '持拍手低于髋部，低球先屈膝。'
        : height > 0.94
          ? '持拍手接近或高于肩线，可以试着早点迎击。'
          : reach > 1.25
            ? '持拍手伸得较远，检查与来球的间距。'
            : '持拍手在髋部与肩线之间，保持击球间距。',
    followThrough:
      follow > height + 0.25
        ? '手腕明显抬高，保留向前上方的随挥。'
        : follow < height - 0.25
          ? '手腕较触球时降低，检查送拍是否过早结束。'
          : follow < 0.25
            ? '手腕仍在髋部附近，回看送拍方向。'
            : Number.isFinite(follow)
              ? '沿手腕轨迹看前送与收拍是否连贯。'
              : '手腕点不连续，回看手臂的随挥方向。',
    finish:
      lean > 0.33
        ? '肩髋横向偏移较大，留意收拍时的平衡。'
        : !c.free && recovery < 0.48
          ? '收拍后双脚靠得较近，准备下一次分腿垫步。'
          : lean < 0.12
            ? '肩髋在画面里接近对齐，接着做回位第一步。'
            : '回看收拍后第一步，试着尽快回到准备姿势。',
  }
  const cue = (
    focus: NonNullable<CoachingAdvice['focus']>,
    headline: string,
    evidence: string,
    drillSuggestion: string,
  ): CoachingAdvice => ({
    focus,
    phaseNotes,
    headline,
    evidence,
    subtext: evidence,
    detailPoints: [evidence, '建议取自这拍的二维动作，机位和遮挡会影响判断。'],
    drillSuggestion,
    score: NaN,
  })
  if (rows.filter((p) => Math.abs(p.dt) < 0.22).length < 2)
    return cue(
      'contact',
      '先确认触球位置',
      '触球前后没有连续识别到上身。',
      '回看触球帧，必要时校正时间。下次拍摄让双肩、球拍和双脚完整入镜。',
    )
  if (height < -0.18)
    return cue(
      'contact',
      '低球先屈膝，再向前送拍',
      '触球附近持拍手低于髋部。',
      '下一球先降低重心，让拍头落到球下方。连续练 5 球，看看能否保持上身稳定。',
    )
  if (reach > 1.25)
    return cue(
      'forward',
      '多调整一步，给挥拍留出空间',
      '前挥末段持拍手伸到身体外侧较远的位置。',
      '下一球提早向来球方向移动，最后用两个小步调距离，避免只靠伸手够球。',
    )
  if (height > 1.02)
    return cue(
      'contact',
      '高球往前迎，别等球顶到肩',
      '触球附近手腕已到肩部高度。',
      '下一球提前完成转肩，试着在球上升时向前迎击，收拍后回到准备位。',
    )
  if (drift > 0.33)
    return cue(
      'finish',
      '收拍时让重心回到支撑脚上',
      '随挥后肩部和髋部在画面里仍有较大横向偏移。',
      '先做 5 次慢挥，在收拍位置停一秒。再接球，看看能否顺势迈出回位第一步。',
    )
  if (!c.free && stance < 0.55)
    return cue(
      'backswing',
      '引拍前先把双脚站开',
      '准备前挥时，两脚在画面中的横向间距较窄。',
      '面对来球做一次分腿垫步，再侧身引拍。若是侧拍机位，先核对两脚有无重叠。',
    )
  if (finish < 0.38 && height < 0.5)
    return cue(
      'followThrough',
      '击球后让手臂继续向前上方走',
      '随挥时持拍手仍接近髋部高度。',
      '做 5 次慢速挥拍，触球后继续向目标送拍，再自然收至肩侧。',
    )
  if (!c.free && recovery < 0.48)
    return cue(
      'finish',
      '收拍后尽快恢复准备姿势',
      '收拍后双脚在画面中仍靠得较近。',
      '把收拍和回位连起来，在对方击球前完成分腿垫步，连续练 5 拍。',
    )
  if (!c.free && Math.abs(front - turn) < 0.08 && turn > 0.49)
    return cue(
      'backswing',
      '引拍先转肩，再带动手臂',
      '从引拍到随挥，双肩在画面中的宽度变化较小。',
      '下一组让非持拍肩先朝向来球，再转身送拍。用慢放对比肩线变化。',
    )
  if (Number.isFinite(height) && Number.isFinite(finish) && finish > height + 0.3)
    return cue(
      'followThrough',
      '保留向上的随挥，试着稳定落点',
      '触球后持拍手明显抬高，随挥方向连贯。',
      '保持这拍的挥拍节奏，瞄准同一片区域打 5 球，比较每球的收拍高度。',
    )
  if (!Number.isFinite(height))
    return cue(
      'contact',
      '慢放核对持拍手和球的距离',
      '触球时手腕被遮挡或识别不稳，无法判断击球间距。',
      '在触球前后逐帧看球拍和身体的间距。下一组换到持拍侧斜后方拍摄。',
    )
  return cue(
    'contact',
    '保持击球间距，练习提前回位',
    '触球时持拍手在髋部与肩线附近。',
    '打 5 球，保持相似的触球高度，收拍后立刻做一次回位垫步。',
  )
}

// Compare like with like. A measured outcome can select one drill, but it
// cannot prove a biomechanical cause. Keep the original body cue as evidence.
export function addTrainingContext(shots: ShotRecord[]) {
  const typical = (values: number[]) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
    if (sorted.length < 3) return NaN
    const n = sorted.length
    return 0.5 * (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)])
  }
  for (const type of ['forehand', 'backhand'] as const) {
    const like = shots.filter((s) => !s.typeUncertain && s.type === type)
    const meanSpeed = typical(like.map((s) => s.metrics.exitSpeedKmh))
    const lead = (s: ShotRecord) => s.contactTime - s.phaseTimes.backswing
    const drive = (s: ShotRecord) => s.contactTime - s.phaseTimes.forward
    const typicalLead = typical(like.map(lead))
    const hand = type === 'forehand' ? '正手' : '反手'
    for (const shot of shots) {
      if (shot.type !== type) continue
      const { coaching: cue, metrics: m, landingCourt: land } = shot
      if (!shot.poseFrames.some((f) => Math.abs(f.time - shot.contactTime) < 0.17 && f.landmarks.length))
        continue
      const outcome = shot.landingSource === 'projected' ? '推算' : '估算'
      const evidence = [cue.subtext]
      if (Number.isFinite(m.exitSpeedKmh) && Number.isFinite(meanSpeed) && !shot.typeUncertain) {
        evidence.push(
          '这拍出球约 ' +
            m.exitSpeedKmh +
            ' km/h，本场' +
            hand +
            '中位数为 ' +
            Math.round(meanSpeed) +
            ' km/h。',
        )
      }
      const rhythm = lead(shot)
      const measured = shot.poseFrames.filter(
        (f) => f.time <= shot.contactTime && f.time >= shot.phaseTimes.backswing - 0.04 && f.landmarks.length,
      ).length
      if (measured >= 4 && drive(shot) > 0.03 && rhythm > drive(shot)) {
        evidence.push('引拍到触球约 ' + rhythm.toFixed(2) + ' 秒，前挥占 ' + drive(shot).toFixed(2) + ' 秒。')
      }
      function focus(phase: keyof PhaseTimestamps, headline: string, fact: string, drill: string) {
        cue.headline = headline
        cue.focus = phase
        cue.subtext = cue.evidence = fact
        cue.drillSuggestion = drill
        evidence.unshift(fact)
      }
      if (Number.isFinite(m.exitSpeedKmh) && land.y > 11.885) {
        focus(
          'followThrough',
          '先打过网，再拉开落点深度',
          '这拍' + outcome + '在本方半场落地，先回看触球和反弹位置。',
          '先核对落点。用七成力连续打 5 球，目标是过网后落到对方发球线附近。',
        )
      } else if (m.netClearanceCm >= 0 && m.netClearanceCm < 38) {
        focus(
          'followThrough',
          '向前上方送拍，多留过网空间',
          outcome + '球底离网带约 ' + m.netClearanceCm + ' 厘米，过网空间较小。',
          '瞄准网带上方约一米，用同一挥拍节奏连续打 5 球，比较过网余量是否更稳定。',
        )
      } else if (Number.isFinite(m.exitSpeedKmh) && (land.x < -0.35 || land.x > 8.58)) {
        focus(
          'contact',
          '向场内收一点，先打进目标区',
          outcome + '落点靠近' + (land.x < 0 ? '左' : '右') + '侧场外，请结合原片核对。',
          '把瞄准点向场内移一米，打 5 球。触球前用小步留出空间，观察落点是否更集中。',
        )
      } else if (Number.isFinite(m.exitSpeedKmh) && land.y < -0.45) {
        focus(
          'contact',
          '把目标往底线内收两步',
          outcome + '落点超出底线约 ' + Math.abs(land.y).toFixed(1) + ' 米，请核对反弹帧。',
          '瞄准对方底线内两米，先用七成力打 5 球。保持随挥，检查拍面是否过早打开。',
        )
      } else if (Number.isFinite(m.exitSpeedKmh) && land.y > 6.4 && m.netClearanceCm > 50) {
        focus(
          'forward',
          '把球送过发球线，再自然收拍',
          outcome + '落点距对面底线 ' + land.y.toFixed(1) + ' 米。练底线相持时可以再打深一些。',
          '在发球线与底线之间选一个目标区，向前送出 5 球，再数落入目标区的次数。',
        )
      } else if (measured >= 4 && !shot.typeUncertain && rhythm < typicalLead - 0.15 && rhythm < 0.5) {
        focus(
          'backswing',
          '早一点转肩，为前挥留时间',
          '这拍引拍到触球约 ' +
            rhythm.toFixed(2) +
            ' 秒，比本场' +
            hand +
            '中位数短 ' +
            (typicalLead - rhythm).toFixed(2) +
            ' 秒。',
          '球过网时先转肩，让脚步继续调整距离。练 5 球，对比前挥前是否还有一次小步调整的时间。',
        )
      } else if (m.apexHeightM > 3.3 && m.netClearanceCm > 200 && cue.focus === 'followThrough') {
        focus(
          'forward',
          '相持时，向前多送一点',
          outcome + '弧顶约 ' + m.apexHeightM.toFixed(1) + ' 米。若本来就在练高弧线，可保留这拍。',
          '先选一个中深区目标。保持节奏，把送拍方向稍微放平，打 5 球对比高度与深度。',
        )
      }
      cue.detailPoints = [...new Set(evidence)]
    }
  }
}

export function computeSessionSummary(shots: ShotRecord[]): AnalysisSession['summary'] {
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1)
  const valid = (key: Exclude<keyof ShotMetrics, 'flight'>) =>
    shots.map((s) => s.metrics[key]).filter(Number.isFinite)
  const speeds = valid('exitSpeedKmh')
  const forehandCount = shots.filter((s) => !s.typeUncertain && s.type === 'forehand').length
  const backhandCount = shots.filter((s) => !s.typeUncertain && s.type === 'backhand').length
  const counts = new Map<string, number>()
  for (const shot of shots) counts.set(shot.coaching.headline, (counts.get(shot.coaching.headline) ?? 0) + 1)
  const improvements = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([tip, n]) => tip + ' · ' + n + ' 拍')
  const highlights = [
    shots.filter((s) => s.trajectory.some((p) => p.visible)).length + ' 拍有球路记录',
    speeds.length + ' 拍可估算出球速度',
  ]
  return {
    avgExitSpeedKmh: mean(speeds),
    maxExitSpeedKmh: Math.max(0, ...speeds),
    forehandCount,
    backhandCount,
    avgNetClearanceCm: mean(valid('netClearanceCm')),
    avgDepthFromBaselineM: mean(valid('distanceFromBaselineM')),
    overallScore: Math.round(mean(shots.map((s) => s.coaching.score).filter(Number.isFinite))),
    highlights,
    improvements,
  }
}
