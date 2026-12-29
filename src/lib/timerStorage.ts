import type { SessionType } from '../types/database'

export const TIMER_STORAGE_KEY = 'concurso_os_timer_v1'

export interface TimerState {
  isRunning: boolean
  startedAtMs: number | null
  accumulatedMs: number
  subjectId: string
  topicId: string
  sessionType: SessionType
}

export const DEFAULT_TIMER_STATE: TimerState = {
  isRunning: false,
  startedAtMs: null,
  accumulatedMs: 0,
  subjectId: '',
  topicId: '',
  sessionType: 'questions',
}

const VALID_SESSION_TYPES = new Set<SessionType>(['questions', 'review', 'theory', 'video'])

export function loadTimerState(): TimerState {
  if (typeof window === 'undefined') return DEFAULT_TIMER_STATE
  try {
    const raw = window.localStorage.getItem(TIMER_STORAGE_KEY)
    if (!raw) return DEFAULT_TIMER_STATE
    const parsed = JSON.parse(raw) as Partial<TimerState>

    const isRunning = Boolean(parsed.isRunning)
    const startedAtMs =
      typeof parsed.startedAtMs === 'number' && Number.isFinite(parsed.startedAtMs)
        ? parsed.startedAtMs
        : null
    const accumulatedMs =
      typeof parsed.accumulatedMs === 'number' &&
      Number.isFinite(parsed.accumulatedMs) &&
      parsed.accumulatedMs >= 0
        ? parsed.accumulatedMs
        : 0
    const sessionType: SessionType =
      parsed.sessionType && VALID_SESSION_TYPES.has(parsed.sessionType)
        ? parsed.sessionType
        : 'questions'

    return {
      isRunning: isRunning && startedAtMs !== null,
      startedAtMs: isRunning ? startedAtMs : null,
      accumulatedMs,
      subjectId: typeof parsed.subjectId === 'string' ? parsed.subjectId : '',
      topicId: typeof parsed.topicId === 'string' ? parsed.topicId : '',
      sessionType,
    }
  } catch {
    return DEFAULT_TIMER_STATE
  }
}

export function saveTimerState(state: TimerState): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignora falha de quota/armazenamento privado
  }
}

export function getElapsedMs(state: TimerState, nowMs = Date.now()): number {
  const runningDelta =
    state.isRunning && state.startedAtMs !== null ? Math.max(0, nowMs - state.startedAtMs) : 0
  return state.accumulatedMs + runningDelta
}

export function getElapsedSeconds(state: TimerState, nowMs = Date.now()): number {
  return Math.floor(getElapsedMs(state, nowMs) / 1000)
}

export function formatDurationHMS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':')
}
