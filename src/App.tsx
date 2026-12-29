import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Auth } from './components/Auth'
import { DashboardView } from './components/DashboardView'
import { ErrorNotebookView } from './components/ErrorNotebookView'
import { FlashcardsView } from './components/FlashcardsView'
import { SavedLessonsView } from './components/SavedLessonsView'
import { SummariesView } from './components/SummariesView'
import { SubjectsManager } from './components/SubjectsManager'
import { TimerView } from './components/TimerView'
import { supabase, supabaseConfigError } from './lib/supabase'
import {
  DEFAULT_TIMER_STATE,
  formatDurationHMS,
  getElapsedMs,
  getElapsedSeconds,
  loadTimerState,
  saveTimerState,
  type TimerState,
} from './lib/timerStorage'
import type { SessionType } from './types/database'
import {
  LayoutDashboard,
  BookOpen,
  Timer,
  AlertTriangle,
  Layers,
  PlayCircle,
  FileText,
  LogOut,
  Target,
} from 'lucide-react'

type Tab = 'today' | 'subjects' | 'timer' | 'errors' | 'flashcards' | 'lessons' | 'summaries'

const NAV_ITEMS: { id: Tab; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'today', label: 'Hoje (Agenda)', icon: LayoutDashboard },
  { id: 'subjects', label: 'Matérias & Tópicos', icon: BookOpen },
  { id: 'timer', label: 'Cronômetro & Questões', icon: Timer },
  { id: 'errors', label: 'Caderno de Erros', icon: AlertTriangle },
  { id: 'flashcards', label: 'Flashcards', icon: Layers },
  { id: 'lessons', label: 'Aulas Salvas', icon: PlayCircle },
  { id: 'summaries', label: 'Resumos', icon: FileText },
]

export function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(() => Boolean(supabase))
  const [activeTab, setActiveTab] = useState<Tab>('today')
  const [subjectsViewMode, setSubjectsViewMode] = useState<'list' | 'kanban'>('list')
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0)
  const [subjectsRefreshKey, setSubjectsRefreshKey] = useState(0)
  const [errorsRefreshKey, setErrorsRefreshKey] = useState(0)
  const [flashcardsRefreshKey, setFlashcardsRefreshKey] = useState(0)
  const [lessonsRefreshKey, setLessonsRefreshKey] = useState(0)
  const [summariesRefreshKey, setSummariesRefreshKey] = useState(0)
  const [timerState, setTimerState] = useState<TimerState>(() => loadTimerState())
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    saveTimerState(timerState)
  }, [timerState])

  useEffect(() => {
    if (!timerState.isRunning) return
    const id = window.setInterval(() => {
      setNowMs(Date.now())
    }, 500)
    return () => window.clearInterval(id)
  }, [timerState.isRunning])

  const elapsedSeconds = getElapsedSeconds(timerState, nowMs)

  const handleUpdateTimer = useCallback((patch: Partial<TimerState>) => {
    setTimerState((prev) => ({ ...prev, ...patch }))
  }, [])

  const handleStartTimer = useCallback(() => {
    const now = Date.now()
    setNowMs(now)
    setTimerState((prev) =>
      prev.isRunning ? prev : { ...prev, isRunning: true, startedAtMs: now },
    )
  }, [])

  const handlePauseTimer = useCallback(() => {
    const now = Date.now()
    setNowMs(now)
    setTimerState((prev) => {
      if (!prev.isRunning) return prev
      return {
        ...prev,
        isRunning: false,
        startedAtMs: null,
        accumulatedMs: getElapsedMs(prev, now),
      }
    })
  }, [])

  const handleResetTimer = useCallback(() => {
    setNowMs(Date.now())
    setTimerState((prev) => ({
      ...DEFAULT_TIMER_STATE,
      subjectId: prev.subjectId,
      topicId: prev.topicId,
      sessionType: prev.sessionType,
    }))
  }, [])

  const handleStartStudyFromDashboard = useCallback(
    (selection: { subjectId: string; topicId: string; sessionType: SessionType }) => {
      setTimerState((prev) => ({
        ...prev,
        subjectId: selection.subjectId,
        topicId: selection.topicId,
        sessionType: selection.sessionType,
      }))
      setSubjectsViewMode('list')
      setActiveTab('timer')
    },
    [],
  )

  useEffect(() => {
    if (!supabase) return

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => {
        setSession(session)
        setLoading(false)
      })
      .catch(() => {
        setLoading(false)
      })

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session)
    })

    return () => subscription.unsubscribe()
  }, [])

  if (!supabase) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-slate-900 border border-amber-500/30 rounded-2xl p-8 shadow-xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/15 text-amber-400 rounded-xl">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight">Configuração do Supabase pendente</h1>
              <p className="text-xs text-slate-400">Concurso OS</p>
            </div>
          </div>

          <p className="text-sm text-slate-300">
            {supabaseConfigError ?? 'Não foi possível inicializar o cliente do Supabase.'}
          </p>

          <div className="text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-lg p-4 space-y-2">
            <p className="text-slate-400">
              Crie o arquivo <code className="text-slate-100">.env.local</code> na raiz do projeto com:
            </p>
            <pre className="text-blue-300 overflow-x-auto">{`VITE_SUPABASE_URL=https://seu-projeto.supabase.co\nVITE_SUPABASE_ANON_KEY=sua-anon-key-aqui`}</pre>
            <p className="text-slate-400">
              Depois, reinicie o servidor de desenvolvimento (<code className="text-slate-100">npm run dev</code>).
            </p>
          </div>
        </div>
      </div>
    )
  }

  const client = supabase

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center text-sm">
        Carregando...
      </div>
    )
  }

  if (!session) return <Auth />

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* Menu lateral */}
      <aside className="w-64 bg-slate-900 border-r border-slate-800 flex flex-col">
        <div className="p-5 border-b border-slate-800 flex items-center gap-2.5">
          <Target className="w-6 h-6 text-blue-500" />
          <span className="font-bold text-lg tracking-tight">Concurso OS</span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const isActive = activeTab === item.id
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id)
                  if (item.id === 'today') {
                    setDashboardRefreshKey((k) => k + 1)
                  } else if (item.id === 'subjects') {
                    setSubjectsRefreshKey((k) => k + 1)
                  } else if (item.id === 'errors') {
                    setErrorsRefreshKey((k) => k + 1)
                  } else if (item.id === 'flashcards') {
                    setFlashcardsRefreshKey((k) => k + 1)
                  } else if (item.id === 'lessons') {
                    setLessonsRefreshKey((k) => k + 1)
                  } else if (item.id === 'summaries') {
                    setSummariesRefreshKey((k) => k + 1)
                  }
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-sm transition cursor-pointer ${
                  isActive
                    ? 'bg-blue-600/15 text-blue-400 font-medium'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'timer' && (timerState.isRunning || elapsedSeconds > 0) && (
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md tabular-nums shrink-0 ${
                      timerState.isRunning
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {formatDurationHMS(elapsedSeconds)}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        <div className="p-3 border-t border-slate-800">
          <div className="px-3 py-2 text-xs text-slate-500 truncate">{session.user.email}</div>
          <button
            onClick={() => client.auth.signOut()}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm text-slate-400 hover:bg-slate-800 hover:text-red-400 transition cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sair
          </button>
        </div>
      </aside>

      {/* Conteúdo principal */}
      <main className="flex-1 p-6 lg:p-8 overflow-y-auto">
        <div
          className={`mx-auto transition-all ${
            activeTab === 'subjects' && subjectsViewMode === 'kanban'
              ? 'max-w-7xl'
              : 'max-w-5xl'
          }`}
        >
          {activeTab === 'today' ? (
            <DashboardView
              userId={session.user.id}
              refreshKey={dashboardRefreshKey}
              onStartStudy={handleStartStudyFromDashboard}
              onNavigateToSubjects={() => {
                setSubjectsRefreshKey((k) => k + 1)
                setActiveTab('subjects')
              }}
            />
          ) : activeTab === 'subjects' ? (
            <SubjectsManager
              userId={session.user.id}
              refreshKey={subjectsRefreshKey}
              onStartStudy={handleStartStudyFromDashboard}
              onViewModeChange={setSubjectsViewMode}
            />
          ) : activeTab === 'timer' ? (
            <TimerView
              userId={session.user.id}
              timerState={timerState}
              elapsedSeconds={elapsedSeconds}
              onUpdateTimer={handleUpdateTimer}
              onStart={handleStartTimer}
              onPause={handlePauseTimer}
              onReset={handleResetTimer}
              onSessionSaved={() => {
                setSubjectsRefreshKey((k) => k + 1)
                setDashboardRefreshKey((k) => k + 1)
              }}
            />
          ) : activeTab === 'errors' ? (
            <ErrorNotebookView
              userId={session.user.id}
              refreshKey={errorsRefreshKey}
              onStartStudy={handleStartStudyFromDashboard}
            />
          ) : activeTab === 'flashcards' ? (
            <FlashcardsView
              userId={session.user.id}
              refreshKey={flashcardsRefreshKey}
            />
          ) : activeTab === 'lessons' ? (
            <SavedLessonsView
              userId={session.user.id}
              refreshKey={lessonsRefreshKey}
            />
          ) : activeTab === 'summaries' ? (
            <SummariesView
              userId={session.user.id}
              refreshKey={summariesRefreshKey}
            />
          ) : (
            <>
              <h2 className="text-2xl font-bold mb-2">
                {NAV_ITEMS.find((i) => i.id === activeTab)?.label}
              </h2>
              <p className="text-slate-400 text-sm">
                Autenticado com sucesso! No próximo passo vamos dar vida a este módulo conectado ao Supabase.
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  )
}

export default App
