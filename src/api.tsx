import { createContext, useContext, type ReactNode } from 'react'
import type { Account, Platform, PublicState } from '../shared/types.ts'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog'

export interface Desktop {
  token: string
  chooseFolder: () => Promise<string>
  copy: (value: string) => Promise<void>
  readClipboard: () => Promise<string>
  openClient: (platform: Platform) => Promise<void>
  openStorage: (accountId: string) => Promise<void>
}

declare global {
  interface Window { desktop?: Desktop }
}

let token = ''
let workspace = 'real'

export function setWorkspace(demo: boolean) { workspace = demo ? 'demo' : 'real' }

async function session() {
  if (token) return token
  if (window.desktop) {
    token = window.desktop.token
    return token
  }
  const res = await fetch('/api/session', { method: 'POST', headers: { 'X-Workbench': '1' } })
  if (!res.ok) throw new Error('无法连接本地工作台，请通过 Mac 应用打开。')
  token = (await res.json() as { token: string }).token
  return token
}

async function request<T>(url: string, body?: unknown, keepalive = false): Promise<T> {
  const t = await session()
  const res = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${t}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    keepalive: keepalive && body !== undefined && new Blob([JSON.stringify(body)]).size < 60000,
  })
  const data = await res.json() as { error?: string; result?: T }
  if (res.status === 401) token = ''
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`)
  return (body === undefined ? data : data.result) as T
}

export const getState = () => request<PublicState>('/api/state')
export const rpc = <T = unknown>(action: string, input: Record<string, unknown> = {}) =>
  request<T>('/api/rpc', { action, input, workspace })

export const saveComposer = (demo: boolean, input: { id: string; content: string; quote: string; client: string; sequence: number }) =>
  request('/api/rpc', { action: 'conversation.composer', input, workspace: demo ? 'demo' : 'real' }, true)

export type Page = 'inbox' | 'contacts' | 'favorites' | 'work' | 'drafts' | 'tasks' | 'notes' | 'assistant' | 'accounts' | 'settings'

export interface AppContext {
  state: PublicState
  run: <T = unknown>(action: string, input?: Record<string, unknown>, success?: string) => Promise<T | undefined>
  notify: (message: string, error?: boolean) => void
  copy: (value: string) => Promise<boolean>
  openConversation: (id: string) => void
  navigate: (page: Page) => void
  openImport: (accountId?: string) => void
}

export const Context = createContext<AppContext | null>(null)
export function useApp() {
  const value = useContext(Context)
  if (!value) throw new Error('缺少应用上下文。')
  return value
}

export function Modal({ title, description, children, onClose, wide = false }: {
  title: string
  description?: string
  children: ReactNode
  onClose: () => void
  wide?: boolean
}) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className={wide ? 'work-dialog sm:max-w-3xl' : 'work-dialog sm:max-w-xl'}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

export function PlatformMark({ platform, small = false }: { platform: Platform; small?: boolean }) {
  return <span className={`platform-mark ${platform} ${small ? 'small' : ''}`}>{platform === 'wechat' ? '微' : '企'}</span>
}

export function AccountLabel({ account }: { account?: Pick<Account, 'name' | 'platform'> }) {
  if (!account) return <span className="muted">未关联账号</span>
  return <span className="account-label"><PlatformMark platform={account.platform} small />{account.name}</span>
}

const colors = ['#4f9d69', '#4d82c4', '#c58b45', '#8b70b5', '#459b9d', '#c96d68']
export function Avatar({ name, size = '' }: { name: string; size?: string }) {
  let n = 0
  for (const ch of name) n = (n + ch.charCodeAt(0)) % colors.length
  return <span className={`avatar ${size}`} style={{ background: colors[n] }} aria-hidden="true">{Array.from(name)[0] || '?'}</span>
}

export function timeLabel(timestamp: number) {
  const d = new Date(timestamp)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export function fullTime(timestamp: number) {
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false })
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="empty">{icon}<h3>{title}</h3>{children && <div className="empty-body">{children}</div>}</div>
}

export function download(name: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
