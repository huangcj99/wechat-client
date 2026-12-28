import { useCallback, useEffect, useRef, useState } from 'react'
import { BriefcaseBusiness, FileDown, MessageCircle, MessagesSquare, RefreshCw, Settings2, Sparkles, Star, Users, UsersRound, X } from 'lucide-react'
import { Context, getState, rpc, setWorkspace, PlatformMark, type Page } from './api'
import { Accounts, ImportDialog } from './Accounts'
import { Drafts, Inbox } from './Inbox'
import { Assistant, Notes, Tasks } from './Work'
import { Settings } from './Settings'
import { Button } from './components/ui/button'
import { Contacts, Favorites } from './Contacts'
import type { PublicState } from '../shared/types'
import { flushComposer, forgetComposer } from './composer'

export default function App() {
  const [state, setState] = useState<PublicState | null>(null)
  const [error, setError] = useState('')
  const [page, setPage] = useState<Page>('inbox')
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState<string | null>(null)
  const [profileOpen, setProfileOpen] = useState(false)
  const [importing, setImporting] = useState<{ accountId?: string } | null>(null)
  const [toasts, setToasts] = useState<{ id: number; message: string; error?: boolean }[]>([])
  const sequence = useRef(0)
  const generation = useRef(0)

  const notify = useCallback((message: string, isError = false) => {
    const id = ++sequence.current
    setToasts(t => [...t.slice(-3), { id, message, error: isError }])
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), isError ? 7000 : 3500)
  }, [])

  const refresh = useCallback(async () => {
    const current = ++generation.current
    try {
      const next = await getState()
      if (current !== generation.current) return
      setWorkspace(next.demo)
      setState(prev => prev && prev.demo === next.demo && prev.revision === next.revision
        && prev.serverErrors.join() === next.serverErrors.join() ? prev : next)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), 1200)
    return () => clearInterval(timer)
  }, [refresh])

  const run = useCallback(async <T,>(action: string, input: Record<string, unknown> = {}, success?: string): Promise<T | undefined> => {
    try {
      if (action === 'demo.reset' || action === 'account.delete') await flushComposer()
      const result = await rpc<T>(action, input)
      if (action === 'demo.reset') forgetComposer(true)
      if (action === 'account.delete') forgetComposer(false)
      await refresh()
      if (success) notify(success)
      return result
    } catch (e) {
      notify((e as Error).message, true)
      await refresh()
      return undefined
    }
  }, [notify, refresh])

  const copy = useCallback(async (value: string) => {
    try {
      if (window.desktop) await window.desktop.copy(value)
      else await navigator.clipboard.writeText(value)
      notify('已复制')
      return true
    } catch {
      notify('复制失败，请手动选择并复制内容。', true)
      return false
    }
  }, [notify])

  async function switchWorkspace(demo: boolean) {
    await flushComposer()
    const r = await run('workspace.switch', { demo })
    if (r) {
      forgetComposer(!demo)
      setSelected(null)
      setFilter('all')
      setPage('inbox')
    }
  }

  if (!state) return <div className="startup">
    <div className="brand-icon"><MessagesSquare size={25} /></div>
    <h1>消息工作台</h1>
    {error ? <><p className="error-text">{error}</p><Button onClick={() => void refresh()}>重试</Button></> : <p className="muted">正在打开工作区…</p>}
  </div>

  const unread = state.conversations.filter(c => !c.archived && !c.muted).reduce((n, c) => n + c.unread, 0)
  const pending = state.drafts.filter(d => d.status === 'pending' || d.status === 'failed').length
  const nav: { id: Page; label: string; icon: typeof MessageCircle; count?: number }[] = [
    { id: 'inbox', label: '聊天', icon: MessageCircle, count: unread },
    { id: 'contacts', label: '通讯录', icon: Users },
    { id: 'favorites', label: '收藏', icon: Star },
    { id: 'work', label: '工作台', icon: BriefcaseBusiness, count: pending },
    { id: 'assistant', label: 'AI 助手', icon: Sparkles },
  ]
  const selectedAccount = state.accounts.find(a => a.id === filter)
  const activeAccount = page === 'inbox'
    ? state.accounts.find(a => a.id === state.conversations.find(c => c.id === selected)?.accountId) ?? selectedAccount
    : undefined
  const wecom = activeAccount?.platform === 'wecom' || (page === 'inbox' && filter === 'wecom')

  const openConversation = (id: string) => {
    const conversation = state.conversations.find(c => c.id === id)
    const account = state.accounts.find(a => a.id === conversation?.accountId)
    if (conversation && filter !== 'all' && filter !== conversation.accountId && filter !== account?.platform) setFilter('all')
    setSelected(id)
    setPage('inbox')
    if (state.conversations.find(c => c.id === id)?.unread) void run('conversation.update', { id, read: true })
  }

  const workPages: { id: Page; label: string }[] = [
    { id: 'tasks', label: '待办' },
    { id: 'notes', label: '笔记' },
    { id: 'drafts', label: `待确认回复${pending ? ` (${pending})` : ''}` },
  ]
  const isWork = ['work', 'tasks', 'notes', 'drafts'].includes(page)

  return <Context.Provider value={{
    state, run, notify, copy, openConversation, navigate: setPage,
    openImport: accountId => setImporting({ accountId }),
  }}>
    <div className={`app-shell client-shell ${wecom ? 'theme-wecom' : ''} ${window.desktop && state.platform === 'darwin' ? 'mac' : ''}`}>
      <aside className="sidebar client-rail">
        <button className="rail-profile" title="切换账号" aria-label="切换账号" aria-expanded={profileOpen} onClick={() => setProfileOpen(v => !v)}>
          <span className="rail-avatar">{selectedAccount ? Array.from(selectedAccount.name)[0] : '我'}</span>
        </button>
        <nav aria-label="主导航">
          {nav.map(n => {
            const active = page === n.id || (n.id === 'work' && isWork)
            return <button key={n.id} title={n.label} aria-label={n.label} aria-current={active ? 'page' : undefined}
              className={`rail-item ${active ? 'active' : ''}`} onClick={() => { setPage(n.id === 'work' ? 'tasks' : n.id); setProfileOpen(false) }}>
              <n.icon size={23} strokeWidth={1.8} />
              <span>{n.label}</span>
              {!!n.count && <b>{n.count > 99 ? '99+' : n.count}</b>}
            </button>
          })}
        </nav>
        <div className="rail-bottom">
          <button title="导入聊天记录" aria-label="导入聊天记录" className="rail-item" onClick={() => setImporting({})}><FileDown size={21} /><span>导入</span></button>
          <button title="账号管理" aria-label="账号管理" className={`rail-item ${page === 'accounts' ? 'active' : ''}`} onClick={() => setPage('accounts')}><UsersRound size={21} /><span>账号</span></button>
          <button title="设置" aria-label="设置" className={`rail-item ${page === 'settings' ? 'active' : ''}`} onClick={() => setPage('settings')}><Settings2 size={21} /><span>设置</span></button>
        </div>
      </aside>

      {profileOpen && <div className="account-switch-backdrop" onClick={() => setProfileOpen(false)}>
        <div className="account-switch" role="dialog" aria-label="切换账号" onClick={e => e.stopPropagation()}>
          <div className="account-switch-title">切换账号</div>
          <button className={filter === 'all' ? 'active' : ''} onClick={() => { setFilter('all'); setSelected(null); setPage('inbox'); setProfileOpen(false) }}>
            <MessagesSquare size={20} /><span>全部账号</span>
          </button>
          {state.accounts.map(a => <button key={a.id} className={filter === a.id ? 'active' : ''} onClick={() => {
            setFilter(a.id); setSelected(null); setPage('inbox'); setProfileOpen(false)
          }}>
            <PlatformMark platform={a.platform} small />
            <span>{a.name}</span>
            <small>{a.platform === 'wechat' ? '微信' : '企业微信'}</small>
          </button>)}
          <div className="account-switch-footer">
            <button onClick={() => { setPage('accounts'); setProfileOpen(false) }}><Users size={18} /><span>管理账号</span></button>
            <button onClick={() => { setProfileOpen(false); void switchWorkspace(!state.demo) }}>
              <RefreshCw size={17} /><span>{state.demo ? '进入我的工作区' : '查看演示数据'}</span>
            </button>
          </div>
        </div>
      </div>}

      <main className="main">
        {!state.demo && <div className="mobile-workspace"><span>我的工作区</span><button onClick={() => void switchWorkspace(true)}>查看演示</button></div>}
        {state.demo && <div className="demo-banner"><span>演示数据 · 消息不会发送到微信或企业微信</span><button onClick={() => void switchWorkspace(false)}>进入我的工作区</button></div>}
        {error && <div className="error-banner" role="alert">与本地服务的连接中断：{error}</div>}
        {state.serverErrors.map(e => <div className="error-banner" key={e} role="alert">{e}</div>)}
        {isWork && <div className="work-tabs" aria-label="工作台">
          {workPages.map(w => <button key={w.id} className={page === w.id || (page === 'work' && w.id === 'tasks') ? 'active' : ''} onClick={() => setPage(w.id)}>{w.label}</button>)}
        </div>}
        <div className="main-content" key={state.demo ? 'demo' : 'real'}>
          {page === 'inbox' && <Inbox filter={filter} setFilter={setFilter} selected={selected} setSelected={setSelected} />}
          {page === 'contacts' && <Contacts />}
          {page === 'favorites' && <Favorites />}
          {page === 'drafts' && <Drafts />}
          {(page === 'tasks' || page === 'work') && <Tasks />}
          {page === 'notes' && <Notes />}
          {page === 'assistant' && <Assistant />}
          {page === 'accounts' && <Accounts />}
          {page === 'settings' && <Settings />}
        </div>
      </main>
      <div className="toasts" aria-live="polite">
        {toasts.map(t => <div key={t.id} className={`toast ${t.error ? 'error' : ''}`} role={t.error ? 'alert' : 'status'}>
          <span>{t.message}</span><button aria-label="关闭提示" onClick={() => setToasts(all => all.filter(x => x.id !== t.id))}><X size={14} /></button>
        </div>)}
      </div>
      {importing && <ImportDialog accountId={importing.accountId} onClose={() => setImporting(null)} />}
    </div>
  </Context.Provider>
}
