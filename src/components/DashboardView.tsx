import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  addDays,
  differenceInCalendarDays,
  format,
  parseISO,
  startOfToday,
  startOfWeek,
  subDays,
} from 'date-fns'
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Loader2,
  Play,
  RefreshCw,
  Target,
  TrendingUp,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  TOPIC_STATUS_MAP,
  type SessionType,
  type StudySession,
  type Subject,
  type Topic,
} from '../types/database'

interface DashboardViewProps {
  userId: string
  refreshKey?: number
  onStartStudy: (selection: {
    subjectId: string
    topicId: string
    sessionType: SessionType
  }) => void
  onNavigateToSubjects: () => void
}

interface SupabaseLikeError {
  message?: string
  code?: string
  details?: string | null
  hint?: string | null
}

function formatSupabaseError(context: string, err: SupabaseLikeError): string {
  const parts = [err.message || 'Erro desconhecido no Supabase.']
  if (err.code) parts.push(`Código: ${err.code}`)
  if (err.details) parts.push(`Detalhes: ${err.details}`)
  if (err.hint) parts.push(`Dica: ${err.hint}`)
  return `${context}: ${parts.join(' | ')}`
}

function formatDurationHM(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function getAccuracy(questions: number, correct: number): number | null {
  if (questions <= 0) return null
  return Number(((correct / questions) * 100).toFixed(1))
}

function getAccuracyClass(accuracy: number | null): string {
  if (accuracy === null) return 'text-slate-500'
  if (accuracy >= 85) return 'text-emerald-400'
  if (accuracy >= 70) return 'text-amber-400'
  return 'text-red-400'
}

function extractDateOnly(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null
  const normalized = dateStr.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return normalized
  try {
    const parsed = parseISO(normalized)
    return Number.isNaN(parsed.getTime()) ? null : format(parsed, 'yyyy-MM-dd')
  } catch {
    return null
  }
}

function isSessionToday(session: StudySession, todayStr: string): boolean {
  return extractDateOnly(session.started_at || session.created_at) === todayStr
}

function formatDateBR(dateOnly: string): string {
  try {
    const parsed = parseISO(dateOnly)
    if (Number.isNaN(parsed.getTime())) return dateOnly
    return format(parsed, 'dd/MM/yyyy')
  } catch {
    return dateOnly
  }
}

const SUBJECTS_COLUMNS = 'id, user_id, name, exam_name, color, weight, target_daily_questions'
const TOPICS_COLUMNS =
  'id, user_id, subject_id, name, status, total_questions, total_correct, last_accuracy, review_interval_days, ease_factor, next_review_date, last_studied_at'
const STUDY_SESSIONS_COLUMNS =
  'id, user_id, subject_id, topic_id, duration_seconds, questions_done, questions_correct, session_type, notes, started_at, created_at'

const SUGGESTIONS_INITIAL_LIMIT = 8

interface QueueItem {
  topic: Topic
  subject: Subject | null
  accuracy: number | null
  dateOnly: string | null
  daysOverdue: number
  reasonLabel?: string
}

export function DashboardView({
  userId,
  refreshKey = 0,
  onStartStudy,
  onNavigateToSubjects,
}: DashboardViewProps) {
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [sessions, setSessions] = useState<StudySession[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [showAllSuggestions, setShowAllSuggestions] = useState(false)
  const [hoursPeriod, setHoursPeriod] = useState<'today' | 'week' | '30' | 'all' | 'date'>('today')
  const [specificDate, setSpecificDate] = useState(() => format(new Date(), 'yyyy-MM-dd'))

  const fetchDashboardData = useCallback(async () => {
    if (!supabase) {
      return {
        subjects: null as Subject[] | null,
        topics: null as Topic[] | null,
        sessions: null as StudySession[] | null,
        errors: ['Cliente do Supabase não configurado.'],
      }
    }

    const [subjectsRes, topicsRes, sessionsRes] = await Promise.all([
      supabase
        .from('subjects')
        .select(SUBJECTS_COLUMNS)
        .eq('user_id', userId)
        .order('name', { ascending: true }),
      supabase
        .from('topics')
        .select(TOPICS_COLUMNS)
        .eq('user_id', userId)
        .order('name', { ascending: true }),
      supabase
        .from('study_sessions')
        .select(STUDY_SESSIONS_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
    ])

    const collectedErrors: string[] = []

    if (subjectsRes.error) {
      console.error('[DashboardView] Erro ao carregar matérias:', subjectsRes.error)
      collectedErrors.push(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
    }

    if (topicsRes.error) {
      console.error('[DashboardView] Erro ao carregar tópicos:', topicsRes.error)
      collectedErrors.push(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))
    }

    if (sessionsRes.error) {
      console.error('[DashboardView] Erro ao carregar sessões de estudo:', sessionsRes.error)
      collectedErrors.push(
        formatSupabaseError('Erro ao carregar sessões de estudo', sessionsRes.error),
      )
    }

    return {
      subjects: subjectsRes.error ? null : ((subjectsRes.data ?? []) as Subject[]),
      topics: topicsRes.error ? null : ((topicsRes.data ?? []) as Topic[]),
      sessions: sessionsRes.error ? null : ((sessionsRes.data ?? []) as StudySession[]),
      errors: collectedErrors,
    }
  }, [userId])

  const loadData = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) setRefreshing(true)
      else setLoading(true)
      setErrors([])

      const result = await fetchDashboardData()

      if (result.subjects !== null) setSubjects(result.subjects)
      if (result.topics !== null) setTopics(result.topics)
      if (result.sessions !== null) setSessions(result.sessions)
      setErrors(result.errors)
      setLoading(false)
      setRefreshing(false)
    },
    [fetchDashboardData],
  )

  useEffect(() => {
    let cancelled = false

    async function sync() {
      const result = await fetchDashboardData()
      if (cancelled) return

      if (result.subjects !== null) setSubjects(result.subjects)
      if (result.topics !== null) setTopics(result.topics)
      if (result.sessions !== null) setSessions(result.sessions)
      setErrors(result.errors)
      setLoading(false)
      setRefreshing(false)
    }

    void sync()
    return () => {
      cancelled = true
    }
  }, [fetchDashboardData, refreshKey])

  const todayDate = startOfToday()
  const todayStr = format(todayDate, 'yyyy-MM-dd')
  const todayFormatted = format(todayDate, 'dd/MM/yyyy')
  const hoursPeriodSessions = useMemo(() => {
    const weekStart = format(startOfWeek(todayDate, { weekStartsOn: 1 }), 'yyyy-MM-dd')
    const thirtyDayStart = format(subDays(todayDate, 29), 'yyyy-MM-dd')
    return sessions.filter((session) => {
      const sessionDate = extractDateOnly(session.started_at || session.created_at)
      if (!sessionDate) return false
      if (hoursPeriod === 'today') return sessionDate === todayStr
      if (hoursPeriod === 'date') return sessionDate === specificDate
      if (hoursPeriod === 'week') return sessionDate >= weekStart && sessionDate <= todayStr
      if (hoursPeriod === '30') return sessionDate >= thirtyDayStart && sessionDate <= todayStr
      return true
    })
  }, [hoursPeriod, sessions, specificDate, todayDate, todayStr])

  const hoursDistribution = useMemo(() => {
    const totalsBySubjectAndTopic = new Map<string, {
      subjectId: string | null
      topicId: string | null
      seconds: number
    }>()

    for (const session of hoursPeriodSessions) {
      if (session.duration_seconds <= 0) continue
      const key = `${session.subject_id ?? 'unassigned'}:${session.topic_id ?? 'no-topic'}`
      const group = totalsBySubjectAndTopic.get(key) ?? {
        subjectId: session.subject_id,
        topicId: session.topic_id,
        seconds: 0,
      }
      group.seconds += session.duration_seconds
      totalsBySubjectAndTopic.set(key, group)
    }

    const totalSeconds = Array.from(totalsBySubjectAndTopic.values()).reduce((sum, group) => sum + group.seconds, 0)
    const segments = Array.from(totalsBySubjectAndTopic, ([id, group]) => {
      const subject = group.subjectId ? subjects.find((item) => item.id === group.subjectId) : null
      const topic = group.topicId ? topics.find((item) => item.id === group.topicId) : null
      return {
        id,
        name: topic ? `${subject?.name ?? 'Sem matéria'} · ${topic.name}` : subject?.name ?? 'Sem matéria',
        color: subject?.color || '#64748b',
        seconds: group.seconds,
        percentage: totalSeconds > 0 ? (group.seconds / totalSeconds) * 100 : 0,
      }
    }).sort((a, b) => b.seconds - a.seconds)

    return { totalSeconds, sessionCount: hoursPeriodSessions.length, segments }
  }, [hoursPeriodSessions, subjects, topics])

  const dailyHours = useMemo(() => {
    if (hoursPeriod !== 'week' && hoursPeriod !== '30') return []
    const firstDay = hoursPeriod === 'week'
      ? startOfWeek(todayDate, { weekStartsOn: 1 })
      : subDays(todayDate, 29)
    const numberOfDays = hoursPeriod === 'week' ? 7 : 30
    const totals = new Map<string, number>()

    for (const session of hoursPeriodSessions) {
      const sessionDate = extractDateOnly(session.started_at || session.created_at)
      if (sessionDate) totals.set(sessionDate, (totals.get(sessionDate) ?? 0) + Math.max(0, session.duration_seconds))
    }

    return Array.from({ length: numberOfDays }, (_, index) => {
      const date = addDays(firstDay, index)
      const key = format(date, 'yyyy-MM-dd')
      return { key, label: format(date, 'dd/MM'), seconds: totals.get(key) ?? 0 }
    })
  }, [hoursPeriod, hoursPeriodSessions, todayDate])

  const selectedPeriodLabel = hoursPeriod === 'today'
    ? 'hoje'
    : hoursPeriod === 'week'
      ? 'nesta semana'
      : hoursPeriod === '30'
        ? 'nos últimos 30 dias'
        : hoursPeriod === 'date'
          ? `em ${formatDateBR(specificDate)}`
          : 'no histórico'

  const subjectById = useMemo(() => {
    const map = new Map<string, Subject>()
    for (const s of subjects) map.set(s.id, s)
    return map
  }, [subjects])

  const todayMetrics = useMemo(() => {
    const todaySessions = sessions.filter((s) => isSessionToday(s, todayStr))
    const questionsToday = todaySessions.reduce((acc, s) => acc + (s.questions_done || 0), 0)
    const correctToday = todaySessions.reduce((acc, s) => acc + (s.questions_correct || 0), 0)
    const dailyGoal = subjects.reduce((acc, s) => acc + (s.target_daily_questions || 0), 0)
    const goalProgressPct =
      dailyGoal > 0 ? Math.min(100, Math.round((questionsToday / dailyGoal) * 100)) : 0
    const remainingQuestions = Math.max(0, dailyGoal - questionsToday)

    const topicQuestions = topics.reduce((acc, t) => acc + (t.total_questions || 0), 0)
    const topicCorrect = topics.reduce((acc, t) => acc + (t.total_correct || 0), 0)

    const sessionQuestions = sessions.reduce((acc, s) => acc + (s.questions_done || 0), 0)
    const sessionCorrect = sessions.reduce((acc, s) => acc + (s.questions_correct || 0), 0)

    const useTopicsTotals = topicQuestions > 0
    const totalQuestions = useTopicsTotals ? topicQuestions : sessionQuestions
    const totalCorrect = useTopicsTotals ? topicCorrect : sessionCorrect
    const overallAccuracy = getAccuracy(totalQuestions, totalCorrect)

    return {
      questionsToday,
      correctToday,
      dailyGoal,
      goalProgressPct,
      remainingQuestions,
      totalQuestions,
      totalCorrect,
      overallAccuracy,
      accuracySource: useTopicsTotals ? 'tópicos' : 'sessões',
    }
  }, [sessions, subjects, topics, todayStr])

  const queues = useMemo(() => {
    const overdue: QueueItem[] = []
    const dueToday: QueueItem[] = []
    const suggestions: QueueItem[] = []

    for (const topic of topics) {
      const subject = subjectById.get(topic.subject_id) ?? null
      const accuracy = getAccuracy(topic.total_questions, topic.total_correct)
      const dateOnly = extractDateOnly(topic.next_review_date)

      if (dateOnly && dateOnly < todayStr) {
        let daysOverdue = 1
        try {
          daysOverdue = Math.max(1, differenceInCalendarDays(startOfToday(), parseISO(dateOnly)))
        } catch {
          daysOverdue = 1
        }
        overdue.push({ topic, subject, accuracy, dateOnly, daysOverdue })
      } else if (dateOnly && dateOnly === todayStr) {
        dueToday.push({ topic, subject, accuracy, dateOnly, daysOverdue: 0 })
      } else if (topic.status === 'studying' || topic.status === 'not_started') {
        let reasonLabel = 'Avançar no edital'
        if (topic.status === 'studying' && accuracy !== null && accuracy < 70) {
          reasonLabel = 'Reforço (<70%)'
        } else if (topic.status === 'studying' && topic.total_questions < 30) {
          reasonLabel = `Faltam ${30 - topic.total_questions} q p/ revisão`
        } else if (topic.status === 'not_started') {
          reasonLabel = 'Novo tópico'
        } else if (subject && subject.weight > 1) {
          reasonLabel = `Peso ${subject.weight}`
        }

        suggestions.push({ topic, subject, accuracy, dateOnly, daysOverdue: 0, reasonLabel })
      }
    }

    // Mais atrasado primeiro; desempate por maior peso e menor acerto
    overdue.sort((a, b) => {
      if (a.dateOnly !== b.dateOnly) {
        return (a.dateOnly ?? '').localeCompare(b.dateOnly ?? '')
      }
      const weightDiff = (b.subject?.weight ?? 0) - (a.subject?.weight ?? 0)
      if (weightDiff !== 0) return weightDiff
      return (a.accuracy ?? -1) - (b.accuracy ?? -1)
    })

    // Maior peso primeiro; desempate por menor acerto
    dueToday.sort((a, b) => {
      const weightDiff = (b.subject?.weight ?? 0) - (a.subject?.weight ?? 0)
      if (weightDiff !== 0) return weightDiff
      return (a.accuracy ?? -1) - (b.accuracy ?? -1)
    })

    // Sugestões: priorizar menor % de acerto (abaixo de 70%), depois maior peso da matéria,
    // depois 'studying' antes de 'not_started', e menor % de acerto / nome
    suggestions.sort((a, b) => {
      const aLowAcc = a.topic.status === 'studying' && a.accuracy !== null && a.accuracy < 70 ? 0 : 1
      const bLowAcc = b.topic.status === 'studying' && b.accuracy !== null && b.accuracy < 70 ? 0 : 1
      if (aLowAcc !== bLowAcc) return aLowAcc - bLowAcc
      if (aLowAcc === 0 && a.accuracy !== null && b.accuracy !== null && a.accuracy !== b.accuracy) {
        return a.accuracy - b.accuracy
      }

      const weightDiff = (b.subject?.weight ?? 0) - (a.subject?.weight ?? 0)
      if (weightDiff !== 0) return weightDiff

      const statusRank = (status: Topic['status']) => (status === 'studying' ? 0 : 1)
      const rankDiff = statusRank(a.topic.status) - statusRank(b.topic.status)
      if (rankDiff !== 0) return rankDiff

      const accA = a.accuracy ?? 101
      const accB = b.accuracy ?? 101
      if (accA !== accB) return accA - accB

      return a.topic.name.localeCompare(b.topic.name, 'pt-BR')
    })

    return { overdue, dueToday, suggestions }
  }, [topics, subjectById, todayStr])

  const subjectProgress = useMemo(() => {
    const grouped = new Map<string, Topic[]>()
    for (const topic of topics) {
      const list = grouped.get(topic.subject_id) ?? []
      list.push(topic)
      grouped.set(topic.subject_id, list)
    }

    return subjects.map((subject) => {
      const list = grouped.get(subject.id) ?? []
      const totalTopics = list.length
      const masteredCount = list.filter((t) => t.status === 'mastered').length
      const reviewCount = list.filter((t) => t.status === 'review').length
      const consolidatedCount = masteredCount + reviewCount
      const masteredPct = totalTopics > 0 ? Math.round((masteredCount / totalTopics) * 100) : 0
      const reviewPct = totalTopics > 0 ? Math.round((reviewCount / totalTopics) * 100) : 0
      const consolidatedPct =
        totalTopics > 0 ? Math.round((consolidatedCount / totalTopics) * 100) : 0

      const totalQuestions = list.reduce((acc, t) => acc + (t.total_questions || 0), 0)
      const totalCorrect = list.reduce((acc, t) => acc + (t.total_correct || 0), 0)
      const avgAccuracy = getAccuracy(totalQuestions, totalCorrect)

      return {
        subject,
        totalTopics,
        masteredCount,
        reviewCount,
        consolidatedCount,
        masteredPct,
        reviewPct,
        consolidatedPct,
        totalQuestions,
        totalCorrect,
        avgAccuracy,
      }
    })
  }, [subjects, topics])

  const totalPendingReviews = queues.overdue.length + queues.dueToday.length
  const visibleSuggestions = showAllSuggestions
    ? queues.suggestions
    : queues.suggestions.slice(0, SUGGESTIONS_INITIAL_LIMIT)

  const hasData = subjects.length > 0 || topics.length > 0

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100">Hoje (Agenda)</h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Plano diário para <span className="text-slate-300 font-medium">{todayFormatted}</span> —
            acompanhe suas metas e inicie rapidamente o próximo bloco.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData(true)}
          disabled={loading || refreshing}
          className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-sm text-slate-300 transition inline-flex items-center gap-2 self-start sm:self-auto cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {/* Erros do Supabase */}
      {errors.length > 0 && (
        <div className="bg-slate-900 border border-red-500/35 rounded-2xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 text-red-300">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p className="text-sm font-semibold">
                  {errors.length === 1
                    ? 'Erro ao sincronizar dados com o Supabase'
                    : `${errors.length} erros ao sincronizar dados com o Supabase`}
                </p>
                <ul className="space-y-1">
                  {errors.map((err, idx) => (
                    <li key={idx} className="text-xs font-mono text-red-200/90 break-words">
                      {err}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void loadData(true)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition shrink-0 cursor-pointer"
            >
              Tentar novamente
            </button>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Tempo estudado hoje */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Tempo estudado {selectedPeriodLabel}</span>
            <Clock className="w-4 h-4 text-blue-400" />
          </div>
          <div>
            <div className="text-2xl font-bold font-mono tracking-tight text-slate-100 tabular-nums">
              {loading ? '—' : formatDurationHM(hoursDistribution.totalSeconds)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {loading
                ? 'Carregando...'
                : hoursDistribution.sessionCount === 0
                  ? `Nenhuma sessão registrada ${selectedPeriodLabel}`
                  : `${hoursDistribution.sessionCount} ${
                      hoursDistribution.sessionCount === 1 ? 'sessão registrada' : 'sessões registradas'
                    }`}
            </div>
          </div>
        </div>

        {/* Questões hoje vs Meta diária */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Questões hoje / Meta</span>
            <Target className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-bold text-slate-100 tabular-nums">
                {loading ? '—' : todayMetrics.questionsToday}
              </span>
              {!loading && (
                <span className="text-sm text-slate-500 font-medium">
                  / {todayMetrics.dailyGoal}
                </span>
              )}
              {!loading && todayMetrics.dailyGoal > 0 && (
                <span
                  className={`ml-auto text-xs font-semibold tabular-nums ${
                    todayMetrics.goalProgressPct >= 100 ? 'text-emerald-400' : 'text-blue-400'
                  }`}
                >
                  {todayMetrics.goalProgressPct}%
                </span>
              )}
            </div>

            {!loading && todayMetrics.dailyGoal > 0 && (
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    todayMetrics.goalProgressPct >= 100 ? 'bg-emerald-500' : 'bg-blue-500'
                  }`}
                  style={{ width: `${todayMetrics.goalProgressPct}%` }}
                />
              </div>
            )}

            <div className="text-[11px] text-slate-500">
              {loading
                ? 'Carregando...'
                : todayMetrics.dailyGoal === 0
                  ? 'Defina metas diárias nas matérias'
                  : todayMetrics.remainingQuestions === 0
                    ? 'Meta diária concluída!'
                    : `Faltam ${todayMetrics.remainingQuestions} ${
                        todayMetrics.remainingQuestions === 1 ? 'questão' : 'questões'
                      }`}
            </div>
          </div>
        </div>

        {/* Taxa de acerto geral */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Taxa de acerto geral</span>
            <TrendingUp className="w-4 h-4 text-purple-400" />
          </div>
          <div>
            <div
              className={`text-2xl font-bold tabular-nums ${
                loading ? 'text-slate-100' : getAccuracyClass(todayMetrics.overallAccuracy)
              }`}
            >
              {loading
                ? '—'
                : todayMetrics.overallAccuracy === null
                  ? '—'
                  : `${todayMetrics.overallAccuracy}%`}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {loading
                ? 'Carregando...'
                : todayMetrics.totalQuestions === 0
                  ? 'Sem questões acumuladas'
                  : `${todayMetrics.totalCorrect}/${todayMetrics.totalQuestions} acertos (${todayMetrics.accuracySource})`}
            </div>
          </div>
        </div>

        {/* Revisões pendentes/atrasadas */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Revisões pendentes</span>
            <CalendarClock
              className={`w-4 h-4 ${
                queues.overdue.length > 0
                  ? 'text-red-400'
                  : queues.dueToday.length > 0
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}
            />
          </div>
          <div>
            <div
              className={`text-2xl font-bold tabular-nums ${
                loading
                  ? 'text-slate-100'
                  : queues.overdue.length > 0
                    ? 'text-red-400'
                    : queues.dueToday.length > 0
                      ? 'text-amber-400'
                      : 'text-emerald-400'
              }`}
            >
              {loading ? '—' : totalPendingReviews}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {loading ? (
                'Carregando...'
              ) : totalPendingReviews === 0 ? (
                'Todas as revisões em dia'
              ) : (
                <span className="inline-flex items-center gap-2">
                  <span className={queues.overdue.length > 0 ? 'text-red-400 font-medium' : ''}>
                    {queues.overdue.length}{' '}
                    {queues.overdue.length === 1 ? 'atrasada' : 'atrasadas'}
                  </span>
                  <span className="text-slate-700">•</span>
                  <span className={queues.dueToday.length > 0 ? 'text-amber-300 font-medium' : ''}>
                    {queues.dueToday.length} hoje
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Distribuição do tempo estudado */}
      <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
          <div>
            <h3 className="text-base font-semibold text-slate-100">Distribuição de Horas Estudadas</h3>
            <p className="text-xs text-slate-400 mt-1">Tempo registrado por matéria e assunto</p>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-1">
            {([
              { value: 'today', label: 'Hoje' },
              { value: 'week', label: 'Semana' },
              { value: '30', label: '30 dias' },
              { value: 'all', label: 'Tudo' },
              { value: 'date', label: 'Dia específico' },
            ] as const).map((period) => (
              <button
                key={period.value}
                type="button"
                onClick={() => setHoursPeriod(period.value)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${
                  hoursPeriod === period.value
                    ? 'bg-blue-600/20 text-blue-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {period.label}
              </button>
            ))}
            {hoursPeriod === 'date' && (
              <input
                aria-label="Selecionar dia específico"
                type="date"
                value={specificDate}
                max={todayStr}
                onChange={(event) => setSpecificDate(event.target.value)}
                className="px-2 py-1.5 rounded-md bg-slate-900 border border-slate-700 text-xs text-slate-200 [color-scheme:dark]"
              />
            )}
          </div>
        </div>

        {loading ? (
          <div className="min-h-36 flex items-center justify-center gap-2 text-sm text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
            Carregando distribuição...
          </div>
        ) : hoursDistribution.totalSeconds === 0 ? (
          <div className="min-h-36 flex items-center justify-center text-sm text-slate-500">
            {hoursPeriod === 'date'
              ? 'Nenhuma hora registrada nesta data.'
              : 'Nenhuma hora registrada neste período.'}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row items-center gap-6">
              <div className="relative w-40 h-40 shrink-0" role="img" aria-label="Gráfico de rosca do tempo estudado por matéria e assunto">
                <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
                  <circle cx="60" cy="60" r="48" fill="none" stroke="#1e293b" strokeWidth="14" />
                  {(() => {
                    const circumference = 2 * Math.PI * 48
                    let offset = 0
                    return hoursDistribution.segments.map((segment) => {
                      const length = (segment.percentage / 100) * circumference
                      const circle = (
                        <circle
                          key={segment.id}
                          cx="60"
                          cy="60"
                          r="48"
                          fill="none"
                          stroke={segment.color}
                          strokeWidth="14"
                          strokeDasharray={`${length} ${circumference - length}`}
                          strokeDashoffset={-offset}
                        />
                      )
                      offset += length
                      return circle
                    })
                  })()}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] text-slate-500 uppercase tracking-wide">Total</span>
                  <span className="font-mono text-lg font-bold tabular-nums text-slate-100">
                    {formatDurationHM(hoursDistribution.totalSeconds)}
                  </span>
                  <span className="text-[10px] text-slate-500">HH:MM</span>
                </div>
              </div>

              <div className="w-full min-w-0 space-y-2">
                {hoursDistribution.segments.map((segment) => (
                  <div key={segment.id} className="flex items-center gap-2.5 text-sm">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: segment.color }} />
                    <span className="min-w-0 flex-1 truncate text-slate-300">{segment.name}</span>
                    <span className="font-mono tabular-nums text-slate-200">{formatDurationHM(segment.seconds)}</span>
                    <span className="w-12 text-right text-xs tabular-nums text-slate-500">{segment.percentage.toFixed(1)}%</span>
                  </div>
                ))}
              </div>
            </div>

            {dailyHours.length > 0 && (
              <div className="border-t border-slate-800 pt-4">
                <p className="text-xs text-slate-400 mb-3">Horas por dia</p>
                <div className="overflow-x-auto">
                  <div className={`h-28 flex items-end gap-1.5 ${hoursPeriod === '30' ? 'min-w-[640px]' : 'min-w-full'}`}>
                    {(() => {
                      const maxSeconds = Math.max(...dailyHours.map((day) => day.seconds), 1)
                      return dailyHours.map((day) => (
                        <div key={day.key} className="flex-1 h-full min-w-0 flex flex-col items-center justify-end gap-1">
                          <div
                            className={`w-full max-w-5 rounded-t-sm ${day.seconds > 0 ? 'bg-blue-500' : 'bg-slate-800'}`}
                            style={{ height: `${day.seconds > 0 ? Math.max(4, (day.seconds / maxSeconds) * 76) : 3}px` }}
                            title={`${day.label}: ${formatDurationHM(day.seconds)}`}
                          />
                          <span className="text-[9px] text-slate-500 whitespace-nowrap">{day.label}</span>
                        </div>
                      ))
                    })()}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Estado de carregamento ou vazio */}
      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 flex flex-col items-center justify-center gap-3 text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
          <span className="text-sm">Sincronizando sua agenda com o Supabase...</span>
        </div>
      ) : !hasData && errors.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 border-dashed rounded-2xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/15 text-blue-400 mx-auto flex items-center justify-center">
            <BookOpen className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-semibold text-slate-100">Seu edital ainda está vazio</h3>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Cadastre suas matérias e tópicos (ou importe via CSV) para montar automaticamente sua
              fila diária de estudos e revisões.
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateToSubjects}
            className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white transition inline-flex items-center gap-2 cursor-pointer"
          >
            Ir para Matérias &amp; Tópicos
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          {/* Coluna principal: Fila "O que estudar hoje" */}
          <div className="xl:col-span-2 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-100 tracking-tight">
                O que estudar hoje
              </h3>
              <span className="text-xs text-slate-500">
                Clique em &ldquo;Estudar agora&rdquo; para abrir o cronômetro pronto
              </span>
            </div>

            {/* 1. Revisões Atrasadas */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-red-500/5">
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-red-400" />
                  <h4 className="font-semibold text-sm text-slate-100">Revisões Atrasadas</h4>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                    queues.overdue.length > 0
                      ? 'bg-red-500/15 border-red-500/30 text-red-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {queues.overdue.length}
                </span>
              </div>

              {queues.overdue.length === 0 ? (
                <div className="px-5 py-6 flex items-center gap-2.5 text-xs text-slate-400">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  Nenhuma revisão atrasada. Excelente trabalho!
                </div>
              ) : (
                <div className="divide-y divide-slate-800/70">
                  {queues.overdue.map((item) => (
                    <QueueRow
                      key={item.topic.id}
                      item={item}
                      variant="overdue"
                      onStudyNow={() =>
                        onStartStudy({
                          subjectId: item.topic.subject_id,
                          topicId: item.topic.id,
                          sessionType: 'review',
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </section>

            {/* 2. Revisões de Hoje */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-amber-500/5">
                <div className="flex items-center gap-2.5">
                  <CalendarCheck2 className="w-4 h-4 text-amber-400" />
                  <h4 className="font-semibold text-sm text-slate-100">Revisões de Hoje</h4>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                    queues.dueToday.length > 0
                      ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  {queues.dueToday.length}
                </span>
              </div>

              {queues.dueToday.length === 0 ? (
                <div className="px-5 py-6 flex items-center gap-2.5 text-xs text-slate-400">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  Nenhuma revisão agendada para hoje ({todayFormatted}).
                </div>
              ) : (
                <div className="divide-y divide-slate-800/70">
                  {queues.dueToday.map((item) => (
                    <QueueRow
                      key={item.topic.id}
                      item={item}
                      variant="today"
                      onStudyNow={() =>
                        onStartStudy({
                          subjectId: item.topic.subject_id,
                          topicId: item.topic.id,
                          sessionType: 'review',
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </section>

            {/* 3. Sugestões para Avançar */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-blue-500/5">
                <div className="flex items-center gap-2.5">
                  <Compass className="w-4 h-4 text-blue-400" />
                  <div>
                    <h4 className="font-semibold text-sm text-slate-100">
                      Sugestões para Avançar
                    </h4>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full text-xs font-medium border bg-blue-500/15 border-blue-500/30 text-blue-300">
                  {queues.suggestions.length}
                </span>
              </div>

              {queues.suggestions.length === 0 ? (
                <div className="px-5 py-6 text-xs text-slate-400">
                  Todos os tópicos estão em revisão ou dominados! Bom momento para focar nas
                  revisões ou adicionar novos tópicos.
                </div>
              ) : (
                <>
                  <div className="divide-y divide-slate-800/70">
                    {visibleSuggestions.map((item) => (
                      <QueueRow
                        key={item.topic.id}
                        item={item}
                        variant="suggestion"
                        onStudyNow={() =>
                          onStartStudy({
                            subjectId: item.topic.subject_id,
                            topicId: item.topic.id,
                            sessionType: 'questions',
                          })
                        }
                      />
                    ))}
                  </div>

                  {queues.suggestions.length > SUGGESTIONS_INITIAL_LIMIT && (
                    <button
                      type="button"
                      onClick={() => setShowAllSuggestions((v) => !v)}
                      className="w-full py-2.5 px-4 border-t border-slate-800 text-xs font-medium text-blue-400 hover:text-blue-300 hover:bg-slate-950/60 transition flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {showAllSuggestions ? (
                        <>
                          Mostrar menos
                          <ChevronUp className="w-3.5 h-3.5" />
                        </>
                      ) : (
                        <>
                          Ver todas as {queues.suggestions.length} sugestões
                          <ChevronDown className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
            </section>
          </div>

          {/* Coluna lateral: Progresso por Matéria */}
          <aside className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-100 tracking-tight">
                Progresso por Matéria
              </h3>
              <button
                type="button"
                onClick={onNavigateToSubjects}
                className="text-xs text-blue-400 hover:text-blue-300 transition cursor-pointer"
              >
                Gerenciar
              </button>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
              {subjectProgress.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-400">
                  Nenhuma matéria cadastrada ainda.
                </div>
              ) : (
                <div className="divide-y divide-slate-800/70">
                  {subjectProgress.map((row) => (
                    <div key={row.subject.id} className="p-4 space-y-2.5 hover:bg-slate-950/40 transition">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: row.subject.color || '#3b82f6' }}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-100 truncate">
                              {row.subject.name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {row.subject.exam_name ? `${row.subject.exam_name} · ` : ''}Peso{' '}
                              {row.subject.weight} · Meta {row.subject.target_daily_questions}/dia
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-xs font-bold tabular-nums shrink-0 ${getAccuracyClass(
                            row.avgAccuracy,
                          )}`}
                        >
                          {row.avgAccuracy === null ? '—' : `${row.avgAccuracy}%`}
                        </span>
                      </div>

                      {/* Barra empilhada: Dominados + Em revisão */}
                      <div className="space-y-1">
                        <div className="h-2 rounded-full bg-slate-800 overflow-hidden flex">
                          {row.masteredPct > 0 && (
                            <div
                              className="h-full bg-emerald-500 transition-all"
                              style={{ width: `${row.masteredPct}%` }}
                              title={`${row.masteredCount} dominado(s)`}
                            />
                          )}
                          {row.reviewPct > 0 && (
                            <div
                              className="h-full bg-amber-500 transition-all"
                              style={{ width: `${row.reviewPct}%` }}
                              title={`${row.reviewCount} em revisão`}
                            />
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>
                            {row.consolidatedCount}/{row.totalTopics} tópicos (
                            <span className="text-emerald-400">{row.masteredCount} dom.</span>
                            {row.reviewCount > 0 && (
                              <>
                                {' · '}
                                <span className="text-amber-400">{row.reviewCount} rev.</span>
                              </>
                            )}
                            )
                          </span>
                          <span className="tabular-nums text-slate-400">
                            {row.totalQuestions} q ({row.consolidatedPct}%)
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {subjectProgress.length > 0 && (
                <div className="px-4 py-2.5 bg-slate-950/60 border-t border-slate-800 flex items-center gap-4 text-[10px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Dominado
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    Em revisão
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-slate-700" />
                    Demais
                  </span>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}

interface QueueRowProps {
  item: QueueItem
  variant: 'overdue' | 'today' | 'suggestion'
  onStudyNow: () => void
}

function QueueRow({ item, variant, onStudyNow }: QueueRowProps) {
  const { topic, subject, accuracy, dateOnly, daysOverdue, reasonLabel } = item
  const statusMeta = TOPIC_STATUS_MAP[topic.status] ?? TOPIC_STATUS_MAP.not_started

  const buttonClass =
    variant === 'overdue'
      ? 'bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-200'
      : variant === 'today'
        ? 'bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200'
        : 'bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 text-blue-200'

  return (
    <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-950/50 transition">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: subject?.color || '#64748b' }}
          />
          <span className="text-xs font-medium text-slate-400 truncate max-w-[200px]">
            {subject?.name ?? 'Sem matéria'}
          </span>
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border ${statusMeta.badgeClass}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
            {statusMeta.label}
          </span>
          {variant === 'overdue' && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-red-500/15 text-red-300 border border-red-500/30">
              {daysOverdue} {daysOverdue === 1 ? 'dia atrasada' : 'dias atrasada'}
            </span>
          )}
          {variant === 'suggestion' && reasonLabel && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-800 text-slate-300 border border-slate-700">
              {reasonLabel}
            </span>
          )}
        </div>

        <div className="font-medium text-sm text-slate-100 truncate">{topic.name}</div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
          <span>
            Questões: <strong className="text-slate-300">{topic.total_questions}</strong>
          </span>
          <span>
            Acerto:{' '}
            <strong className={getAccuracyClass(accuracy)}>
              {accuracy === null ? '—' : `${accuracy}%`}
            </strong>
          </span>
          {subject && (
            <span>
              Peso: <strong className="text-slate-300">{subject.weight}</strong>
            </span>
          )}
          {dateOnly && (
            <span>
              Revisão: <strong className="text-slate-300">{formatDateBR(dateOnly)}</strong>
            </span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={onStudyNow}
        className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer ${buttonClass}`}
      >
        <Play className="w-3.5 h-3.5 fill-current" />
        Estudar agora
      </button>
    </div>
  )
}
