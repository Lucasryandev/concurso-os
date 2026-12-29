import { useCallback, useEffect, useMemo, useState } from 'react'
import { format, parseISO } from 'date-fns'
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  History,
  Layers,
  Loader2,
  Pause,
  Play,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Square,
  Target,
  X,
} from 'lucide-react'
import { calculateNextReview } from '../lib/reviewEngine'
import { supabase } from '../lib/supabase'
import { formatDurationHMS, type TimerState } from '../lib/timerStorage'
import {
  SESSION_TYPE_MAP,
  SESSION_TYPE_OPTIONS,
  TOPIC_STATUS_MAP,
  type SessionType,
  type StudySession,
  type StudySessionInsert,
  type Subject,
  type Topic,
  type TopicStatus,
} from '../types/database'

interface TimerViewProps {
  userId: string
  timerState: TimerState
  elapsedSeconds: number
  onUpdateTimer: (patch: Partial<TimerState>) => void
  onStart: () => void
  onPause: () => void
  onReset: () => void
  onSessionSaved?: () => void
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

function formatDateBR(dateStr: string | null | undefined): string {
  if (!dateStr) return '—'
  try {
    const parsed = parseISO(dateStr)
    if (Number.isNaN(parsed.getTime())) return dateStr
    return format(parsed, 'dd/MM/yyyy')
  } catch {
    return dateStr
  }
}

function formatDateTimeBR(dateStr: string | undefined): string {
  if (!dateStr) return '—'
  try {
    const parsed = parseISO(dateStr)
    if (Number.isNaN(parsed.getTime())) return dateStr
    return format(parsed, 'dd/MM/yyyy HH:mm')
  } catch {
    return dateStr
  }
}

function SessionTypeIcon({ type, className = 'w-4 h-4' }: { type: SessionType; className?: string }) {
  if (type === 'review') return <RotateCcw className={className} />
  if (type === 'theory') return <BookOpen className={className} />
  if (type === 'video') return <PlayCircle className={className} />
  return <Target className={className} />
}

interface SessionFeedback {
  subjectName: string
  topicName: string | null
  durationSeconds: number
  sessionQuestions: number
  sessionCorrect: number
  sessionAccuracy: number | null
  updatedTopic?: {
    totalQuestions: number
    totalCorrect: number
    newAccuracy: number
    newStatus: TopicStatus
    nextReviewDate: string
    newIntervalDays: number
  }
}

export function TimerView({
  userId,
  timerState,
  elapsedSeconds,
  onUpdateTimer,
  onStart,
  onPause,
  onReset,
  onSessionSaved,
}: TimerViewProps) {
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [sessions, setSessions] = useState<StudySession[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)

  const [finishModalOpen, setFinishModalOpen] = useState(false)
  const [capturedDurationSeconds, setCapturedDurationSeconds] = useState(0)
  const [feedback, setFeedback] = useState<SessionFeedback | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  const refreshAll = useCallback(async () => {
    if (!supabase) {
      setLoadError('Cliente do Supabase não configurado.')
      setLoading(false)
      return
    }

    setRefreshing(true)
    setLoadError(null)
    setHistoryError(null)

    const [subjectsRes, topicsRes, sessionsRes] = await Promise.all([
      supabase
        .from('subjects')
        .select('*')
        .eq('user_id', userId)
        .order('name', { ascending: true }),
      supabase
        .from('topics')
        .select('*')
        .eq('user_id', userId)
        .order('name', { ascending: true }),
      supabase
        .from('study_sessions')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(10),
    ])

    if (subjectsRes.error) {
      console.error('[TimerView] Erro ao carregar matérias:', subjectsRes.error)
      setLoadError(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
    } else if (topicsRes.error) {
      console.error('[TimerView] Erro ao carregar tópicos:', topicsRes.error)
      setLoadError(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))
    } else {
      setSubjects((subjectsRes.data ?? []) as Subject[])
      setTopics((topicsRes.data ?? []) as Topic[])
    }

    if (sessionsRes.error) {
      console.error('[TimerView] Erro ao carregar histórico de sessões:', sessionsRes.error)
      setHistoryError(formatSupabaseError('Erro ao carregar histórico', sessionsRes.error))
    } else {
      setSessions((sessionsRes.data ?? []) as StudySession[])
    }

    setLoading(false)
    setRefreshing(false)
  }, [userId])

  useEffect(() => {
    let cancelled = false

    async function fetchInitial() {
      if (!supabase) {
        if (!cancelled) {
          setLoadError('Cliente do Supabase não configurado.')
          setLoading(false)
        }
        return
      }

      const [subjectsRes, topicsRes, sessionsRes] = await Promise.all([
        supabase
          .from('subjects')
          .select('*')
          .eq('user_id', userId)
          .order('name', { ascending: true }),
        supabase
          .from('topics')
          .select('*')
          .eq('user_id', userId)
          .order('name', { ascending: true }),
        supabase
          .from('study_sessions')
          .select('*')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(10),
      ])

      if (cancelled) return

      if (subjectsRes.error) {
        console.error('[TimerView] Erro ao carregar matérias:', subjectsRes.error)
        setLoadError(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
      } else if (topicsRes.error) {
        console.error('[TimerView] Erro ao carregar tópicos:', topicsRes.error)
        setLoadError(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))
      } else {
        setSubjects((subjectsRes.data ?? []) as Subject[])
        setTopics((topicsRes.data ?? []) as Topic[])
      }

      if (sessionsRes.error) {
        console.error('[TimerView] Erro ao carregar histórico de sessões:', sessionsRes.error)
        setHistoryError(formatSupabaseError('Erro ao carregar histórico', sessionsRes.error))
      } else {
        setSessions((sessionsRes.data ?? []) as StudySession[])
      }

      setLoading(false)
    }

    void fetchInitial()
    return () => {
      cancelled = true
    }
  }, [userId])

  const subjectById = useMemo(() => {
    const map = new Map<string, Subject>()
    for (const s of subjects) map.set(s.id, s)
    return map
  }, [subjects])

  const topicById = useMemo(() => {
    const map = new Map<string, Topic>()
    for (const t of topics) map.set(t.id, t)
    return map
  }, [topics])

  const selectedSubject = timerState.subjectId ? subjectById.get(timerState.subjectId) ?? null : null
  const availableTopics = useMemo(() => {
    if (!timerState.subjectId) return []
    return topics.filter((t) => t.subject_id === timerState.subjectId)
  }, [topics, timerState.subjectId])
  const selectedTopic = timerState.topicId ? topicById.get(timerState.topicId) ?? null : null

  function handleSubjectChange(subjectId: string) {
    setConfirmReset(false)
    onUpdateTimer({ subjectId, topicId: '' })
  }

  function handleTopicChange(topicId: string) {
    setConfirmReset(false)
    onUpdateTimer({ topicId })
  }

  function handleSessionTypeChange(sessionType: SessionType) {
    onUpdateTimer({ sessionType })
  }

  function handleOpenFinishModal() {
    setConfirmReset(false)
    const duration = Math.max(elapsedSeconds, 0)
    if (timerState.isRunning) {
      onPause()
    }
    setCapturedDurationSeconds(duration)
    setFinishModalOpen(true)
  }

  function handleResetClick() {
    if (!confirmReset) {
      setConfirmReset(true)
      return
    }
    setConfirmReset(false)
    onReset()
  }

  const accentColor = selectedSubject?.color || '#3b82f6'
  const timerStatusLabel = timerState.isRunning
    ? 'Em andamento'
    : elapsedSeconds > 0
      ? 'Pausado'
      : 'Pronto para iniciar'

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100">
            Cronômetro &amp; Questões
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Registre suas sessões em tempo real e atualize automaticamente a agenda de revisões.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshAll()}
          disabled={loading || refreshing}
          className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-sm text-slate-300 transition inline-flex items-center gap-2 self-start sm:self-auto cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      {/* Feedback pós-sessão */}
      {feedback && (
        <div className="bg-slate-900 border border-emerald-500/35 rounded-2xl p-5 space-y-3 shadow-lg">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400 shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-semibold text-base text-slate-100">
                  Sessão salva com sucesso!
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {feedback.subjectName}
                  {feedback.topicName ? ` · ${feedback.topicName}` : ''} ·{' '}
                  <span className="font-mono text-slate-300">
                    {formatDurationHMS(feedback.durationSeconds)}
                  </span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
              aria-label="Fechar resumo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              <div className="text-[11px] text-slate-500 mb-0.5">Questões da sessão</div>
              <div className="text-sm font-semibold text-slate-100">
                {feedback.sessionQuestions > 0
                  ? `${feedback.sessionCorrect}/${feedback.sessionQuestions}`
                  : 'Sem questões'}
              </div>
            </div>

            <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
              <div className="text-[11px] text-slate-500 mb-0.5">
                {feedback.updatedTopic ? 'Novo % do tópico' : '% da sessão'}
              </div>
              <div
                className={`text-sm font-bold ${getAccuracyClass(
                  feedback.updatedTopic
                    ? feedback.updatedTopic.newAccuracy
                    : feedback.sessionAccuracy,
                )}`}
              >
                {feedback.updatedTopic
                  ? `${feedback.updatedTopic.newAccuracy}%`
                  : feedback.sessionAccuracy === null
                    ? '—'
                    : `${feedback.sessionAccuracy}%`}
              </div>
            </div>

            {feedback.updatedTopic && (
              <>
                <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-500 mb-1">Novo status</div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs border ${
                      TOPIC_STATUS_MAP[feedback.updatedTopic.newStatus].badgeClass
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        TOPIC_STATUS_MAP[feedback.updatedTopic.newStatus].dotClass
                      }`}
                    />
                    {TOPIC_STATUS_MAP[feedback.updatedTopic.newStatus].label}
                  </span>
                </div>

                <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3">
                  <div className="text-[11px] text-slate-500 mb-0.5">Próxima revisão</div>
                  <div className="text-sm font-semibold text-slate-100 inline-flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-blue-400" />
                    {formatDateBR(feedback.updatedTopic.nextReviewDate)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    em {feedback.updatedTopic.newIntervalDays}{' '}
                    {feedback.updatedTopic.newIntervalDays === 1 ? 'dia' : 'dias'}
                  </div>
                </div>
              </>
            )}
          </div>

          {feedback.updatedTopic && feedback.updatedTopic.totalQuestions < 30 && (
            <div className="flex items-start gap-2.5 text-xs px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Este tópico tem{' '}
                <strong>{feedback.updatedTopic.totalQuestions}/30 questões</strong> — ainda não
                atingiu a trava mínima de 30 questões. Faltam{' '}
                <strong>{30 - feedback.updatedTopic.totalQuestions}</strong> questões; próxima
                revisão agendada para reforço em 1 dia.
              </span>
            </div>
          )}

          {feedback.updatedTopic &&
            feedback.updatedTopic.totalQuestions >= 30 &&
            feedback.updatedTopic.newAccuracy < 70 && (
              <div className="flex items-start gap-2.5 text-xs px-3.5 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span>
                  O tópico atingiu 30 questões, mas está com{' '}
                  <strong>{feedback.updatedTopic.newAccuracy}% de acerto</strong> (abaixo da trava
                  de 70%). Reforço rápido agendado para{' '}
                  <strong>{formatDateBR(feedback.updatedTopic.nextReviewDate)}</strong>.
                </span>
              </div>
            )}

          {feedback.updatedTopic &&
            feedback.updatedTopic.totalQuestions >= 30 &&
            feedback.updatedTopic.newAccuracy >= 70 && (
              <div className="flex items-start gap-2.5 text-xs px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-200">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                <span>
                  Excelente! Trava de 30 questões e 70% de acerto superada (
                  <strong>
                    {feedback.updatedTopic.totalCorrect}/{feedback.updatedTopic.totalQuestions}
                  </strong>
                  ). Revisão espaçada atualizada para{' '}
                  <strong>{formatDateBR(feedback.updatedTopic.nextReviewDate)}</strong>.
                </span>
              </div>
            )}
        </div>
      )}

      {/* Erro de carregamento */}
      {loadError && (
        <div className="bg-slate-900 border border-red-500/30 rounded-2xl p-5 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3 text-red-300">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-medium">Erro ao carregar matérias e tópicos</p>
              <p className="text-xs font-mono text-red-200/90">{loadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition shrink-0 cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {/* Painel principal: seletores + cronômetro estilo Aprova */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="h-1 w-full transition-colors" style={{ backgroundColor: accentColor }} />

        <div className="p-6 lg:p-8 space-y-8">
          {/* Seletores */}
          <div className="space-y-5">
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 uppercase tracking-wider mb-1.5">
                  Matéria
                </label>
                <select
                  value={timerState.subjectId}
                  onChange={(e) => handleSubjectChange(e.target.value)}
                  disabled={loading}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer disabled:opacity-50"
                >
                  <option value="">
                    {loading ? 'Carregando matérias...' : 'Selecione uma matéria'}
                  </option>
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.name}
                      {subject.exam_name ? ` (${subject.exam_name})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 uppercase tracking-wider mb-1.5">
                  Tópico (opcional)
                </label>
                <select
                  value={timerState.topicId}
                  onChange={(e) => handleTopicChange(e.target.value)}
                  disabled={loading || !timerState.subjectId}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer disabled:opacity-50"
                >
                  <option value="">
                    {!timerState.subjectId
                      ? 'Selecione uma matéria primeiro'
                      : availableTopics.length === 0
                        ? 'Nenhum tópico nesta matéria'
                        : 'Sem tópico específico'}
                  </option>
                  {availableTopics.map((topic) => (
                    <option key={topic.id} value={topic.id}>
                      {topic.name} ({topic.total_questions} q)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {selectedTopic && (
              <div className="flex flex-wrap items-center gap-3 text-xs px-3.5 py-2 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <span className="inline-flex items-center gap-1.5 text-slate-300 font-medium">
                  <Layers className="w-3.5 h-3.5 text-slate-500" />
                  {selectedTopic.name}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] ${
                    (TOPIC_STATUS_MAP[selectedTopic.status] ?? TOPIC_STATUS_MAP.not_started)
                      .badgeClass
                  }`}
                >
                  {(TOPIC_STATUS_MAP[selectedTopic.status] ?? TOPIC_STATUS_MAP.not_started).label}
                </span>
                <span className="text-slate-400">
                  Acumulado:{' '}
                  <strong className="text-slate-200">
                    {selectedTopic.total_correct}/{selectedTopic.total_questions}
                  </strong>
                  {selectedTopic.total_questions > 0 && (
                    <span
                      className={`ml-1 font-semibold ${getAccuracyClass(
                        getAccuracy(selectedTopic.total_questions, selectedTopic.total_correct),
                      )}`}
                    >
                      ({getAccuracy(selectedTopic.total_questions, selectedTopic.total_correct)}%)
                    </span>
                  )}
                </span>
                {selectedTopic.next_review_date && (
                  <span className="text-slate-400 inline-flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5 text-slate-500" />
                    Próx. revisão:{' '}
                    <strong className="text-slate-200">
                      {formatDateBR(selectedTopic.next_review_date)}
                    </strong>
                  </span>
                )}
              </div>
            )}

            {/* Tipo de sessão */}
            <div>
              <label className="block text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
                Tipo de sessão
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {SESSION_TYPE_OPTIONS.map((opt) => {
                  const isSelected = timerState.sessionType === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleSessionTypeChange(opt.value)}
                      className={`px-3.5 py-2.5 rounded-xl border text-sm font-medium transition flex items-center justify-center gap-2 cursor-pointer ${
                        isSelected
                          ? 'bg-blue-600/15 border-blue-500/50 text-blue-300 shadow-inner'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      <SessionTypeIcon type={opt.value} className="w-4 h-4" />
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Display do cronômetro */}
          <div className="flex flex-col items-center justify-center py-6 px-4 rounded-2xl bg-slate-950/75 border border-slate-800/80 space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs border bg-slate-900 border-slate-800">
              <span
                className={`w-2 h-2 rounded-full ${
                  timerState.isRunning
                    ? 'bg-emerald-400 animate-pulse'
                    : elapsedSeconds > 0
                      ? 'bg-amber-400'
                      : 'bg-slate-500'
                }`}
              />
              <span className="text-slate-300 font-medium">{timerStatusLabel}</span>
              {selectedSubject && (
                <>
                  <span className="text-slate-700">•</span>
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: accentColor }}
                  />
                  <span className="text-slate-400">{selectedSubject.name}</span>
                </>
              )}
            </div>

            <div
              className={`font-mono font-bold tracking-wider tabular-nums text-5xl sm:text-7xl select-none transition-colors ${
                timerState.isRunning
                  ? 'text-slate-50'
                  : elapsedSeconds > 0
                    ? 'text-amber-300'
                    : 'text-slate-400'
              }`}
              aria-live="polite"
            >
              {formatDurationHMS(elapsedSeconds)}
            </div>

            {/* Botões de controle */}
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              {!timerState.isRunning ? (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmReset(false)
                    onStart()
                  }}
                  className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm transition flex items-center gap-2 shadow-lg shadow-blue-900/30 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  {elapsedSeconds > 0 ? 'Retomar' : 'Iniciar'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmReset(false)
                    onPause()
                  }}
                  className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition flex items-center gap-2 shadow-lg shadow-amber-900/25 cursor-pointer"
                >
                  <Pause className="w-4 h-4 fill-current" />
                  Pausar
                </button>
              )}

              <button
                type="button"
                onClick={handleOpenFinishModal}
                disabled={elapsedSeconds === 0 && !timerState.isRunning}
                className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-semibold text-sm transition flex items-center gap-2 cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                Finalizar Sessão
              </button>

              {elapsedSeconds > 0 && (
                <button
                  type="button"
                  onClick={handleResetClick}
                  onBlur={() => setConfirmReset(false)}
                  className={`px-4 py-3 rounded-xl border text-sm font-medium transition flex items-center gap-2 cursor-pointer ${
                    confirmReset
                      ? 'bg-red-500/15 border-red-500/40 text-red-300'
                      : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <RotateCcw className="w-4 h-4" />
                  {confirmReset ? 'Confirmar descarte' : 'Zerar'}
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              O tempo continua salvo automaticamente mesmo se você trocar de aba ou recarregar a página.
            </p>
          </div>
        </div>
      </div>

      {/* Histórico das últimas 10 sessões */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <History className="w-4 h-4 text-blue-400" />
            <h3 className="font-semibold text-base text-slate-100">
              Últimas 10 sessões registradas
            </h3>
          </div>
          <span className="text-xs text-slate-500">
            {sessions.length} {sessions.length === 1 ? 'registro' : 'registros'}
          </span>
        </div>

        {loading ? (
          <div className="p-10 flex flex-col items-center justify-center gap-2 text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
            <span className="text-xs">Carregando histórico...</span>
          </div>
        ) : historyError ? (
          <div className="p-6 flex items-start gap-3 text-red-300">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-medium">Não foi possível carregar o histórico</p>
              <p className="text-xs font-mono text-red-200/90">{historyError}</p>
            </div>
          </div>
        ) : sessions.length === 0 ? (
          <div className="p-10 text-center space-y-1">
            <p className="text-sm text-slate-300 font-medium">Nenhuma sessão registrada ainda.</p>
            <p className="text-xs text-slate-500">
              Inicie o cronômetro acima e finalize sua primeira sessão para acompanhar sua evolução.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="text-left font-medium px-6 py-3">Matéria / Tópico</th>
                  <th className="text-left font-medium px-4 py-3">Tipo</th>
                  <th className="text-right font-medium px-4 py-3">Duração</th>
                  <th className="text-right font-medium px-4 py-3">Questões</th>
                  <th className="text-right font-medium px-4 py-3">% Acerto</th>
                  <th className="text-right font-medium px-6 py-3">Data</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {sessions.map((session) => {
                  const subject = session.subject_id ? subjectById.get(session.subject_id) : null
                  const topic = session.topic_id ? topicById.get(session.topic_id) : null
                  const typeMeta =
                    SESSION_TYPE_MAP[session.session_type] ?? SESSION_TYPE_MAP.questions
                  const accuracy = getAccuracy(session.questions_done, session.questions_correct)

                  return (
                    <tr key={session.id} className="hover:bg-slate-950/50 transition">
                      <td className="px-6 py-3.5">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: subject?.color || '#64748b' }}
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-200 truncate">
                              {subject?.name ?? 'Matéria não vinculada'}
                            </div>
                            <div className="text-xs text-slate-500 truncate">
                              {topic?.name ?? 'Sem tópico específico'}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs border ${typeMeta.badgeClass}`}
                        >
                          <SessionTypeIcon type={session.session_type} className="w-3 h-3" />
                          {typeMeta.label}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap font-mono text-slate-200">
                        {formatDurationHMS(session.duration_seconds)}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap text-slate-300">
                        {session.questions_done > 0 ? (
                          <>
                            <span className="font-medium text-slate-100">
                              {session.questions_correct}/{session.questions_done}
                            </span>
                          </>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <span className={`font-semibold ${getAccuracyClass(accuracy)}`}>
                          {accuracy === null ? '—' : `${accuracy}%`}
                        </span>
                      </td>
                      <td className="px-6 py-3.5 text-right whitespace-nowrap text-xs text-slate-400">
                        {formatDateTimeBR(session.started_at ?? session.created_at)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal Finalizar Sessão */}
      {finishModalOpen && (
        <FinishSessionModal
          userId={userId}
          subject={selectedSubject}
          topic={selectedTopic}
          sessionType={timerState.sessionType}
          durationSeconds={capturedDurationSeconds}
          onClose={() => setFinishModalOpen(false)}
          onSaved={async (summary) => {
            setFinishModalOpen(false)
            setFeedback(summary)
            onReset()
            onSessionSaved?.()
            await refreshAll()
          }}
        />
      )}
    </div>
  )
}

interface FinishSessionModalProps {
  userId: string
  subject: Subject | null
  topic: Topic | null
  sessionType: SessionType
  durationSeconds: number
  onClose: () => void
  onSaved: (summary: SessionFeedback) => Promise<void>
}

function FinishSessionModal({
  userId,
  subject,
  topic,
  sessionType,
  durationSeconds,
  onClose,
  onSaved,
}: FinishSessionModalProps) {
  const [questionsDone, setQuestionsDone] = useState(
    sessionType === 'questions' || sessionType === 'review' ? '' : '0',
  )
  const [correctAnswers, setCorrectAnswers] = useState(
    sessionType === 'questions' || sessionType === 'review' ? '' : '0',
  )
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [saving, onClose])

  const parsedQuestions = questionsDone.trim() === '' ? 0 : Number(questionsDone)
  const parsedCorrect = correctAnswers.trim() === '' ? 0 : Number(correctAnswers)
  const validPreview =
    Number.isInteger(parsedQuestions) &&
    Number.isInteger(parsedCorrect) &&
    parsedQuestions > 0 &&
    parsedCorrect >= 0 &&
    parsedCorrect <= parsedQuestions
  const sessionPreviewAccuracy = validPreview
    ? Number(((parsedCorrect / parsedQuestions) * 100).toFixed(1))
    : null

  const projectedTopicTotal = topic && validPreview ? topic.total_questions + parsedQuestions : null
  const projectedTopicCorrect = topic && validPreview ? topic.total_correct + parsedCorrect : null
  const projectedTopicAccuracy =
    projectedTopicTotal && projectedTopicCorrect !== null
      ? Number(((projectedTopicCorrect / projectedTopicTotal) * 100).toFixed(1))
      : null

  const typeMeta = SESSION_TYPE_MAP[sessionType]

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!supabase) {
      setError('Cliente do Supabase não inicializado.')
      return
    }

    const questionsInt = questionsDone.trim() === '' ? 0 : Number(questionsDone)
    const correctInt = correctAnswers.trim() === '' ? 0 : Number(correctAnswers)

    if (!Number.isInteger(questionsInt) || questionsInt < 0) {
      setError('Informe um número inteiro válido (maior ou igual a 0) para questões feitas.')
      return
    }
    if (!Number.isInteger(correctInt) || correctInt < 0) {
      setError('Informe um número inteiro válido (maior ou igual a 0) para acertos.')
      return
    }
    if (correctInt > questionsInt) {
      setError('O número de acertos não pode ser maior que o número de questões feitas.')
      return
    }

    setSaving(true)
    setError(null)

    try {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser()

      if (authError || !user) {
        console.error('[TimerView] Sessão inválida ao salvar sessão:', { authError, userId })
        throw new Error(
          authError
            ? formatSupabaseError('Sessão inválida ou expirada', authError)
            : 'Usuário não autenticado. Faça login novamente.',
        )
      }

      const activeUserId = user.id
      const safeDuration = Math.max(0, Math.round(durationSeconds))

      const sessionPayload: StudySessionInsert = {
        user_id: activeUserId,
        subject_id: subject?.id ?? null,
        topic_id: topic?.id ?? null,
        session_type: sessionType,
        duration_seconds: safeDuration,
        questions_done: questionsInt,
        questions_correct: correctInt,
        notes: notes.trim() || null,
        started_at: new Date(Date.now() - safeDuration * 1000).toISOString(),
      }

      const { data: insertedSession, error: insertError } = await supabase
        .from('study_sessions')
        .insert(sessionPayload)
        .select('id')
        .single()

      if (insertError || !insertedSession) {
        console.error('[TimerView] Erro ao inserir study_sessions:', {
          error: insertError,
          payload: sessionPayload,
        })
        throw new Error(
          insertError
            ? formatSupabaseError('Erro ao salvar sessão de estudo', insertError)
            : 'A sessão não foi retornada pelo Supabase. Verifique as políticas RLS de "study_sessions".',
        )
      }

      let updatedTopicSummary: SessionFeedback['updatedTopic']

      if (topic && questionsInt > 0) {
        const { data: freshTopic, error: fetchTopicError } = await supabase
          .from('topics')
          .select('*')
          .eq('id', topic.id)
          .eq('user_id', activeUserId)
          .single()

        if (fetchTopicError || !freshTopic) {
          console.error('[TimerView] Erro ao buscar tópico para atualizar revisão:', {
            error: fetchTopicError,
            topicId: topic.id,
          })
          throw new Error(
            fetchTopicError
              ? formatSupabaseError('Sessão salva, mas falhou ao buscar o tópico', fetchTopicError)
              : 'Sessão salva, mas o tópico não foi encontrado para atualização.',
          )
        }

        const currentTopic = freshTopic as Topic
        const newTotalQuestions = (currentTopic.total_questions ?? 0) + questionsInt
        const newTotalCorrect = (currentTopic.total_correct ?? 0) + correctInt
        const newLastAccuracy = Number(((newTotalCorrect / newTotalQuestions) * 100).toFixed(2))

        const reviewResult = calculateNextReview({
          totalQuestions: newTotalQuestions,
          totalCorrect: newTotalCorrect,
          currentIntervalDays: currentTopic.review_interval_days ?? 1,
          currentEaseFactor: currentTopic.ease_factor ?? 2.5,
        })

        const topicUpdatePayload = {
          total_questions: newTotalQuestions,
          total_correct: newTotalCorrect,
          last_accuracy: newLastAccuracy,
          status: reviewResult.newStatus,
          review_interval_days: reviewResult.newIntervalDays,
          ease_factor: reviewResult.newEaseFactor,
          next_review_date: reviewResult.nextReviewDate,
          last_studied_at: new Date().toISOString(),
        }

        const { data: updatedRows, error: updateTopicError } = await supabase
          .from('topics')
          .update(topicUpdatePayload)
          .eq('id', topic.id)
          .eq('user_id', activeUserId)
          .select('id')

        if (updateTopicError) {
          console.error('[TimerView] Erro ao atualizar tópico após sessão:', {
            error: updateTopicError,
            payload: topicUpdatePayload,
          })
          throw new Error(
            formatSupabaseError('Sessão salva, mas falhou ao atualizar o tópico', updateTopicError),
          )
        }

        if (!updatedRows || updatedRows.length === 0) {
          console.error('[TimerView] Update do tópico não retornou linhas (verifique RLS):', {
            topicId: topic.id,
            activeUserId,
            payload: topicUpdatePayload,
          })
          throw new Error(
            'Sessão salva, mas o tópico não foi atualizado pelo Supabase. Verifique as políticas RLS de UPDATE na tabela "topics".',
          )
        }

        updatedTopicSummary = {
          totalQuestions: newTotalQuestions,
          totalCorrect: newTotalCorrect,
          newAccuracy: newLastAccuracy,
          newStatus: reviewResult.newStatus,
          nextReviewDate: reviewResult.nextReviewDate,
          newIntervalDays: reviewResult.newIntervalDays,
        }
      }

      await onSaved({
        subjectName: subject?.name ?? 'Estudo livre',
        topicName: topic?.name ?? null,
        durationSeconds: safeDuration,
        sessionQuestions: questionsInt,
        sessionCorrect: correctInt,
        sessionAccuracy:
          questionsInt > 0 ? Number(((correctInt / questionsInt) * 100).toFixed(1)) : null,
        updatedTopic: updatedTopicSummary,
      })
    } catch (err) {
      console.error('[TimerView] Falha ao finalizar sessão:', err)
      setError(err instanceof Error ? err.message : `Erro inesperado: ${String(err)}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!saving) onClose()
      }}
    >
      <div
        className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-base text-slate-100">Finalizar Sessão</h3>
            <p className="text-xs text-slate-400">
              {subject?.name ?? 'Sem matéria selecionada'}
              {topic ? ` · ${topic.name}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            aria-label="Fechar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col min-h-0">
          <div className="p-6 overflow-y-auto space-y-5">
            {/* Resumo do tempo e tipo */}
            <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-950 border border-slate-800">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Duração registrada
                </div>
                <div className="font-mono text-2xl font-bold text-slate-100 tabular-nums">
                  {formatDurationHMS(durationSeconds)}
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs border ${typeMeta.badgeClass}`}
              >
                <SessionTypeIcon type={sessionType} className="w-3.5 h-3.5" />
                {typeMeta.label}
              </span>
            </div>

            {/* Questões e Acertos */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm text-slate-300 mb-1.5">Questões feitas</label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  autoFocus
                  value={questionsDone}
                  onChange={(e) => {
                    setQuestionsDone(e.target.value)
                    setError(null)
                  }}
                  placeholder="0"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-sm text-slate-300 mb-1.5">
                  Acertos{' '}
                  {sessionPreviewAccuracy !== null && (
                    <span
                      className={`text-xs font-semibold ${getAccuracyClass(
                        sessionPreviewAccuracy,
                      )}`}
                    >
                      ({sessionPreviewAccuracy}%)
                    </span>
                  )}
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={correctAnswers}
                  onChange={(e) => {
                    setCorrectAnswers(e.target.value)
                    setError(null)
                  }}
                  placeholder="0"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Prévia do impacto no tópico */}
            {topic && validPreview && projectedTopicTotal !== null && (
              <div className="px-3.5 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25 text-xs text-blue-200 space-y-1">
                <p>
                  Ao salvar, <strong>{topic.name}</strong> passará para{' '}
                  <strong>
                    {projectedTopicCorrect}/{projectedTopicTotal} questões
                  </strong>{' '}
                  (
                  <strong className={getAccuracyClass(projectedTopicAccuracy)}>
                    {projectedTopicAccuracy}%
                  </strong>
                  ) e terá a próxima revisão recalculada automaticamente.
                </p>
                {projectedTopicTotal < 30 && (
                  <p className="text-amber-300">
                    Ainda faltam {30 - projectedTopicTotal} questões para a trava mínima de 30.
                  </p>
                )}
              </div>
            )}

            {/* Anotação rápida */}
            <div>
              <label className="block text-sm text-slate-300 mb-1.5">
                Anotação rápida <span className="text-xs text-slate-500">(opcional)</span>
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex: Errei 2 questões sobre exceções de crase antes de nomes próprios..."
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 resize-y"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mx-6 mb-3 flex items-start gap-2.5 text-xs p-3.5 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 max-h-36 overflow-y-auto"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <div className="space-y-0.5 break-words min-w-0">
                <p className="font-semibold text-red-300">Erro ao salvar no Supabase</p>
                <p className="font-mono text-[11px] leading-relaxed text-red-200/95">{error}</p>
              </div>
            </div>
          )}

          <div className="px-6 py-4 border-t border-slate-800 flex items-center justify-end gap-2.5 bg-slate-900">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            >
              Voltar ao cronômetro
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              Salvar Sessão
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
