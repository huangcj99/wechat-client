import { createHash } from 'node:crypto'
import type { IncomingAttachment } from './media.ts'
import { kindFromName } from './media.ts'

export interface Incoming {
  conversation: string
  title?: string
  sender: string
  content: string
  timestamp?: number
  direction?: 'in' | 'out'
  externalId?: string
  isGroup?: boolean
  contextToken?: string
  attachments?: IncomingAttachment[]
}

export const hash = (s: string) => createHash('sha256').update(s).digest('hex')

function required(value: unknown, name: string, max = 20000): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name}不能为空。`)
  if (value.length > max) throw new Error(`${name}过长，最多 ${max} 个字符。`)
  return value.trim()
}

export function normalizeIncoming(raw: unknown): Incoming {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('消息必须是 JSON 对象。')
  const r = raw as Record<string, unknown>
  const conversation = required(r.conversation, '会话标识', 300)
  const content = required(r.content, '消息内容')
  const direction = r.direction ?? 'in'
  if (direction !== 'in' && direction !== 'out') throw new Error('direction 必须是 in 或 out。')
  let timestamp: number | undefined
  if (r.timestamp !== undefined && r.timestamp !== '') {
    timestamp = typeof r.timestamp === 'number' ? r.timestamp : Date.parse(String(r.timestamp))
    if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp > 8.64e15) throw new Error('消息时间格式无效。')
  }
  let attachments: IncomingAttachment[] | undefined
  if (r.attachments !== undefined) {
    if (!Array.isArray(r.attachments) || r.attachments.length > 10) throw new Error('每条消息最多包含 10 个附件。')
    attachments = r.attachments.map((item: unknown) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('附件格式无效。')
      const f = item as Record<string, unknown>
      const name = required(f.name, '附件名称', 300)
      if (typeof f.contentBase64 !== 'string' || f.contentBase64.length > 14_000_000 ||
          !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(f.contentBase64)) {
        throw new Error('附件内容需要是有效的 Base64 数据，且不能超过 10 MB。')
      }
      const content = Buffer.from(f.contentBase64, 'base64')
      if (content.length > 10 * 1024 * 1024) throw new Error('附件不能超过 10 MB。')
      const kind = f.kind ?? kindFromName(name)
      if (kind !== 'image' && kind !== 'file' && kind !== 'voice' && kind !== 'video') throw new Error('附件类型无效。')
      return { kind, name, content }
    })
  }
  const sender = r.sender === undefined || r.sender === '' ? (direction === 'out' ? '我' : conversation) : required(r.sender, '发送人', 300)
  const externalId = r.externalId ?? r.id
  if (externalId !== undefined && typeof externalId !== 'string' && typeof externalId !== 'number') throw new Error('消息 ID 格式无效。')
  return {
    conversation,
    title: r.title === undefined ? undefined : required(r.title, '会话名称', 300),
    sender,
    content,
    timestamp,
    direction,
    externalId: externalId === undefined ? undefined : String(externalId).slice(0, 300),
    isGroup: r.isGroup === true,
    ...(attachments?.length ? { attachments } : {}),
  }
}

function parseDate(s: string): number | undefined {
  const t = new Date(s.replace(/\//g, '-').replace(' ', 'T')).getTime()
  return Number.isFinite(t) ? t : undefined
}

export function parseImport(content: string, conversation: string, sender: string): Incoming[] {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim()
  if (!text) throw new Error('请粘贴聊天内容或选择文件。')
  let items: Incoming[] = []
  if ((text.startsWith('[') && /^\[\s*(\{|\[|\])/.test(text)) || text.startsWith('{')) {
    let parsed: unknown
    try { parsed = JSON.parse(text) } catch { throw new Error('JSON 格式无效，请检查文件内容。') }
    const list = Array.isArray(parsed) ? parsed : (parsed as { messages?: unknown }).messages
    if (!Array.isArray(list)) throw new Error('JSON 需要是消息数组，或包含 messages 数组的对象。')
    items = list.map((item, i) => {
      try {
        const obj = item && typeof item === 'object' && !Array.isArray(item)
          ? { conversation, ...item as Record<string, unknown> }
          : item
        return normalizeIncoming(obj)
      } catch (e) {
        throw new Error(`第 ${i + 1} 条消息：${(e as Error).message}`)
      }
    })
  } else {
    const conv = required(conversation, '会话名称', 300)
    const defaultSender = sender.trim() || conv
    const datePattern = '(\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}[ T]\\d{1,2}:\\d{2}(?::\\d{2})?)'
    const header = new RegExp(`^(.{1,80}?)\\s+${datePattern}\\s*$`)
    const bracket = new RegExp(`^\\[?${datePattern}\\]?\\s+([^:：]{1,80})[:：]\\s*(.*)$`)
    const reverse = new RegExp(`^\\[?${datePattern}\\]?\\s+([^:：]{1,80})$`)
    for (const line of text.split('\n')) {
      let who: string | undefined
      let time: number | undefined
      let body = ''
      const b = line.match(bracket)
      const h = !b ? line.match(header) : null
      const r = !b && !h ? line.match(reverse) : null
      if (b) { time = parseDate(b[1]); who = b[2].trim(); body = b[3] }
      else if (h) { who = h[1].trim(); time = parseDate(h[2]) }
      else if (r) { time = parseDate(r[1]); who = r[2].trim() }
      if (who && time !== undefined) {
        items.push({ conversation: conv, sender: who, content: body, timestamp: time, direction: who === '我' ? 'out' : 'in' })
      } else if (items.length) {
        items[items.length - 1].content += (items[items.length - 1].content ? '\n' : '') + line
      } else if (line.trim()) {
        items.push({ conversation: conv, sender: defaultSender, content: line, direction: defaultSender === '我' ? 'out' : 'in' })
      }
    }
    items = items.map(m => ({ ...m, content: m.content.trim() })).filter(m => m.content)
    for (const item of items) {
      if (item.content.length > 20000) throw new Error('单条消息超过 20000 个字符，请拆分后导入。')
    }
  }
  if (!items.length) throw new Error('没有找到可导入的消息。')
  if (items.length > 5000) throw new Error('一次最多导入 5000 条消息。')
  const occurrences = new Map<string, number>()
  return items.map(item => {
    if (item.externalId) return item
    const base = hash(JSON.stringify([item.conversation, item.sender, item.content, item.timestamp ?? null, item.direction ?? 'in']))
    const n = occurrences.get(base) ?? 0
    occurrences.set(base, n + 1)
    return { ...item, externalId: `import:${base}:${n}` }
  })
}
