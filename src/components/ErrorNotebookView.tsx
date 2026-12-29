import { useCallback, useEffect, useMemo, useState } from 'react'
import { format, parseISO } from 'date-fns'
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  Lightbulb,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  ERROR_REASON_MAP,
  ERROR_REASON_OPTIONS,
  type ErrorNotebookEntry,
  type ErrorNotebookInsert,
  type ErrorNotebookUpdate,
  type SessionType,
  type Subject,
  type Topic,
} from '../types/database'

interface ErrorNotebookViewProps {
  userId: string
  refreshKey?: number
  onStartStudy?: (selection: {
    subjectId: string
    topicId: string
    sessionType: SessionType
  }) => void
}

interface ToastMessage {
  type: 'success' | 'error'
  text: string
}

interface SupabaseLikeError {
  message?: string
  code?: string
  details?: string | null
  hint?: string | null
}

const SUBJECTS_COLUMNS = 'id, user_id, name, exam_name, color, weight, target_daily_questions'
const TOPICS_COLUMNS =
  'id, user_id, subject_id, name, status, total_questions, total_correct, last_accuracy, review_interval_days, ease_factor, next_review_date, last_studied_at'
const ERROR_NOTEBOOK_COLUMNS =
  'id, user_id, subject_id, topic_id, question_summary, reason, correct_takeaway, banca, created_at'

const COMMON_BANCAS = [
  'CEBRASPE',
  'FGV',
  'FCC',
  'VUNESP',
  'CESGRANRIO',
  'IBFC',
  'Quadrix',
  'Instituto AOCP',
  'Consulplan',
]

function formatSupabaseError(context: string, err: SupabaseLikeError): string {
  const parts = [err.message || 'Erro desconhecido no Supabase.']
  if (err.code) parts.push(`Código: ${err.code}`)
  if (err.details) parts.push(`Detalhes: ${err.details}`)
  if (err.hint) parts.push(`Dica: ${err.hint}`)
  return `${context}: ${parts.join(' | ')}`
}

function isEnumError(err: SupabaseLikeError | null): boolean {
  if (!err) return false
  const msg = (err.message ?? '').toLowerCase()
  return err.code === '22P02' || msg.includes('invalid input value for enum')
}

function getReasonMeta(reason: string | null | undefined) {
  const safeReason = typeof reason === 'string' && reason.trim() ? reason.trim() : ''
  const known = safeReason ? ERROR_REASON_MAP[safeReason] : undefined
  if (known) return known
  return {
    value: safeReason || 'unknown',
    label: safeReason || 'Não informado',
    badgeClass: 'bg-slate-800 text-slate-300 border-slate-700',
    dotClass: 'bg-slate-400',
  }
}

function formatDateTimeBR(dateStr: string | null | undefined): string {
  if (!dateStr) return '—'
  try {
    const parsed = parseISO(dateStr)
    if (Number.isNaN(parsed.getTime())) return dateStr
    return format(parsed, 'dd/MM/yyyy HH:mm')
  } catch {
    return dateStr
  }
}

function safeLower(value: string | null | undefined): string {
  return (value ?? '').toLocaleLowerCase('pt-BR')
}

export function ErrorNotebookView({
  userId,
  refreshKey = 0,
  onStartStudy,
}: ErrorNotebookViewProps) {
  const [entries, setEntries] = useState<ErrorNotebookEntry[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [toast, setToast] = useState<ToastMessage | null>(null)

  // Filtros
  const [searchQuery, setSearchQuery] = useState('')
  const [subjectFilter, setSubjectFilter] = useState<string>('all')
  const [topicFilter, setTopicFilter] = useState<string>('all')
  const [reasonFilter, setReasonFilter] = useState<string>('all')
  const [bancaFilter, setBancaFilter] = useState<string>('all')

  // Modais
  const [modalOpen, setModalOpen] = useState(false)
  const [editingEntry, setEditingEntry] = useState<ErrorNotebookEntry | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ErrorNotebookEntry | null>(null)
  const [deleting, setDeleting] = useState(false)

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text })
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 5000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const fetchAll = useCallback(async () => {
    if (!supabase) {
      return {
        entries: null as ErrorNotebookEntry[] | null,
        subjects: null as Subject[] | null,
        topics: null as Topic[] | null,
        errors: ['Cliente do Supabase não configurado.'],
      }
    }

    const [entriesRes, subjectsRes, topicsRes] = await Promise.all([
      supabase
        .from('error_notebook')
        .select(ERROR_NOTEBOOK_COLUMNS)
        .eq('user_id', userId)
        .order('created_at', { ascending: false }),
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

    const collectedErrors: string[] = []

    if (entriesRes.error) {
      console.error('[ErrorNotebookView] Erro ao carregar caderno de erros:', entriesRes.error)
      collectedErrors.push(
        formatSupabaseError('Erro ao carregar caderno de erros', entriesRes.error),
      )
    }

    if (subjectsRes.error) {
      console.error('[ErrorNotebookView] Erro ao carregar matérias:', subjectsRes.error)
      collectedErrors.push(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
    }

    if (topicsRes.error) {
      console.error('[ErrorNotebookView] Erro ao carregar tópicos:', topicsRes.error)
      collectedErrors.push(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))
    }

    return {
      entries: entriesRes.error ? null : ((entriesRes.data ?? []) as ErrorNotebookEntry[]),
      subjects: subjectsRes.error ? null : ((subjectsRes.data ?? []) as Subject[]),
      topics: topicsRes.error ? null : ((topicsRes.data ?? []) as Topic[]),
      errors: collectedErrors,
    }
  }, [userId])

  const loadData = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) setRefreshing(true)
      else setLoading(true)
      setErrors([])

      const result = await fetchAll()
      if (result.entries !== null) setEntries(result.entries)
      if (result.subjects !== null) setSubjects(result.subjects)
      if (result.topics !== null) setTopics(result.topics)
      setErrors(result.errors)
      setLoading(false)
      setRefreshing(false)
    },
    [fetchAll],
  )

  useEffect(() => {
    let cancelled = false

    async function sync() {
      const result = await fetchAll()
      if (cancelled) return

      if (result.entries !== null) setEntries(result.entries)
      if (result.subjects !== null) setSubjects(result.subjects)
      if (result.topics !== null) setTopics(result.topics)
      setErrors(result.errors)
      setLoading(false)
      setRefreshing(false)
    }

    void sync()
    return () => {
      cancelled = true
    }
  }, [fetchAll, refreshKey])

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

  const filterTopicsOptions = useMemo(() => {
    if (subjectFilter === 'all') return topics
    return topics.filter((t) => t.subject_id === subjectFilter)
  }, [topics, subjectFilter])

  const availableReasons = useMemo(() => {
    const set = new Set<string>()
    for (const opt of ERROR_REASON_OPTIONS) set.add(opt.value)
    for (const entry of entries) {
      if (entry.reason && entry.reason.trim()) set.add(entry.reason.trim())
    }
    return Array.from(set).map((value) => getReasonMeta(value))
  }, [entries])

  const availableBancas = useMemo(() => {
    const set = new Set<string>()
    for (const entry of entries) {
      const trimmed = (entry.banca ?? '').trim()
      if (trimmed) set.add(trimmed)
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'))
  }, [entries])

  const bancaSuggestions = useMemo(() => {
    const set = new Set<string>(COMMON_BANCAS)
    for (const b of availableBancas) set.add(b)
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'))
  }, [availableBancas])

  const normalizedSearch = safeLower(searchQuery.trim())

  const filteredEntries = useMemo(() => {
    return entries.filter((entry) => {
      if (subjectFilter !== 'all' && entry.subject_id !== subjectFilter) return false
      if (topicFilter !== 'all' && entry.topic_id !== topicFilter) return false
      if (reasonFilter !== 'all' && (entry.reason ?? '') !== reasonFilter) return false
      if (bancaFilter !== 'all' && (entry.banca ?? '').trim() !== bancaFilter) return false

      if (!normalizedSearch) return true

      const subjectName = subjectById.get(entry.subject_id)?.name ?? ''
      const topicName = entry.topic_id ? (topicById.get(entry.topic_id)?.name ?? '') : ''
      const reasonLabel = getReasonMeta(entry.reason).label

      return (
        safeLower(entry.question_summary).includes(normalizedSearch) ||
        safeLower(entry.correct_takeaway).includes(normalizedSearch) ||
        safeLower(entry.banca).includes(normalizedSearch) ||
        safeLower(entry.reason).includes(normalizedSearch) ||
        safeLower(reasonLabel).includes(normalizedSearch) ||
        safeLower(subjectName).includes(normalizedSearch) ||
        safeLower(topicName).includes(normalizedSearch)
      )
    })
  }, [
    entries,
    subjectFilter,
    topicFilter,
    reasonFilter,
    bancaFilter,
    normalizedSearch,
    subjectById,
    topicById,
  ])

  const stats = useMemo(() => {
    const total = entries.length

    const byReason = new Map<string, number>()
    const bySubject = new Map<string, number>()

    for (const entry of entries) {
      const rKey = (entry.reason ?? '').trim() || 'Não informado'
      byReason.set(rKey, (byReason.get(rKey) ?? 0) + 1)

      const sKey = entry.subject_id
      bySubject.set(sKey, (bySubject.get(sKey) ?? 0) + 1)
    }

    let topReason: { label: string; count: number } | null = null
    for (const [reason, count] of byReason.entries()) {
      if (!topReason || count > topReason.count) {
        topReason = { label: getReasonMeta(reason).label, count }
      }
    }

    let topSubject: { name: string; count: number } | null = null
    for (const [subjectId, count] of bySubject.entries()) {
      if (!topSubject || count > topSubject.count) {
        topSubject = {
          name: subjectById.get(subjectId)?.name ?? 'Matéria',
          count,
        }
      }
    }

    return {
      total,
      topReason,
      topSubject,
      bancasCount: availableBancas.length,
    }
  }, [entries, subjectById, availableBancas.length])

  const hasActiveFilters =
    Boolean(normalizedSearch) ||
    subjectFilter !== 'all' ||
    topicFilter !== 'all' ||
    reasonFilter !== 'all' ||
    bancaFilter !== 'all'

  function clearFilters() {
    setSearchQuery('')
    setSubjectFilter('all')
    setTopicFilter('all')
    setReasonFilter('all')
    setBancaFilter('all')
  }

  function openNewModal() {
    setEditingEntry(null)
    setModalOpen(true)
  }

  function openEditModal(entry: ErrorNotebookEntry) {
    setEditingEntry(entry)
    setModalOpen(true)
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || !supabase) return
    setDeleting(true)

    const { error: deleteError } = await supabase
      .from('error_notebook')
      .delete()
      .eq('id', deleteTarget.id)
      .eq('user_id', userId)

    setDeleting(false)

    if (deleteError) {
      const msg = formatSupabaseError('Erro ao excluir registro', deleteError)
      console.error('[ErrorNotebookView] Erro ao excluir erro:', deleteError)
      showToast('error', msg)
      setErrors((prev) => [msg, ...prev])
      setDeleteTarget(null)
      return
    }

    setEntries((prev) => prev.filter((item) => item.id !== deleteTarget.id))
    setDeleteTarget(null)
    showToast('success', 'Registro removido do Caderno de Erros.')
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-100">Caderno de Erros</h2>
          <p className="text-sm text-slate-400 mt-0.5">
            Registre questões erradas, o motivo do erro e o gabarito comentado para não repetir
            falhas na prova.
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
            onClick={openNewModal}
            disabled={loading || subjects.length === 0}
            className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer"
            title={subjects.length === 0 ? 'Cadastre uma matéria primeiro' : 'Registrar novo erro'}
          >
            <Plus className="w-4 h-4" />
            Novo Erro
          </button>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-sm ${
            toast.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Erros do Supabase */}
      {errors.length > 0 && (
        <div className="bg-slate-900 border border-red-500/35 rounded-2xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 text-red-300 min-w-0">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0">
                <p className="text-sm font-semibold">
                  {errors.length === 1
                    ? 'Erro ao sincronizar com o Supabase'
                    : `${errors.length} erros ao sincronizar com o Supabase`}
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
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Erros registrados</div>
          <div className="text-2xl font-bold text-slate-100 tabular-nums">
            {loading ? '—' : stats.total}
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Motivo mais frequente</div>
          {loading ? (
            <div className="text-2xl font-bold text-slate-100">—</div>
          ) : stats.topReason ? (
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-amber-300 truncate">
                {stats.topReason.label}
              </div>
              <div className="text-[11px] text-slate-500">
                {stats.topReason.count}{' '}
                {stats.topReason.count === 1 ? 'ocorrência' : 'ocorrências'}
              </div>
            </div>
          ) : (
            <div className="text-2xl font-bold text-slate-600">—</div>
          )}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Matéria com mais erros</div>
          {loading ? (
            <div className="text-2xl font-bold text-slate-100">—</div>
          ) : stats.topSubject ? (
            <div className="space-y-0.5">
              <div className="text-sm font-semibold text-slate-100 truncate">
                {stats.topSubject.name}
              </div>
              <div className="text-[11px] text-slate-500">
                {stats.topSubject.count}{' '}
                {stats.topSubject.count === 1 ? 'registro' : 'registros'}
              </div>
            </div>
          ) : (
            <div className="text-2xl font-bold text-slate-600">—</div>
          )}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-400 mb-1">Bancas registradas</div>
          <div className="text-2xl font-bold text-slate-100 tabular-nums">
            {loading ? '—' : stats.bancasCount}
          </div>
        </div>
      </div>

      {/* Filtros e busca */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar por resumo da questão, regra correta, banca, matéria ou tópico..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <select
            value={subjectFilter}
            onChange={(e) => {
              const nextSubject = e.target.value
              setSubjectFilter(nextSubject)
              if (nextSubject !== 'all' && topicFilter !== 'all') {
                const topic = topicById.get(topicFilter)
                if (!topic || topic.subject_id !== nextSubject) {
                  setTopicFilter('all')
                }
              }
            }}
            className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            aria-label="Filtrar por matéria"
          >
            <option value="all">Todas as matérias</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>

          <select
            value={topicFilter}
            onChange={(e) => setTopicFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            aria-label="Filtrar por tópico"
          >
            <option value="all">Todos os tópicos</option>
            {filterTopicsOptions.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </select>

          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            aria-label="Filtrar por motivo"
          >
            <option value="all">Todos os motivos</option>
            {availableReasons.map((reason) => (
              <option key={reason.value} value={reason.value}>
                {reason.label}
              </option>
            ))}
          </select>

          <select
            value={bancaFilter}
            onChange={(e) => setBancaFilter(e.target.value)}
            className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 focus:outline-none focus:border-blue-500 cursor-pointer"
            aria-label="Filtrar por banca"
          >
            <option value="all">Todas as bancas</option>
            {availableBancas.map((banca) => (
              <option key={banca} value={banca}>
                {banca}
              </option>
            ))}
          </select>
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between text-xs pt-1">
            <span className="text-slate-500">
              Exibindo <strong className="text-slate-300">{filteredEntries.length}</strong> de{' '}
              <strong className="text-slate-300">{entries.length}</strong>{' '}
              {entries.length === 1 ? 'registro' : 'registros'}
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="text-blue-400 hover:text-blue-300 cursor-pointer"
            >
              Limpar filtros
            </button>
          </div>
        )}
      </div>

      {/* Conteúdo */}
      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 flex flex-col items-center justify-center gap-3 text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-blue-500" />
          <span className="text-sm">Carregando Caderno de Erros...</span>
        </div>
      ) : subjects.length === 0 && entries.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 border-dashed rounded-2xl p-12 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 mx-auto flex items-center justify-center">
            <BookOpen className="w-6 h-6" />
          </div>
          <h3 className="font-semibold text-slate-100">Cadastre uma matéria primeiro</h3>
          <p className="text-sm text-slate-400 max-w-md mx-auto">
            Cada registro no Caderno de Erros precisa estar vinculado a uma matéria. Vá em{' '}
            <strong className="text-slate-200">Matérias &amp; Tópicos</strong> para começar.
          </p>
        </div>
      ) : entries.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 border-dashed rounded-2xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-500/15 text-red-400 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="font-semibold text-slate-100">Nenhum erro registrado ainda</h3>
            <p className="text-sm text-slate-400 max-w-md mx-auto">
              Anote cada questão que você errar junto com o motivo e a regra correta para revisar
              antes da prova.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewModal}
            className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white transition inline-flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Registrar primeiro erro
          </button>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-300">
            Nenhum registro encontrado para os filtros atuais.
          </p>
          <button
            type="button"
            onClick={clearFilters}
            className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
          >
            Limpar filtros
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredEntries.map((entry) => {
            const subject = subjectById.get(entry.subject_id) ?? null
            const topic = entry.topic_id ? (topicById.get(entry.topic_id) ?? null) : null
            const reasonMeta = getReasonMeta(entry.reason)
            const banca = (entry.banca ?? '').trim()

            return (
              <article
                key={entry.id}
                className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex"
              >
                <div
                  className="w-1.5 shrink-0"
                  style={{ backgroundColor: subject?.color || '#64748b' }}
                />

                <div className="flex-1 p-5 space-y-3.5 min-w-0">
                  {/* Topo do card */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: subject?.color || '#64748b' }}
                      />
                      <span className="text-sm font-semibold text-slate-100 truncate">
                        {subject?.name ?? 'Matéria não encontrada'}
                      </span>
                      {topic && (
                        <>
                          <span className="text-slate-600">/</span>
                          <span className="text-xs text-slate-300 truncate">{topic.name}</span>
                        </>
                      )}

                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${reasonMeta.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${reasonMeta.dotClass}`} />
                        {reasonMeta.label}
                      </span>

                      {banca && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-slate-800 border border-slate-700 text-slate-300">
                          <Building2 className="w-3 h-3 text-slate-400" />
                          {banca}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-slate-500 mr-1">
                        {formatDateTimeBR(entry.created_at)}
                      </span>
                      {onStartStudy && subject && (
                        <button
                          type="button"
                          onClick={() =>
                            onStartStudy({
                              subjectId: entry.subject_id,
                              topicId: entry.topic_id ?? '',
                              sessionType: 'review',
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/30 text-[11px] font-semibold text-blue-300 transition inline-flex items-center gap-1 cursor-pointer"
                          title="Revisar no cronômetro"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          Revisar
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(entry)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
                        title="Editar registro"
                        aria-label="Editar registro"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(entry)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800 transition cursor-pointer"
                        title="Excluir registro"
                        aria-label="Excluir registro"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Resumo / Enunciado */}
                  <div className="bg-slate-950/70 border border-slate-800/80 rounded-xl p-3.5 space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Resumo / Enunciado da questão
                    </div>
                    <p className="text-sm text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                      {entry.question_summary || '—'}
                    </p>
                  </div>

                  {/* Regra correta / Gabarito comentado */}
                  <div className="bg-emerald-500/8 border border-emerald-500/25 rounded-xl p-3.5 space-y-1">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                      <Lightbulb className="w-3.5 h-3.5" />
                      Regra correta / Gabarito comentado
                    </div>
                    <p className="text-sm text-emerald-100/95 whitespace-pre-wrap break-words leading-relaxed">
                      {entry.correct_takeaway || '—'}
                    </p>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* Modal Criar/Editar Erro */}
      {modalOpen && (
        <ErrorEntryModal
          userId={userId}
          entry={editingEntry}
          subjects={subjects}
          topics={topics}
          bancaSuggestions={bancaSuggestions}
          onClose={() => setModalOpen(false)}
          onSaved={(saved, isEdit) => {
            setEntries((prev) => {
              if (isEdit) {
                return prev.map((item) => (item.id === saved.id ? saved : item))
              }
              return [saved, ...prev]
            })
            setModalOpen(false)
            showToast(
              'success',
              isEdit ? 'Registro atualizado com sucesso.' : 'Erro registrado no caderno!',
            )
          }}
        />
      )}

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
              <div className="space-y-1 min-w-0">
                <h3 className="font-semibold text-base text-slate-100">Excluir registro</h3>
                <p className="text-sm text-slate-400 break-words">
                  Tem certeza que deseja excluir este erro do Caderno de Erros?
                </p>
                <p className="text-xs text-slate-500 bg-slate-950 border border-slate-800 rounded-lg p-2.5 line-clamp-2 break-words">
                  {deleteTarget.question_summary || 'Registro sem resumo'}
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
                onClick={() => void handleConfirmDelete()}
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

interface ErrorEntryModalProps {
  userId: string
  entry: ErrorNotebookEntry | null
  subjects: Subject[]
  topics: Topic[]
  bancaSuggestions: string[]
  onClose: () => void
  onSaved: (saved: ErrorNotebookEntry, isEdit: boolean) => void
}

function ErrorEntryModal({
  userId,
  entry,
  subjects,
  topics,
  bancaSuggestions,
  onClose,
  onSaved,
}: ErrorEntryModalProps) {
  const isEdit = Boolean(entry)
  const [subjectId, setSubjectId] = useState(entry?.subject_id ?? subjects[0]?.id ?? '')
  const [topicId, setTopicId] = useState(entry?.topic_id ?? '')
  const [reason, setReason] = useState(entry?.reason ?? ERROR_REASON_OPTIONS[0].value)
  const [banca, setBanca] = useState(entry?.banca ?? '')
  const [questionSummary, setQuestionSummary] = useState(entry?.question_summary ?? '')
  const [correctTakeaway, setCorrectTakeaway] = useState(entry?.correct_takeaway ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showEnumHint, setShowEnumHint] = useState(false)

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [saving, onClose])

  const availableTopics = useMemo(() => {
    if (!subjectId) return []
    return topics.filter((t) => t.subject_id === subjectId)
  }, [topics, subjectId])

  const reasonOptions = useMemo(() => {
    if (entry?.reason && !ERROR_REASON_MAP[entry.reason]) {
      return [
        { value: entry.reason, label: `${entry.reason} (valor atual)` },
        ...ERROR_REASON_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
      ]
    }
    return ERROR_REASON_OPTIONS.map((o) => ({ value: o.value, label: o.label }))
  }, [entry])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!supabase) {
      setError('Cliente do Supabase não configurado.')
      return
    }

    const trimmedSummary = questionSummary.trim()
    const trimmedTakeaway = correctTakeaway.trim()
    const trimmedBanca = banca.trim()

    if (!subjectId) {
      setError('Selecione a matéria.')
      return
    }
    if (!reason.trim()) {
      setError('Selecione o motivo do erro.')
      return
    }
    if (!trimmedSummary) {
      setError('Informe o resumo ou enunciado da questão errada.')
      return
    }
    if (!trimmedTakeaway) {
      setError('Informe a regra correta / gabarito comentado.')
      return
    }

    setSaving(true)
    setError(null)
    setShowEnumHint(false)

    if (isEdit && entry) {
      const payload: ErrorNotebookUpdate = {
        subject_id: subjectId,
        topic_id: topicId || null,
        question_summary: trimmedSummary,
        reason: reason.trim(),
        correct_takeaway: trimmedTakeaway,
        banca: trimmedBanca || null,
      }

      const { data, error: updateError } = await supabase
        .from('error_notebook')
        .update(payload)
        .eq('id', entry.id)
        .eq('user_id', userId)
        .select(ERROR_NOTEBOOK_COLUMNS)
        .single()

      if (updateError || !data) {
        console.error('[ErrorEntryModal] Erro ao atualizar registro:', { updateError, payload })
        setShowEnumHint(isEnumError(updateError))
        setError(
          updateError
            ? formatSupabaseError('Erro ao atualizar registro', updateError)
            : 'Não foi possível atualizar o registro.',
        )
        setSaving(false)
        return
      }

      onSaved(data as ErrorNotebookEntry, true)
    } else {
      const payload: ErrorNotebookInsert = {
        user_id: userId,
        subject_id: subjectId,
        topic_id: topicId || null,
        question_summary: trimmedSummary,
        reason: reason.trim(),
        correct_takeaway: trimmedTakeaway,
        banca: trimmedBanca || null,
      }

      const { data, error: insertError } = await supabase
        .from('error_notebook')
        .insert(payload)
        .select(ERROR_NOTEBOOK_COLUMNS)
        .single()

      if (insertError || !data) {
        console.error('[ErrorEntryModal] Erro ao criar registro:', { insertError, payload })
        setShowEnumHint(isEnumError(insertError))
        setError(
          insertError
            ? formatSupabaseError('Erro ao salvar registro', insertError)
            : 'Não foi possível salvar o registro.',
        )
        setSaving(false)
        return
      }

      onSaved(data as ErrorNotebookEntry, false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => {
        if (!saving) onClose()
      }}
    >
      <div
        className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <h3 className="font-semibold text-base text-slate-100">
            {isEdit ? 'Editar Erro' : 'Novo Registro de Erro'}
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
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-slate-300 mb-1.5">Matéria *</label>
              <select
                required
                value={subjectId}
                onChange={(e) => {
                  const nextSubjectId = e.target.value
                  setSubjectId(nextSubjectId)
                  setTopicId('')
                }}
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="">Selecione uma matéria</option>
                {subjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm text-slate-300 mb-1.5">Tópico (opcional)</label>
              <select
                value={topicId}
                onChange={(e) => setTopicId(e.target.value)}
                disabled={!subjectId}
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer disabled:opacity-50"
              >
                <option value="">
                  {!subjectId
                    ? 'Selecione a matéria primeiro'
                    : availableTopics.length === 0
                      ? 'Nenhum tópico nesta matéria'
                      : 'Sem tópico específico'}
                </option>
                {availableTopics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-slate-300 mb-1.5">Motivo do erro *</label>
              <select
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                {reasonOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm text-slate-300 mb-1.5">Banca (opcional)</label>
              <input
                type="text"
                list="banca-suggestions"
                value={banca}
                onChange={(e) => setBanca(e.target.value)}
                placeholder="Ex: CEBRASPE, FGV, FCC..."
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
              <datalist id="banca-suggestions">
                {bancaSuggestions.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>
          </div>

          <div>
            <label className="block text-sm text-slate-300 mb-1.5">
              Resumo / Enunciado da questão errada *
            </label>
            <textarea
              required
              rows={3}
              value={questionSummary}
              onChange={(e) => setQuestionSummary(e.target.value)}
              placeholder="Descreva a questão ou o ponto exato que gerou o erro..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 resize-y"
            />
          </div>

          <div>
            <label className="block text-sm text-slate-300 mb-1.5">
              Regra correta / Gabarito comentado *
            </label>
            <textarea
              required
              rows={3}
              value={correctTakeaway}
              onChange={(e) => setCorrectTakeaway(e.target.value)}
              placeholder="Anote a regra, artigo de lei, exceção ou lógica correta para não errar novamente..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 resize-y"
            />
          </div>

          {error && (
            <div className="text-xs p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-200 space-y-2">
              <p className="font-mono break-words">{error}</p>
              {showEnumHint && (
                <div className="text-[11px] text-amber-200/90 bg-slate-950/80 border border-amber-500/30 rounded-lg p-2.5 space-y-1">
                  <p>
                    O valor selecionado para <code className="text-amber-300">reason</code> não
                    corresponde ao enum do Supabase. Rode no SQL Editor para ver os valores aceitos:
                  </p>
                  <pre className="text-blue-300 overflow-x-auto">{`SELECT enumlabel FROM pg_enum e JOIN pg_type t ON e.enumtypid = t.oid WHERE t.typname = 'mistake_reason';`}</pre>
                </div>
              )}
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
              {isEdit ? 'Salvar alterações' : 'Salvar erro'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
