import { useState } from 'react'
import { MessageCircle, Search, Star, Users } from 'lucide-react'
import { AccountLabel, Avatar, Empty, fullTime, useApp } from './api'
import { Button } from './components/ui/button'
import { splitQuote } from './lib/quotes'
import { Input } from './components/ui/input'

function initial(name: string) {
  const ch = Array.from(name.trim())[0] || '#'
  if (/[a-z]/i.test(ch)) return ch.toUpperCase()
  // 使用中文排序确定拼音首字母。
  const boundaries = '阿八嚓搭蛾发噶哈击喀拉妈拿哦啪期然撒塌挖昔压匝'
  const letters = 'ABCDEFGHJKLMNOPQRSTWXYZ'
  if (!/[\u4e00-\u9fff]/.test(ch)) return '#'
  const collator = new Intl.Collator('zh-CN-u-co-pinyin')
  let result = '#'
  for (let i = 0; i < boundaries.length; i++) {
    if (collator.compare(ch, boundaries[i]) >= 0) result = letters[i]
  }
  return result
}

export function Contacts() {
  const { state, openConversation, navigate } = useApp()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState<string | null>(null)
  const list = state.conversations.filter(c => {
    const a = state.accounts.find(x => x.id === c.accountId)
    return (filter === 'all' || c.accountId === filter || a?.platform === filter)
      && c.title.toLowerCase().includes(query.trim().toLowerCase())
  }).sort((a, b) => a.title.localeCompare(b.title, 'zh-CN-u-co-pinyin'))

  const groups = new Map<string, typeof list>()
  for (const c of list) {
    const key = c.isGroup ? '群聊' : initial(c.title)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(c)
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => {
    if (a === '群聊') return 1
    if (b === '群聊') return -1
    if (a === '#') return 1
    if (b === '#') return -1
    return a.localeCompare(b)
  })
  const current = state.conversations.find(c => c.id === selected)
  const account = state.accounts.find(a => a.id === current?.accountId)

  return <div className={`contacts-layout ${current ? 'has-selection' : ''}`}>
    <section className="conversation-pane" aria-label="通讯录">
      <div className="client-search">
        <div className="search-wrap"><Search size={15} /><Input aria-label="搜索通讯录" placeholder="搜索" value={query} onChange={e => setQuery(e.target.value)} /></div>
      </div>
      <div className="filter-row">
        <select aria-label="筛选通讯录账号" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">全部账号</option>
          <option value="wechat">全部微信</option>
          <option value="wecom">全部企业微信</option>
          {state.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <span className="muted" title="联系人和群聊总数">共 {list.length} 项</span>
      </div>
      <div className="conversation-list">
        {ordered.map(([letter, items]) => <div key={letter}>
          <div className="contact-letter">{letter}</div>
          {items.map(c => {
            const a = state.accounts.find(x => x.id === c.accountId)
            return <button key={c.id} className={`contact-item ${selected === c.id ? 'selected' : ''}`} onClick={() => setSelected(c.id)}>
              <Avatar name={c.title} size="small" />
              <span>{c.title}</span>
              <small className={a?.platform === 'wecom' ? 'wecom' : 'wechat'}>{a?.name}</small>
            </button>
          })}
        </div>)}
        {!list.length && <Empty title={query ? '没有找到联系人' : '暂无联系人'} icon={<Users size={28} />}>
          {query ? '试试其他关键词。' : <Button variant="outline" onClick={() => navigate('accounts')}>管理账号</Button>}
        </Empty>}
      </div>
    </section>
    <section className="contact-detail">
      {current ? <div className="contact-profile">
        <div className="contact-profile-head">
          <Avatar name={current.title} />
          <div><h1>{current.title}</h1><p>{current.isGroup ? '群聊' : '联系人'} · {account?.platform === 'wecom' ? '企业微信' : '微信'}</p></div>
        </div>
        <dl>
          <div><dt>所属账号</dt><dd><AccountLabel account={account} /></dd></div>
          <div><dt>聊天记录</dt><dd>{state.messages.filter(m => m.conversationId === current.id).length} 条消息</dd></div>
          <div><dt>最近联系</dt><dd>{fullTime(current.updatedAt)}</dd></div>
          {current.isGroup && <div><dt>群成员</dt><dd>{[...new Set(state.messages.filter(m => m.conversationId === current.id).map(m => m.sender))].join('、') || '暂无'}</dd></div>}
        </dl>
        <div className="contact-actions">
          <Button onClick={() => openConversation(current.id)}><MessageCircle />发消息</Button>
          <Button variant="outline" className="contact-back" onClick={() => setSelected(null)}>返回通讯录</Button>
        </div>
      </div> : <div className="client-empty"><Users size={72} strokeWidth={1} /><span>选择一个联系人或群聊</span></div>}
    </section>
  </div>
}

export function Favorites() {
  const { state, run, copy, openConversation } = useApp()
  const [query, setQuery] = useState('')
  const list = state.messages.filter(m => m.favorite && `${m.sender}\n${m.content}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.timestamp - a.timestamp)
  return <div className="page favorites-page">
    <div className="page-heading"><div><h1>收藏</h1><p>将鼠标移到聊天消息上，或右键点击消息，即可收藏。</p></div></div>
    <Input aria-label="搜索收藏" placeholder="搜索收藏" value={query} onChange={e => setQuery(e.target.value)} />
    <div className="favorites-list">
      {list.map(m => {
        const c = state.conversations.find(x => x.id === m.conversationId)
        return <article className="card favorite-item" key={m.id}>
          <div className="row"><Avatar name={m.sender} size="small" /><div className="grow"><strong>{m.sender}</strong><div className="muted small-text">{c?.title} · {fullTime(m.timestamp)}</div></div><AccountLabel account={state.accounts.find(a => a.id === m.accountId)} /></div>
          <div className="favorite-message">
            <p className="preserve">{m.direction === 'out' ? splitQuote(m.content).text : m.content}</p>
            {m.direction === 'out' && splitQuote(m.content).quote && <div className="message-quote">{splitQuote(m.content).quote}</div>}
          </div>
          <div className="row wrap">
            <Button size="sm" variant="outline" onClick={() => void copy(m.content)}>复制</Button>
            {c && <Button size="sm" variant="ghost" onClick={() => openConversation(c.id)}>查看聊天</Button>}
            <div className="grow" />
            <Button size="sm" variant="ghost" onClick={() => void run('message.favorite', { id: m.id, favorite: false })}><Star fill="currentColor" />取消收藏</Button>
          </div>
        </article>
      })}
      {!list.length && <div className="card"><Empty title={query ? '没有找到相关收藏' : '暂无收藏'} icon={<Star size={30} />} /></div>}
    </div>
  </div>
}
