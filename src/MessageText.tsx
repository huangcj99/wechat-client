import type { MouseEvent } from 'react'
import type { Message } from '../shared/types'
import { fullTime } from './api'
import { splitQuote } from './lib/quotes'

export function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim()
  if (!q) return <>{text}</>
  const pattern = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
  return <>{text.split(pattern).map((part, i) => i % 2 === 1 ? <mark className="search-highlight" key={i}>{part}</mark> : part)}</>
}

export function MessageText({ message, query = '', onContextMenu }: {
  message: Message
  query?: string
  onContextMenu?: (e: MouseEvent) => void
}) {
  const parsed = message.direction === 'out' ? splitQuote(message.content) : { text: message.content }
  return <>
    <div className="bubble" title={fullTime(message.timestamp)} onContextMenu={onContextMenu}>
      <Highlight text={parsed.text} query={query} />
    </div>
    {parsed.quote && <div className="message-quote" onContextMenu={onContextMenu}>
      <Highlight text={parsed.quote} query={query} />
    </div>}
  </>
}
