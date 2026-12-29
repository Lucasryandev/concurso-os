import { useCallback, useEffect, useMemo, useState } from 'react'
import { format, isBefore, isToday, parseISO, startOfToday } from 'date-fns'
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns3,
  FileSpreadsheet,
  FolderPlus,
  GripVertical,
  List,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Trash2,
  X,
} from 'lucide-react'
import { calculateNextReview } from '../lib/reviewEngine'
import { supabase } from '../lib/supabase'
import {
  SUBJECT_COLORS,
  TOPIC_STATUS_MAP,
  TOPIC_STATUS_OPTIONS,
  type SessionType,
  type Subject,
  type SubjectInsert,
  type SubjectUpdate,
  type Topic,
  type TopicInsert,
  type TopicStatus,
  type TopicUpdate,
} from '../types/database'
import { ImportModal } from './ImportModal'

interface SubjectsManagerProps {
  userId: string
  refreshKey?: number
  onStartStudy?: (selection: {
    subjectId: string
    topicId: string
    sessionType: SessionType
  }) => void
  onViewModeChange?: (mode: 'list' | 'kanban') => void
}

const SUBJECTS_COLUMNS = 'id, user_id, name, exam_name, color, weight, target_daily_questions'
const TOPICS_COLUMNS =
  'id, user_id, subject_id, name, status, total_questions, total_correct, last_accuracy, review_interval_days, ease_factor, next_review_date, last_studied_at'

const KANBAN_COLUMNS: {
  value: TopicStatus
  title: string
  headerBg: string
  dotClass: string
  dropRing: string
  badgeClass: string
}[] = [
  {
    value: 'not_started',
    title: 'Não iniciado',
    headerBg: 'bg-slate-800/40',
    dotClass: 'bg-slate-400',
    dropRing: 'ring-2 ring-slate-400/60 border-slate-500 bg-slate-800/30',
    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
  },
  {
    value: 'studying',
    title: 'Estudando',
    headerBg: 'bg-blue-500/10',
    dotClass: 'bg-blue-400',
    dropRing: 'ring-2 ring-blue-500/60 border-blue-500/70 bg-blue-500/10',
    badgeClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30',
  },
  {
    value: 'review',
    title: 'Revisão',
    headerBg: 'bg-amber-500/10',
    dotClass: 'bg-amber-400',
    dropRing: 'ring-2 ring-amber-500/60 border-amber-500/70 bg-amber-500/10',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    value: 'mastered',
    title: 'Dominado',
    headerBg: 'bg-emerald-500/10',
    dotClass: 'bg-emerald-400',
    dropRing: 'ring-2 ring-emerald-500/60 border-emerald-500/70 bg-emerald-500/10',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
]

function formatSupabaseError(
  context: string,
  err: { message?: string; code?: string; details?: string | null; hint?: string | null },
): string {
  const parts = [err.message || 'Erro desconhecido no Supabase.']
  if (err.code) parts.push(`Código: ${err.code}`)
  if (err.details) parts.push(`Detalhes: ${err.details}`)
  if (err.hint) parts.push(`Dica: ${err.hint}`)
  return `${context}: ${parts.join(' | ')}`
}

interface ToastMessage {
  type: 'success' | 'error'
  text: string
}

type DeleteTarget =
  | { kind: 'subject'; subject: Subject; topicCount: number }
  | { kind: 'topic'; topic: Topic; subjectName: string }

function getAccuracy(totalQuestions: number, totalCorrect: number): number | null {
  if (totalQuestions <= 0) return null
  return Math.round((totalCorrect / totalQuestions) * 100)
}

function getAccuracyClass(accuracy: number | null): string {
  if (accuracy === null) return 'text-slate-500'
  if (accuracy >= 85) return 'text-emerald-400'
  if (accuracy >= 70) return 'text-amber-400'
  return 'text-red-400'
}

function formatReviewDate(dateStr: string | null): {
  label: string
  className: string
} {
  if (!dateStr) {
    return { label: 'Não agendada', className: 'text-slate-500' }
  }

  try {
    const parsed = parseISO(dateStr)
    if (Number.isNaN(parsed.getTime())) {
      return { label: dateStr, className: 'text-slate-400' }
    }
    const formatted = format(parsed, 'dd/MM/yyyy')
    if (isToday(parsed)) {
      return { label: `Hoje (${formatted})`, className: 'text-amber-300 font-medium' }
    }
    if (isBefore(parsed, startOfToday())) {
      return { label: `Atrasada (${formatted})`, className: 'text-red-400 font-medium' }
    }
    return { label: formatted, className: 'text-slate-300' }
  } catch {
    return { label: dateStr, className: 'text-slate-400' }
  }
}

export function SubjectsManager({
  userId,
  refreshKey = 0,
  onStartStudy,
  onViewModeChange,
}: SubjectsManagerProps) {
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<ToastMessage | null>(null)

  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list')
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | TopicStatus>('all')
  const [kanbanSubjectFilter, setKanbanSubjectFilter] = useState<string>('all')

  // Estado de drag and drop do Kanban
  const [draggingTopicId, setDraggingTopicId] = useState<string | null>(null)
  const [dragOverStatus, setDragOverStatus] = useState<TopicStatus | null>(null)
  const [updatingTopicId, setUpdatingTopicId] = useState<string | null>(null)
  const [kanbanError, setKanbanError] = useState<string | null>(null)

  function handleChangeViewMode(mode: 'list' | 'kanban') {
    setViewMode(mode)
    setKanbanError(null)
    onViewModeChange?.(mode)
  }

  // Modais
  const [subjectModalOpen, setSubjectModalOpen] = useState(false)
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null)

  const [topicModalOpen, setTopicModalOpen] = useState(false)
  const [topicSubjectId, setTopicSubjectId] = useState<string | null>(null)
  const [editingTopic, setEditingTopic] = useState<Topic | null>(null)

  const [importModalOpen, setImportModalOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [deleting, setDeleting] = useState(false)

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text })
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4500)
    return () => window.clearTimeout(timer)
  }, [toast])

  const loadData = useCallback(async (isRefresh = false) => {
    if (!supabase) {
      setError('Cliente do Supabase não configurado.')
      setLoading(false)
      return
    }

    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    setError(null)

    const [subjectsRes, topicsRes] = await Promise.all([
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
    ])

    if (subjectsRes.error) {
      setError(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
    } else if (topicsRes.error) {
      setError(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))
    } else {
      setSubjects((subjectsRes.data ?? []) as Subject[])
      setTopics((topicsRes.data ?? []) as Topic[])
    }

    setLoading(false)
    setRefreshing(false)
  }, [userId])

  useEffect(() => {
    let cancelled = false

    async function fetchInitial() {
      if (!supabase) {
        if (!cancelled) {
          setError('Cliente do Supabase não configurado.')
          setLoading(false)
        }
        return
      }

      const [subjectsRes, topicsRes] = await Promise.all([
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
      ])

      if (cancelled) return

      if (subjectsRes.error) {
        setError(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
      } else if (topicsRes.error) {
        setError(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))
      } else {
        setSubjects((subjectsRes.data ?? []) as Subject[])
        setTopics((topicsRes.data ?? []) as Topic[])
      }

      setLoading(false)
    }

    void fetchInitial()
    return () => {
      cancelled = true
    }
  }, [userId, refreshKey])

  const topicsBySubjectId = useMemo(() => {
    const map = new Map<string, Topic[]>()
    for (const topic of topics) {
      const list = map.get(topic.subject_id) ?? []
      list.push(topic)
      map.set(topic.subject_id, list)
    }
    return map
  }, [topics])

  const stats = useMemo(() => {
    const totalSubjects = subjects.length
    const totalTopics = topics.length
    const masteredTopics = topics.filter((t) => t.status === 'mastered').length
    const totalQuestions = topics.reduce((acc, t) => acc + (t.total_questions || 0), 0)
    const totalCorrect = topics.reduce((acc, t) => acc + (t.total_correct || 0), 0)
    const overallAccuracy = getAccuracy(totalQuestions, totalCorrect)

    return {
      totalSubjects,
      totalTopics,
      masteredTopics,
      totalQuestions,
      totalCorrect,
      overallAccuracy,
    }
  }, [subjects, topics])

  const normalizedSearch = searchQuery.trim().toLocaleLowerCase('pt-BR')

  const filteredSubjects = useMemo(() => {
    return subjects
      .map((subject) => {
        const subjectTopics = topicsBySubjectId.get(subject.id) ?? []
        const subjectMatchesSearch =
          !normalizedSearch ||
          subject.name.toLocaleLowerCase('pt-BR').includes(normalizedSearch) ||
          (subject.exam_name ?? '').toLocaleLowerCase('pt-BR').includes(normalizedSearch)

        const matchingTopics = subjectTopics.filter((topic) => {
          const matchesStatus = statusFilter === 'all' || topic.status === statusFilter
          const matchesSearch =
            !normalizedSearch ||
            subjectMatchesSearch ||
            topic.name.toLocaleLowerCase('pt-BR').includes(normalizedSearch)
          return matchesStatus && matchesSearch
        })

        const shouldShow =
          statusFilter === 'all'
            ? subjectMatchesSearch || matchingTopics.length > 0
            : matchingTopics.length > 0

        if (!shouldShow) return null

        return {
          subject,
          allTopics: subjectTopics,
          visibleTopics: matchingTopics,
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
  }, [subjects, topicsBySubjectId, normalizedSearch, statusFilter])

  const subjectById = useMemo(() => {
    const map = new Map<string, Subject>()
    for (const s of subjects) map.set(s.id, s)
    return map
  }, [subjects])

  const kanbanTopicsByStatus = useMemo(() => {
    const buckets: Record<TopicStatus, Topic[]> = {
      not_started: [],
      studying: [],
      review: [],
      mastered: [],
    }

    for (const topic of topics) {
      if (kanbanSubjectFilter !== 'all' && topic.subject_id !== kanbanSubjectFilter) continue

      const subject = subjectById.get(topic.subject_id)
      const matchesSearch =
        !normalizedSearch ||
        topic.name.toLocaleLowerCase('pt-BR').includes(normalizedSearch) ||
        (subject?.name ?? '').toLocaleLowerCase('pt-BR').includes(normalizedSearch)

      if (!matchesSearch) continue

      const key: TopicStatus =
        topic.status in buckets ? topic.status : 'not_started'
      buckets[key].push(topic)
    }

    return buckets
  }, [topics, kanbanSubjectFilter, subjectById, normalizedSearch])

  async function handleMoveTopicStatus(topicId: string, targetStatus: TopicStatus) {
    const topic = topics.find((t) => t.id === topicId)
    if (!topic || topic.status === targetStatus) return

    if (!supabase) {
      const msg = 'Cliente do Supabase não configurado.'
      setKanbanError(msg)
      showToast('error', msg)
      return
    }

    const previousStatus = topic.status
    setKanbanError(null)
    setUpdatingTopicId(topicId)

    // Atualização otimista
    setTopics((prev) =>
      prev.map((item) => (item.id === topicId ? { ...item, status: targetStatus } : item)),
    )

    const { error: updateError } = await supabase
      .from('topics')
      .update({ status: targetStatus })
      .eq('id', topicId)
      .eq('user_id', userId)
      .select('id, status')
      .single()

    setUpdatingTopicId(null)

    if (updateError) {
      // Rollback visual se der erro
      setTopics((prev) =>
        prev.map((item) => (item.id === topicId ? { ...item, status: previousStatus } : item)),
      )
      const msg = formatSupabaseError(
        `Erro ao mover "${topic.name}" no Kanban`,
        updateError,
      )
      console.error('[SubjectsManager] Erro ao atualizar status do tópico:', updateError)
      setKanbanError(msg)
      showToast('error', msg)
      return
    }

    const targetLabel =
      KANBAN_COLUMNS.find((c) => c.value === targetStatus)?.title ?? targetStatus
    showToast('success', `"${topic.name}" movido para ${targetLabel}.`)
  }

  function toggleExpand(subjectId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(subjectId)) next.delete(subjectId)
      else next.add(subjectId)
      return next
    })
  }

  function openNewSubjectModal() {
    setEditingSubject(null)
    setSubjectModalOpen(true)
  }

  function openEditSubjectModal(subject: Subject) {
    setEditingSubject(subject)
    setSubjectModalOpen(true)
  }

  function openNewTopicModal(subjectId: string) {
    setEditingTopic(null)
    setTopicSubjectId(subjectId)
    setTopicModalOpen(true)
    setExpandedIds((prev) => {
      const next = new Set(prev)
      next.add(subjectId)
      return next
    })
  }

  function openEditTopicModal(topic: Topic) {
    setEditingTopic(topic)
    setTopicSubjectId(topic.subject_id)
    setTopicModalOpen(true)
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || !supabase) return
    setDeleting(true)

    if (deleteTarget.kind === 'subject') {
      const { error: deleteError } = await supabase
        .from('subjects')
        .delete()
        .eq('id', deleteTarget.subject.id)
        .eq('user_id', userId)

      if (deleteError) {
        showToast('error', `Erro ao excluir matéria: ${deleteError.message}`)
      } else {
        setSubjects((prev) => prev.filter((s) => s.id !== deleteTarget.subject.id))
        setTopics((prev) => prev.filter((t) => t.subject_id !== deleteTarget.subject.id))
        setExpandedIds((prev) => {
          const next = new Set(prev)
          next.delete(deleteTarget.subject.id)
          return next
        })
        showToast('success', `Matéria "${deleteTarget.subject.name}" excluída com sucesso.`)
      }
    } else {
      const { error: deleteError } = await supabase
        .from('topics')
        .delete()
        .eq('id', deleteTarget.topic.id)
        .eq('user_id', userId)

      if (deleteError) {
        showToast('error', `Erro ao excluir tópico: ${deleteError.message}`)
      } else {
        setTopics((prev) => prev.filter((t) => t.id !== deleteTarget.topic.id))
        showToast('success', `Tópico "${deleteTarget.topic.name}" excluído com sucesso.`)
      }
    }

    setDeleting(false)
    setDeleteTarget(null)
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100">
            Matérias &amp; Tópicos
          </h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Organize seu edital, acompanhe acertos e agende revisões por tópico.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={loading || refreshing}
            className="p-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 transition cursor-pointer disabled:opacity-50"
            title="Atualizar dados"
            aria-label="Atualizar dados"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="px-3.5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sm font-medium text-slate-200 transition flex items-center gap-2 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            Importar CSV
          </button>

          <button
            type="button"
            onClick={openNewSubjectModal}
            className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Nova Matéria
          </button>
        </div>
      </div>

      {/* Feedback temporário */}
      {toast && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-sm ${
            toast.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPIs resumidos */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Matérias</div>
          <div className="text-2xl font-bold text-slate-100">{stats.totalSubjects}</div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Tópicos</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-100">{stats.totalTopics}</span>
            <span className="text-xs text-emerald-400">
              {stats.masteredTopics} {stats.masteredTopics === 1 ? 'dominado' : 'dominados'}
            </span>
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Questões resolvidas</div>
          <div className="text-2xl font-bold text-slate-100">{stats.totalQuestions}</div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Taxa geral de acerto</div>
          <div className={`text-2xl font-bold ${getAccuracyClass(stats.overallAccuracy)}`}>
            {stats.overallAccuracy === null ? '—' : `${stats.overallAccuracy}%`}
          </div>
        </div>
      </div>

      {/* Filtros, busca e seletor Lista | Kanban */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              viewMode === 'kanban'
                ? 'Buscar tópico ou matéria no Kanban...'
                : 'Buscar por matéria, edital ou tópico...'
            }
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        {viewMode === 'list' ? (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | TopicStatus)}
            className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            aria-label="Filtrar tópicos por status"
          >
            <option value="all">Todos os status</option>
            {TOPIC_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        ) : (
          <select
            value={kanbanSubjectFilter}
            onChange={(e) => setKanbanSubjectFilter(e.target.value)}
            className="px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            aria-label="Filtrar Kanban por matéria"
          >
            <option value="all">Todas as matérias</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        )}

        <div
          className="inline-flex items-center p-1 rounded-xl bg-slate-900 border border-slate-800 self-start md:self-auto shrink-0"
          role="group"
          aria-label="Alternar modo de visualização"
        >
          <button
            type="button"
            onClick={() => handleChangeViewMode('list')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'list'
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            Lista
          </button>
          <button
            type="button"
            onClick={() => handleChangeViewMode('kanban')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition inline-flex items-center gap-1.5 cursor-pointer ${
              viewMode === 'kanban'
                ? 'bg-blue-600/20 text-blue-300 border border-blue-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Columns3 className="w-3.5 h-3.5" />
            Kanban
          </button>
        </div>
      </div>

      {/* Erro persistente de atualização no Kanban */}
      {kanbanError && viewMode === 'kanban' && (
        <div className="bg-slate-900 border border-red-500/35 rounded-2xl p-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="text-xs font-mono text-red-200/90 break-words">{kanbanError}</p>
          </div>
          <button
            type="button"
            onClick={() => setKanbanError(null)}
            className="text-slate-400 hover:text-slate-200 cursor-pointer shrink-0"
            aria-label="Fechar erro"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Conteúdo principal */}
      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 flex flex-col items-center justify-center gap-3 text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
          <span className="text-sm">Carregando matérias e tópicos...</span>
        </div>
      ) : error ? (
        <div className="bg-slate-900 border border-red-500/30 rounded-2xl p-6 space-y-3">
          <div className="flex items-start gap-3 text-red-300">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium text-sm">Não foi possível carregar seus dados</p>
              <p className="text-xs text-red-300/80">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      ) : subjects.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 border-dashed rounded-2xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-600/15 text-blue-400 mx-auto flex items-center justify-center">
            <BookOpen className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-semibold text-slate-100">Nenhuma matéria cadastrada ainda</h3>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Crie sua primeira matéria manualmente ou importe seu edital inteiro em lote usando texto ou arquivo CSV.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={openNewSubjectModal}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              Criar primeira matéria
            </button>
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm font-medium text-slate-200 transition flex items-center gap-2 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              Importar CSV
            </button>
          </div>
        </div>
      ) : viewMode === 'kanban' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Arraste os cards entre as colunas para atualizar o status automaticamente no Supabase.
            </span>
            {kanbanSubjectFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setKanbanSubjectFilter('all')}
                className="text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                Mostrar todas as matérias
              </button>
            )}
          </div>

          <div className="overflow-x-auto pb-2">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 min-w-0">
              {KANBAN_COLUMNS.map((col) => {
                const colTopics = kanbanTopicsByStatus[col.value]
                const isDropActive = dragOverStatus === col.value

                return (
                  <div
                    key={col.value}
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.dataTransfer.dropEffect = 'move'
                      if (dragOverStatus !== col.value) setDragOverStatus(col.value)
                    }}
                    onDragLeave={(e) => {
                      const nextTarget = e.relatedTarget as Node | null
                      if (!nextTarget || !e.currentTarget.contains(nextTarget)) {
                        setDragOverStatus((prev) => (prev === col.value ? null : prev))
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      const droppedTopicId =
                        e.dataTransfer.getData('text/plain') || draggingTopicId
                      setDragOverStatus(null)
                      setDraggingTopicId(null)
                      if (droppedTopicId) {
                        void handleMoveTopicStatus(droppedTopicId, col.value)
                      }
                    }}
                    className={`flex flex-col rounded-2xl border bg-slate-900/90 transition-all min-h-[280px] ${
                      isDropActive ? col.dropRing : 'border-slate-800'
                    }`}
                  >
                    {/* Cabeçalho da coluna */}
                    <div
                      className={`px-4 py-3 border-b border-slate-800 rounded-t-2xl flex items-center justify-between ${col.headerBg}`}
                    >
                      <div className="flex items-center gap-2">
                        <span className={`w-2.5 h-2.5 rounded-full ${col.dotClass}`} />
                        <h3 className="text-sm font-semibold text-slate-100">{col.title}</h3>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium border ${col.badgeClass}`}
                      >
                        {colTopics.length}
                      </span>
                    </div>

                    {/* Cards da coluna */}
                    <div className="p-3 space-y-2.5 flex-1">
                      {colTopics.length === 0 ? (
                        <div
                          className={`h-24 rounded-xl border border-dashed flex items-center justify-center px-3 text-center text-xs transition ${
                            isDropActive
                              ? 'border-blue-400/60 text-blue-300 bg-blue-500/5'
                              : 'border-slate-800 text-slate-600'
                          }`}
                        >
                          {isDropActive ? 'Solte aqui para mover' : 'Arraste um tópico aqui'}
                        </div>
                      ) : (
                        colTopics.map((topic) => {
                          const subject = subjectById.get(topic.subject_id)
                          const accuracy = getAccuracy(
                            topic.total_questions,
                            topic.total_correct,
                          )
                          const review = formatReviewDate(topic.next_review_date)
                          const isDragging = draggingTopicId === topic.id
                          const isUpdating = updatingTopicId === topic.id

                          return (
                            <div
                              key={topic.id}
                              draggable={!isUpdating}
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/plain', topic.id)
                                e.dataTransfer.effectAllowed = 'move'
                                setDraggingTopicId(topic.id)
                              }}
                              onDragEnd={() => {
                                setDraggingTopicId(null)
                                setDragOverStatus(null)
                              }}
                              className={`group rounded-xl border bg-slate-950/90 p-3.5 space-y-2.5 transition cursor-grab active:cursor-grabbing ${
                                isDragging
                                  ? 'opacity-45 border-blue-500/60 scale-[0.98]'
                                  : 'border-slate-800 hover:border-slate-700 hover:bg-slate-950'
                              }`}
                            >
                              {/* Matéria + drag grip */}
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{
                                      backgroundColor: subject?.color || '#64748b',
                                    }}
                                  />
                                  <span className="text-[11px] font-medium text-slate-400 truncate">
                                    {subject?.name ?? 'Sem matéria'}
                                  </span>
                                </div>
                                {isUpdating ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400 shrink-0" />
                                ) : (
                                  <GripVertical className="w-3.5 h-3.5 text-slate-600 group-hover:text-slate-400 shrink-0" />
                                )}
                              </div>

                              {/* Nome do tópico */}
                              <div className="text-sm font-medium text-slate-100 leading-snug line-clamp-2">
                                {topic.name}
                              </div>

                              {/* Métricas */}
                              <div className="flex items-center justify-between text-[11px] text-slate-400">
                                <span>
                                  <strong className="text-slate-200 font-semibold">
                                    {topic.total_questions}
                                  </strong>{' '}
                                  q
                                </span>
                                <span className={`font-semibold ${getAccuracyClass(accuracy)}`}>
                                  {accuracy === null ? '—' : `${accuracy}%`}
                                </span>
                              </div>

                              {/* Próxima revisão */}
                              <div
                                className={`flex items-center gap-1.5 text-[11px] ${review.className}`}
                              >
                                <CalendarClock className="w-3 h-3 shrink-0 opacity-80" />
                                <span className="truncate">{review.label}</span>
                              </div>

                              {/* Ações */}
                              <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                                {onStartStudy ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      onStartStudy({
                                        subjectId: topic.subject_id,
                                        topicId: topic.id,
                                        sessionType:
                                          topic.status === 'review' ? 'review' : 'questions',
                                      })
                                    }}
                                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-[11px] font-semibold text-blue-300 transition inline-flex items-center justify-center gap-1 cursor-pointer"
                                  >
                                    <Play className="w-3 h-3 fill-current" />
                                    Estudar agora
                                  </button>
                                ) : (
                                  <span />
                                )}

                                <div className="inline-flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      openEditTopicModal(topic)
                                    }}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
                                    title="Editar tópico"
                                    aria-label={`Editar tópico ${topic.name}`}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      setDeleteTarget({
                                        kind: 'topic',
                                        topic,
                                        subjectName: subject?.name ?? 'Matéria',
                                      })
                                    }}
                                    className="p-1.5 rounded-lg text-slate-500 hover:text-red-400 hover:bg-slate-800 transition cursor-pointer"
                                    title="Excluir tópico"
                                    aria-label={`Excluir tópico ${topic.name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          )
                        })
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      ) : filteredSubjects.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-300">
            Nenhum resultado encontrado para os filtros atuais.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('')
              setStatusFilter('all')
            }}
            className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
          >
            Limpar filtros
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredSubjects.map(({ subject, allTopics, visibleTopics }) => {
            const isExpanded =
              expandedIds.has(subject.id) ||
              Boolean(normalizedSearch) ||
              statusFilter !== 'all'

            const subjectQuestions = allTopics.reduce(
              (acc, t) => acc + (t.total_questions || 0),
              0,
            )
            const subjectCorrect = allTopics.reduce((acc, t) => acc + (t.total_correct || 0), 0)
            const subjectAccuracy = getAccuracy(subjectQuestions, subjectCorrect)
            const masteredCount = allTopics.filter((t) => t.status === 'mastered').length
            const masteredPct =
              allTopics.length > 0 ? Math.round((masteredCount / allTopics.length) * 100) : 0

            return (
              <div
                key={subject.id}
                className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden transition"
              >
                {/* Cabeçalho da matéria */}
                <div className="flex items-stretch">
                  <div
                    className="w-1.5 shrink-0"
                    style={{ backgroundColor: subject.color || '#3b82f6' }}
                  />

                  <div className="flex-1 p-4 flex flex-col lg:flex-row lg:items-center gap-4">
                    <button
                      type="button"
                      onClick={() => toggleExpand(subject.id)}
                      className="flex-1 flex items-start gap-3 text-left cursor-pointer group min-w-0"
                    >
                      <span className="mt-1 text-slate-400 group-hover:text-slate-200 transition">
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </span>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: subject.color || '#3b82f6' }}
                          />
                          <h3 className="font-semibold text-base text-slate-100 truncate">
                            {subject.name}
                          </h3>
                          {subject.exam_name && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] bg-slate-800 border border-slate-700 text-slate-300">
                              {subject.exam_name}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                          <span>
                            Peso:{' '}
                            <strong className="text-slate-200 font-medium">
                              {subject.weight}
                            </strong>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Target className="w-3.5 h-3.5 text-slate-500" />
                            Meta diária:{' '}
                            <strong className="text-slate-200 font-medium">
                              {subject.target_daily_questions} q
                            </strong>
                          </span>
                          <span>
                            {allTopics.length}{' '}
                            {allTopics.length === 1 ? 'tópico' : 'tópicos'}
                          </span>
                        </div>
                      </div>
                    </button>

                    {/* Métricas e ações */}
                    <div className="flex flex-wrap items-center justify-between lg:justify-end gap-4 pl-7 lg:pl-0">
                      <div className="flex items-center gap-4 text-xs">
                        <div className="text-right">
                          <div className="text-slate-500">Questões</div>
                          <div className="font-semibold text-slate-200">{subjectQuestions}</div>
                        </div>
                        <div className="text-right">
                          <div className="text-slate-500">Acerto</div>
                          <div className={`font-semibold ${getAccuracyClass(subjectAccuracy)}`}>
                            {subjectAccuracy === null ? '—' : `${subjectAccuracy}%`}
                          </div>
                        </div>
                        <div className="hidden sm:block w-24">
                          <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                            <span>Domínio</span>
                            <span>{masteredPct}%</span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${masteredPct}%`,
                                backgroundColor: subject.color || '#3b82f6',
                              }}
                            />
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openNewTopicModal(subject.id)}
                          className="p-2 rounded-lg text-slate-400 hover:text-blue-400 hover:bg-slate-800 transition cursor-pointer"
                          title="Adicionar tópico"
                          aria-label={`Adicionar tópico em ${subject.name}`}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditSubjectModal(subject)}
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
                          title="Editar matéria"
                          aria-label={`Editar matéria ${subject.name}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteTarget({
                              kind: 'subject',
                              subject,
                              topicCount: allTopics.length,
                            })
                          }
                          className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 transition cursor-pointer"
                          title="Excluir matéria"
                          aria-label={`Excluir matéria ${subject.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Lista de tópicos expandida */}
                {isExpanded && (
                  <div className="border-t border-slate-800 bg-slate-950/60">
                    {visibleTopics.length === 0 ? (
                      <div className="px-6 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <p className="text-sm text-slate-400">
                          Nenhum tópico cadastrado nesta matéria ainda.
                        </p>
                        <button
                          type="button"
                          onClick={() => openNewTopicModal(subject.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-blue-300 transition inline-flex items-center gap-1.5 w-fit cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Adicionar tópico
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500">
                                <th className="text-left font-medium px-6 py-2.5">Tópico</th>
                                <th className="text-left font-medium px-4 py-2.5">Status</th>
                                <th className="text-right font-medium px-4 py-2.5">Questões</th>
                                <th className="text-right font-medium px-4 py-2.5">% Acerto</th>
                                <th className="text-left font-medium px-4 py-2.5">
                                  Próx. revisão
                                </th>
                                <th className="text-right font-medium px-6 py-2.5 w-24">
                                  Ações
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/60">
                              {visibleTopics.map((topic) => {
                                const statusMeta =
                                  TOPIC_STATUS_MAP[topic.status] ??
                                  TOPIC_STATUS_MAP.not_started
                                const accuracy = getAccuracy(
                                  topic.total_questions,
                                  topic.total_correct,
                                )
                                const review = formatReviewDate(topic.next_review_date)

                                return (
                                  <tr
                                    key={topic.id}
                                    className="hover:bg-slate-900/70 transition"
                                  >
                                    <td className="px-6 py-3 text-slate-200 font-medium">
                                      {topic.name}
                                    </td>
                                    <td className="px-4 py-3 whitespace-nowrap">
                                      <span
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs border ${statusMeta.badgeClass}`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`}
                                        />
                                        {statusMeta.label}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3 text-right whitespace-nowrap">
                                      <span className="text-slate-200 font-medium">
                                        {topic.total_questions}
                                      </span>
                                      {topic.total_questions > 0 && (
                                        <span className="text-[11px] text-slate-500 ml-1">
                                          ({topic.total_correct} ac.)
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-4 py-3 text-right whitespace-nowrap">
                                      <span
                                        className={`font-semibold ${getAccuracyClass(accuracy)}`}
                                      >
                                        {accuracy === null ? '—' : `${accuracy}%`}
                                      </span>
                                    </td>
                                    <td className="px-4 py-3 whitespace-nowrap">
                                      <span
                                        className={`inline-flex items-center gap-1.5 text-xs ${review.className}`}
                                      >
                                        <CalendarClock className="w-3.5 h-3.5 opacity-80" />
                                        {review.label}
                                      </span>
                                    </td>
                                    <td className="px-6 py-3 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => openEditTopicModal(topic)}
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
                                          title="Editar tópico"
                                          aria-label={`Editar tópico ${topic.name}`}
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setDeleteTarget({
                                              kind: 'topic',
                                              topic,
                                              subjectName: subject.name,
                                            })
                                          }
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 transition cursor-pointer"
                                          title="Excluir tópico"
                                          aria-label={`Excluir tópico ${topic.name}`}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>

                        <div className="px-6 py-2.5 border-t border-slate-800/60 flex justify-end">
                          <button
                            type="button"
                            onClick={() => openNewTopicModal(subject.id)}
                            className="text-xs font-medium text-blue-400 hover:text-blue-300 transition inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Adicionar tópico em {subject.name}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Modal Criar/Editar Matéria */}
      {subjectModalOpen && (
        <SubjectModal
          userId={userId}
          subject={editingSubject}
          defaultColor={SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length].hex}
          onClose={() => setSubjectModalOpen(false)}
          onSaved={(saved, isEdit) => {
            setSubjects((prev) => {
              const next = isEdit
                ? prev.map((item) => (item.id === saved.id ? saved : item))
                : [...prev, saved]
              return next.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
            })
            if (!isEdit) {
              setExpandedIds((prev) => {
                const next = new Set(prev)
                next.add(saved.id)
                return next
              })
            }
            setSubjectModalOpen(false)
            showToast(
              'success',
              isEdit
                ? `Matéria "${saved.name}" atualizada.`
                : `Matéria "${saved.name}" criada.`,
            )
          }}
        />
      )}

      {/* Modal Criar/Editar Tópico */}
      {topicModalOpen && topicSubjectId && (
        <TopicModal
          userId={userId}
          subjectId={topicSubjectId}
          subjectName={subjects.find((s) => s.id === topicSubjectId)?.name ?? ''}
          topic={editingTopic}
          onClose={() => setTopicModalOpen(false)}
          onSaved={(saved, isEdit) => {
            setTopics((prev) => {
              const next = isEdit
                ? prev.map((item) => (item.id === saved.id ? saved : item))
                : [...prev, saved]
              return next.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
            })
            setTopicModalOpen(false)
            showToast(
              'success',
              isEdit
                ? `Tópico "${saved.name}" atualizado.`
                : `Tópico "${saved.name}" adicionado.`,
            )
          }}
        />
      )}

      {/* Modal Importação CSV */}
      <ImportModal
        open={importModalOpen}
        userId={userId}
        existingSubjects={subjects}
        existingTopics={topics}
        onClose={() => setImportModalOpen(false)}
        onImported={async ({ createdSubjects, createdTopics, ignoredDuplicates }) => {
          await loadData(true)
          const parts = [
            `${createdSubjects} ${createdSubjects === 1 ? 'matéria criada' : 'matérias criadas'}`,
            `${createdTopics} ${createdTopics === 1 ? 'tópico criado' : 'tópicos criados'}`,
          ]
          if (ignoredDuplicates > 0) {
            parts.push(
              `${ignoredDuplicates} ${ignoredDuplicates === 1 ? 'duplicado ignorado' : 'duplicados ignorados'}`,
            )
          }
          showToast('success', `Importação concluída: ${parts.join(', ')}.`)
        }}
      />

      {/* Modal Confirmação de Exclusão */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!deleting) setDeleteTarget(null)
          }}
        >
          <div
            className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-red-500/15 text-red-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-semibold text-base text-slate-100">
                  {deleteTarget.kind === 'subject' ? 'Excluir matéria' : 'Excluir tópico'}
                </h3>
                <p className="text-sm text-slate-400">
                  {deleteTarget.kind === 'subject' ? (
                    <>
                      Tem certeza que deseja excluir{' '}
                      <strong className="text-slate-100">{deleteTarget.subject.name}</strong>?
                      {deleteTarget.topicCount > 0 && (
                        <>
                          {' '}
                          Os <strong className="text-red-300">{deleteTarget.topicCount}</strong>{' '}
                          {deleteTarget.topicCount === 1
                            ? 'tópico vinculado também será excluído.'
                            : 'tópicos vinculados também serão excluídos.'}
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      Tem certeza que deseja excluir o tópico{' '}
                      <strong className="text-slate-100">{deleteTarget.topic.name}</strong> de{' '}
                      <strong className="text-slate-200">{deleteTarget.subjectName}</strong>?
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

interface SubjectModalProps {
  userId: string
  subject: Subject | null
  defaultColor: string
  onClose: () => void
  onSaved: (subject: Subject, isEdit: boolean) => void
}

function SubjectModal({ userId, subject, defaultColor, onClose, onSaved }: SubjectModalProps) {
  const isEdit = Boolean(subject)
  const [name, setName] = useState(subject?.name ?? '')
  const [examName, setExamName] = useState(subject?.exam_name ?? '')
  const [color, setColor] = useState(subject?.color ?? defaultColor)
  const [weight, setWeight] = useState(String(subject?.weight ?? 1))
  const [dailyGoal, setDailyGoal] = useState(String(subject?.target_daily_questions ?? 30))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [saving, onClose])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!supabase) {
      setError('Cliente do Supabase não configurado.')
      return
    }

    const trimmedName = name.trim()
    const parsedWeight = Number(weight)
    const parsedDailyGoal = Number(dailyGoal)

    if (!trimmedName) {
      setError('Informe o nome da matéria.')
      return
    }
    if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) {
      setError('O peso deve ser um número maior que zero.')
      return
    }
    if (!Number.isInteger(parsedDailyGoal) || parsedDailyGoal < 0) {
      setError('A meta diária de questões deve ser um número inteiro igual ou maior que zero.')
      return
    }

    setSaving(true)
    setError(null)

    if (isEdit && subject) {
      const payload: SubjectUpdate = {
        name: trimmedName,
        exam_name: examName.trim() || 'Geral',
        color,
        weight: parsedWeight,
        target_daily_questions: parsedDailyGoal,
      }
      const { data, error: updateError } = await supabase
        .from('subjects')
        .update(payload)
        .eq('id', subject.id)
        .eq('user_id', userId)
        .select('*')
        .single()

      if (updateError || !data) {
        console.error('[SubjectModal] Erro ao atualizar matéria:', { error: updateError, payload })
        setError(
          updateError
            ? `${updateError.message}${updateError.code ? ` (código: ${updateError.code})` : ''}`
            : 'Erro ao atualizar matéria.',
        )
        setSaving(false)
        return
      }
      onSaved(data as Subject, true)
    } else {
      const payload: SubjectInsert = {
        user_id: userId,
        name: trimmedName,
        exam_name: examName.trim() || 'Geral',
        color,
        weight: parsedWeight,
        target_daily_questions: parsedDailyGoal,
      }
      const { data, error: insertError } = await supabase
        .from('subjects')
        .insert(payload)
        .select('*')
        .single()

      if (insertError || !data) {
        console.error('[SubjectModal] Erro ao criar matéria:', { error: insertError, payload })
        setError(
          insertError
            ? `${insertError.message}${insertError.code ? ` (código: ${insertError.code})` : ''}`
            : 'Erro ao criar matéria.',
        )
        setSaving(false)
        return
      }
      onSaved(data as Subject, false)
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
        className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-base text-slate-100">
            {isEdit ? 'Editar Matéria' : 'Nova Matéria'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
            aria-label="Fechar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm text-slate-300 mb-1.5">Nome da matéria *</label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Língua Portuguesa"
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-300 mb-1.5">Concurso / Edital</label>
            <input
              type="text"
              value={examName}
              onChange={(e) => setExamName(e.target.value)}
              placeholder="Ex: Polícia Federal 2026"
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-slate-300 mb-1.5">Peso</label>
              <input
                type="number"
                required
                min={0.5}
                step={0.5}
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm text-slate-300 mb-1.5">
                Meta diária (questões)
              </label>
              <input
                type="number"
                required
                min={0}
                step={1}
                value={dailyGoal}
                onChange={(e) => setDailyGoal(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm text-slate-300 mb-2">Cor</label>
            <div className="flex flex-wrap items-center gap-2">
              {SUBJECT_COLORS.map((swatch) => {
                const selected = color.toLowerCase() === swatch.hex.toLowerCase()
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    onClick={() => setColor(swatch.hex)}
                    title={swatch.label}
                    aria-label={swatch.label}
                    className={`w-7 h-7 rounded-full transition cursor-pointer ${
                      selected
                        ? 'ring-2 ring-white ring-offset-2 ring-offset-slate-900 scale-110'
                        : 'hover:scale-105 opacity-85 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  />
                )
              })}
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="w-8 h-8 rounded-lg bg-transparent border border-slate-700 cursor-pointer p-0.5"
                title="Escolher cor personalizada"
                aria-label="Escolher cor personalizada"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {isEdit ? 'Salvar alterações' : 'Criar matéria'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

interface TopicModalProps {
  userId: string
  subjectId: string
  subjectName: string
  topic: Topic | null
  onClose: () => void
  onSaved: (topic: Topic, isEdit: boolean) => void
}

function TopicModal({
  userId,
  subjectId,
  subjectName,
  topic,
  onClose,
  onSaved,
}: TopicModalProps) {
  const isEdit = Boolean(topic)
  const [name, setName] = useState(topic?.name ?? '')
  const [status, setStatus] = useState<TopicStatus>(topic?.status ?? 'not_started')
  const [totalQuestions, setTotalQuestions] = useState(String(topic?.total_questions ?? 0))
  const [totalCorrect, setTotalCorrect] = useState(String(topic?.total_correct ?? 0))
  const [nextReviewDate, setNextReviewDate] = useState(topic?.next_review_date ?? '')
  const [intervalDays, setIntervalDays] = useState(topic?.review_interval_days ?? 1)
  const [easeFactor, setEaseFactor] = useState(topic?.ease_factor ?? 2.5)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [saving, onClose])

  const parsedQuestions = Math.max(0, Number(totalQuestions) || 0)
  const parsedCorrect = Math.max(0, Number(totalCorrect) || 0)
  const previewAccuracy = getAccuracy(parsedQuestions, Math.min(parsedCorrect, parsedQuestions))

  function handleAutoCalculateReview() {
    if (parsedQuestions <= 0 || parsedCorrect > parsedQuestions) return
    const result = calculateNextReview({
      totalQuestions: parsedQuestions,
      totalCorrect: parsedCorrect,
      currentIntervalDays: intervalDays,
      currentEaseFactor: easeFactor,
    })
    setNextReviewDate(result.nextReviewDate)
    setIntervalDays(result.newIntervalDays)
    setEaseFactor(result.newEaseFactor)
    setStatus(result.newStatus)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!supabase) {
      setError('Cliente do Supabase não configurado.')
      return
    }

    const trimmedName = name.trim()
    const questionsInt = Number(totalQuestions)
    const correctInt = Number(totalCorrect)

    if (!trimmedName) {
      setError('Informe o nome do tópico.')
      return
    }
    if (!Number.isInteger(questionsInt) || questionsInt < 0) {
      setError('O total de questões deve ser um número inteiro maior ou igual a zero.')
      return
    }
    if (!Number.isInteger(correctInt) || correctInt < 0) {
      setError('O total de acertos deve ser um número inteiro maior ou igual a zero.')
      return
    }
    if (correctInt > questionsInt) {
      setError('O total de acertos não pode ser maior que o total de questões.')
      return
    }

    setSaving(true)
    setError(null)

    const lastAccuracy =
      questionsInt > 0 ? Number(((correctInt / questionsInt) * 100).toFixed(2)) : 0

    if (isEdit && topic) {
      const payload: TopicUpdate = {
        name: trimmedName,
        status,
        total_questions: questionsInt,
        total_correct: correctInt,
        last_accuracy: lastAccuracy,
        review_interval_days: intervalDays,
        ease_factor: easeFactor,
        next_review_date: nextReviewDate || null,
      }
      const { data, error: updateError } = await supabase
        .from('topics')
        .update(payload)
        .eq('id', topic.id)
        .eq('user_id', userId)
        .select('*')
        .single()

      if (updateError || !data) {
        console.error('[TopicModal] Erro ao atualizar tópico:', { error: updateError, payload })
        setError(
          updateError
            ? `${updateError.message}${updateError.code ? ` (código: ${updateError.code})` : ''}`
            : 'Erro ao atualizar tópico.',
        )
        setSaving(false)
        return
      }
      onSaved(data as Topic, true)
    } else {
      const payload: TopicInsert = {
        user_id: userId,
        subject_id: subjectId,
        name: trimmedName,
        status,
        total_questions: questionsInt,
        total_correct: correctInt,
        last_accuracy: lastAccuracy,
        review_interval_days: intervalDays,
        ease_factor: easeFactor,
        next_review_date: nextReviewDate || null,
      }
      const { data, error: insertError } = await supabase
        .from('topics')
        .insert(payload)
        .select('*')
        .single()

      if (insertError || !data) {
        console.error('[TopicModal] Erro ao criar tópico:', { error: insertError, payload })
        setError(
          insertError
            ? `${insertError.message}${insertError.code ? ` (código: ${insertError.code})` : ''}`
            : 'Erro ao criar tópico.',
        )
        setSaving(false)
        return
      }
      onSaved(data as Topic, false)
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
        className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-base text-slate-100">
              {isEdit ? 'Editar Tópico' : 'Novo Tópico'}
            </h3>
            {subjectName && <p className="text-xs text-slate-400">{subjectName}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
            aria-label="Fechar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-sm text-slate-300 mb-1.5">Nome do tópico *</label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Crase"
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-300 mb-1.5">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as TopicStatus)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
            >
              {TOPIC_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-slate-300 mb-1.5">Total de questões</label>
              <input
                type="number"
                required
                min={0}
                step={1}
                value={totalQuestions}
                onChange={(e) => setTotalQuestions(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-sm text-slate-300 mb-1.5">
                Total de acertos{' '}
                {previewAccuracy !== null && (
                  <span className={`text-xs font-semibold ${getAccuracyClass(previewAccuracy)}`}>
                    ({previewAccuracy}%)
                  </span>
                )}
              </label>
              <input
                type="number"
                required
                min={0}
                step={1}
                value={totalCorrect}
                onChange={(e) => setTotalCorrect(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label className="text-sm text-slate-300">Próxima data de revisão</label>
              <button
                type="button"
                onClick={handleAutoCalculateReview}
                disabled={parsedQuestions <= 0 || parsedCorrect > parsedQuestions}
                className="text-xs text-blue-400 hover:text-blue-300 disabled:text-slate-600 disabled:cursor-not-allowed transition inline-flex items-center gap-1 cursor-pointer"
                title="Sugere status e data com base no total de questões e acertos"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Calcular automaticamente
              </button>
            </div>
            <input
              type="date"
              value={nextReviewDate}
              onChange={(e) => setNextReviewDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500 scheme-dark"
            />
          </div>

          {error && (
            <div className="text-xs p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {isEdit ? 'Salvar alterações' : 'Adicionar tópico'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
