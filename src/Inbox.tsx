import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { BellOff, Pin, Plus, Smile, Star, X, Archive, ArchiveRestore, ArrowLeft, Check, Copy, ExternalLink, FileDown, ListTodo, MessageSquare, MoreHorizontal, Pencil, Search, Send, Sparkles, Trash2 } from 'lucide-react'
import { AccountLabel, Avatar, Empty, Field, Modal, fullTime, timeLabel, useApp } from './api'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'
import type { Draft, Message } from '../shared/types'
import { MessageAttachments, SaveLocalFile } from './Attachments'
import { forgetComposer, flushComposer, getComposer, setComposer, type ComposerValue } from './composer'
import { Highlight, MessageText } from './MessageText'
import { splitQuote } from './lib/quotes'

export interface AiResult {
  answer: string
  taskCount: number
  draftCount: number
  noteCount: number
  simulated?: boolean
}

export function Inbox({ filter, setFilter, selected, setSelected }: {
  filter: string
  setFilter: (v: string) => void
  selected: string | null
  setSelected: (v: string | null) => void
}) {
  const { state, run, copy, notify, openImport, navigate } = useApp()
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<'all' | 'unread' | 'archived'>('all')
  const [, setComposerRevision] = useState(0)
  const [location, setLocated] = useState<{ conversationId: string; messageId: string; query: string; count: number } | null>(null)
  const messageList = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState<{ conversationId: string; text: string; simulated?: boolean } | null>(null)
  const [manage, setManage] = useState(false)
  const [rename, setRename] = useState('')
  const [taskOpen, setTaskOpen] = useState(false)
  const [taskTitle, setTaskTitle] = useState('')
  const [showAssistant, setShowAssistant] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyQuery, setHistoryQuery] = useState('')
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; conversationId?: string; message?: Message } | null>(null)
  const end = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)

  const accounts = new Map(state.accounts.map(a => [a.id, a]))
  const conversations = useMemo(() => {
    const q = query.trim().toLowerCase()
    const matching = new Set<string>()
    if (q) for (const m of state.messages) {
      if (`${m.content}\n${m.sender}`.toLowerCase().includes(q)) matching.add(m.conversationId)
    }
    return state.conversations.filter(c => {
      const a = state.accounts.find(x => x.id === c.accountId)
      if (filter !== 'all' && c.accountId !== filter && a?.platform !== filter) return false
      if (tab === 'archived' ? !c.archived : c.archived) return false
      if (tab === 'unread' && !c.unread) return false
      return !q || c.title.toLowerCase().includes(q) || matching.has(c.id)
    }).sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt)
  }, [state.accounts, state.conversations, state.messages, filter, query, tab])

  const c = state.conversations.find(x => x.id === selected)
  const account = c ? accounts.get(c.accountId) : undefined
  const messages = useMemo(() => state.messages.filter(m => m.conversationId === selected).sort((a, b) => a.timestamp - b.timestamp), [state.messages, selected])
  const pending = state.drafts.filter(d => d.conversationId === selected && ['pending', 'failed', 'sending'].includes(d.status))
  const composerValue = (id: string): ComposerValue => {
    const saved = state.conversations.find(x => x.id === id)
    return getComposer(state.demo, id) ?? { content: saved?.composerDraft || '', quote: saved?.composerQuote || '' }
  }
  const updateComposer = (id: string, change: Partial<ComposerValue>) => {
    setComposer(state.demo, id, { ...composerValue(id), ...change }, notify)
    setComposerRevision(v => v + 1)
  }
  const content = c ? composerValue(c.id).content : ''
  const quoteText = c ? composerValue(c.id).quote : ''
  const activeQuote = c && quoteText ? { conversationId: c.id, text: quoteText } : null
  const canSend = !!c && (state.demo || (c.transport === 'live' && account?.connector !== 'local'))

  const located = location && location.conversationId === selected && location.count === messages.length ? location : null

  useEffect(() => {
    const list = messageList.current
    if (list) list.scrollTop = list.scrollHeight
  }, [selected, messages.length])

  useEffect(() => {
    if (!located || located.conversationId !== selected) return
    const list = messageList.current
    const target = list && [...list.querySelectorAll<HTMLElement>('[data-message-id]')].find(el => el.dataset.messageId === located.messageId)
    if (list && target) {
      const offset = target.getBoundingClientRect().top - list.getBoundingClientRect().top
      list.scrollTop += offset - Math.max(0, (list.clientHeight - target.clientHeight) / 2)
    }
  }, [located, selected])

  useEffect(() => {
    if (!contextMenu && !emojiOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setContextMenu(null)
      setEmojiOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [contextMenu, emojiOpen])

  const open = (id: string) => {
    setLocated(null)
    setSelected(id)
    const item = state.conversations.find(x => x.id === id)
    if (item?.unread) void run('conversation.update', { id, read: true })
  }

  async function ask(action: string) {
    if (!c) return
    const id = c.id
    setBusy(action)
    const r = await run<AiResult>('ai.ask', { action, conversationId: id })
    setBusy('')
    if (r) {
      setResult({ conversationId: id, text: r.answer, simulated: r.simulated })
      if (r.taskCount || r.draftCount) notify(`已生成 ${r.taskCount} 项待办、${r.draftCount} 条回复草稿`)
    }
  }

  async function send() {
    if (!c || !content.trim()) return
    setBusy('send')
    const outgoing = activeQuote ? `${content}\n\n「${activeQuote.text}」` : content
    const d = await run<Draft>('draft.create', { conversationId: c.id, content: outgoing })
    if (d) {
      updateComposer(c.id, { content: '', quote: '' })
      if (canSend) await run('draft.send', { id: d.id }, state.demo ? '已模拟发送' : '消息已发送')
      else notify('已保存回复草稿')
    }
    setBusy('')
  }

  return (
    <div className={`inbox ${c ? 'has-selection' : ''} ${c && showAssistant ? 'assistant-open' : ''}`}>
      <section className="conversation-pane" aria-label="会话列表">
        <div className="client-search">
          <h1 className="sr-only">聊天</h1>
          <div className="search-wrap">
            <Search size={15} />
            <Input aria-label="搜索消息" placeholder="搜索" value={query} onChange={e => setQuery(e.target.value)} />
          </div>
          <Button variant="ghost" size="icon" aria-label="导入消息" title="导入聊天记录" onClick={() => openImport()}><Plus /></Button>
        </div>
        <div className="filter-row">
          <select aria-label="筛选账号" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="all">全部账号</option>
            <option value="wechat">全部微信</option>
            <option value="wecom">全部企业微信</option>
            {state.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <span className="muted">{conversations.length} 个会话</span>
        </div>
        <div className="tabs">
          {([['all', '全部'], ['unread', '未读'], ['archived', '已归档']] as const).map(([key, label]) =>
            <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}
        </div>
        <div className="conversation-list">
          {conversations.map(item => {
            const last = state.messages.reduce<Message | undefined>((a, m) => m.conversationId === item.id && (!a || m.timestamp >= a.timestamp) ? m : a, undefined)
            const itemAccount = accounts.get(item.accountId)
            return (
              <button key={item.id} className={`conversation ${selected === item.id ? 'selected' : ''} ${item.pinned ? 'pinned' : ''}`} onClick={() => open(item.id)}
                onContextMenu={e => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, conversationId: item.id }) }}>
                <span className="avatar-wrap">
                  <Avatar name={item.title} />
                  {item.unread > 0 && <span className={`unread ${item.muted ? 'muted-unread' : ''}`}>{item.muted ? '' : item.unread > 99 ? '99+' : item.unread}</span>}
                </span>
                <span className="conversation-info">
                  <span className="conversation-top">
                    <span className="conversation-name"><strong>{item.title}</strong><small className={itemAccount?.platform === 'wecom' ? 'wecom' : 'wechat'}>{itemAccount?.name}</small></span>
                    <time>{timeLabel(item.updatedAt)}</time>
                  </span>
                  <span className="conversation-preview-row">
                    <span className="conversation-preview">{composerValue(item.id).content ? <><span className="unsent">[草稿] </span>{composerValue(item.id).content}</> : last ? (last.direction === 'out' ? splitQuote(last.content).text : last.content) : '暂无消息'}</span>
                    {item.muted && <BellOff size={13} aria-label="消息免打扰" />}
                    {item.pinned && <Pin size={12} aria-label="已置顶" />}
                  </span>
                </span>
              </button>
            )
          })}
          {!conversations.length && (
            <Empty title={query ? '没有找到相关消息' : '这里还没有会话'} icon={<MessageSquare size={28} />}>
              {query ? '试试其他关键词。' : state.accounts.length ? '收到新消息或导入聊天记录后，会话会显示在这里。' : '添加微信或企业微信账号，开始汇总消息。'}
              {!query && !state.accounts.length && <Button onClick={() => navigate('accounts')}>添加账号</Button>}
            </Empty>
          )}
        </div>
      </section>

      <section className="chat-pane" aria-label="聊天内容">
        {!c ? (
          <div className="client-empty"><MessageSquare size={76} strokeWidth={1} /><span>选择一个聊天，开始发送消息</span></div>
        ) : <>
          <header className="chat-header">
            <Button className="mobile-back" variant="ghost" size="icon" aria-label="返回会话列表" onClick={() => setSelected(null)}><ArrowLeft /></Button>
            <div className="grow min-w-0">
              <h2>{c.title}</h2>
              <div className="chat-subtitle"><AccountLabel account={account} /><span>{c.isGroup ? '群聊' : '单聊'}</span>{c.transport === 'import' && <span>导入的会话</span>}</div>
            </div>
            <Button variant="ghost" size="icon" title="查找聊天记录" aria-label="查找聊天记录" onClick={() => { setHistoryQuery(''); setHistoryOpen(true) }}><Search /></Button>
            <Button variant="ghost" size="sm" title="AI 助手" aria-label="AI 助手" aria-pressed={showAssistant} onClick={() => setShowAssistant(v => !v)}><Sparkles />AI</Button>
            {window.desktop && account && <Button variant="ghost" size="icon" title="打开原客户端" aria-label="打开原客户端" onClick={() => void window.desktop!.openClient(account.platform).catch(e => notify(String(e.message || e), true))}><ExternalLink /></Button>}
            <Button variant="ghost" size="icon" title="管理会话" aria-label="管理会话" onClick={() => { setRename(c.title); setManage(true) }}><MoreHorizontal /></Button>
          </header>
          <div className="chat-body">
            <div className="chat-main">
              <div className="messages" ref={messageList}>
                {messages.map((m, i) => (
                  <Fragment key={m.id}>
                    {(i === 0 || m.timestamp - messages[i - 1].timestamp > 5 * 60_000) && <div className="message-time">{timeLabel(m.timestamp)}</div>}
                    <div data-message-id={m.id} className={`message ${m.direction === 'out' ? 'outgoing' : ''} ${located?.conversationId === c.id && located.messageId === m.id ? 'located' : ''}`}>
                      {m.direction === 'in' && <Avatar name={m.sender} size="small" />}
                      <div className="message-content">
                        {c.isGroup && m.direction === 'in' && <div className="message-meta"><span>{m.sender}</span></div>}
                        <MessageText message={m} query={located?.conversationId === c.id && located.messageId === m.id ? located.query : ''} onContextMenu={e => {
                          e.preventDefault()
                          setContextMenu({ x: e.clientX, y: e.clientY, message: m })
                        }} />
                        <MessageAttachments message={m} />
                        <div className="message-tools">
                          <button onClick={() => void copy(m.content)}>复制</button>
                          <button onClick={() => { updateComposer(c.id, { quote: `${m.sender}：${m.content.slice(0, 200)}` }); composer.current?.focus() }}>引用</button>
                          <button onClick={() => void run('message.favorite', { id: m.id, favorite: !m.favorite })}>{m.favorite ? '取消收藏' : '收藏'}</button>
                        </div>
                      </div>
                      {m.direction === 'out' && <Avatar name="我" size="small" />}
                    </div>
                  </Fragment>
                ))}
                <div ref={end} />
              </div>
              {pending.length > 0 && <div className="inline-drafts">
                {pending.map(d => <DraftCard key={d.id} draft={d} compact />)}
              </div>}
              <div className="composer">
                <div className="composer-toolbar">
                  <button aria-label="表情" title="表情" aria-expanded={emojiOpen} onClick={() => setEmojiOpen(v => !v)}><Smile size={20} /></button>
                  <button aria-label="导入聊天记录到当前账号" title="导入聊天记录" onClick={() => openImport(c.accountId)}><FileDown size={19} /></button>
                  {state.storage && <SaveLocalFile conversationId={c.id} />}
                  <button disabled={!!busy || !account?.aiAccess} onClick={() => void ask('reply')}><Sparkles size={18} /><span>{busy === 'reply' ? '正在起草…' : 'AI 回复'}</span></button>
                  <button onClick={() => { setTaskTitle(''); setTaskOpen(true) }}><ListTodo size={18} /><span>待办</span></button>
                  {emojiOpen && <div className="emoji-picker" aria-label="选择表情">
                    {['😀','😊','😂','👍','🙏','👌','🤝','🎉','❤️','😅','🤔','😭','👏','💪','🌹','☀️','✅','📌','☕','😄','🙌','😢','😮','👋'].map(emoji =>
                      <button key={emoji} onClick={() => {
                        const el = composer.current
                        const start = el?.selectionStart ?? content.length
                        const endPos = el?.selectionEnd ?? start
                        updateComposer(c.id, { content: content.slice(0, start) + emoji + content.slice(endPos) })
                        setEmojiOpen(false)
                        requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(start + emoji.length, start + emoji.length) })
                      }}>{emoji}</button>)}
                  </div>}
                </div>
                {activeQuote && <div className="quote-preview"><span>{activeQuote.text}</span><button aria-label="取消引用" onClick={() => updateComposer(c.id, { quote: '' })}><X size={14} /></button></div>}
                <Textarea
                  ref={composer}
                  aria-label="回复内容"
                  placeholder={canSend ? `发送给 ${c.title}` : '输入回复，保存后可复制到原客户端…'}
                  value={content}
                  onChange={e => updateComposer(c.id, { content: e.target.value })}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault()
                      if (!busy && account?.enabled) void send()
                    }
                  }}
                />
                <div className="composer-bottom">
                  <span className="muted">{canSend ? `通过「${account?.name}」发送` : '此会话需在原客户端中回复'} · Enter 发送，Shift + Enter 换行</span>
                  <Button disabled={!content.trim() || !!busy || !account?.enabled} onClick={() => void send()}>
                    <Send />{busy === 'send' ? '正在发送…' : canSend ? '发送' : '保存草稿'}
                  </Button>
                </div>
              </div>
            </div>
            <aside className={`chat-assistant ${showAssistant ? 'open' : ''}`}>
              <div className="assistant-heading"><Sparkles size={17} /><h3 className="grow">AI 助手</h3><button aria-label="关闭 AI 助手" onClick={() => setShowAssistant(false)}><X size={16} /></button></div>
              {account?.aiAccess ? <>
                <p className="muted small-text">根据当前会话内容处理工作。</p>
                <div className="ai-actions">
                  <Button variant="outline" disabled={!!busy} onClick={() => void ask('summary')}><MessageSquare />{busy === 'summary' ? '正在总结…' : '总结会话'}</Button>
                  <Button variant="outline" disabled={!!busy} onClick={() => void ask('reply')}><Pencil />{busy === 'reply' ? '正在起草…' : '起草回复'}</Button>
                  <Button variant="outline" disabled={!!busy} onClick={() => void ask('tasks')}><ListTodo />{busy === 'tasks' ? '正在提取…' : '提取待办'}</Button>
                </div>
                {(result?.conversationId === c.id || c.summary) && (
                  <div className="ai-result">
                    <div className="ai-result-title">{result?.conversationId === c.id && result.simulated ? '演示结果' : '处理结果'}
                      <Button variant="ghost" size="icon-xs" aria-label="复制处理结果" onClick={() => void copy(result?.conversationId === c.id ? result.text : c.summary || '')}><Copy /></Button>
                    </div>
                    <div className="preserve">{result?.conversationId === c.id ? result.text : c.summary}</div>
                  </div>
                )}
              </> : <div className="notice">此账号未允许 AI 访问。<Button variant="link" onClick={() => navigate('accounts')}>管理权限</Button></div>}
              <div className="assistant-divider" />
              <div className="section-line"><h3>相关待办</h3><Button variant="ghost" size="sm" onClick={() => { setTaskTitle(''); setTaskOpen(true) }}>添加</Button></div>
              {state.tasks.filter(t => t.conversationId === c.id).map(t => (
                <button className={`mini-task ${t.done ? 'done' : ''}`} key={t.id} onClick={() => void run('task.save', { id: t.id, done: !t.done })}>
                  <span className="check-circle">{t.done && <Check size={12} />}</span>{t.title}
                </button>
              ))}
              {!state.tasks.some(t => t.conversationId === c.id) && <p className="muted small-text">暂无相关待办</p>}
            </aside>
          </div>
        </>}
      </section>

      {manage && c && <Modal title="管理会话" onClose={() => setManage(false)}>
        <Field label="会话名称"><Input value={rename} onChange={e => setRename(e.target.value)} /></Field>
        <div className="row wrap">
          <Button onClick={async () => { if (await run('conversation.update', { id: c.id, title: rename })) setManage(false) }}>保存名称</Button>
          <Button variant="outline" onClick={async () => { await run('conversation.update', { id: c.id, archived: !c.archived }); setManage(false) }}>
            {c.archived ? <ArchiveRestore /> : <Archive />}{c.archived ? '取消归档' : '归档会话'}
          </Button>
          <Button variant="outline" onClick={async () => { await run('conversation.update', { id: c.id, read: false }); setManage(false) }}>标为未读</Button>
          <Button variant="outline" onClick={() => void run('conversation.update', { id: c.id, pinned: !c.pinned })}><Pin />{c.pinned ? '取消置顶' : '置顶聊天'}</Button>
          <Button variant="outline" onClick={() => void run('conversation.update', { id: c.id, muted: !c.muted })}><BellOff />{c.muted ? '关闭消息免打扰' : '消息免打扰'}</Button>
        </div>
        <div className="danger-zone">
          <p>删除后，此会话的本地消息和回复草稿将被移除。</p>
          <Button variant="destructive" onClick={async () => {
            if (window.confirm('确定删除此会话及其本地消息吗？')) {
              await flushComposer()
              const deleted = await run('conversation.delete', { id: c.id })
              if (!deleted) return
              forgetComposer(state.demo, c.id)
              setSelected(null)
              setManage(false)
            }
          }}><Trash2 />删除会话</Button>
        </div>
      </Modal>}
      {historyOpen && c && <Modal title={`「${c.title}」的聊天记录`} onClose={() => setHistoryOpen(false)}>
        <Input autoFocus aria-label="搜索当前聊天记录" placeholder="搜索聊天记录" value={historyQuery} onChange={e => setHistoryQuery(e.target.value)} />
        <div className="history-results">
          {messages.filter(m => `${m.sender}\n${m.content}`.toLowerCase().includes(historyQuery.trim().toLowerCase())).slice().reverse().map(m =>
            <div key={m.id} className="history-item">
              <Avatar name={m.sender} size="small" />
              <button className="history-jump" aria-label={`定位到 ${m.sender} 的消息：${m.content.slice(0, 60)}`} onClick={() => {
                setHistoryOpen(false)
                setLocated({ conversationId: c.id, messageId: m.id, query: historyQuery.trim(), count: messages.length })
              }}><span className="row"><strong><Highlight text={m.sender} query={historyQuery} /></strong><time>{fullTime(m.timestamp)}</time></span><span className="preserve history-text"><Highlight text={m.content} query={historyQuery} /></span></button>
              <Button variant="ghost" size="icon-sm" aria-label={m.favorite ? '取消收藏' : '收藏消息'} onClick={() => void run('message.favorite', { id: m.id, favorite: !m.favorite })}><Star fill={m.favorite ? 'currentColor' : 'none'} /></Button>
            </div>)}
          {!messages.some(m => `${m.sender}\n${m.content}`.toLowerCase().includes(historyQuery.trim().toLowerCase())) && <Empty title="没有找到聊天记录" />}
        </div>
      </Modal>}

      {contextMenu && <div className="context-backdrop" onClick={() => setContextMenu(null)} onContextMenu={e => { e.preventDefault(); setContextMenu(null) }}>
        <div className="context-menu" role="menu" style={{ left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 180)), top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 230)) }}>
          {contextMenu.conversationId && (() => {
            const item = state.conversations.find(x => x.id === contextMenu.conversationId)
            if (!item) return null
            const act = (input: Record<string, unknown>) => { void run('conversation.update', { id: item.id, ...input }); setContextMenu(null) }
            return <>
              <button role="menuitem" onClick={() => act({ pinned: !item.pinned })}>{item.pinned ? '取消置顶' : '置顶聊天'}</button>
              <button role="menuitem" onClick={() => act({ muted: !item.muted })}>{item.muted ? '关闭消息免打扰' : '消息免打扰'}</button>
              <button role="menuitem" onClick={() => act({ read: !item.unread ? false : true })}>{item.unread ? '标为已读' : '标为未读'}</button>
              <button role="menuitem" onClick={() => act({ archived: !item.archived })}>{item.archived ? '取消归档' : '归档聊天'}</button>
            </>
          })()}
          {contextMenu.message && (() => {
            const m = contextMenu.message
            return <>
              <button role="menuitem" onClick={() => { void copy(m.content); setContextMenu(null) }}>复制</button>
              <button role="menuitem" onClick={() => { updateComposer(m.conversationId, { quote: `${m.sender}：${m.content.slice(0, 200)}` }); setContextMenu(null); composer.current?.focus() }}>引用</button>
              <button role="menuitem" onClick={() => { void run('message.favorite', { id: m.id, favorite: !m.favorite }); setContextMenu(null) }}>{m.favorite ? '取消收藏' : '收藏'}</button>
            </>
          })()}
        </div>
      </div>}

      {taskOpen && c && <Modal title="添加待办" onClose={() => setTaskOpen(false)}>
        <form className="stack" onSubmit={async e => {
          e.preventDefault()
          if (await run('task.save', { title: taskTitle, conversationId: c.id }, '待办已添加')) setTaskOpen(false)
        }}>
          <Field label="待办标题"><Input autoFocus required value={taskTitle} onChange={e => setTaskTitle(e.target.value)} /></Field>
          <div className="form-actions"><Button type="submit">添加待办</Button></div>
        </form>
      </Modal>}
    </div>
  )
}

export function DraftCard({ draft, compact = false }: { draft: Draft; compact?: boolean }) {
  const { state, run, copy, openConversation } = useApp()
  const [content, setContent] = useState(draft.content)
  const [busy, setBusy] = useState(false)
  const c = state.conversations.find(x => x.id === draft.conversationId)
  const a = state.accounts.find(x => x.id === c?.accountId)
  const canSend = !!c && (state.demo || (c.transport === 'live' && a?.connector !== 'local'))
  const editable = draft.status === 'pending' || draft.status === 'failed'

  useEffect(() => { setContent(draft.content) }, [draft.content])

  async function perform(action: string, extra: Record<string, unknown> = {}, success?: string) {
    setBusy(true)
    await run(action, { id: draft.id, ...extra }, success)
    setBusy(false)
  }

  return (
    <article className={`draft-card ${compact ? 'compact' : ''}`}>
      <div className="draft-heading">
        <div className="row wrap">
          <Sparkles size={15} />
          <strong>{compact ? '待确认回复' : c?.title || '会话已删除'}</strong>
          {!compact && <AccountLabel account={a} />}
          <span className="muted small-text">{draft.source}</span>
        </div>
        {!compact && c && <Button variant="ghost" size="sm" onClick={() => openConversation(c.id)}>查看会话</Button>}
      </div>
      <Textarea aria-label="待确认回复内容" value={content} disabled={!editable || busy} onChange={e => setContent(e.target.value)} />
      {draft.error && <p className="error-text">{draft.error}</p>}
      {editable ? <div className="draft-actions">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => void perform('draft.update', { status: 'rejected' })}>忽略</Button>
        <div className="grow" />
        {content !== draft.content && <Button variant="ghost" size="sm" disabled={busy || !content.trim()} onClick={() => void perform('draft.update', { content }, '草稿已保存')}>保存修改</Button>}
        <Button variant="outline" size="sm" disabled={busy || !content.trim()} onClick={() => void copy(content)}><Copy />复制</Button>
        {canSend ? (
          <Button size="sm" disabled={busy || !content.trim()} onClick={() => void perform('draft.send', { content }, state.demo ? '已模拟发送' : '消息已发送')}>
            <Send />{busy ? '正在处理…' : draft.status === 'failed' ? '重试发送' : '确认发送'}
          </Button>
        ) : (
          <Button size="sm" disabled={busy || !content.trim()} onClick={async () => {
            if (await copy(content)) await perform('draft.update', { content, status: 'copied' }, '已复制并记录，请到原客户端发送')
          }}><Copy />复制并标记为已处理</Button>
        )}
      </div> : <div className="muted small-text">{{ sending: '正在发送…', sent: '已发送', copied: '已复制，手动处理', rejected: '已忽略', pending: '', failed: '' }[draft.status]}</div>}
    </article>
  )
}

export function Drafts() {
  const { state } = useApp()
  const [history, setHistory] = useState(false)
  const list = state.drafts.filter(d => history ? ['sent', 'rejected', 'copied'].includes(d.status) : ['pending', 'failed', 'sending'].includes(d.status))
  return <div className="page">
    <div className="page-heading"><div><h1>待确认回复</h1><p>AI 和外部 Agent 起草的回复会保存在这里，由你检查后发送。</p></div></div>
    <div className="tabs standalone">
      <button className={!history ? 'active' : ''} onClick={() => setHistory(false)}>待处理</button>
      <button className={history ? 'active' : ''} onClick={() => setHistory(true)}>处理记录</button>
    </div>
    <div className="stack">
      {list.map(d => <DraftCard key={d.id} draft={d} />)}
      {!list.length && <div className="card"><Empty title={history ? '暂无处理记录' : '没有待确认的回复'} icon={<Send size={28} />}>打开任意会话，点击“起草回复”即可生成草稿。</Empty></div>}
    </div>
  </div>
}
