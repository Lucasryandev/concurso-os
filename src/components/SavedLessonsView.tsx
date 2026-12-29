import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import {
  type SavedLesson,
  type SavedLessonInsert,
  type SavedLessonUpdate,
  type Subject,
  type Topic,
} from '../types/database'

interface SavedLessonsViewProps {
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

const LESSON_COLUMNS =
  'id, user_id, subject_id, topic_id, title, url, estimated_minutes, is_watched, notes, created_at'
const SUBJECT_COLUMNS = 'id, user_id, name, exam_name, color, weight, target_daily_questions'
const TOPIC_COLUMNS =
  'id, user_id, subject_id, name, status, total_questions, total_correct, last_accuracy, review_interval_days, ease_factor, next_review_date, last_studied_at'

export function SavedLessonsView({ userId, refreshKey = 0 }: SavedLessonsViewProps) {
  const [lessons, setLessons] = useState<SavedLesson[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'watched'>('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<SavedLesson | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<SavedLesson | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)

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

    const [lessonsRes, subjectsRes, topicsRes] = await Promise.all([
      supabase.from('saved_lessons').select(LESSON_COLUMNS).eq('user_id', userId).order('created_at', { ascending: false }),
      supabase.from('subjects').select(SUBJECT_COLUMNS).eq('user_id', userId).order('name', { ascending: true }),
      supabase.from('topics').select(TOPIC_COLUMNS).eq('user_id', userId).order('name', { ascending: true }),
    ])

    const collected: string[] = []
    if (lessonsRes.error) collected.push(formatSupabaseError('Erro ao carregar aulas', lessonsRes.error))
    if (subjectsRes.error) collected.push(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
    if (topicsRes.error) collected.push(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))

    if (!lessonsRes.error) setLessons((lessonsRes.data ?? []) as SavedLesson[])
    if (!subjectsRes.error) setSubjects((subjectsRes.data ?? []) as Subject[])
    if (!topicsRes.error) setTopics((topicsRes.data ?? []) as Topic[])
    setError(collected.length ? collected.join('\n') : null)
    setLoading(false)
    setRefreshing(false)
  }, [userId])

  useEffect(() => {
    void loadData()
  }, [loadData, refreshKey])

  const subjectById = useMemo(() => new Map(subjects.map((subject) => [subject.id, subject])), [subjects])
  const topicById = useMemo(() => new Map(topics.map((topic) => [topic.id, topic])), [topics])
  const filteredLessons = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('pt-BR')
    return lessons.filter((lesson) => {
      if (subjectFilter !== 'all' && lesson.subject_id !== subjectFilter) return false
      if (statusFilter === 'pending' && lesson.is_watched) return false
      if (statusFilter === 'watched' && !lesson.is_watched) return false
      if (query && !`${lesson.title} ${lesson.notes ?? ''} ${lesson.url}`.toLocaleLowerCase('pt-BR').includes(query)) return false
      return true
    })
  }, [lessons, search, subjectFilter, statusFilter])

  async function toggleWatched(lesson: SavedLesson) {
    if (!supabase) return
    setTogglingId(lesson.id)
    const payload: SavedLessonUpdate = {
      subject_id: lesson.subject_id,
      topic_id: lesson.topic_id,
      title: lesson.title,
      url: lesson.url,
      estimated_minutes: lesson.estimated_minutes,
      is_watched: !lesson.is_watched,
      notes: lesson.notes,
    }
    const { data, error: updateError } = await supabase
      .from('saved_lessons')
      .update(payload)
      .eq('id', lesson.id)
      .eq('user_id', userId)
      .select(LESSON_COLUMNS)
      .single()
    if (updateError || !data) {
      setError(updateError ? formatSupabaseError('Erro ao atualizar aula', updateError) : 'Não foi possível atualizar a aula.')
    } else {
      setLessons((prev) => prev.map((item) => item.id === lesson.id ? (data as SavedLesson) : item))
      showToast('success', !lesson.is_watched ? 'Aula marcada como assistida.' : 'Aula marcada como pendente.')
    }
    setTogglingId(null)
  }

  async function deleteLesson() {
    if (!deleteTarget || !supabase) return
    setDeleting(true)
    const { error: deleteError } = await supabase
      .from('saved_lessons')
      .delete()
      .eq('id', deleteTarget.id)
      .eq('user_id', userId)
    if (deleteError) {
      setError(formatSupabaseError('Erro ao excluir aula', deleteError))
    } else {
      setLessons((prev) => prev.filter((item) => item.id !== deleteTarget.id))
      setDeleteTarget(null)
      showToast('success', 'Aula excluída.')
    }
    setDeleting(false)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-2xl font-bold">Aulas Salvas</h1><p className="text-sm text-slate-400 mt-1">Organize videoaulas e links de estudo.</p></div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void loadData(true)} disabled={loading || refreshing} className="p-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 disabled:opacity-50" title="Atualizar dados"><RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} /></button>
          <button type="button" onClick={() => { setEditing(null); setModalOpen(true) }} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium"><Plus className="w-4 h-4" /> Nova aula</button>
        </div>
      </div>

      {toast && <div className={`rounded-xl border px-4 py-3 text-sm ${toast.type === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-300'}`}>{toast.text}</div>}
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300 whitespace-pre-line"><div className="flex items-center gap-2"><AlertCircle className="w-4 h-4" /> {error}</div><button type="button" onClick={() => void loadData(true)} className="mt-3 px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200">Tentar novamente</button></div>}

      <div className="grid md:grid-cols-[1fr_220px_220px] gap-3">
        <div className="relative"><Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar aulas..." className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm outline-none focus:border-blue-500" /></div>
        <select value={subjectFilter} onChange={(event) => setSubjectFilter(event.target.value)} className="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm"><option value="all">Todas as matérias</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select>
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | 'pending' | 'watched')} className="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm"><option value="all">Todas</option><option value="pending">Pendentes</option><option value="watched">Assistidas</option></select>
      </div>

      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 flex items-center justify-center gap-2 text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /> Carregando aulas...</div>
      ) : filteredLessons.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 text-center"><PlayCircle className="w-9 h-9 text-slate-600 mx-auto mb-3" /><p className="font-medium">Nenhuma aula encontrada</p><p className="text-sm text-slate-400 mt-1">Ajuste os filtros ou adicione uma nova aula.</p></div>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {filteredLessons.map((lesson) => (
            <article key={lesson.id} className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><button type="button" disabled={togglingId === lesson.id} onClick={() => void toggleWatched(lesson)} className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${lesson.is_watched ? 'bg-emerald-500 border-emerald-500 text-slate-950' : 'border-slate-600 hover:border-blue-400'}`} title={lesson.is_watched ? 'Marcar como pendente' : 'Marcar como assistida'}>{lesson.is_watched && <CheckCircle2 className="w-3.5 h-3.5" />}</button><h2 className="font-semibold truncate">{lesson.title}</h2></div>
                  {lesson.notes && <p className="text-sm text-slate-400 mt-2 line-clamp-2">{lesson.notes}</p>}
                </div>
                <div className="flex gap-1 shrink-0"><button type="button" onClick={() => { setEditing(lesson); setModalOpen(true) }} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-blue-400" title="Editar"><Pencil className="w-4 h-4" /></button><button type="button" onClick={() => setDeleteTarget(lesson)} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-red-400" title="Excluir"><Trash2 className="w-4 h-4" /></button></div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2 py-1 rounded-md bg-slate-800 text-slate-300">{subjectById.get(lesson.subject_id)?.name ?? 'Matéria'}</span>
                {lesson.topic_id && <span className="px-2 py-1 rounded-md bg-slate-800 text-slate-300">{topicById.get(lesson.topic_id)?.name}</span>}
                {lesson.estimated_minutes !== null && <span className="text-slate-400">{lesson.estimated_minutes} min</span>}
                <a href={lesson.url} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1.5 text-blue-400 hover:text-blue-300">Abrir aula <ExternalLink className="w-3.5 h-3.5" /></a>
              </div>
            </article>
          ))}
        </div>
      )}

      {modalOpen && <LessonModal userId={userId} lesson={editing} subjects={subjects} topics={topics} onClose={() => setModalOpen(false)} onSaved={(saved, isEdit) => { setLessons((prev) => isEdit ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev]); setModalOpen(false); showToast('success', isEdit ? 'Aula atualizada.' : 'Aula criada.') }} />}
      {deleteTarget && <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"><div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5"><h2 className="font-bold">Excluir aula?</h2><p className="text-sm text-slate-400 mt-2">{deleteTarget.title}</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setDeleteTarget(null)} className="px-4 py-2 rounded-lg bg-slate-800 text-sm">Cancelar</button><button type="button" disabled={deleting} onClick={() => void deleteLesson()} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-sm disabled:opacity-50">{deleting ? 'Excluindo...' : 'Excluir'}</button></div></div></div>}
    </div>
  )
}

function LessonModal({ userId, lesson, subjects, topics, onClose, onSaved }: {
  userId: string
  lesson: SavedLesson | null
  subjects: Subject[]
  topics: Topic[]
  onClose: () => void
  onSaved: (lesson: SavedLesson, isEdit: boolean) => void
}) {
  const [subjectId, setSubjectId] = useState(lesson?.subject_id ?? '')
  const [topicId, setTopicId] = useState(lesson?.topic_id ?? '')
  const [title, setTitle] = useState(lesson?.title ?? '')
  const [url, setUrl] = useState(lesson?.url ?? '')
  const [minutes, setMinutes] = useState(lesson?.estimated_minutes?.toString() ?? '')
  const [notes, setNotes] = useState(lesson?.notes ?? '')
  const [isWatched, setIsWatched] = useState(lesson?.is_watched ?? false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const filteredTopics = topics.filter((topic) => topic.subject_id === subjectId)

  async function save() {
    if (!supabase) return
    if (!subjectId) { setError('Selecione uma matéria.'); return }
    if (!title.trim()) { setError('Informe o título da aula.'); return }
    if (!url.trim()) { setError('Informe a URL da aula.'); return }
    const parsedMinutes = minutes.trim() === '' ? null : Number.parseInt(minutes, 10)
    if (parsedMinutes !== null && (!Number.isFinite(parsedMinutes) || parsedMinutes < 0)) { setError('O tempo estimado deve ser um número válido.'); return }
    setSaving(true)
    setError(null)

    if (lesson) {
      const payload: SavedLessonUpdate = { subject_id: subjectId, topic_id: topicId || null, title: title.trim(), url: url.trim(), estimated_minutes: parsedMinutes, is_watched: isWatched, notes: notes.trim() || null }
      const { data, error: updateError } = await supabase.from('saved_lessons').update(payload).eq('id', lesson.id).eq('user_id', userId).select(LESSON_COLUMNS).single()
      if (updateError || !data) { setError(updateError ? formatSupabaseError('Erro ao atualizar aula', updateError) : 'Não foi possível atualizar a aula.'); setSaving(false); return }
      onSaved(data as SavedLesson, true)
    } else {
      const payload: SavedLessonInsert = { user_id: userId, subject_id: subjectId, topic_id: topicId || null, title: title.trim(), url: url.trim(), estimated_minutes: parsedMinutes, is_watched: isWatched, notes: notes.trim() || null }
      const { data, error: insertError } = await supabase.from('saved_lessons').insert(payload).select(LESSON_COLUMNS).single()
      if (insertError || !data) { setError(insertError ? formatSupabaseError('Erro ao criar aula', insertError) : 'Não foi possível criar a aula.'); setSaving(false); return }
      onSaved(data as SavedLesson, false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl">
        <div className="p-5 border-b border-slate-800 flex items-center justify-between"><h2 className="font-bold">{lesson ? 'Editar aula' : 'Nova aula'}</h2><button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400"><X className="w-4 h-4" /></button></div>
        <div className="p-5 space-y-4">
          {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
          <div className="grid sm:grid-cols-2 gap-3"><div><label className="block text-xs text-slate-400 mb-1.5">Matéria *</label><select value={subjectId} onChange={(event) => { setSubjectId(event.target.value); setTopicId('') }} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm"><option value="">Selecione</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></div><div><label className="block text-xs text-slate-400 mb-1.5">Tópico</label><select value={topicId} onChange={(event) => setTopicId(event.target.value)} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm"><option value="">Nenhum</option>{filteredTopics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</select></div></div>
          <div><label className="block text-xs text-slate-400 mb-1.5">Título *</label><input value={title} onChange={(event) => setTitle(event.target.value)} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm" /></div>
          <div className="grid sm:grid-cols-[1fr_160px] gap-3"><div><label className="block text-xs text-slate-400 mb-1.5">URL *</label><input value={url} onChange={(event) => setUrl(event.target.value)} type="url" className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm" /></div><div><label className="block text-xs text-slate-400 mb-1.5">Tempo (min)</label><input value={minutes} onChange={(event) => setMinutes(event.target.value)} type="number" min="0" className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm" /></div></div>
          <div><label className="block text-xs text-slate-400 mb-1.5">Notas</label><textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows={4} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm resize-y" /></div>
          <label className="inline-flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={isWatched} onChange={(event) => setIsWatched(event.target.checked)} className="accent-emerald-500" /> Aula assistida</label>
        </div>
        <div className="p-5 border-t border-slate-800 flex justify-end gap-2"><button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm">Cancelar</button><button type="button" onClick={() => void save()} disabled={saving} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium disabled:opacity-50">{saving ? 'Salvando...' : 'Salvar'}</button></div>
      </div>
    </div>
  )
}
