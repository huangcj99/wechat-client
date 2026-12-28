import WebSocket from 'ws'
import QRCode from 'qrcode'
import { randomBytes, randomUUID } from 'node:crypto'
import type { Account, ConnectionStatus, Conversation, LoginState } from '../shared/types.ts'
import type { Incoming } from './importer.ts'
import { hash } from './importer.ts'
import { wechatAttachments, wecomAttachments } from './media.ts'

const WX_BASE = 'https://ilinkai.weixin.qq.com'
const WX_VERSION = '2.4.10'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = Record<string, any>

export function errorText(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return '请求超时或已取消。'
    return e.message
  }
  return String(e)
}

export function wechatBase(value?: string): string {
  if (!value) return WX_BASE
  const url = new URL(value.includes('://') ? value : `https://${value}`)
  const host = url.hostname.toLowerCase()
  const allowed = ['weixin.qq.com', 'wechat.com', 'qq.com'].some(d => host === d || host.endsWith('.' + d))
  if (url.protocol !== 'https:' || !allowed || url.username || url.password || (url.port && url.port !== '443')) {
    throw new Error('微信返回了无法识别的服务地址。')
  }
  return url.origin
}

export function parseLossless(raw: string): Json {
  return JSON.parse(raw, (key: string, value: unknown, context?: { source?: string }) => {
    if (['message_id', 'msg_id', 'svr_id'].includes(key) && typeof value === 'number' && context?.source) return context.source
    return value
  }) as Json
}

function wxHeaders(token?: string, get = false): Record<string, string> {
  const headers: Record<string, string> = {
    'iLink-App-Id': 'bot',
    'iLink-App-ClientVersion': String((2 << 16) | (4 << 8) | 10),
  }
  if (!get) {
    headers['Content-Type'] = 'application/json'
    headers.AuthorizationType = 'ilink_bot_token'
    headers['X-WECHAT-UIN'] = Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64')
  }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

export async function wxRequest(
  endpoint: string,
  options: { base?: string; token?: string; body?: Json; get?: boolean; signal?: AbortSignal; timeout?: number } = {},
): Promise<Json> {
  const timeout = AbortSignal.timeout(options.timeout ?? 15000)
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  const body = options.get ? undefined : JSON.stringify(
    endpoint.startsWith('get_bot_qrcode')
      ? options.body ?? {}
      : { ...options.body, base_info: { channel_version: WX_VERSION, bot_agent: 'WechatWorkbench/0.1.0' } },
  )
  const res = await fetch(`${wechatBase(options.base)}/ilink/bot/${endpoint}`, {
    method: options.get ? 'GET' : 'POST',
    headers: wxHeaders(options.token, options.get),
    body,
    signal,
    redirect: 'error',
  })
  if (!res.ok) throw new Error(`微信接口返回 HTTP ${res.status}。`)
  const raw = await res.text()
  if (!raw.trim()) throw new Error('微信接口返回了空响应。')
  return parseLossless(raw)
}

function checkWx(r: Json) {
  if ((r.ret && Number(r.ret) !== 0) || (r.errcode && Number(r.errcode) !== 0)) {
    const code = Number(r.ret || r.errcode)
    if (code === -14 || Number(r.errcode) === -14) throw new WechatExpiredError()
    throw new Error(`微信接口错误 ${code}：${r.errmsg || '未知错误'}`)
  }
}

class WechatExpiredError extends Error {
  constructor() { super('微信登录已失效，请重新扫码连接。') }
}

export function wechatIncoming(m: Json): Incoming | null {
  if (m.message_type === 2 || m.delete_time_ms) return null
  const from = String(m.from_user_id || '')
  if (!from) return null
  const parts: string[] = []
  for (const item of Array.isArray(m.item_list) ? m.item_list : []) {
    if (item.type === 1 && item.text_item?.text) parts.push(String(item.text_item.text))
    else if (item.type === 2) parts.push('[图片] 请在微信中查看原图。')
    else if (item.type === 3) parts.push(item.voice_item?.text ? `[语音] ${item.voice_item.text}` : '[语音] 请在微信中收听。')
    else if (item.type === 4) parts.push(`[文件] ${item.file_item?.file_name || '未命名文件'}（请在微信中查看）`)
    else if (item.type === 5) parts.push('[视频] 请在微信中查看。')
  }
  if (!parts.length) return null
  const peer = String(m.group_id || from)
  const id = m.message_id ?? m.client_id
  const attachments = wechatAttachments(m)
  return {
    ...(attachments.length ? { attachments } : {}),
    conversation: peer,
    title: from,
    sender: from,
    content: parts.join('\n').slice(0, 20000),
    timestamp: Number(m.create_time_ms) || Date.now(),
    externalId: id !== undefined ? String(id) : hash(JSON.stringify(m)),
    isGroup: !!m.group_id,
    contextToken: m.context_token ? String(m.context_token) : undefined,
  }
}

export function wecomIncoming(b: Json): Incoming | null {
  if (!b || !b.msgid) return null
  const from = String(b.from?.userid || '')
  const group = b.chattype === 'group'
  const peer = String(group ? b.chatid || '' : from)
  if (!peer) return null
  let content = ''
  switch (b.msgtype) {
    case 'text': content = String(b.text?.content || ''); break
    case 'voice': content = `[语音] ${b.voice?.content || '请在企业微信中收听。'}`; break
    case 'image': content = '[图片] 请在企业微信中查看原图。'; break
    case 'file': content = `[文件] ${b.file?.filename || b.file?.name || '附件'}（请在企业微信中查看）`; break
    case 'video': content = '[视频] 请在企业微信中查看。'; break
    case 'mixed':
      content = (Array.isArray(b.mixed?.msg_item) ? b.mixed.msg_item : [])
        .map((i: Json) => i.msgtype === 'text' ? String(i.text?.content || '') : '[附件] 请在企业微信中查看。')
        .join('\n')
      break
    default: content = `[${String(b.msgtype || '未知消息')}] 请在企业微信中查看。`
  }
  if (!content.trim()) return null
  const quote = b.quote?.text?.content
  if (quote) content = `引用：${String(quote)}\n\n${content}`
  const attachments = wecomAttachments(b)
  return {
    ...(attachments.length ? { attachments } : {}),
    conversation: `${group ? 'group' : 'single'}:${peer}`,
    title: peer,
    sender: from || peer,
    content: content.slice(0, 20000),
    externalId: String(b.msgid),
    isGroup: group,
  }
}

interface Hooks {
  account(id: string): Account | undefined
  receive(accountId: string, messages: Incoming[]): void
  save(): void
  changed(): void
  accounts?(): Account[]
}

interface Runtime {
  controller: AbortController
  ws?: WebSocket
  timer?: NodeJS.Timeout
  heartbeat?: NodeJS.Timeout
  pending: Map<string, { resolve: () => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>
  attempts: number
}

interface Login {
  state: LoginState
  controller: AbortController
  pinResolve?: (pin: string) => void
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  if (signal.aborted) return resolve()
  const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
  const timer = setTimeout(done, ms)
  signal.addEventListener('abort', done, { once: true })
})

export class Connectors {
  statuses = new Map<string, ConnectionStatus>()
  private runtimes = new Map<string, Runtime>()
  private login?: Login
  private corpTokens = new Map<string, { token: string; expires: number }>()
  private hooks: Hooks
  wecomUrl = 'wss://openws.work.weixin.qq.com'

  constructor(hooks: Hooks) { this.hooks = hooks }

  get loginState() { return this.login?.state ?? null }

  private status(id: string, state: ConnectionStatus['state'], detail?: string) {
    this.statuses.set(id, { state, detail })
    this.hooks.changed()
  }

  start(account: Account) {
    this.stop(account.id)
    if (!account.enabled) {
      this.status(account.id, 'disconnected')
      return
    }
    if (account.connector === 'local') {
      this.status(account.id, 'local', account.config.watchDir ? '正在检查导入文件夹' : '可导入聊天记录或接收桥接消息')
      return
    }
    if (account.connector === 'wecom-app') {
      this.status(account.id, 'connecting', '正在验证企业微信应用凭据')
      const rt = this.runtime(account.id)
      void this.corpToken(account).then(() => {
        if (!rt.controller.signal.aborted) this.status(account.id, 'connected', '应用凭据有效，等待回调消息')
      }).catch(e => {
        if (!rt.controller.signal.aborted) this.status(account.id, 'error', errorText(e))
      })
      return
    }
    if (account.connector === 'wechat-clawbot') {
      if (!account.config.token) {
        this.status(account.id, 'disconnected', '请使用手机微信扫码')
        return
      }
      const rt = this.runtime(account.id)
      void this.pollWechat(account.id, rt)
      return
    }
    const rt = this.runtime(account.id)
    this.openWecom(account.id, rt)
  }

  private runtime(id: string): Runtime {
    const rt: Runtime = { controller: new AbortController(), pending: new Map(), attempts: 0 }
    this.runtimes.set(id, rt)
    return rt
  }

  stop(id: string) {
    const rt = this.runtimes.get(id)
    if (rt) {
      rt.controller.abort()
      clearTimeout(rt.timer)
      clearInterval(rt.heartbeat)
      for (const p of rt.pending.values()) {
        clearTimeout(p.timer)
        p.reject(new Error('连接已断开，请确认消息是否送达。'))
      }
      rt.pending.clear()
      rt.ws?.terminate()
      this.runtimes.delete(id)
    }
    this.corpTokens.delete(id)
    this.statuses.set(id, { state: 'disconnected' })
  }

  stopAll() {
    for (const id of [...this.runtimes.keys()]) this.stop(id)
    this.cancelLogin()
  }

  private async pollWechat(id: string, rt: Runtime) {
    const signal = rt.controller.signal
    this.status(id, 'connecting')
    try {
      const a = this.hooks.account(id)!
      await wxRequest('msg/notifystart', { base: a.config.baseUrl, token: a.config.token, signal })
    } catch {
      // 启动通知失败时仍继续尝试接收消息。
    }
    while (!signal.aborted) {
      const a = this.hooks.account(id)
      if (!a) return
      try {
        const started = Date.now()
        const r = await wxRequest('getupdates', {
          base: a.config.baseUrl,
          token: a.config.token,
          body: { get_updates_buf: a.config.cursor || '' },
          signal,
          timeout: 45000,
        })
        if (signal.aborted) return
        checkWx(r)
        const incoming = (Array.isArray(r.msgs) ? r.msgs : [])
          .map((m: Json) => wechatIncoming(m))
          .filter((m: Incoming | null): m is Incoming => !!m)
        if (r.get_updates_buf) a.config.cursor = String(r.get_updates_buf)
        if (incoming.length) this.hooks.receive(id, incoming)
        else if (r.get_updates_buf) this.hooks.save()
        rt.attempts = 0
        if (this.statuses.get(id)?.state !== 'connected') this.status(id, 'connected')
        if (!incoming.length && Date.now() - started < 1000) await sleep(1000, signal)
      } catch (e) {
        if (signal.aborted) return
        if (e instanceof Error && e.name === 'TimeoutError') continue
        if (e instanceof WechatExpiredError) {
          this.status(id, 'error', e.message)
          return
        }
        rt.attempts++
        this.status(id, 'error', `${errorText(e)} 正在重试。`)
        await sleep(Math.min(30000, 2000 * 2 ** Math.min(rt.attempts - 1, 4)), signal)
      }
    }
  }

  cancelLogin(accountId?: string) {
    if (this.login && (!accountId || this.login.state.accountId === accountId)) {
      this.login.controller.abort()
      this.login = undefined
      this.hooks.changed()
    }
  }

  async startLogin(account: Account, existingTokens: string[]) {
    this.cancelLogin()
    const login: Login = {
      state: { accountId: account.id, status: 'wait' },
      controller: new AbortController(),
    }
    this.login = login
    const signal = login.controller.signal
    try {
      const r = await wxRequest('get_bot_qrcode?bot_type=3', {
        body: { local_token_list: existingTokens.slice(-10) },
        signal,
      })
      checkWx(r)
      if (!r.qrcode || !r.qrcode_img_content) throw new Error('微信未返回登录二维码。')
      login.state.image = await QRCode.toDataURL(String(r.qrcode_img_content), { width: 280, margin: 1 })
      if (signal.aborted) return
      this.hooks.changed()
      void this.waitLogin(login, String(r.qrcode))
    } catch (e) {
      if (!signal.aborted) {
        login.state = { accountId: account.id, status: 'error', detail: errorText(e) }
        this.hooks.changed()
      }
    }
  }

  submitPin(accountId: string, pin: string) {
    const login = this.login
    if (!login || login.state.accountId !== accountId || !login.pinResolve) throw new Error('当前不需要验证码。')
    if (!/^\d{1,12}$/.test(pin)) throw new Error('请输入手机微信显示的数字验证码。')
    const resolve = login.pinResolve
    login.pinResolve = undefined
    login.state.status = 'scaned'
    login.state.detail = undefined
    resolve(pin)
    this.hooks.changed()
  }

  private async waitLogin(login: Login, qrcode: string) {
    const signal = login.controller.signal
    const deadline = Date.now() + 8 * 60_000
    let base = WX_BASE
    let pin: string | undefined
    try {
      while (!signal.aborted && Date.now() < deadline) {
        let r: Json
        try {
          const query = new URLSearchParams({ qrcode })
          if (pin) query.set('verify_code', pin)
          r = await wxRequest(`get_qrcode_status?${query}`, { base, get: true, signal, timeout: 35000 })
        } catch (e) {
          if (signal.aborted) return
          login.state.detail = `查询扫码状态失败：${errorText(e)}`
          this.hooks.changed()
          await sleep(2000, signal)
          continue
        }
        if (signal.aborted) return
        const status = String(r.status || 'wait')
        login.state.detail = undefined
        if (status === 'confirmed') {
          const a = this.hooks.account(login.state.accountId)
          if (!a) return
          if (!r.bot_token) throw new Error('微信未返回登录凭据。')
          const userId = String(r.ilink_user_id || '')
          const botId = String(r.ilink_bot_id || '')
          if (a.config.botUserId && userId && a.config.botUserId !== userId) {
            throw new Error('扫码使用的微信与此账号之前连接的微信不同。请添加一个新账号，以隔离两个账号的数据。')
          }
          const duplicate = this.hooks.accounts?.().find(other => other.id !== a.id && other.connector === 'wechat-clawbot' &&
            botId && other.config.botId === botId)
          if (duplicate) {
            throw new Error(`此微信已连接到「${duplicate.name}」。请使用已有账号，避免重复接收消息。`)
          }
          a.config.token = String(r.bot_token)
          a.config.baseUrl = wechatBase(r.baseurl ? String(r.baseurl) : undefined)
          a.config.botUserId = String(r.ilink_user_id || '')
          a.config.botId = String(r.ilink_bot_id || '')
          a.config.cursor = ''
          a.enabled = true
          this.hooks.save()
          login.state = { accountId: a.id, status: 'confirmed' }
          this.start(a)
          this.hooks.changed()
          return
        }
        if (status.includes('need_verifycode')) {
          login.state.status = 'need_verifycode'
          login.state.detail = pin ? '验证码不匹配，请重新输入。' : '请输入手机微信显示的数字验证码。'
          this.hooks.changed()
          pin = await new Promise<string>((resolve, reject) => {
            const remaining = Math.max(1, deadline - Date.now())
            const abort = () => { clearTimeout(timer); reject(new Error('扫码已取消。')) }
            const timer = setTimeout(() => { signal.removeEventListener('abort', abort); reject(new Error('验证码等待超时，请重新扫码。')) }, remaining)
            signal.addEventListener('abort', abort, { once: true })
            login.pinResolve = value => {
              clearTimeout(timer)
              signal.removeEventListener('abort', abort)
              resolve(value)
            }
          })
          continue
        }
        if (status === 'expired' || status === 'verify_code_blocked') {
          login.state = { accountId: login.state.accountId, status: 'expired', detail: '二维码已失效，请重新生成。' }
          this.hooks.changed()
          return
        }
        if (status === 'binded_redirect') throw new Error('微信提示此账号已绑定，未返回新的登录凭据。请在手机微信中检查 ClawBot 绑定后重试。')
        if (status === 'scaned') { login.state.status = 'scaned'; pin = undefined }
        if (status === 'scaned_but_redirect' && r.redirect_host) base = wechatBase(String(r.redirect_host))
        this.hooks.changed()
        await sleep(800, signal)
      }
      if (!signal.aborted) {
        login.state = { accountId: login.state.accountId, status: 'expired', detail: '二维码已过期，请重新生成。' }
        this.hooks.changed()
      }
    } catch (e) {
      if (!signal.aborted) {
        login.state = { accountId: login.state.accountId, status: 'error', detail: errorText(e) }
        this.hooks.changed()
      }
    }
  }

  private openWecom(id: string, rt: Runtime) {
    const a = this.hooks.account(id)
    if (!a || rt.controller.signal.aborted) return
    this.status(id, 'connecting')
    const ws = new WebSocket(this.wecomUrl, { handshakeTimeout: 15000, maxPayload: 2 * 1024 * 1024 })
    rt.ws = ws
    let terminal = false
    let lastSeen = Date.now()
    const subscribeId = randomUUID()

    const request = (cmd: string, body: Json | undefined, reqId = randomUUID()) => new Promise<void>((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) return reject(new Error('企业微信尚未连接。'))
      const timer = setTimeout(() => {
        rt.pending.delete(reqId)
        reject(new Error('企业微信响应超时。'))
      }, 10000)
      rt.pending.set(reqId, { resolve, reject, timer })
      ws.send(JSON.stringify({ cmd, headers: { req_id: reqId }, ...(body ? { body } : {}) }), err => {
        if (err) {
          clearTimeout(timer)
          rt.pending.delete(reqId)
          reject(err)
        }
      })
    })
    this.wecomRequests.set(id, request)

    ws.on('open', () => {
      void request('aibot_subscribe', { bot_id: a.config.botId, secret: a.config.secret }, subscribeId).then(() => {
        if (rt.controller.signal.aborted || rt.ws !== ws) return
        rt.attempts = 0
        this.status(id, 'connected')
      }).catch(e => {
        if (rt.controller.signal.aborted || rt.ws !== ws) return
        this.status(id, 'error', errorText(e))
        if (e instanceof WecomRejectedError) terminal = true
        ws.terminate()
      })
      clearInterval(rt.heartbeat)
      rt.heartbeat = setInterval(() => {
        if (Date.now() - lastSeen > 90000) { ws.terminate(); return }
        if (ws.readyState === WebSocket.OPEN) {
          void request('ping', undefined).catch(() => ws.terminate())
        }
      }, 30000)
    })
    ws.on('message', data => {
      lastSeen = Date.now()
      if (rt.controller.signal.aborted || rt.ws !== ws) return
      try {
        const frame = JSON.parse(data.toString()) as Json
        if (frame.cmd === 'aibot_msg_callback') {
          const message = wecomIncoming(frame.body)
          if (message) this.hooks.receive(id, [message])
          return
        }
        if (frame.cmd === 'aibot_event_callback') {
          if (frame.body?.event?.eventtype === 'disconnected_event') {
            terminal = true
            this.status(id, 'error', '此机器人已在其他地方建立连接。请关闭另一处连接后，在这里重新连接。')
            ws.terminate()
          }
          return
        }
        const reqId = frame.headers?.req_id
        const pending = rt.pending.get(reqId)
        if (pending) {
          clearTimeout(pending.timer)
          rt.pending.delete(reqId)
          if (frame.errcode && Number(frame.errcode) !== 0) {
            pending.reject(new WecomRejectedError(`企业微信错误 ${frame.errcode}：${frame.errmsg || '未知错误'}`))
          } else pending.resolve()
        }
      } catch (e) {
        this.status(id, 'error', `处理企业微信消息失败：${errorText(e)}`)
      }
    })
    ws.on('error', e => {
      if (!rt.controller.signal.aborted) this.status(id, 'error', errorText(e))
    })
    ws.on('close', () => {
      if (rt.ws !== ws) return
      clearInterval(rt.heartbeat)
      for (const p of rt.pending.values()) {
        clearTimeout(p.timer)
        p.reject(new Error('企业微信连接已断开，请确认消息是否送达。'))
      }
      rt.pending.clear()
      if (rt.controller.signal.aborted || terminal) return
      rt.attempts++
      this.status(id, 'connecting', '连接断开，正在重新连接')
      rt.timer = setTimeout(() => this.openWecom(id, rt), Math.min(30000, 1000 * 2 ** Math.min(rt.attempts, 5)))
    })
  }

  private wecomRequests = new Map<string, (cmd: string, body: Json | undefined) => Promise<void>>()

  mediaToken(a: Account): Promise<string> {
    return this.corpToken(a)
  }

  private async corpToken(a: Account, force = false): Promise<string> {
    const cached = this.corpTokens.get(a.id)
    if (!force && cached && cached.expires > Date.now()) return cached.token
    const url = new URL('https://qyapi.weixin.qq.com/cgi-bin/gettoken')
    url.searchParams.set('corpid', a.config.corpId || '')
    url.searchParams.set('corpsecret', a.config.secret || '')
    let r: Json
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      r = await res.json() as Json
    } catch {
      throw new Error('无法连接企业微信，请检查网络。')
    }
    if (r.errcode || !r.access_token) throw new Error(`企业微信错误 ${r.errcode ?? ''}：${r.errmsg || '获取访问凭据失败'}`)
    this.corpTokens.set(a.id, { token: String(r.access_token), expires: Date.now() + Math.max(60, Number(r.expires_in || 7200) - 120) * 1000 })
    return String(r.access_token)
  }

  async send(a: Account, c: Conversation, content: string) {
    if (!a.enabled) throw new Error('此账号已暂停连接。')
    if (c.transport === 'import' || a.connector === 'local') throw new Error('此会话来自导入或自定义桥接，请复制回复并在原客户端发送。')
    if (a.connector === 'wechat-clawbot') {
      if (!a.config.token) throw new Error('请先扫码连接微信。')
      const r = await wxRequest('sendmessage', {
        base: a.config.baseUrl,
        token: a.config.token,
        body: {
          msg: {
            from_user_id: '',
            to_user_id: c.peer,
            client_id: randomUUID(),
            message_type: 2,
            message_state: 2,
            context_token: c.contextToken,
            item_list: [{ type: 1, text_item: { text: content } }],
          },
        },
      })
      checkWx(r)
      return
    }
    if (a.connector === 'wecom-bot') {
      const request = this.wecomRequests.get(a.id)
      if (!request || this.statuses.get(a.id)?.state !== 'connected') throw new Error('企业微信尚未连接。')
      if (Buffer.byteLength(content) > 20480) throw new Error('企业微信消息不能超过 20480 字节。')
      await request('aibot_send_msg', {
        chatid: c.peer,
        chat_type: c.isGroup ? 2 : 1,
        msgtype: 'markdown',
        markdown: { content },
      })
      return
    }
    if (Buffer.byteLength(content) > 2048) throw new Error('企业微信自建应用的文本消息不能超过 2048 字节，请缩短内容。')
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.corpToken(a, attempt > 0)
      let r: Json
      try {
        const res = await fetch(`https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(token)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ touser: c.peer, msgtype: 'text', agentid: Number(a.config.agentId), text: { content } }),
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        r = await res.json() as Json
      } catch {
        throw new Error('企业微信发送请求失败，请先到企业微信确认是否已送达。')
      }
      if (attempt === 0 && [40014, 42001].includes(Number(r.errcode))) continue
      if (r.errcode) throw new Error(`企业微信错误 ${r.errcode}：${r.errmsg || '发送失败'}`)
      if (r.invaliduser) throw new Error(`企业微信无法向此用户发送消息：${r.invaliduser}`)
      return
    }
  }
}

class WecomRejectedError extends Error {}
