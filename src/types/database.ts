export type TopicStatus = 'not_started' | 'studying' | 'review' | 'mastered'

export interface Subject {
  id: string
  user_id: string
  name: string
  exam_name: string
  color: string
  weight: number
  target_daily_questions: number
  created_at?: string
}

export interface SubjectInsert {
  user_id: string
  name: string
  exam_name: string
  color: string
  weight: number
  target_daily_questions: number
}

export interface SubjectUpdate {
  name: string
  exam_name: string
  color: string
  weight: number
  target_daily_questions: number
}

export interface Topic {
  id: string
  user_id: string
  subject_id: string
  name: string
  status: TopicStatus
  total_questions: number
  total_correct: number
  last_accuracy?: number | null
  review_interval_days: number
  ease_factor: number
  next_review_date: string | null
  last_studied_at?: string | null
  created_at?: string
}

export interface TopicInsert {
  user_id: string
  subject_id: string
  name: string
  status: TopicStatus
  total_questions: number
  total_correct: number
  last_accuracy: number
  review_interval_days: number
  ease_factor: number
  next_review_date: string | null
  last_studied_at?: string | null
}

export interface TopicUpdate {
  name: string
  status: TopicStatus
  total_questions: number
  total_correct: number
  last_accuracy: number
  review_interval_days?: number
  ease_factor?: number
  next_review_date: string | null
  last_studied_at?: string | null
}

export const SUBJECT_COLORS = [
  { hex: '#3b82f6', label: 'Azul' },
  { hex: '#6366f1', label: 'Índigo' },
  { hex: '#8b5cf6', label: 'Violeta' },
  { hex: '#ec4899', label: 'Rosa' },
  { hex: '#ef4444', label: 'Vermelho' },
  { hex: '#f97316', label: 'Laranja' },
  { hex: '#eab308', label: 'Amarelo' },
  { hex: '#10b981', label: 'Esmeralda' },
  { hex: '#14b8a6', label: 'Turquesa' },
  { hex: '#06b6d4', label: 'Ciano' },
] as const

export const TOPIC_STATUS_OPTIONS: {
  value: TopicStatus
  label: string
  badgeClass: string
  dotClass: string
}[] = [
  {
    value: 'not_started',
    label: 'Não iniciado',
    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
    dotClass: 'bg-slate-400',
  },
  {
    value: 'studying',
    label: 'Estudando',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
    dotClass: 'bg-blue-400',
  },
  {
    value: 'review',
    label: 'Em revisão',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-400',
  },
  {
    value: 'mastered',
    label: 'Dominado',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dotClass: 'bg-emerald-400',
  },
]

export const TOPIC_STATUS_MAP = Object.fromEntries(
  TOPIC_STATUS_OPTIONS.map((opt) => [opt.value, opt]),
) as Record<TopicStatus, (typeof TOPIC_STATUS_OPTIONS)[number]>

export type SessionType = 'questions' | 'review' | 'theory' | 'video'

export interface StudySession {
  id: string
  user_id: string
  subject_id: string | null
  topic_id: string | null
  session_type: SessionType
  duration_seconds: number
  questions_done: number
  questions_correct: number
  notes: string | null
  started_at?: string | null
  created_at?: string
}

export interface StudySessionInsert {
  user_id: string
  subject_id: string | null
  topic_id: string | null
  session_type: SessionType
  duration_seconds: number
  questions_done: number
  questions_correct: number
  notes: string | null
  started_at?: string
}

export const SESSION_TYPE_OPTIONS: {
  value: SessionType
  label: string
  badgeClass: string
}[] = [
  {
    value: 'questions',
    label: 'Questões',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  },
  {
    value: 'review',
    label: 'Revisão',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    value: 'theory',
    label: 'Teoria',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  },
  {
    value: 'video',
    label: 'Videoaula',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  },
]

export const SESSION_TYPE_MAP = Object.fromEntries(
  SESSION_TYPE_OPTIONS.map((opt) => [opt.value, opt]),
) as Record<SessionType, (typeof SESSION_TYPE_OPTIONS)[number]>

export type ErrorReason =
  | 'knowledge_gap'
  | 'attention'
  | 'trap'
  | 'time'
  | 'other'

export interface ErrorNotebookEntry {
  id: string
  user_id: string
  subject_id: string
  topic_id: string | null
  question_summary: string
  reason: string
  correct_takeaway: string
  banca: string | null
  created_at: string
}

export interface ErrorNotebookInsert {
  user_id: string
  subject_id: string
  topic_id: string | null
  question_summary: string
  reason: string
  correct_takeaway: string
  banca: string | null
}

export interface ErrorNotebookUpdate {
  subject_id: string
  topic_id: string | null
  question_summary: string
  reason: string
  correct_takeaway: string
  banca: string | null
}

export const ERROR_REASON_OPTIONS: {
  value: ErrorReason
  label: string
  badgeClass: string
  dotClass: string
}[] = [
  {
    value: 'knowledge_gap',
    label: 'Falta de base / Conteúdo',
    badgeClass: 'bg-red-500/15 text-red-300 border-red-500/30',
    dotClass: 'bg-red-400',
  },
  {
    value: 'attention',
    label: 'Desatenção',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-400',
  },
  {
    value: 'trap',
    label: 'Pegadinha da banca',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    dotClass: 'bg-purple-400',
  },
  {
    value: 'time',
    label: 'Falta de tempo',
    badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    dotClass: 'bg-orange-400',
  },
  {
    value: 'other',
    label: 'Outro',
    badgeClass: 'bg-slate-700/60 text-slate-300 border-slate-600',
    dotClass: 'bg-slate-400',
  },
]

export const ERROR_REASON_MAP = Object.fromEntries(
  ERROR_REASON_OPTIONS.map((opt) => [opt.value, opt]),
) as Partial<Record<string, (typeof ERROR_REASON_OPTIONS)[number]>>

export interface Flashcard {
  id: string
  user_id: string
  subject_id: string
  topic_id: string | null
  error_id: string | null
  front: string
  back: string
  interval_days: number
  ease_factor: number
  repetitions: number
  next_review_date: string
  created_at: string
}

export interface FlashcardInsert {
  user_id: string
  subject_id: string
  topic_id: string | null
  error_id: string | null
  front: string
  back: string
  interval_days: number
  ease_factor: number
  repetitions: number
  next_review_date: string
}

export interface FlashcardUpdate {
  subject_id: string
  topic_id: string | null
  error_id: string | null
  front: string
  back: string
  interval_days: number
  ease_factor: number
  repetitions: number
  next_review_date: string
}

export interface SavedLesson {
  id: string
  user_id: string
  subject_id: string
  topic_id: string | null
  title: string
  url: string
  estimated_minutes: number | null
  is_watched: boolean
  notes: string | null
  created_at: string
}

export interface SavedLessonInsert {
  user_id: string
  subject_id: string
  topic_id: string | null
  title: string
  url: string
  estimated_minutes: number | null
  is_watched: boolean
  notes: string | null
}

export interface SavedLessonUpdate {
  subject_id: string
  topic_id: string | null
  title: string
  url: string
  estimated_minutes: number | null
  is_watched: boolean
  notes: string | null
}

export interface Summary {
  id: string
  user_id: string
  subject_id: string
  topic_id: string | null
  title: string
  content_markdown: string
  updated_at: string
  created_at: string
}

export interface SummaryInsert {
  user_id: string
  subject_id: string
  topic_id: string | null
  title: string
  content_markdown: string
}

export interface SummaryUpdate {
  subject_id: string
  topic_id: string | null
  title: string
  content_markdown: string
  updated_at: string
}
