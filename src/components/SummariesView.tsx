import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { format, parseISO } from 'date-fns'
import {
  AlertCircle,
  Eye,
  FileText,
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
  type Subject,
  type Summary,
  type SummaryInsert,
  type SummaryUpdate,
  type Topic,
} from '../types/database'

interface SummariesViewProps {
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

const SUMMARY_COLUMNS =
  'id, user_id, subject_id, topic_id, title, content_markdown, updated_at, created_at'
const SUBJECT_COLUMNS = 'id, user_id, name, exam_name, color, weight, target_daily_questions'
const TOPIC_COLUMNS =
  'id, user_id, subject_id, name, status, total_questions, total_correct, last_accuracy, review_interval_days, ease_factor, next_review_date, last_studied_at'

function formatDate(dateStr: string): string {
  try {
    return format(parseISO(dateStr), 'dd/MM/yyyy HH:mm')
  } catch {
    return dateStr
  }
}

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index} className="font-semibold text-slate-100">{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index} className="rounded bg-slate-950 border border-slate-800 px-1.5 py-0.5 text-blue-300 text-xs">{part.slice(1, -1)}</code>
    }
    return <span key={index}>{part}</span>
  })
}

function MarkdownPreview({ markdown }: { markdown: string }) {
  const lines = markdown.split('\n')
  const nodes: ReactNode[] = []
  let listItems: string[] = []

  const flushList = (key: number) => {
    if (!listItems.length) return
    nodes.push(
      <ul key={`list-${key}`} className="list-disc pl-5 space-y-1 text-slate-300">
        {listItems.map((item, index) => <li key={index}>{renderInline(item)}</li>)}
      </ul>,
    )
    listItems = []
  }

  lines.forEach((line, index) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      listItems.push(trimmed.slice(2))
      return
    }
    flushList(index)
    if (!trimmed) {
      nodes.push(<div key={`space-${index}`} className="h-2" />)
    } else if (trimmed.startsWith('### ')) {
      nodes.push(<h3 key={index} className="text-base font-semibold text-slate-100 mt-3">{renderInline(trimmed.slice(4))}</h3>)
    } else if (trimmed.startsWith('## ')) {
      nodes.push(<h2 key={index} className="text-lg font-bold text-slate-100 mt-4">{renderInline(trimmed.slice(3))}</h2>)
    } else if (trimmed.startsWith('# ')) {
      nodes.push(<h1 key={index} className="text-xl font-bold text-slate-100 mt-4">{renderInline(trimmed.slice(2))}</h1>)
    } else {
      nodes.push(<p key={index} className="text-sm leading-6 text-slate-300">{renderInline(trimmed)}</p>)
    }
  })
  flushList(lines.length)

  return <div className="space-y-1">{nodes}</div>
}

export function SummariesView({ userId, refreshKey = 0 }: SummariesViewProps) {
  const [summaries, setSummaries] = useState<Summary[]>([])
  const [subjects, setSubjects] = useState<Subject[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [search, setSearch] = useState('')
  const [subjectFilter, setSubjectFilter] = useState('all')
  const [topicFilter, setTopicFilter] = useState('all')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Summary | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Summary | null>(null)
  const [deleting, setDeleting] = useState(false)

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

    const [summariesRes, subjectsRes, topicsRes] = await Promise.all([
      supabase.from('summaries').select(SUMMARY_COLUMNS).eq('user_id', userId).order('updated_at', { ascending: false }),
      supabase.from('subjects').select(SUBJECT_COLUMNS).eq('user_id', userId).order('name', { ascending: true }),
      supabase.from('topics').select(TOPIC_COLUMNS).eq('user_id', userId).order('name', { ascending: true }),
    ])

    const collected: string[] = []
    if (summariesRes.error) collected.push(formatSupabaseError('Erro ao carregar resumos', summariesRes.error))
    if (subjectsRes.error) collected.push(formatSupabaseError('Erro ao carregar matérias', subjectsRes.error))
    if (topicsRes.error) collected.push(formatSupabaseError('Erro ao carregar tópicos', topicsRes.error))

    if (!summariesRes.error) setSummaries((summariesRes.data ?? []) as Summary[])
    if (!subjectsRes.error) setSubjects((subjectsRes.data ?? []) as Subject[])
    if (!topicsRes.error) setTopics((topicsRes.data ?? []) as Topic[])
    setError(collected.length ? collected.join('\n') : null)
    setLoading(false)
    setRefreshing(false)
  }, [userId])

  useEffect(() => {
    void loadData()
  }, [loadData, refreshKey])

  useEffect(() => {
    if (topicFilter !== 'all' && !topics.some((topic) => topic.id === topicFilter)) setTopicFilter('all')
  }, [topics, topicFilter])

  const subjectById = useMemo(() => new Map(subjects.map((subject) => [subject.id, subject])), [subjects])
  const topicById = useMemo(() => new Map(topics.map((topic) => [topic.id, topic])), [topics])
  const filteredSummaries = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('pt-BR')
    return summaries.filter((summary) => {
      if (subjectFilter !== 'all' && summary.subject_id !== subjectFilter) return false
      if (topicFilter !== 'all' && summary.topic_id !== topicFilter) return false
      if (query && !`${summary.title} ${summary.content_markdown}`.toLocaleLowerCase('pt-BR').includes(query)) return false
      return true
    })
  }, [summaries, search, subjectFilter, topicFilter])

  const topicsForFilter = topicFilter === 'all'
    ? (subjectFilter === 'all' ? topics : topics.filter((topic) => topic.subject_id === subjectFilter))
    : topics

  async function deleteSummary() {
    if (!deleteTarget || !supabase) return
    setDeleting(true)
    const { error: deleteError } = await supabase
      .from('summaries')
      .delete()
      .eq('id', deleteTarget.id)
      .eq('user_id', userId)
    if (deleteError) {
      setError(formatSupabaseError('Erro ao excluir resumo', deleteError))
    } else {
      setSummaries((prev) => prev.filter((item) => item.id !== deleteTarget.id))
      setDeleteTarget(null)
      showToast('success', 'Resumo excluído.')
    }
    setDeleting(false)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-2xl font-bold">Resumos</h1><p className="text-sm text-slate-400 mt-1">Escreva, visualize e organize resumos em Markdown.</p></div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void loadData(true)} disabled={loading || refreshing} className="p-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 disabled:opacity-50" title="Atualizar dados"><RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} /></button>
          <button type="button" onClick={() => { setEditing(null); setModalOpen(true) }} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium"><Plus className="w-4 h-4" /> Novo resumo</button>
        </div>
      </div>

      {toast && <div className={`rounded-xl border px-4 py-3 text-sm ${toast.type === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-red-500/30 bg-red-500/10 text-red-300'}`}>{toast.text}</div>}
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300 whitespace-pre-line"><div className="flex items-center gap-2"><AlertCircle className="w-4 h-4" /> {error}</div><button type="button" onClick={() => void loadData(true)} className="mt-3 px-3 py-1.5 rounded-lg bg-slate-800 text-slate-200">Tentar novamente</button></div>}

      <div className="grid md:grid-cols-[1fr_220px_220px] gap-3">
        <div className="relative"><Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar resumos..." className="w-full pl-9 pr-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm outline-none focus:border-blue-500" /></div>
        <select value={subjectFilter} onChange={(event) => { setSubjectFilter(event.target.value); setTopicFilter('all') }} className="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm"><option value="all">Todas as matérias</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select>
        <select value={topicFilter} onChange={(event) => setTopicFilter(event.target.value)} className="px-3 py-2.5 rounded-lg bg-slate-900 border border-slate-800 text-sm"><option value="all">Todos os tópicos</option>{topicsForFilter.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</select>
      </div>

      {loading ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 flex items-center justify-center gap-2 text-slate-400"><Loader2 className="w-5 h-5 animate-spin" /> Carregando resumos...</div>
      ) : filteredSummaries.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-10 text-center"><FileText className="w-9 h-9 text-slate-600 mx-auto mb-3" /><p className="font-medium">Nenhum resumo encontrado</p><p className="text-sm text-slate-400 mt-1">Ajuste os filtros ou crie um novo resumo.</p></div>
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {filteredSummaries.map((summary) => (
            <article key={summary.id} className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><h2 className="font-semibold truncate">{summary.title}</h2><p className="text-xs text-slate-500 mt-1">Atualizado em {formatDate(summary.updated_at)}</p></div><div className="flex gap-1 shrink-0"><button type="button" onClick={() => { setEditing(summary); setModalOpen(true) }} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-blue-400" title="Editar"><Pencil className="w-4 h-4" /></button><button type="button" onClick={() => setDeleteTarget(summary)} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-red-400" title="Excluir"><Trash2 className="w-4 h-4" /></button></div></div>
              <p className="text-sm text-slate-400 line-clamp-3">{summary.content_markdown || 'Sem conteúdo.'}</p>
              <div className="flex flex-wrap gap-2 text-xs"><span className="px-2 py-1 rounded-md bg-slate-800 text-slate-300">{subjectById.get(summary.subject_id)?.name ?? 'Matéria'}</span>{summary.topic_id && <span className="px-2 py-1 rounded-md bg-slate-800 text-slate-300">{topicById.get(summary.topic_id)?.name}</span>}</div>
            </article>
          ))}
        </div>
      )}

      {modalOpen && <SummaryModal userId={userId} summary={editing} subjects={subjects} topics={topics} onClose={() => setModalOpen(false)} onSaved={(saved, isEdit) => { setSummaries((prev) => isEdit ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev]); setModalOpen(false); showToast('success', isEdit ? 'Resumo atualizado.' : 'Resumo criado.') }} />}
      {deleteTarget && <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4"><div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-5"><h2 className="font-bold">Excluir resumo?</h2><p className="text-sm text-slate-400 mt-2">{deleteTarget.title}</p><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setDeleteTarget(null)} className="px-4 py-2 rounded-lg bg-slate-800 text-sm">Cancelar</button><button type="button" disabled={deleting} onClick={() => void deleteSummary()} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-sm disabled:opacity-50">{deleting ? 'Excluindo...' : 'Excluir'}</button></div></div></div>}
    </div>
  )
}

function SummaryModal({ userId, summary, subjects, topics, onClose, onSaved }: {
  userId: string
  summary: Summary | null
  subjects: Subject[]
  topics: Topic[]
  onClose: () => void
  onSaved: (summary: Summary, isEdit: boolean) => void
}) {
  const [subjectId, setSubjectId] = useState(summary?.subject_id ?? '')
  const [topicId, setTopicId] = useState(summary?.topic_id ?? '')
  const [title, setTitle] = useState(summary?.title ?? '')
  const [content, setContent] = useState(summary?.content_markdown ?? '')
  const [view, setView] = useState<'edit' | 'preview'>('edit')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const filteredTopics = topics.filter((topic) => topic.subject_id === subjectId)

  async function save() {
    if (!supabase) return
    if (!subjectId) { setError('Selecione uma matéria.'); return }
    if (!title.trim()) { setError('Informe o título do resumo.'); return }
    if (!content.trim()) { setError('Informe o conteúdo do resumo.'); return }
    setSaving(true)
    setError(null)

    if (summary) {
      const payload: SummaryUpdate = { subject_id: subjectId, topic_id: topicId || null, title: title.trim(), content_markdown: content.trim(), updated_at: new Date().toISOString() }
      const { data, error: updateError } = await supabase.from('summaries').update(payload).eq('id', summary.id).eq('user_id', userId).select(SUMMARY_COLUMNS).single()
      if (updateError || !data) { setError(updateError ? formatSupabaseError('Erro ao atualizar resumo', updateError) : 'Não foi possível atualizar o resumo.'); setSaving(false); return }
      onSaved(data as Summary, true)
    } else {
      const payload: SummaryInsert = { user_id: userId, subject_id: subjectId, topic_id: topicId || null, title: title.trim(), content_markdown: content.trim() }
      const { data, error: insertError } = await supabase.from('summaries').insert(payload).select(SUMMARY_COLUMNS).single()
      if (insertError || !data) { setError(insertError ? formatSupabaseError('Erro ao criar resumo', insertError) : 'Não foi possível criar o resumo.'); setSaving(false); return }
      onSaved(data as Summary, false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl max-h-[92vh] flex flex-col">
        <div className="p-5 border-b border-slate-800 flex items-center justify-between"><h2 className="font-bold">{summary ? 'Editar resumo' : 'Novo resumo'}</h2><button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-slate-800 text-slate-400"><X className="w-4 h-4" /></button></div>
        <div className="p-5 space-y-4 overflow-y-auto">
          {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
          <div className="grid sm:grid-cols-2 gap-3"><div><label className="block text-xs text-slate-400 mb-1.5">Matéria *</label><select value={subjectId} onChange={(event) => { setSubjectId(event.target.value); setTopicId('') }} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm"><option value="">Selecione</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></div><div><label className="block text-xs text-slate-400 mb-1.5">Tópico</label><select value={topicId} onChange={(event) => setTopicId(event.target.value)} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm"><option value="">Nenhum</option>{filteredTopics.map((topic) => <option key={topic.id} value={topic.id}>{topic.name}</option>)}</select></div></div>
          <div><label className="block text-xs text-slate-400 mb-1.5">Título *</label><input value={title} onChange={(event) => setTitle(event.target.value)} className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm" /></div>
          <div className="flex gap-2"><button type="button" onClick={() => setView('edit')} className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${view === 'edit' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300'}`}><Pencil className="w-4 h-4" /> Editar</button><button type="button" onClick={() => setView('preview')} className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${view === 'preview' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-300'}`}><Eye className="w-4 h-4" /> Visualizar</button></div>
          {view === 'edit' ? (
            <textarea value={content} onChange={(event) => setContent(event.target.value)} rows={14} placeholder={'# Título\n\n- Item 1\n- Item 2\n\nTexto com **negrito** e `código`.'} className="w-full px-3 py-3 rounded-lg bg-slate-950 border border-slate-800 text-sm font-mono resize-y" />
          ) : (
            <div className="min-h-72 max-h-96 overflow-y-auto rounded-lg bg-slate-950 border border-slate-800 p-4">{content.trim() ? <MarkdownPreview markdown={content} /> : <p className="text-sm text-slate-500">Nada para visualizar.</p>}</div>
          )}
        </div>
        <div className="p-5 border-t border-slate-800 flex justify-end gap-2"><button type="button" onClick={onClose} className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm">Cancelar</button><button type="button" onClick={() => void save()} disabled={saving} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-medium disabled:opacity-50">{saving ? 'Salvando...' : 'Salvar'}</button></div>
      </div>
    </div>
  )
}
