import type {
  AnalysisSession,
  BallPoint,
  CorePhase,
  CourtCalibration,
  PhaseTimestamps,
  Point2D,
  PoseFrame,
  PoseLandmark,
  ShotMetrics,
  ShotRecord,
  ShotType,
  SwingPhase,
} from '../types/analysis'

const FPS = 30
const DURATION = 31.47
const SINGLES_WIDTH_M = 8.23
const COURT_LENGTH_M = 23.77

interface DemoShot {
  type: ShotType
  metrics: [speed: number, spinMin: number, spinMax: number, apex: number, clearance: number, depth: number]
  headline: string
  cue: string
  landingX: number
  playerX: number
  contactOffset: number
  score: number
}

const DEMO_SHOTS: readonly DemoShot[] = [
  {
    type: 'forehand',
    metrics: [112, 600, 1600, 2.1, 96, 2.0],
    headline: '保留敞开的引拍，检查转身后能否站稳',
    cue: '伸开、转身、接下一球',
    landingX: 2.0,
    playerX: 0.44,
    contactOffset: 0,
    score: 86,
  },
  {
    type: 'forehand',
    metrics: [120, 1100, 2200, 1.5, 38, 3.7],
    headline: '把这拍当作低球正手的参照',
    cue: '脚先到，球拍再通过',
    landingX: 5.8,
    playerX: 0.49,
    contactOffset: -2,
    score: 90,
  },
  {
    type: 'backhand',
    metrics: [112, 600, 1500, 1.5, 25, 6.2],
    headline: '看看双手是否过早绕向肩侧',
    cue: '先送过球，再绕肩',
    landingX: 5.9,
    playerX: 0.52,
    contactOffset: 1,
    score: 78,
  },
  {
    type: 'backhand',
    metrics: [102, 800, 1900, 2.2, 109, 2.8],
    headline: '大跨步之后，检查上身有没有继续前探',
    cue: '稳住重心，胸口再转',
    landingX: 2.7,
    playerX: 0.57,
    contactOffset: 3,
    score: 83,
  },
  {
    type: 'forehand',
    metrics: [94, 1500, 3000, 2.4, 96, 5.6],
    headline: '先检查移动中的支撑，再考虑加速',
    cue: '脚步到位，再提拍挥空',
    landingX: 3.0,
    playerX: 0.41,
    contactOffset: 4,
    score: 76,
  },
  {
    type: 'forehand',
    metrics: [100, 0, 900, 2.4, 139, 0.8],
    headline: '低点击球时，给手肘留出空间',
    cue: '留够距离，手臂带走',
    landingX: 6.1,
    playerX: 0.43,
    contactOffset: -1,
    score: 82,
  },
  {
    type: 'forehand',
    metrics: [115, 1000, 1900, 1.5, 32, 4.5],
    headline: '保留低位挥拍，把跟步接到回位',
    cue: '前送后，拍回身前',
    landingX: 4.9,
    playerX: 0.49,
    contactOffset: 2,
    score: 87,
  },
  {
    type: 'backhand',
    metrics: [98, 600, 1600, 1.8, 54, 6.1],
    headline: '保留反手向前延伸的阶段',
    cue: '双手前引，后脚跟进',
    landingX: 5.3,
    playerX: 0.52,
    contactOffset: -2,
    score: 81,
  },
  {
    type: 'forehand',
    metrics: [90, 1000, 2400, 3.1, 201, 1.9],
    headline: '高弧线时，检查身体上升的时机',
    cue: '先向前，再自然向上',
    landingX: 1.7,
    playerX: 0.45,
    contactOffset: 2,
    score: 80,
  },
  {
    type: 'backhand',
    metrics: [108, 500, 1400, 1.5, 11, 6.3],
    headline: '反手贴网时，先查挥拍空间',
    cue: '先留出球距，再向上前送',
    landingX: 6.5,
    playerX: 0.54,
    contactOffset: 0,
    score: 77,
  },
]

interface SwingKey {
  frame: number
  phase: SwingPhase
  wrist: Point2D
  racketAngle: number
  shoulderTurn: number
  weightShift: number
  bend: number
  step: number
}

// Wrist x, shoulder rotation and weight shift use the hitting side as positive.
// MediaPipe left/right landmark indices always refer to the player's actual sides.
function createSwingKeys(contactOffset: number): SwingKey[] {
  return [
    {
      frame: 0,
      phase: 'ready',
      wrist: { x: 0.041, y: 0.036 },
      racketAngle: -1.24,
      shoulderTurn: 0.08,
      weightShift: -0.015,
      bend: 0.01,
      step: 0,
    },
    {
      frame: 8,
      phase: 'backswing',
      wrist: { x: 0.092, y: 0.025 },
      racketAngle: -0.96,
      shoulderTurn: 0.45,
      weightShift: 0.005,
      bend: 0.016,
      step: 0.013,
    },
    {
      frame: 19 + contactOffset,
      phase: 'backswing',
      wrist: { x: 0.126, y: 0.06 },
      racketAngle: -0.31,
      shoulderTurn: 0.87,
      weightShift: 0.034,
      bend: 0.032,
      step: 0.026,
    },
    {
      frame: 24 + contactOffset,
      phase: 'forward',
      wrist: { x: 0.105, y: 0.115 },
      racketAngle: 0.6,
      shoulderTurn: 0.49,
      weightShift: 0.025,
      bend: 0.037,
      step: 0.026,
    },
    {
      frame: 29 + contactOffset,
      phase: 'contact',
      wrist: { x: 0.158, y: 0.079 },
      racketAngle: 0.08,
      shoulderTurn: -0.07,
      weightShift: 0.006,
      bend: 0.026,
      step: 0.026,
    },
    {
      frame: 31 + contactOffset,
      phase: 'followThrough',
      wrist: { x: 0.143, y: 0.042 },
      racketAngle: -0.62,
      shoulderTurn: -0.32,
      weightShift: -0.006,
      bend: 0.02,
      step: 0.025,
    },
    {
      frame: 37 + contactOffset,
      phase: 'followThrough',
      wrist: { x: 0.029, y: -0.05 },
      racketAngle: -1.67,
      shoulderTurn: -0.65,
      weightShift: -0.026,
      bend: 0.008,
      step: 0.021,
    },
    {
      frame: 46 + contactOffset,
      phase: 'finish',
      wrist: { x: -0.06, y: -0.037 },
      racketAngle: -2.8,
      shoulderTurn: -0.68,
      weightShift: -0.031,
      bend: 0.003,
      step: 0.016,
    },
    {
      frame: 58 + contactOffset,
      phase: 'recovery',
      wrist: { x: -0.025, y: 0.01 },
      racketAngle: -2.4,
      shoulderTurn: -0.32,
      weightShift: -0.018,
      bend: 0.007,
      step: 0.009,
    },
    {
      frame: 75 + contactOffset,
      phase: 'ready',
      wrist: { x: 0.041, y: 0.036 },
      racketAngle: -1.24,
      shoulderTurn: 0.08,
      weightShift: 0,
      bend: 0.01,
      step: 0,
    },
  ]
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

function interpolate(a: Point2D, b: Point2D, t: number): Point2D {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) }
}

function sampleSwing(keys: readonly SwingKey[], frame: number): SwingKey {
  const nextIndex = keys.findIndex((key) => key.frame > frame)
  if (nextIndex === -1) return keys[keys.length - 1]

  const a = keys[nextIndex - 1]
  const b = keys[nextIndex]
  const prev = keys[Math.max(0, nextIndex - 2)]
  const next = keys[Math.min(keys.length - 1, nextIndex + 1)]
  const span = b.frame - a.frame
  const t = (frame - a.frame) / span
  const h00 = (2 * t + 1) * (1 - t) ** 2
  const h10 = t * (1 - t) ** 2
  const h01 = t ** 2 * (3 - 2 * t)
  const h11 = t ** 2 * (t - 1)

  // Time-aware Hermite tangents keep velocity continuous between unequal phase lengths.
  function sample(value: (key: SwingKey) => number): number {
    const slopeA = prev === a ? 0 : (value(b) - value(prev)) / (b.frame - prev.frame)
    const slopeB = next === b ? 0 : (value(next) - value(a)) / (next.frame - a.frame)
    return h00 * value(a) + h10 * span * slopeA + h01 * value(b) + h11 * span * slopeB
  }

  return {
    frame,
    phase: a.phase,
    wrist: { x: sample((key) => key.wrist.x), y: sample((key) => key.wrist.y) },
    racketAngle: sample((key) => key.racketAngle),
    shoulderTurn: sample((key) => key.shoulderTurn),
    weightShift: sample((key) => key.weightShift),
    bend: sample((key) => key.bend),
    step: sample((key) => key.step),
  }
}

function createPoseFrames(
  shot: DemoShot,
  keys: readonly SwingKey[],
  firstFrame: number,
  frameCount: number,
): (PoseFrame & { racketTip: Point2D })[] {
  const direction = shot.type === 'forehand' ? 1 : -1
  const trail: Point2D[] = []

  return Array.from({ length: frameCount }, (_, localFrame) => {
    const swing = sampleSwing(keys, localFrame)
    const center = shot.playerX + direction * swing.weightShift
    const shoulderY = 0.46 + swing.bend
    const turn = direction * swing.shoulderTurn
    const shoulderWidth = 0.052 * (1 - 0.44 * Math.abs(turn))
    const noseX = center + 0.018 * turn
    const noseY = shoulderY - 0.11

    const landmark = (x: number, y: number, z = 0, visibility = 0.99): PoseLandmark => ({
      x,
      y,
      z,
      visibility,
    })

    const leftShoulder = landmark(center - shoulderWidth, shoulderY + turn * 0.011, -turn * 0.067)
    const rightShoulder = landmark(center + shoulderWidth, shoulderY - turn * 0.011, turn * 0.067)
    const grip = {
      x: center + direction * swing.wrist.x,
      y: shoulderY + swing.wrist.y,
    }
    const racketVector = {
      x: direction * Math.cos(swing.racketAngle),
      y: Math.sin(swing.racketAngle),
    }
    const rightWrist = landmark(grip.x, grip.y, -0.065 + turn * 0.04)
    const leftWrist =
      shot.type === 'backhand'
        ? landmark(grip.x + racketVector.x * 0.02, grip.y + racketVector.y * 0.02, rightWrist.z)
        : landmark(center - 0.073 - 0.036 * Math.max(0, turn), shoulderY + 0.067 + 0.03 * turn, -0.055)

    function elbow(shoulder: PoseLandmark, wrist: PoseLandmark, side: number): PoseLandmark {
      const mid = interpolate(shoulder, wrist, 0.53)
      return landmark(mid.x + side * 0.016, mid.y + 0.041 - 0.1 * Math.abs(wrist.x - shoulder.x), wrist.z)
    }

    function leg(side: number): [PoseLandmark, PoseLandmark, PoseLandmark, PoseLandmark, PoseLandmark] {
      const footX = shot.playerX + side * (0.071 + swing.step)
      const footY = 0.843 + side * turn * 0.023
      const hip = landmark(center + side * 0.039, shoulderY + 0.174, side * turn * 0.033)
      const ankle = landmark(footX, footY - 0.019, side * turn * 0.046)
      const knee = interpolate(hip, ankle, 0.53)
      return [
        hip,
        landmark(knee.x + side * (0.01 + swing.bend * 0.24), knee.y, -0.021),
        ankle,
        landmark(footX - side * 0.006, footY - 0.005, ankle.z),
        landmark(footX + side * 0.023, footY + 0.006, -0.039),
      ]
    }

    const [leftHip, leftKnee, leftAnkle, leftHeel, leftToe] = leg(-1)
    const [rightHip, rightKnee, rightAnkle, rightHeel, rightToe] = leg(1)
    const racketTip = { x: grip.x + racketVector.x * 0.087, y: grip.y + racketVector.y * 0.115 }
    const hand = (wrist: PoseLandmark, along: number, across: number): PoseLandmark =>
      landmark(
        wrist.x + racketVector.x * along - racketVector.y * across,
        wrist.y + racketVector.y * along + racketVector.x * across,
        wrist.z,
      )

    // MediaPipe Pose order: face (0–10), torso and hands (11–24), legs (25–32).
    const landmarks = [
      landmark(noseX, noseY, -0.044),
      landmark(noseX - 0.008, noseY - 0.011, -0.042),
      landmark(noseX - 0.015, noseY - 0.012, -0.037),
      landmark(noseX - 0.021, noseY - 0.011, -0.03),
      landmark(noseX + 0.008, noseY - 0.011, -0.042),
      landmark(noseX + 0.015, noseY - 0.012, -0.037),
      landmark(noseX + 0.021, noseY - 0.011, -0.03),
      landmark(center - 0.028, noseY + 0.001, -turn * 0.035, 0.92),
      landmark(center + 0.028, noseY + 0.001, turn * 0.035, 0.92),
      landmark(noseX - 0.011, noseY + 0.017, -0.035),
      landmark(noseX + 0.011, noseY + 0.017, -0.035),
      leftShoulder,
      rightShoulder,
      elbow(leftShoulder, leftWrist, -1),
      elbow(rightShoulder, rightWrist, 1),
      leftWrist,
      rightWrist,
      hand(leftWrist, 0.012, -0.006),
      hand(rightWrist, 0.012, 0.006),
      hand(leftWrist, 0.018, 0.002),
      hand(rightWrist, 0.018, -0.002),
      hand(leftWrist, 0.009, 0.008),
      hand(rightWrist, 0.009, -0.008),
      leftHip,
      rightHip,
      leftKnee,
      rightKnee,
      leftAnkle,
      rightAnkle,
      leftHeel,
      rightHeel,
      leftToe,
      rightToe,
    ]

    trail.push(grip)
    if (trail.length > 16) trail.shift()

    const xs = landmarks.map((point) => point.x)
    const ys = landmarks.map((point) => point.y)
    const x = Math.min(...xs) - 0.02
    const y = Math.min(...ys) - 0.023

    return {
      time: (firstFrame + localFrame) / FPS,
      landmarks,
      wristTrail: [...trail],
      racketTip,
      phase: swing.phase,
      playerBox: { x, y, w: Math.max(...xs) + 0.02 - x, h: Math.max(...ys) + 0.015 - y },
    }
  })
}

function projectLanding(landing: Point2D, { corners }: CourtCalibration): Point2D {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners
  const depth = landing.y / COURT_LENGTH_M
  const width = landing.x / SINGLES_WIDTH_M
  const farWidth = topRight.x - topLeft.x
  const nearWidth = bottomRight.x - bottomLeft.x
  const perspective = (depth * farWidth) / lerp(nearWidth, farWidth, depth)
  return interpolate(
    interpolate(topLeft, topRight, width),
    interpolate(bottomLeft, bottomRight, width),
    perspective,
  )
}

function createBallTrajectory(
  strike: Point2D,
  landing: Point2D,
  contactFrame: number,
  { apexHeightM, exitSpeedKmh }: ShotMetrics,
): BallPoint[] {
  const gravity = 9.81
  const launchHeight = Math.min(1.05, apexHeightM - 0.2)
  const riseTime = Math.sqrt((2 * (apexHeightM - launchHeight)) / gravity)
  const flightTime = riseTime + Math.sqrt((2 * apexHeightM) / gravity)
  const flightFrames = Math.round(flightTime * FPS)

  return Array.from({ length: flightFrames + 1 }, (_, frame) => {
    const progress = frame / flightFrames
    const travel = progress * (1.21 - 0.21 * progress)
    const position = interpolate(strike, landing, travel)
    // Only add the height above the launch-to-landing chord so both screen endpoints stay fixed.
    const elapsed = progress * flightTime
    const arcHeight = (gravity * elapsed * (flightTime - elapsed)) / 2
    return {
      time: (contactFrame + frame) / FPS,
      x: position.x,
      y: position.y - arcHeight * lerp(0.095, 0.065, travel),
      speedKmh: Math.round(exitSpeedKmh * Math.exp(-0.43 * progress)),
      visible: true,
    }
  })
}

function createShot(shot: DemoShot, index: number, courtCalibration: CourtCalibration): ShotRecord {
  const firstFrame = Math.round((index * DURATION * FPS) / DEMO_SHOTS.length)
  const isLastShot = index === DEMO_SHOTS.length - 1
  const nextFrame = isLastShot
    ? Math.ceil(DURATION * FPS)
    : Math.round(((index + 1) * DURATION * FPS) / DEMO_SHOTS.length)
  const keys = createSwingKeys(shot.contactOffset)
  function phaseFrame(phase: CorePhase): number {
    const key = keys.find((entry) => entry.phase === phase)
    if (!key) throw new Error(`Missing demo swing key for ${phase}`)
    return firstFrame + key.frame
  }
  const contactFrame = phaseFrame('contact')
  const phaseTimes: PhaseTimestamps = {
    backswing: phaseFrame('backswing') / FPS,
    forward: phaseFrame('forward') / FPS,
    contact: contactFrame / FPS,
    followThrough: phaseFrame('followThrough') / FPS,
    finish: phaseFrame('finish') / FPS,
  }
  const [exitSpeedKmh, spinMinRpm, spinMaxRpm, apexHeightM, netClearanceCm, distanceFromBaselineM] =
    shot.metrics
  const metrics: ShotMetrics = {
    exitSpeedKmh,
    spinMinRpm,
    spinMaxRpm,
    apexHeightM,
    netClearanceCm,
    distanceFromBaselineM,
  }
  const landingCourt = { x: shot.landingX, y: distanceFromBaselineM }
  const poseFrames = createPoseFrames(shot, keys, firstFrame, nextFrame - firstFrame)
  const { racketTip } = poseFrames[contactFrame - firstFrame]
  const hand = shot.type === 'forehand' ? '正手' : '反手'
  const landingImage = projectLanding(landingCourt, courtCalibration)
  const trajectory = createBallTrajectory(racketTip, landingImage, contactFrame, metrics)
  const landingTime = trajectory[trajectory.length - 1].time
  const durationSec = landingTime - phaseTimes.contact
  const launchHeightM = Math.min(1.05, apexHeightM - 0.2)
  const acceleration =
    2 * ((Math.sqrt(apexHeightM) + Math.sqrt(apexHeightM - launchHeightM)) / durationSec) ** 2
  const initialVy = (acceleration * durationSec) / 2 - launchHeightM / durationSec
  const distanceM = (Math.sqrt((exitSpeedKmh / 3.6) ** 2 - initialVy ** 2) * durationSec) / 1.2
  const netSec =
    (initialVy + Math.sqrt(Math.max(0, 2 * acceleration * (apexHeightM - 0.914 - netClearanceCm / 100)))) /
    acceleration
  metrics.flight = { durationSec, launchHeightM, initialVy, acceleration, distanceM, netSec }

  return {
    id: index + 1,
    label: `${String(index + 1).padStart(2, '0')} ${hand}`,
    type: shot.type,
    startTime: firstFrame / FPS,
    contactTime: phaseTimes.contact,
    endTime: Math.min(nextFrame / FPS, DURATION),
    phaseTimes,
    metrics,
    landingCourt,
    trajectory,
    landingImage,
    landingTime,
    poseFrames,
    coaching: {
      headline: shot.headline,
      subtext: shot.cue,
      detailPoints: [`对照引拍和触球附近两帧，回看第 ${index + 1} 拍的支撑脚与拍头位置。`, shot.cue],
      drillSuggestion: `做 5 次慢速${hand}空挥，按「${shot.cue}」的节奏练习，再接 5 球。`,
      score: shot.score,
    },
  }
}

export function createDemoSession(): AnalysisSession {
  const courtCalibration: CourtCalibration = {
    corners: [
      { x: 0.32, y: 0.27 },
      { x: 0.68, y: 0.27 },
      { x: 0.94, y: 0.93 },
      { x: 0.06, y: 0.93 },
    ],
  }
  const shots = DEMO_SHOTS.map((shot, index) => createShot(shot, index, courtCalibration))
  const average = (value: (shot: ShotRecord) => number) =>
    shots.reduce((sum, shot) => sum + value(shot), 0) / shots.length
  const forehandCount = shots.filter((shot) => shot.type === 'forehand').length

  return {
    id: 'rallyscope-demo',
    title: 'Rallyscope · 十拍演示',
    sourceType: 'demo',
    duration: DURATION,
    fps: FPS,
    courtCalibration,
    shots,
    summary: {
      avgExitSpeedKmh: average((shot) => shot.metrics.exitSpeedKmh),
      maxExitSpeedKmh: Math.max(...shots.map((shot) => shot.metrics.exitSpeedKmh)),
      forehandCount,
      backhandCount: shots.length - forehandCount,
      avgNetClearanceCm: average((shot) => shot.metrics.netClearanceCm),
      avgDepthFromBaselineM: average((shot) => shot.metrics.distanceFromBaselineM),
      overallScore: Math.round(average((shot) => shot.coaching.score)),
      highlights: ['第 02 拍正手达到 120 km/h。', '第 06 拍回球落在距底线 0.8 米处。'],
      improvements: ['移动中击球时，先站稳支撑脚。', '反手触球后先向前延伸，再绕向肩侧。'],
    },
  }
}
