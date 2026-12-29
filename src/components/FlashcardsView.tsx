import { useCallback, useEffect, useMemo, useState } from 'react'
import { format, parseISO } from 'date-fns'
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  type ErrorNotebookEntry,
  type Flashcard,
  type FlashcardInsert,
  type FlashcardUpdate,
  type Subject,
  type Topic,
} from '../types/database'

interface FlashcardsViewProps {
  userId: string
  refreshKey?: number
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

function todayISO(): string {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function dateAfter(days: number): string {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + days)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function formatDate(dateStr: string): string {
  try {
    return format(parseISO(dateStr), 'dd/MM/yyyy')
  } catch {
    return dateStr
  }
}

const CARD_COLUMNS =
  'id, user_id, subject_id, topic_id, error_id, front, back, interval_days, ease_factor, repetitions, next_review_date, created_at'
const SUBJECT_COLUMNS = 'id, user_id, name, exam_name, color, weight, target_daily_questions'
const TOPIC_COLUMNS =
  'id, user_id, subject_id, name, status, total_questions, total_correct, last_accuracy, review_interval_days, ease_factor, next_review_date, last_studied_at'

export function FlashcardsView({ userId, refreshKey = 0 }: FlashcardsViewProps) {
  const [cards, setCards] = useState<Flashcard[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [errors, setErrors] = useState<ErrorNotebookEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'due'>('all')
  const [mode, setMode] = useState<'manage' | 'study'>('manage')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Flashcard | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Flashcard | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [studyIndex, setStudyIndex] = useState(0)
  const [answerVisible, setAnswerVisible] = useState(false)
  const [evaluating, setEvaluating] = useState(false)

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text })
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4500)
    return () => window.clearTimeout(timer)
  }, [toast])

  const loadData = useCallback(async (manual = false) => {
    if (!supabase) {
      setError('Cliente do Supabase não configurado.')
      setLoading(false)
      return
    }
    if (manual) setRefreshing(true)
    else setLoading(true)
    setError(null)

    const [cardsRes, subjectsRes, topicsRes, errorsRes] = await Promise.all([
      supabase.from('flashcards').select(CARD_COLUMNS).eq('user_id', userId).order('next_review_date', { ascending: true }),
      supabase.from('subjects').select(SUBJECT_COLUMNS).eq('user_id', userId).order('name', { ascending: true }),
      supabase.from('topics').select(TOPIC_COLUMNS).eq('user_id', userId).order('name', { ascending: true }),
      supabase.from('error_notebook').select('id, user_id, subject_id, topic_id, question_summary, reason, correct_takeaway, banca, created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
    ])

    const collected: string[] = []
    if (cardsRes.error) collected.push(formatSupabaseError('Erro ao carregar flashcards', cardsRes.error))
    if (subjectsRes.error) collected.push(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
    if (topicsRes.error) collected.push(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))
    if (errorsRes.error) collected.push(formatSupabaseError('Erro ao carregar caderno de erros', errorsRes.error))

    if (!cardsRes.error) setCards((cardsRes.data ?? []) as Flashcard[])
    if (!subjectsRes.error) setSubjects((subjectsRes.data ?? []) as Subject[])
    if (!topicsRes.error) setTopics((topicsRes.data ?? []) as Topic[])
    if (!errorsRes.error) setErrors((errorsRes.data ?? []) as ErrorNotebookEntry[])
    setError(collected.length ? collected.join('\n') : null)
    setLoading(false)
    setRefreshing(false)
  }, [userId])

  useEffect(() => {
    void loadData()
  }, [loadData, refreshKey])

  const dueCards = useMemo(
    () => cards.filter((card) => card.next_review_date <= todayISO()),
    [cards],
  )
  const filteredCards = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('pt-BR')
    return cards.filter((card) => {
      if (subjectFilter !== 'all' && card.subject_id !== subjectFilter) return false
      if (statusFilter === 'due' && card.next_review_date > todayISO()) return false
      if (query && !`${card.front} ${card.back}`.toLocaleLowerCase('pt-BR').includes(query)) return false
      return true
    })
  }, [cards, search, subjectFilter, statusFilter])

  const subjectById = useMemo(() => new Map(subjects.map((subject) => [subject.id, subject])), [subjects])
  const topicById = useMemo(() => new Map(topics.map((topic) => [topic.id, topic])), [topics])

  useEffect(() => {
    if (studyIndex >= dueCards.length) setStudyIndex(0)
  }, [dueCards.length, studyIndex])

  function openCreate() {
    setEditing(null)
    setModalOpen(true)
  }

  async function deleteCard() {
    if (!deleteTarget || !supabase) return
    setDeleting(true)
    const { error: deleteError } = await supabase
      .from('flashcards')
      .delete()
      .eq('id', deleteTarget.id)
      .eq('user_id', userId)
    if (deleteError) {
      setError(formatSupabaseError('Erro ao excluir flashcard', deleteError))
      setDeleting(false)
      return
    }
    setCards((prev) => prev.filter((card) => card.id !== deleteTarget.id))
    setDeleteTarget(null)
    setDeleting(false)
    showToast('success', 'Flashcard excluído.')
  }

  async function evaluateCard(card: Flashcard, grade: 'again' | 'hard' | 'good' | 'easy') {
    if (!supabase) return
    setEvaluating(true)
    let repetitions = card.repetitions
    let easeFactor = Number(card.ease_factor)
    let intervalDays = card.interval_days

    if (grade === 'again') {
      repetitions = 0
      intervalDays = 1
      easeFactor = Math.max(1.3, easeFactor - 0.2)
    } else if (grade === 'hard') {
      repetitions += 1
      easeFactor = Math.max(1.3, easeFactor - 0.15)
      intervalDays = Math.max(1, Math.round(Math.max(intervalDays, 1) * 1.2))
    } else if (grade === 'good') {
      repetitions += 1
      intervalDays = repetitions <= 1 ? 1 : repetitions === 2 ? 6 : Math.max(1, Math.round(intervalDays * easeFactor))
    } else {
      repetitions += 1
      easeFactor += 0.15
      intervalDays = repetitions <= 1 ? 4 : Math.max(1, Math.round(intervalDays * easeFactor * 1.3))
    }

    const payload: FlashcardUpdate = {
      subject_id: card.subject_id,
      topic_id: card.topic_id,
      error_id: card.error_id,
      front: card.front,
      back: card.back,
      interval_days: intervalDays,
      ease_factor: Number(easeFactor.toFixed(2)),
      repetitions,
      next_review_date: dateAfter(intervalDays),
    }
    const { data, error: updateError } = await supabase
      .from('flashcards')
      .update(payload)
      .eq('id', card.id)
      .eq('user_id', userId)
      .select(CARD_COLUMNS)
      .single()

    if (updateError || !data) {
      setError(updateError ? formatSupabaseError('Erro ao atualizar revisão', updateError) : 'Não foi possível atualizar a revisão.')
    } else {
      setCards((prev) => prev.map((item) => item.id === card.id ? (data as Flashcard) : item))
      setAnswerVisible(false)
      setStudyIndex((prev) => prev + 1)
      showToast('success', 'Revisão registrada.')
    }
    setEvaluating(false)
  }

  const activeStudyCard = dueCards[studyIndex] ?? null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Flashcards</h1>
          <p className="text-sm text-slate-400 mt-1">Memorização ativa com repetição espaçada.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void loadData(true)} disabled={loading || refreshing} className="p-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 disabled:opacity-50" title="Atualizar dados">
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          {mode === 'manage' && (
            <button type="button" onClick={openCreate} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium">
              <Plus className="w-4 h-4" /> Novo flashcard
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className={`rounded-xl border px-4 py-3 text-sm ${toast.type === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-300'}`}>
          {toast.text}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300 whitespace-pre-line">
          <div className="flex items-center gap-2"><AlertCircle className="w-4 h-4" /> {error}</div>
          <button type="button" onClick={() => void loadData(true)} className="mt-3 px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200">Tentar novamente</button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={() => setMode('manage')} className={`rounded-xl border p-4 text-left ${mode === 'manage' ? 'border-blue-500/40 bg-blue-500/10' : 'border-slate-800 bg-slate-900'}`}>
          <div className="flex items-center gap-2 font-semibold"><Layers className="w-4 h-4 text-blue-400" /> Gerenciar</div>
          <p className="text-xs text-slate-400 mt-1">{cards.length} cards cadastrados</p>
        </button>
        <button type="button" onClick={() => { setMode('study'); setStudyIndex(0); setAnswerVisible(false) }} className={`rounded-xl border p-4 text-left ${mode === 'study' ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-slate-800 bg-slate-900'}`}>
          <div className="flex items-center gap-2 font-semibold"><Brain className="w-4 h-4 text-emerald-400" /> Estudar / Revisar</div>
          <p className="text-xs text-slate-400 mt-1">{dueCards.length} cards para hoje</p>
        </button>
      </div>

      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 flex items-center justify-center gap-2 text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /> Carregando flashcards...</div>
      ) : mode === 'study' ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 min-h-72">
          {!activeStudyCard ? (
            <div className="h-60 flex flex-col items-center justify-center text-center">
              <CheckCircle2 className="w-10 h-10 text-emerald-400 mb-3" />
              <h2 className="font-semibold text-lg">Nada para revisar agora</h2>
              <p className="text-sm text-slate-400 mt-1">Você concluiu os cards vencidos.</p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Card {studyIndex + 1} de {dueCards.length}</span>
                <span>{subjectById.get(activeStudyCard.subject_id)?.name}</span>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-6 min-h-36">
                <p className="text-xs uppercase tracking-wide text-slate-500 mb-3">Frente</p>
                <p className="text-lg font-medium whitespace-pre-wrap">{activeStudyCard.front}</p>
                {answerVisible && (
                  <div className="mt-5 pt-5 border-t border-slate-800">
                    <p className="text-xs uppercase tracking-wide text-slate-500 mb-3">Verso</p>
                    <p className="text-slate-200 whitespace-pre-wrap">{activeStudyCard.back}</p>
                  </div>
                )}
              </div>
              {!answerVisible ? (
                <button type="button" onClick={() => setAnswerVisible(true)} className="w-full py-3 rounded-lg bg-blue-600 hover:bg-blue-500 font-medium">Mostrar resposta</button>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button type="button" disabled={evaluating} onClick={() => void evaluateCard(activeStudyCard, 'again')} className="py-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20">Errei</button>
                  <button type="button" disabled={evaluating} onClick={() => void evaluateCard(activeStudyCard, 'hard')} className="py-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20">Difícil</button>
                  <button type="button" disabled={evaluating} onClick={() => void evaluateCard(activeStudyCard, 'good')} className="py-3 rounded-lg border border-blue-500/30 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20">Bom</button>
                  <button type="button" disabled={evaluating} onClick={() => void evaluateCard(activeStudyCard, 'easy')} className="py-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20">Fácil</button>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="grid md:grid-cols-[1fr_220px_220px] gap-3">
            <div className="relative"><Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar frente ou verso..." className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm outline-none focus:border-blue-500" /></div>
            <select value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)} className="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm"><option value="all">Todas as matérias</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | 'due')} className="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm"><option value="all">Todos</option><option value="due">Para revisar hoje</option></select>
          </div>
          {filteredCards.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 text-center"><Layers className="w-9 h-9 text-slate-600 mx-auto mb-3" /><p className="font-medium">Nenhum flashcard encontrado</p><p className="text-sm text-slate-400 mt-1">Ajuste os filtros ou crie um novo card.</p></div>
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {filteredCards.map((card) => (
                <article key={card.id} className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="font-medium line-clamp-2">{card.front}</p><p className="text-sm text-slate-400 mt-1 line-clamp-2">{card.back}</p></div>
                    <div className="flex gap-1 shrink-0"><button type="button" onClick={() => { setEditing(card); setModalOpen(true) }} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-blue-400" title="Editar"><Pencil className="w-4 h-4" /></button><button type="button" onClick={() => setDeleteTarget(card)} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-red-400" title="Excluir"><Trash2 className="w-4 h-4" /></button></div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs text-slate-400">
                    <span className="px-2 py-1 rounded-md bg-slate-800">{subjectById.get(card.subject_id)?.name ?? 'Matéria'}</span>
                    {card.topic_id && <span className="px-2 py-1 rounded-md bg-slate-800">{topicById.get(card.topic_id)?.name}</span>}
                    <span className={`px-2 py-1 rounded-md ${card.next_review_date <= todayISO() ? 'bg-amber-500/15 text-amber-300' : 'bg-slate-800'}`}>Revisão: {formatDate(card.next_review_date)}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {modalOpen && <FlashcardModal userId={userId} card={editing} subjects={subjects} topics={topics} errorEntries={errors} onClose={() => setModalOpen(false)} onSaved={(saved, isEdit) => { setCards((prev) => isEdit ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev]); setModalOpen(false); showToast('success', isEdit ? 'Flashcard atualizado.' : 'Flashcard criado.') }} />}
      {deleteTarget && <ConfirmDelete target={deleteTarget} deleting={deleting} onCancel={() => setDeleteTarget(null)} onConfirm={() => void deleteCard()} />}
    </div>
  )
}

function FlashcardModal({ userId, card, subjects, topics, errorEntries, onClose, onSaved }: {
  userId: string
  card: Flashcard | null
  subjects: Subject[]
  topics: Topic[]
  errorEntries: ErrorNotebookEntry[]
  onClose: () => void
  onSaved: (card: Flashcard, isEdit: boolean) => void
}) {
  const [subjectId, setSubjectId] = useState(card?.subject_id ?? '')
  const [topicId, setTopicId] = useState(card?.topic_id ?? '')
  const [errorId, setErrorId] = useState(card?.error_id ?? '')
  const [front, setFront] = useState(card?.front ?? '')
  const [back, setBack] = useState(card?.back ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const filteredTopics = topics.filter((topic) => topic.subject_id === subjectId)

  async function save() {
    if (!supabase) return
    if (!subjectId) { setError('Selecione uma matéria.'); return }
    if (!front.trim() || !back.trim()) { setError('Preencha frente e verso.') ; return }
    setSaving(true)
    setError(null)

    if (card) {
      const payload: FlashcardUpdate = { subject_id: subjectId, topic_id: topicId || null, error_id: errorId || null, front: front.trim(), back: back.trim(), interval_days: card.interval_days, ease_factor: card.ease_factor, repetitions: card.repetitions, next_review_date: card.next_review_date }
      const { data, error: updateError } = await supabase.from('flashcards').update(payload).eq('id', card.id).eq('user_id', userId).select(CARD_COLUMNS).single()
      if (updateError || !data) { setError(updateError ? formatSupabaseError('Erro ao atualizar flashcard', updateError) : 'Não foi possível atualizar.'); setSaving(false); return }
      onSaved(data as Flashcard, true)
    } else {
      const payload: FlashcardInsert = { user_id: userId, subject_id: subjectId, topic_id: topicId || null, error_id: errorId || null, front: front.trim(), back: back.trim(), interval_days: 0, ease_factor: 2.5, repetitions: 0, next_review_date: todayISO() }
      const { data, error: insertError } = await supabase.from('flashcards').insert(payload).select(CARD_COLUMNS).single()
      if (insertError || !data) { setError(insertError ? formatSupabaseError('Erro ao criar flashcard', insertError) : 'Não foi possível criar.'); setSaving(false); return }
      onSaved(data as Flashcard, false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl">
        <div className="p-5 border-b border-slate-800 flex items-center justify-between"><h2 className="font-bold">{card ? 'Editar flashcard' : 'Novo flashcard'}</h2><button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400"><X className="w-4 h-4" /></button></div>
        <div className="p-5 space-y-4">
          {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
          <div className="grid sm:grid-cols-2 gap-3">
            <div><label className="block text-xs text-slate-400 mb-1.5">Matéria *</label><select value={subjectId} onChange={(event) => { setSubjectId(event.target.value); setTopicId('') }} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm"><option value="">Selecione</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></div>
            <div><label className="block text-xs text-slate-400 mb-1.5">Tópico</label><select value={topicId} onChange={(event) => setTopicId(event.target.value)} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm"><option value="">Nenhum</option>{filteredTopics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</select></div>
          </div>
          <div><label className="block text-xs text-slate-400 mb-1.5">Caderno de erro vinculado</label><select value={errorId} onChange={(event) => setErrorId(event.target.value)} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm"><option value="">Nenhum</option>{errorEntries.filter((entry) => !subjectId || entry.subject_id === subjectId).map((entry) => <option key={entry.id} value={entry.id}>{entry.question_summary.slice(0, 80)}</option>)}</select></div>
          <div><label className="block text-xs text-slate-400 mb-1.5">Frente *</label><textarea value={front} onChange={(event) => setFront(event.target.value)} rows={3} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm resize-y" /></div>
          <div><label className="block text-xs text-slate-400 mb-1.5">Verso *</label><textarea value={back} onChange={(event) => setBack(event.target.value)} rows={4} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm resize-y" /></div>
        </div>
        <div className="p-5 border-t border-slate-800 flex justify-end gap-2"><button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm">Cancelar</button><button type="button" onClick={() => void save()} disabled={saving} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium disabled:opacity-50">{saving ? 'Salvando...' : 'Salvar'}</button></div>
      </div>
    </div>
  )
}

function ConfirmDelete({ target, deleting, onCancel, onConfirm }: { target: Flashcard; deleting: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5">
        <h2 className="font-bold">Excluir flashcard?</h2><p className="text-sm text-slate-400 mt-2 line-clamp-3">{target.front}</p>
        <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={onCancel} className="px-4 py-2 rounded-lg bg-slate-800 text-sm">Cancelar</button><button type="button" disabled={deleting} onClick={onConfirm} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-sm disabled:opacity-50">{deleting ? 'Excluindo...' : 'Excluir'}</button></div>
      </div>
    </div>
  )
}
