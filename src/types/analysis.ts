export type ShotType = 'forehand' | 'backhand'

export type SwingPhase =
  'ready' | 'backswing' | 'forward' | 'contact' | 'followThrough' | 'finish' | 'recovery'

export type CorePhase = 'backswing' | 'forward' | 'contact' | 'followThrough' | 'finish'

/** Normalized image coordinates or court coordinates in meters, as indicated by field. */
export interface Point2D {
  x: number
  y: number
}

export interface PoseLandmark extends Point2D {
  z?: number
  visibility?: number
}

export interface PoseFrame {
  time: number
  landmarks: PoseLandmark[]
  wristTrail: Point2D[]
  racketTip?: Point2D
  phase: SwingPhase
  playerBox?: { x: number; y: number; w: number; h: number }
}

export interface BallPoint extends Point2D {
  time: number
  speedKmh?: number
  visible?: boolean
  marked?: boolean
}

export interface CourtCalibration {
  mode?: 'baseline' | 'free'
  handedness?: 'left' | 'right'
  auto?: boolean
  /** Normalized image points in TL, TR, BR, BL order. */
  corners: [Point2D, Point2D, Point2D, Point2D]
}

/** Coordinates below have the frame-to-frame camera translation removed. */
export interface ShotTrace {
  camera: (Point2D & { time: number })[]
  segments: {
    part: 'incoming' | 'outgoing' | 'rebound'
    points: BallPoint[]
  }[]
}

export interface FlightProfile {
  durationSec: number
  distanceM: number
  launchHeightM: number
  initialVy: number
  acceleration: number
  netSec?: number
  netHeightM?: number
}

export interface ShotMetrics {
  flight?: FlightProfile
  exitSpeedKmh: number
  spinMinRpm: number
  spinMaxRpm: number
  apexHeightM: number
  netClearanceCm: number
  distanceFromBaselineM: number
}

export interface CoachingAdvice {
  headline: string
  subtext: string
  detailPoints: string[]
  drillSuggestion: string
  score: number
  focus?: CorePhase
  evidence?: string
  phaseNotes?: Record<CorePhase, string>
}

export type PhaseTimestamps = Record<CorePhase, number>

export interface ShotRecord {
  id: number
  label: string
  type: ShotType
  startTime: number
  contactTime: number
  endTime: number
  phaseTimes: PhaseTimestamps
  metrics: ShotMetrics
  /** Meters from the left singles sideline and the far baseline. */
  landingCourt: Point2D
  landingSource?: 'tracked' | 'projected' | 'manual' | 'placed' | 'none'
  landingTime?: number
  landingImage?: Point2D
  contactSource?: 'sound' | 'motion' | 'manual'
  confidence?: 'strong' | 'check'
  wristSpeed?: number
  impactHeight?: number
  typeUncertain?: boolean
  trajectory: BallPoint[]
  approach?: BallPoint[]
  guides?: BallPoint[]
  trace?: ShotTrace
  poseFrames: PoseFrame[]
  coaching: CoachingAdvice
}

export interface AnalysisSession {
  id: string
  title: string
  sourceType: 'demo' | 'upload' | 'live'
  videoUrl?: string
  duration: number
  fps: number
  courtCalibration: CourtCalibration
  shots: ShotRecord[]
  timeline?: PoseFrame[]
  ballFrames?: BallPoint[]
  width?: number
  height?: number
  diagnostics?: {
    frames: number
    poseFrames: number
    poseAttempts: number
    audio: boolean
    decoder: string
    elapsedMs: number
    model: string
  }
  summary: {
    avgExitSpeedKmh: number
    maxExitSpeedKmh: number
    forehandCount: number
    backhandCount: number
    avgNetClearanceCm: number
    avgDepthFromBaselineM: number
    overallScore: number
    highlights: string[]
    improvements: string[]
  }
}

export type AppMode = 'review' | 'live'

export interface LiveAnalysisState {
  isRunning: boolean
  isRecording: boolean
  fps: number
  currentPhase: SwingPhase
  currentShotType: ShotType
  liveSpeedKmh: number
  detectedShots: number
  poseDetected: boolean
  ballDetected: boolean
  recentTip: string
}
