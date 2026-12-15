import type { AnalysisSession, CoachingAdvice, PoseFrame, ShotMetrics, ShotRecord, ShotType } from '../types/analysis';

function posture(frames: PoseFrame[]) {
  const lean: number[] = [], turn: number[] = [];
  for (const { landmarks: l, phase } of frames) {
    if (phase === 'ready' || phase === 'recovery') continue;
    const [a,b,c,d] = [l[11],l[12],l[23],l[24]];
    if (![a,b,c,d].every(p => p && (p.visibility ?? 1) >= .55)) continue;
    const height = Math.abs(c.y+d.y-a.y-b.y);
    if (height < .04) continue;
    lean.push((a.x+b.x-c.x-d.x)/height);
    if (a.z !== undefined && b.z !== undefined) {
      turn.push(Math.atan2(b.z-a.z, Math.abs(b.x-a.x)));
    }
  }
  const range = (xs: number[]) => Math.max(...xs)-Math.min(...xs);
  return {
    unstable: lean.length >= 3 && range(lean) > .35,
    limited: turn.length >= 3 && range(turn) < .25,
  };
}

export function generateShotCoaching(type: ShotType, m: ShotMetrics, frames: PoseFrame[]): CoachingAdvice {
  const hand = type === 'forehand' ? '正手' : '反手';
  const { unstable, limited } = posture(frames);
  const low = m.netClearanceCm < 30, high = m.netClearanceCm > 150;
  const short = m.distanceFromBaselineM > 5.5, deep = m.distanceFromBaselineM < 2.5;
  const flat = (m.spinMinRpm+m.spinMaxRpm)/2 < 1000;
  const slow = m.exitSpeedKmh < 85;
  const cue = unstable ? '先用小碎步站稳，再转身送拍' :
    low ? '拍头先降到球下方，再向前上方送' :
    high ? '多向前送一段，再自然绕肩' :
    short ? '让重心跟着拍头向前走' :
    limited ? '引拍时让双肩随髋部转动' :
    flat ? '保持前送，增加向上摩擦' :
    slow ? '从蹬地转髋开始，放松手臂加速' :
    deep ? '保留这拍的深度，收拍后及时回位' : '保持挥拍节奏，收拍后回到准备位';
  const detailPoints = [
    `过网约 ${m.netClearanceCm} 厘米，${low ? '容错偏小，瞄准网带上方一米。' : high ? '弧线偏高，试着把发力方向调向对场。' : '留出了过网空间。'}`,
    `落点距底线约 ${m.distanceFromBaselineM.toFixed(1)} 米，${short ? '回球偏浅，下一组瞄准底线内三米。' : deep ? '压得够深，注意留出界内余量。' : '可以尝试连续打到同一区域。'}`,
    `估算上旋 ${m.spinMinRpm}–${m.spinMaxRpm} 转/分，${flat ? '加一点向上刷球的动作。' : slow ? '保持摩擦的同时加快前送。' : '保持拍面稳定，避免手腕突然翻转。'}`,
  ];
  if (unstable) detailPoints.push('肩部相对髋部横移较多，回看触球前支撑脚是否踩稳。');
  if (limited) detailPoints.push('肩部转动幅度较小，试着让非持拍肩先指向来球。');
  const penalty = (low ? 15 : high ? 8 : 0) + (short ? 12 : deep ? 0 : 3)
    + (flat ? 5 : 0) + (slow ? 4 : 0) + (unstable ? 9 : 0) + (limited ? 6 : 0);
  return {
    headline: hand + ' · ' + cue,
    subtext: `估算出球速度 ${m.exitSpeedKmh} km/h，${slow ? '先练顺发力顺序。' : '下一组看能否稳定复现。'}`,
    detailPoints,
    drillSuggestion: `做 5 次慢速${hand}空挥，默念「${cue}」。再接 10 球，数一数有几球过网后落在底线内四米区域。`,
    score: Math.max(60,98-penalty),
  };
}

export function computeSessionSummary(shots: ShotRecord[]): AnalysisSession['summary'] {
  const average = (value: (s: ShotRecord) => number) =>
    shots.reduce((sum,s) => sum+value(s),0)/(shots.length || 1);
  const forehandCount = shots.filter(s => s.type === 'forehand').length;
  const fastest = shots.reduce<ShotRecord | undefined>((best,s) =>
    !best || s.metrics.exitSpeedKmh > best.metrics.exitSpeedKmh ? s : best, undefined);
  const deep = shots.filter(s => s.metrics.distanceFromBaselineM < 2.5).length;
  const highlights = fastest ? [`第 ${fastest.id} 拍估算出球速度最高，达到 ${fastest.metrics.exitSpeedKmh} km/h。`] : [];
  if (deep) highlights.push(`有 ${deep} 拍落在底线内 2.5 米区域。`);
  const ranked = [...shots].sort((a,b) => a.coaching.score-b.coaching.score);
  return {
    avgExitSpeedKmh: average(s => s.metrics.exitSpeedKmh),
    maxExitSpeedKmh: fastest?.metrics.exitSpeedKmh ?? 0,
    forehandCount, backhandCount: shots.length-forehandCount,
    avgNetClearanceCm: average(s => s.metrics.netClearanceCm),
    avgDepthFromBaselineM: average(s => s.metrics.distanceFromBaselineM),
    overallScore: Math.round(average(s => s.coaching.score)),
    highlights,
    improvements: [...new Set(ranked.map(s => s.coaching.headline))].slice(0,2),
  };
}
