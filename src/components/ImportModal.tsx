import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react'
import { normalizeKey, parseSubjectTopicCsv, type ParsedSubjectTopic } from '../lib/csvImport'
import { supabase } from '../lib/supabase'
import {
  SUBJECT_COLORS,
  type Subject,
  type SubjectInsert,
  type Topic,
  type TopicInsert,
  type TopicStatus,
} from '../types/database'

interface ImportModalProps {
  open: boolean
  userId: string
  existingSubjects: Subject[]
  existingTopics: Topic[]
  onClose: () => void
  onImported: (summary: {
    createdSubjects: number
    createdTopics: number
    ignoredDuplicates: number
  }) => Promise<void>
}

const EXAMPLE_CSV = `Português;Crase
Português;Concordância Verbal
Direito Constitucional;Direitos Fundamentais
Direito Constitucional;Organização do Estado
Raciocínio Lógico;Tabela Verdade`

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

function calculateLastAccuracy(totalQuestions: number, totalCorrect: number): number {
  if (totalQuestions <= 0) return 0
  return Number(((totalCorrect / totalQuestions) * 100).toFixed(2))
}

function inferInitialStatus(totalQuestions: number, totalCorrect: number): TopicStatus {
  if (totalQuestions <= 0) return 'not_started'
  const accuracy = (totalCorrect / totalQuestions) * 100
  if (totalQuestions >= 30 && accuracy >= 70) return 'review'
  return 'studying'
}

export function ImportModal({
  open,
  userId,
  existingSubjects,
  existingTopics,
  onClose,
  onImported,
}: ImportModalProps) {
  const [rawText, setRawText] = useState('')
  const [defaultExamName, setDefaultExamName] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !importing) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, importing, onClose])

  const parsed = useMemo(() => parseSubjectTopicCsv(rawText), [rawText])

  const preview = useMemo(() => {
    const existingSubjectByKey = new Map<string, Subject>()
    existingSubjects.forEach((subject) => {
      existingSubjectByKey.set(normalizeKey(subject.name), subject)
    })

    const existingTopicKeysBySubjectId = new Map<string, Set<string>>()
    existingTopics.forEach((topic) => {
      const set = existingTopicKeysBySubjectId.get(topic.subject_id) ?? new Set<string>()
      set.add(normalizeKey(topic.name))
      existingTopicKeysBySubjectId.set(topic.subject_id, set)
    })

    const groups = new Map<
      string,
      {
        subjectName: string
        isNewSubject: boolean
        existingSubjectId?: string
        newTopics: ParsedSubjectTopic[]
        existingTopicCount: number
      }
    >()

    let newSubjectsCount = 0
    let newTopicsCount = 0
    let alreadyExistingTopicsCount = 0
    let topicsWithStatsCount = 0

    for (const entry of parsed.entries) {
      const subjectKey = normalizeKey(entry.subject)
      const existingSubject = existingSubjectByKey.get(subjectKey)
      let group = groups.get(subjectKey)

      if (!group) {
        group = {
          subjectName: existingSubject ? existingSubject.name : entry.subject,
          isNewSubject: !existingSubject,
          existingSubjectId: existingSubject?.id,
          newTopics: [],
          existingTopicCount: 0,
        }
        groups.set(subjectKey, group)
        if (!existingSubject) newSubjectsCount += 1
      }

      const topicKey = normalizeKey(entry.topic)
      const alreadyExistsInDb = existingSubject
        ? existingTopicKeysBySubjectId.get(existingSubject.id)?.has(topicKey) ?? false
        : false

      if (alreadyExistsInDb) {
        group.existingTopicCount += 1
        alreadyExistingTopicsCount += 1
      } else {
        group.newTopics.push(entry)
        newTopicsCount += 1
        if (entry.totalQuestions > 0) topicsWithStatsCount += 1
      }
    }

    return {
      groups: Array.from(groups.values()),
      newSubjectsCount,
      newTopicsCount,
      topicsWithStatsCount,
      alreadyExistingTopicsCount,
      totalIgnoredDuplicates: parsed.duplicateCount + alreadyExistingTopicsCount,
    }
  }, [parsed, existingSubjects, existingTopics])

  if (!open) return null

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    setError(null)
    try {
      const text = await file.text()
      setRawText(text)
      setFileName(file.name)
    } catch {
      setError('Não foi possível ler o arquivo selecionado.')
    } finally {
      e.target.value = ''
    }
  }

  async function handleImport() {
    if (!supabase) {
      const msg = 'Cliente do Supabase não inicializado. Verifique o arquivo .env.local.'
      console.error('[ImportModal]', msg)
      setError(msg)
      return
    }
    if (preview.newSubjectsCount === 0 && preview.newTopicsCount === 0) {
      setError('Não há novas matérias ou tópicos para importar.')
      return
    }

    setImporting(true)
    setError(null)

    try {
      // Confirma sessão autenticada real para evitar falha silenciosa por user_id inválido / RLS
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser()

      if (authError || !user) {
        console.error('[ImportModal] Sessão inválida ao importar CSV:', { authError, userIdProp: userId })
        throw new Error(
          authError
            ? formatSupabaseError('Sessão inválida ou expirada', authError)
            : 'Usuário não autenticado. Faça login novamente antes de importar.',
        )
      }

      const activeUserId = user.id

      // Recarrega matérias atuais do usuário para evitar duplicar em caso de retentativa parcial
      const { data: liveSubjects, error: fetchSubjectsError } = await supabase
        .from('subjects')
        .select('id, name')
        .eq('user_id', activeUserId)

      if (fetchSubjectsError) {
        console.error('[ImportModal] Erro ao consultar matérias existentes:', fetchSubjectsError)
        throw new Error(formatSupabaseError('Erro ao verificar matérias existentes', fetchSubjectsError))
      }

      const subjectIdByKey = new Map<string, string>()
      for (const subject of liveSubjects ?? existingSubjects) {
        subjectIdByKey.set(normalizeKey(subject.name), subject.id)
      }

      const missingSubjectGroups = preview.groups.filter(
        (g) => !subjectIdByKey.has(normalizeKey(g.subjectName)),
      )
      let createdSubjectsCount = 0

      if (missingSubjectGroups.length > 0) {
        const examNameValue = defaultExamName.trim() || 'Geral'
        const baseColorOffset = (liveSubjects ?? existingSubjects).length
        const subjectsToInsert: SubjectInsert[] = missingSubjectGroups.map((group, idx) => {
          const colorIndex = (baseColorOffset + idx) % SUBJECT_COLORS.length
          return {
            user_id: activeUserId,
            name: group.subjectName,
            exam_name: examNameValue,
            color: SUBJECT_COLORS[colorIndex].hex,
            weight: 1,
            target_daily_questions: 30,
          }
        })

        const { data: insertedSubjects, error: subjectError } = await supabase
          .from('subjects')
          .insert(subjectsToInsert)
          .select('id, name')

        if (subjectError) {
          console.error('[ImportModal] Erro ao inserir matérias:', {
            error: subjectError,
            payload: subjectsToInsert,
          })
          throw new Error(formatSupabaseError('Erro ao criar matérias', subjectError))
        }

        if (!insertedSubjects || insertedSubjects.length === 0) {
          console.error('[ImportModal] Insert de matérias retornou vazio sem erro (verifique RLS):', {
            payload: subjectsToInsert,
            insertedSubjects,
          })
          throw new Error(
            'Nenhuma matéria foi retornada pelo Supabase após o insert. Verifique as políticas RLS da tabela "subjects".',
          )
        }

        for (const created of insertedSubjects) {
          subjectIdByKey.set(normalizeKey(created.name), created.id)
          createdSubjectsCount += 1
        }
      }

      const topicsToInsert: TopicInsert[] = []
      const unmappedSubjects: string[] = []

      for (const group of preview.groups) {
        const subjectId = subjectIdByKey.get(normalizeKey(group.subjectName))
        if (!subjectId) {
          unmappedSubjects.push(group.subjectName)
          continue
        }

        for (const entry of group.newTopics) {
          const totalQuestions = Math.max(0, Math.round(entry.totalQuestions))
          const totalCorrect =
            totalQuestions > 0
              ? Math.min(Math.max(0, Math.round(entry.totalCorrect)), totalQuestions)
              : 0

          topicsToInsert.push({
            user_id: activeUserId,
            subject_id: subjectId,
            name: entry.topic,
            status: inferInitialStatus(totalQuestions, totalCorrect),
            total_questions: totalQuestions,
            total_correct: totalCorrect,
            last_accuracy: calculateLastAccuracy(totalQuestions, totalCorrect),
            review_interval_days: 1,
            ease_factor: 2.5,
            next_review_date: null,
          })
        }
      }

      if (unmappedSubjects.length > 0) {
        console.error('[ImportModal] Matérias sem ID após insert:', {
          unmappedSubjects,
          subjectIdByKey: Array.from(subjectIdByKey.entries()),
        })
        throw new Error(
          `Não foi possível localizar o ID das seguintes matérias: ${unmappedSubjects.join(', ')}.`,
        )
      }

      let createdTopicsCount = 0
      if (topicsToInsert.length > 0) {
        const { data: insertedTopics, error: topicError } = await supabase
          .from('topics')
          .insert(topicsToInsert)
          .select('id')

        if (topicError) {
          console.error('[ImportModal] Erro ao inserir tópicos:', {
            error: topicError,
            samplePayload: topicsToInsert.slice(0, 3),
            totalCount: topicsToInsert.length,
          })
          throw new Error(formatSupabaseError('Erro ao criar tópicos', topicError))
        }

        if (!insertedTopics || insertedTopics.length === 0) {
          console.error('[ImportModal] Insert de tópicos retornou vazio sem erro (verifique RLS):', {
            samplePayload: topicsToInsert.slice(0, 3),
            insertedTopics,
          })
          throw new Error(
            'Nenhum tópico foi retornado pelo Supabase após o insert. Verifique as políticas RLS da tabela "topics".',
          )
        }

        createdTopicsCount = insertedTopics.length
      }

      await onImported({
        createdSubjects: createdSubjectsCount,
        createdTopics: createdTopicsCount,
        ignoredDuplicates: preview.totalIgnoredDuplicates,
      })

      setRawText('')
      setDefaultExamName('')
      setFileName(null)
      onClose()
    } catch (err) {
      console.error('[ImportModal] Falha na importação em lote:', err)
      setError(
        err instanceof Error
          ? err.message
          : `Erro inesperado durante a importação: ${String(err)}`,
      )
    } finally {
      setImporting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!importing) onClose()
      }}
    >
      <div
        className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-blue-600/15 text-blue-400">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-base text-slate-100">
                Importação rápida (CSV / Texto)
              </h3>
              <p className="text-xs text-slate-400">
                Aceita <code className="text-slate-200">Matéria;Tópico</code> ou a planilha do
                Google Sheets (<code className="text-slate-200">Sessão, Matéria, Assunto / Bateria...</code>)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
            aria-label="Fechar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Concurso / Edital padrão para novas matérias (opcional)
              </label>
              <input
                type="text"
                value={defaultExamName}
                onChange={(e) => setDefaultExamName(e.target.value)}
                placeholder="Ex: Polícia Federal, TRT, INSS..."
                className="w-full px-3.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv,.txt"
                className="hidden"
                onChange={handleFileChange}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sm text-slate-200 transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                Subir .csv
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-300">
                Linhas para importar{' '}
                {fileName && <span className="text-blue-400 font-normal">({fileName})</span>}
              </label>
              <button
                type="button"
                onClick={() => {
                  setRawText(EXAMPLE_CSV)
                  setFileName(null)
                  setError(null)
                }}
                className="text-xs text-blue-400 hover:text-blue-300 transition cursor-pointer"
              >
                Carregar exemplo
              </button>
            </div>
            <textarea
              rows={7}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value)
                setError(null)
              }}
              placeholder={`Português;Crase\nPortuguês;Concordância Verbal\n\nou cole o CSV da planilha (Sessão, Matéria, Tipo, Assunto / Bateria (Estudo Reverso), Meta, Questões, Acertos, ...)`}
              className="w-full px-3.5 py-3 rounded-xl bg-slate-950 border border-slate-700 text-sm font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 resize-y"
            />
            <p className="mt-1.5 text-[11px] text-slate-500">
              Detecta automaticamente o cabeçalho com <code className="text-slate-400">Sessão</code>{' '}
              e <code className="text-slate-400">Matéria</code> (importando também{' '}
              <code className="text-slate-400">Questões</code> e{' '}
              <code className="text-slate-400">Acertos</code>, ignorando títulos, linhas vazias e
              totais).
            </p>
          </div>

          {(parsed.entries.length > 0 || parsed.invalidLines.length > 0 || parsed.skippedMetaRows > 0) && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  {parsed.format === 'sheets'
                    ? 'Planilha Google Sheets detectada'
                    : 'Formato simples (Matéria;Tópico)'}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/30">
                  {preview.newSubjectsCount}{' '}
                  {preview.newSubjectsCount === 1 ? 'nova matéria' : 'novas matérias'}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  {preview.newTopicsCount}{' '}
                  {preview.newTopicsCount === 1 ? 'novo tópico' : 'novos tópicos'}
                </span>
                {preview.topicsWithStatsCount > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                    {preview.topicsWithStatsCount} com questões/acertos
                  </span>
                )}
                {parsed.mergedStatsCount > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/30">
                    {parsed.mergedStatsCount}{' '}
                    {parsed.mergedStatsCount === 1 ? 'sessão somada' : 'sessões somadas'}
                  </span>
                )}
                {preview.totalIgnoredDuplicates > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                    {preview.totalIgnoredDuplicates}{' '}
                    {preview.totalIgnoredDuplicates === 1
                      ? 'duplicado ignorado'
                      : 'duplicados ignorados'}
                  </span>
                )}
                {parsed.skippedMetaRows > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                    {parsed.skippedMetaRows}{' '}
                    {parsed.skippedMetaRows === 1
                      ? 'linha auxiliar ignorada'
                      : 'linhas auxiliares ignoradas'}
                  </span>
                )}
                {parsed.invalidLines.length > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    {parsed.invalidLines.length}{' '}
                    {parsed.invalidLines.length === 1 ? 'linha inválida' : 'linhas inválidas'}
                  </span>
                )}
                {parsed.skippedHeader && parsed.format === 'simple' && (
                  <span className="px-2.5 py-1 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                    Cabeçalho ignorado
                  </span>
                )}
              </div>

              {preview.groups.length > 0 && (
                <div className="max-h-44 overflow-y-auto space-y-2 pr-1">
                  {preview.groups.map((group) => (
                    <div
                      key={group.subjectName}
                      className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-medium text-slate-200">{group.subjectName}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] border ${
                            group.isNewSubject
                              ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          {group.isNewSubject ? 'Nova matéria' : 'Existente'}
                        </span>
                      </div>
                      <div className="text-slate-400 flex flex-wrap gap-1.5">
                        {group.newTopics.map((entry) => (
                          <span
                            key={entry.topic}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300"
                          >
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>{entry.topic}</span>
                            {entry.totalQuestions > 0 && (
                              <span className="text-[10px] text-emerald-200/80 font-mono">
                                ({entry.totalCorrect}/{entry.totalQuestions})
                              </span>
                            )}
                          </span>
                        ))}
                        {group.existingTopicCount > 0 && (
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-500">
                            +{group.existingTopicCount} já{' '}
                            {group.existingTopicCount === 1 ? 'cadastrado' : 'cadastrados'}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {parsed.invalidLines.length > 0 && (
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 p-3 space-y-1">
                  <p className="text-xs font-medium text-amber-300">
                    Linhas ignoradas por formato inválido:
                  </p>
                  <ul className="text-[11px] text-amber-200/80 space-y-0.5 max-h-24 overflow-y-auto font-mono">
                    {parsed.invalidLines.slice(0, 10).map((item) => (
                      <li key={`${item.lineNumber}-${item.content}`}>
                        Linha {item.lineNumber}: {item.content}
                      </li>
                    ))}
                    {parsed.invalidLines.length > 10 && (
                      <li>... e mais {parsed.invalidLines.length - 10} linhas.</li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Banner de erro fixo fora da área com scroll para nunca passar despercebido */}
        {error && (
          <div
            role="alert"
            className="mx-6 mb-3 flex items-start gap-2.5 text-xs p-3.5 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 max-h-36 overflow-y-auto"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <div className="space-y-0.5 break-words min-w-0">
              <p className="font-semibold text-red-300">Falha ao importar para o Supabase</p>
              <p className="font-mono text-[11px] leading-relaxed text-red-200/95">{error}</p>
            </div>
          </div>
        )}

        <div className="px-6 py-4 border-t border-slate-800 flex items-center justify-end gap-2.5 bg-slate-900">
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="px-4 py-2 rounded-lg text-sm text-slate-300 hover:bg-slate-800 transition cursor-pointer disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={importing || (preview.newSubjectsCount === 0 && preview.newTopicsCount === 0)}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed text-sm font-medium text-white transition flex items-center gap-2 cursor-pointer"
          >
            {importing && <Loader2 className="w-4 h-4 animate-spin" />}
            Importar{' '}
            {preview.newTopicsCount > 0 || preview.newSubjectsCount > 0
              ? `(${preview.newTopicsCount} tópicos)`
              : ''}
          </button>
        </div>
      </div>
    </div>
  )
}
