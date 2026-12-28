import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Check, Copy, FileText, ListTodo, Paperclip, Plus, Send, Sparkles, Trash2, X } from 'lucide-react'
import { AccountLabel, Empty, Field, Modal, fullTime, useApp } from './api'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'
import type { Note, Priority, Task } from '../shared/types'
import type { AiResult } from './Inbox'

const priorityNames: Record<Priority, string> = { high: '高优先级', normal: '普通', low: '低优先级' }

export function Tasks() {
  const { state, run, openConversation, notify } = useApp()
  const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open')
  const [account, setAccount] = useState('')
  const [editing, setEditing] = useState<Partial<Task> | null>(null)
  const [busy, setBusy] = useState(false)
  const list = state.tasks.filter(t => (filter === 'all' || (filter === 'done' ? t.done : !t.done)) && (!account || t.accountId === account))
    .sort((a, b) => Number(a.done) - Number(b.done) || ({ high: 0, normal: 1, low: 2 }[a.priority] - { high: 0, normal: 1, low: 2 }[b.priority]) || (a.due || '9999').localeCompare(b.due || '9999'))

  return <div className="page">
    <div className="page-heading">
      <div><h1>工作待办</h1><p>集中管理从各个会话中提取的事项，以及你自己添加的工作。</p></div>
      <div className="row">
        <Button variant="outline" disabled={busy} onClick={async () => {
          setBusy(true)
          const r = await run<AiResult>('ai.ask', { action: 'tasks' })
          setBusy(false)
          if (r) notify(`已提取 ${r.taskCount} 项新待办`)
        }}><Sparkles />{busy ? '正在提取…' : '从消息中提取'}</Button>
        <Button onClick={() => setEditing({ title: '', notes: '', priority: 'normal', due: '', done: false })}><Plus />新建待办</Button>
      </div>
    </div>
    <div className="toolbar">
      <div className="tabs standalone">
        <button className={filter === 'open' ? 'active' : ''} onClick={() => setFilter('open')}>未完成 {state.tasks.filter(t => !t.done).length}</button>
        <button className={filter === 'done' ? 'active' : ''} onClick={() => setFilter('done')}>已完成</button>
        <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>全部</button>
      </div>
      <select aria-label="按账号筛选待办" value={account} onChange={e => setAccount(e.target.value)}>
        <option value="">全部账号</option>
        {state.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </div>
    <div className="card task-list">
      {list.map(t => {
        const c = state.conversations.find(x => x.id === t.conversationId)
        return <div className={`task ${t.done ? 'done' : ''}`} key={t.id}>
          <button className="check-circle large" aria-label={t.done ? `标记为未完成：${t.title}` : `完成：${t.title}`} onClick={() => void run('task.save', { id: t.id, done: !t.done })}>{t.done && <Check size={14} />}</button>
          <div className="grow min-w-0">
            <button className="task-title" onClick={() => setEditing(t)}>{t.title}</button>
            {t.notes && <p className="task-notes">{t.notes}</p>}
            <div className="row wrap task-meta">
              {t.accountId && <AccountLabel account={state.accounts.find(a => a.id === t.accountId)} />}
              {c && <button className="text-link" onClick={() => openConversation(c.id)}>{c.title}</button>}
              {t.due && <span className="row gap-1"><CalendarDays size={13} />{t.due}</span>}
            </div>
          </div>
          <span className={`priority ${t.priority}`}>{priorityNames[t.priority]}</span>
          <Button variant="ghost" size="icon-sm" aria-label={`删除待办：${t.title}`} onClick={() => {
            if (window.confirm('确定删除这项待办吗？')) void run('task.delete', { id: t.id })
          }}><Trash2 /></Button>
        </div>
      })}
      {!list.length && <Empty title={filter === 'done' ? '还没有已完成的待办' : '暂无待办'} icon={<ListTodo size={30} />}>可以新建待办，或让 AI 从消息中提取工作事项。</Empty>}
    </div>
    {editing && <Modal title={editing.id ? '编辑待办' : '新建待办'} onClose={() => setEditing(null)}>
      <form className="stack" onSubmit={async e => {
        e.preventDefault()
        const payload = {
          ...(editing.id ? { id: editing.id } : {}),
          title: editing.title, notes: editing.notes || '', priority: editing.priority || 'normal',
          due: editing.due || '', done: !!editing.done, conversationId: editing.conversationId || '',
        }
        if (await run('task.save', payload, '待办已保存')) setEditing(null)
      }}>
        <Field label="标题"><Input required autoFocus maxLength={300} value={editing.title || ''} onChange={e => setEditing({ ...editing, title: e.target.value })} /></Field>
        <Field label="说明"><Textarea rows={4} value={editing.notes || ''} onChange={e => setEditing({ ...editing, notes: e.target.value })} /></Field>
        <div className="grid-two">
          <Field label="优先级"><select value={editing.priority || 'normal'} onChange={e => setEditing({ ...editing, priority: e.target.value as Priority })}>
            {Object.entries(priorityNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></Field>
          <Field label="截止日期"><Input type="date" value={editing.due || ''} onChange={e => setEditing({ ...editing, due: e.target.value })} /></Field>
        </div>
        <Field label="关联会话"><select value={editing.conversationId || ''} onChange={e => setEditing({ ...editing, conversationId: e.target.value || undefined })}>
          <option value="">无</option>
          {state.conversations.map(c => <option key={c.id} value={c.id}>{state.accounts.find(a => a.id === c.accountId)?.name} · {c.title}</option>)}
        </select></Field>
        <div className="form-actions"><Button type="button" variant="outline" onClick={() => setEditing(null)}>取消</Button><Button type="submit">保存</Button></div>
      </form>
    </Modal>}
  </div>
}

export function Notes() {
  const { state, run, notify } = useApp()
  const [selected, setSelected] = useState<string | null>(state.notes[0]?.id ?? null)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [query, setQuery] = useState('')
  const current = state.notes.find(n => n.id === selected)

  useEffect(() => {
    setTitle(current?.title || '')
    setContent(current?.content || '')
  }, [current?.id, current?.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = !!current && (title !== current.title || content !== current.content)
  const select = (id: string) => {
    if (dirty && !window.confirm('当前笔记尚未保存，确定离开吗？')) return
    setSelected(id)
  }

  async function create() {
    if (dirty && !window.confirm('当前笔记尚未保存，确定新建笔记吗？')) return
    const n = await run<Note>('note.save', { title: '新建工作笔记', content: '' })
    if (n) setSelected(n.id)
  }

  return <div className="page notes-page">
    <div className="page-heading">
      <div><h1>工作笔记</h1><p>保存会议纪要、项目记录和 AI 生成的工作日报。</p></div>
      <Button onClick={() => void create()}><Plus />新建笔记</Button>
    </div>
    <div className="notes-layout card">
      <div className="notes-list">
        <Input aria-label="搜索笔记" placeholder="搜索笔记" value={query} onChange={e => setQuery(e.target.value)} />
        {state.notes.filter(n => `${n.title}\n${n.content}`.toLowerCase().includes(query.toLowerCase()))
          .sort((a, b) => b.updatedAt - a.updatedAt).map(n => (
            <button key={n.id} className={`note-item ${n.id === selected ? 'selected' : ''}`} onClick={() => select(n.id)}>
              <strong>{n.title}</strong><span>{n.content || '空白笔记'}</span><time>{fullTime(n.updatedAt)}</time>
            </button>
          ))}
        {!state.notes.length && <p className="muted small-text padded">还没有笔记。</p>}
      </div>
      <div className="note-editor">
        {current ? <>
          <Input className="note-title" aria-label="笔记标题" value={title} onChange={e => setTitle(e.target.value)} />
          <Textarea className="note-content" aria-label="笔记内容" placeholder="记录工作内容…" value={content} onChange={e => setContent(e.target.value)} />
          <div className="row">
            <Button variant="ghost" onClick={async () => {
              if (window.confirm('确定删除这条笔记吗？')) {
                const r = await run('note.delete', { id: current.id })
                if (r) setSelected(state.notes.find(n => n.id !== current.id)?.id ?? null)
              }
            }}><Trash2 />删除</Button>
            <div className="grow" />
            <span className="muted small-text">{dirty ? '有未保存的修改' : '已保存'}</span>
            <Button disabled={!dirty || !title.trim()} onClick={() => void run('note.save', { id: current.id, title, content }, '笔记已保存')}>保存笔记</Button>
          </div>
        </> : <Empty title="选择或新建一条笔记" icon={<FileText size={30} />}>
          <Button variant="outline" onClick={() => { notify('可以在 AI 助手中生成工作日报'); }}>了解日报功能</Button>
        </Empty>}
      </div>
    </div>
  </div>
}

export function Assistant() {
  const { state, run, copy, notify, navigate } = useApp()
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [attachment, setAttachment] = useState<{ name: string; content: string }>()
  const file = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLDivElement>(null)
  const s = state.settings
  const configured = s.mode === 'openai' ? !!(s.baseUrl && s.model) : !!s.webhookUrl

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [state.agentChat.length, busy])

  async function send(report = false) {
    if (busy || (!report && !prompt.trim())) return
    setBusy(true)
    const r = await run<AiResult>('ai.ask', report ? { action: 'report' } : { action: 'chat', prompt, attachment })
    setBusy(false)
    if (r) {
      if (!report) { setPrompt(''); setAttachment(undefined) }
      if (r.taskCount || r.draftCount || r.noteCount) notify(`已创建 ${r.taskCount} 项待办、${r.draftCount} 条草稿、${r.noteCount} 条笔记`)
    }
  }

  return <div className="page assistant-page">
    <div className="page-heading">
      <div><h1>AI 助手</h1><p>汇总已授权账号的消息，协助处理待办、会议纪要、日报和其他工作。</p></div>
      {state.agentChat.length > 0 && <Button variant="outline" disabled={busy} onClick={() => {
        if (window.confirm('确定清空 AI 助手的对话记录吗？')) void run('ai.clear')
      }}><Trash2 />清空对话</Button>}
    </div>
    {!configured && <div className="notice row">
      <span className="grow">{state.demo ? '当前使用演示回复。配置模型后即可使用真实 AI。' : '尚未配置 AI。你可以连接兼容 OpenAI 的模型、本地 Ollama，或自己的 Agent。'}</span>
      <Button size="sm" variant="outline" onClick={() => navigate('settings')}>配置 AI</Button>
    </div>}
    <div className="assistant-chat card">
      <div className="assistant-messages">
        {!state.agentChat.length && <div className="assistant-start">
          <div className="spark-icon"><Sparkles size={25} /></div>
          <h2>今天需要处理哪些工作？</h2>
          <p className="muted">选择一个常用操作，或直接输入你的问题。</p>
          <div className="suggestions">
            <button onClick={() => setPrompt('汇总所有账号中需要我今天处理的事情，并按优先级排序。')}><ListTodo size={18} /><span><strong>整理今日工作</strong><small>汇总多个账号中的紧急事项</small></span></button>
            <button disabled={busy} onClick={() => void send(true)}><FileText size={18} /><span><strong>生成工作日报</strong><small>整理进展并保存到工作笔记</small></span></button>
            <button onClick={() => setPrompt('请帮我起草一份会议纪要模板，包含议题、决议、负责人和截止时间。')}><Sparkles size={18} /><span><strong>撰写工作文档</strong><small>也可以附上文本文件一起处理</small></span></button>
          </div>
        </div>}
        {state.agentChat.map(m => <div key={m.id} className={`agent-message ${m.role}`}>
          <div className="agent-message-label">{m.role === 'user' ? '我' : m.demo ? '演示助手' : 'AI 助手'}</div>
          <div className="preserve">{m.content}</div>
          {m.role === 'assistant' && <Button variant="ghost" size="sm" onClick={() => void copy(m.content)}><Copy />复制</Button>}
        </div>)}
        {busy && <div className="agent-message assistant muted" role="status">AI 正在处理…</div>}
        <div ref={end} />
      </div>
      <div className="assistant-compose">
        {state.agentChat.length > 0 && <div className="row"><Button variant="ghost" size="sm" disabled={busy} onClick={() => void send(true)}><FileText />生成工作日报</Button></div>}
        {attachment && <div className="attachment"><Paperclip size={14} />{attachment.name}<button aria-label="移除附件" onClick={() => setAttachment(undefined)}><X size={14} /></button></div>}
        <Textarea aria-label="向 AI 助手提问" placeholder="询问消息进展，或让 AI 帮你完成一项工作…" value={prompt} onChange={e => setPrompt(e.target.value)}
          onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void send() } }} />
        <div className="row">
          <input ref={file} type="file" hidden accept=".txt,.md,.csv,.json,.log" onChange={async e => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (!f) return
            if (f.size > 150000) { notify('附件过大，请选择 150 KB 以内的文本文件。', true); return }
            const content = await f.text()
            if (content.length > 50000) { notify('附件内容不能超过 50000 个字符。', true); return }
            setAttachment({ name: f.name, content })
          }} />
          <Button variant="ghost" size="sm" onClick={() => file.current?.click()}><Paperclip />添加文本附件</Button>
          <div className="grow" />
          <span className="muted small-text">可访问 {state.accounts.filter(a => a.aiAccess).length} 个账号</span>
          <Button disabled={busy || !prompt.trim()} onClick={() => void send()}><Send />{busy ? '处理中…' : '发送'}</Button>
        </div>
      </div>
    </div>
  </div>
}
