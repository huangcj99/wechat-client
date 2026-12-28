import { createDecipheriv } from 'node:crypto'
import dns from 'node:dns/promises'
import net from 'node:net'
import type { Account, AttachmentKind, AttachmentSource } from '../shared/types.ts'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>

export interface IncomingAttachment {
  kind: AttachmentKind
  name: string
  content?: Buffer
  source?: Omit<AttachmentSource, 'accountId' | 'messageId'>
}

export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024

const labels: Record<AttachmentKind, string> = { image: '图片', file: '文件', voice: '语音', video: '视频' }
const defaults: Record<AttachmentKind, string> = { image: 'image.jpg', file: 'file.bin', voice: 'voice.silk', video: 'video.mp4' }

export function attachmentLabel(kind: AttachmentKind) { return labels[kind] }

export function wechatAttachments(m: Json): IncomingAttachment[] {
  const result: IncomingAttachment[] = []
  for (const item of Array.isArray(m.item_list) ? m.item_list : []) {
    const kind: AttachmentKind | undefined = ({ 2: 'image', 3: 'voice', 4: 'file', 5: 'video' } as Record<number, AttachmentKind>)[item.type]
    if (!kind) continue
    const body = item[`${kind}_item`] ?? {}
    const media = body.media
    if (!media || (!media.full_url && !media.encrypt_query_param)) continue
    const url = media.full_url
      ? String(media.full_url)
      : `https://novac2c.cdn.weixin.qq.com/c2c/download?encrypted_query_param=${encodeURIComponent(String(media.encrypt_query_param))}`
    const aesKey = kind === 'image' && body.aeskey
      ? Buffer.from(String(body.aeskey), 'hex').toString('base64')
      : media.aes_key ? String(media.aes_key) : undefined
    result.push({
      kind,
      name: kind === 'file' && body.file_name ? String(body.file_name) : defaults[kind],
      source: { protocol: 'wechat', url, aesKey },
    })
  }
  return result
}

export function wecomAttachments(b: Json): IncomingAttachment[] {
  const result: IncomingAttachment[] = []
  const items: Json[] = b.msgtype === 'mixed' ? (Array.isArray(b.mixed?.msg_item) ? b.mixed.msg_item : []) : [b]
  for (const item of items) {
    const kind = item?.msgtype
    if (!['image', 'file', 'voice', 'video'].includes(kind)) continue
    const body = item[kind]
    if (!body?.url) continue
    result.push({
      kind,
      name: String(body.filename || body.file_name || body.name || defaults[kind as AttachmentKind]),
      source: { protocol: 'wecom', url: String(body.url), aesKey: body.aeskey ? String(body.aeskey) : undefined },
    })
  }
  return result
}

export function decodeWechat(content: Buffer, key?: string, kind: AttachmentKind = 'file') {
  if (!key) {
    if (kind === 'image') return content
    throw new Error('附件缺少解密密钥。')
  }
  let decoded = Buffer.from(key, 'base64')
  if (decoded.length === 32 && /^[a-f0-9]{32}$/i.test(decoded.toString('ascii'))) decoded = Buffer.from(decoded.toString('ascii'), 'hex')
  if (decoded.length !== 16) throw new Error('微信附件密钥格式无效。')
  const decipher = createDecipheriv('aes-128-ecb', decoded, null)
  return Buffer.concat([decipher.update(content), decipher.final()])
}

function decodeCbc(content: Buffer, key: Buffer) {
  if (key.length !== 32) throw new Error('企业微信附件密钥格式无效。')
  const decipher = createDecipheriv('aes-256-cbc', key, key.subarray(0, 16))
  decipher.setAutoPadding(false)
  const plain = Buffer.concat([decipher.update(content), decipher.final()])
  const pad = plain[plain.length - 1]
  if (!pad || pad > 32 || pad > plain.length) throw new Error('企业微信附件解密失败。')
  for (let i = plain.length - pad; i < plain.length; i++) {
    if (plain[i] !== pad) throw new Error('企业微信附件解密失败。')
  }
  return plain.subarray(0, plain.length - pad)
}

export function decodeWecom(content: Buffer, key?: string) {
  if (!key) throw new Error('附件缺少解密密钥。')
  const candidates: Buffer[] = []
  if (Buffer.byteLength(key) === 32) candidates.push(Buffer.from(key, 'utf8'))
  candidates.push(Buffer.from(key, 'base64'))
  let last: unknown
  for (const candidate of candidates) {
    try { return decodeCbc(content, candidate) } catch (e) { last = e }
  }
  throw last instanceof Error ? last : new Error('企业微信附件解密失败。')
}

function privateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase()
    if (lower.startsWith('::ffff:')) return privateAddress(lower.slice(7))
    return lower === '::' || lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') ||
      lower.startsWith('fe80') || lower.startsWith('ff')
  }
  return true
}

async function checkUrl(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('附件下载地址无效。')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost')) throw new Error('附件下载地址无效。')
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true })
  if (!addresses.length || addresses.some(a => privateAddress(a.address))) throw new Error('附件下载地址不能指向本地网络。')
  return url
}

async function fetchBytes(value: string, signal: AbortSignal) {
  let url = value
  for (let redirects = 0; redirects <= 3; redirects++) {
    const checked = await checkUrl(url)
    const res = await fetch(checked, { signal, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel()
      url = new URL(res.headers.get('location')!, checked).toString()
      continue
    }
    if (!res.ok) {
      await res.body?.cancel()
      throw new Error(`附件下载失败：HTTP ${res.status}`)
    }
    if (Number(res.headers.get('content-length') || 0) > MAX_ATTACHMENT_BYTES + 64) {
      await res.body?.cancel()
      throw new Error('附件超过 50 MB，请在官方客户端中查看。')
    }
    const chunks: Uint8Array[] = []
    let size = 0
    if (res.body) {
      const reader = res.body.getReader()
      try {
        while (true) {
          const { done, value: chunk } = await reader.read()
          if (done) break
          size += chunk.byteLength
          if (size > MAX_ATTACHMENT_BYTES + 64) {
            await reader.cancel()
            throw new Error('附件超过 50 MB，请在官方客户端中查看。')
          }
          chunks.push(chunk)
        }
      } finally {
        reader.releaseLock()
      }
    }
    return { content: Buffer.concat(chunks), headers: res.headers }
  }
  throw new Error('附件下载重定向次数过多。')
}

export function detectedName(name: string, content: Buffer, kind: AttachmentKind) {
  if (kind === 'file') return name
  let ext = ''
  if (content.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ext = '.png'
  else if (content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) ext = '.jpg'
  else if (content.subarray(0, 3).toString() === 'GIF') ext = '.gif'
  else if (content.subarray(0, 4).toString() === 'RIFF' && content.subarray(8, 12).toString() === 'WEBP') ext = '.webp'
  else if (content.subarray(0, 4).toString() === '%PDF') ext = '.pdf'
  else if (content.subarray(4, 8).toString() === 'ftyp') ext = '.mp4'
  if (!ext) return name
  return name.replace(/\.[^.]*$/, '') + ext
}

function dispositionName(value: string | null) {
  if (!value) return ''
  const extended = value.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/)
  if (extended) {
    try { return decodeURIComponent(extended[1].trim()) } catch { /* 使用普通文件名 */ }
  }
  const plain = value.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/)
  return (plain?.[1] || plain?.[2] || '').trim()
}

export async function downloadAttachment(
  source: AttachmentSource,
  kind: AttachmentKind,
  name: string,
  account: Account,
  corpToken: (a: Account) => Promise<string>,
  signal: AbortSignal,
): Promise<{ content: Buffer; name: string }> {
  let url = source.url || ''
  if (source.protocol === 'wecom-app') {
    const token = await corpToken(account)
    const target = new URL('https://qyapi.weixin.qq.com/cgi-bin/media/get')
    target.searchParams.set('access_token', token)
    target.searchParams.set('media_id', source.mediaId || '')
    url = target.toString()
  }
  let downloaded: Awaited<ReturnType<typeof fetchBytes>>
  try {
    downloaded = await fetchBytes(url, signal)
  } catch (e) {
    if (source.protocol === 'wecom-app') {
      // 避免将包含访问令牌的地址写入错误信息。
      throw new Error('企业微信附件下载失败，请检查连接后重试。')
    }
    throw e
  }
  let content: Buffer = downloaded.content
  if (source.protocol === 'wechat') content = decodeWechat(content, source.aesKey, kind)
  else if (source.protocol === 'wecom') content = decodeWecom(content, source.aesKey)
  else if ((downloaded.headers.get('content-type') || '').includes('application/json')) {
    let error: Json | undefined
    try { error = JSON.parse(content.toString('utf8')) as Json } catch { /* 文件本身可能是 JSON */ }
    if (error?.errcode) throw new Error(`企业微信附件下载失败：${String(error.errmsg || error.errcode)}`)
  }
  if (content.length > MAX_ATTACHMENT_BYTES) throw new Error('附件超过 50 MB，请在官方客户端中查看。')
  const headerName = dispositionName(downloaded.headers.get('content-disposition'))
  const finalName = kind === 'file' && name === defaults.file && headerName ? headerName : name
  return { content, name: detectedName(finalName, content, kind) }
}

export function kindFromName(name: string): AttachmentKind {
  if (/\.(png|jpe?g|gif|webp|bmp|heic)$/i.test(name)) return 'image'
  if (/\.(mp4|mov|webm|mkv|avi)$/i.test(name)) return 'video'
  if (/\.(mp3|wav|m4a|silk|amr|ogg|aac)$/i.test(name)) return 'voice'
  return 'file'
}
