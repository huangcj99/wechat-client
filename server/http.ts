import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { PublicState } from '../shared/types.ts'
import { demoData } from './demo.ts'
import { errorText } from './connectors.ts'
import { hash } from './importer.ts'
import { secret, Store } from './store.ts'
import { agentTools, callTool } from './tools.ts'
import { accountAgentToken, findAgentAccount, scopedWorkspace } from './scoped-agent.ts'
import { decryptWecom, parseXml, safeEqual } from './wecom-crypto.ts'
import { str, Workspace, type Input } from './workspace.ts'

const composerSequences = new Map<string, number>()

export interface ServerOptions {
  uiPort: number
  agentPort: number
  callbackPort: number
  staticDir?: string
  devSession?: boolean
  initialDemo?: boolean
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function readBody(req: IncomingMessage, max = 3_000_000): Promise<string> {
  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let failed = false
    req.on('data', (chunk: Buffer) => {
      if (failed) return
      size += chunk.length
      if (size > max) {
        failed = true
        reject(new HttpError(413, '请求内容过大。'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => { if (!failed) resolve(Buffer.concat(chunks).toString('utf8')) })
    req.on('error', reject)
  })
}

async function readJson(req: IncomingMessage, max = 3_000_000): Promise<Input> {
  const raw = await readBody(req, max)
  if (!raw) return {}
  let value: unknown
  try { value = JSON.parse(raw) } catch { throw new HttpError(400, 'JSON 格式无效。') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, '请求必须是 JSON 对象。')
  return value as Input
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(value))
}

function text(res: ServerResponse, status: number, value: string) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(value)
}

function bearer(req: IncomingMessage) {
  const value = req.headers.authorization || ''
  return value.startsWith('Bearer ') ? value.slice(7) : ''
}

function crossSite(req: IncomingMessage) {
  const site = req.headers['sec-fetch-site']
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method || '') && site && site !== 'same-origin' && site !== 'none') {
    throw new HttpError(403, '已拒绝跨站请求。')
  }
}

function localHost(req: IncomingMessage) {
  const host = req.headers.host || ''
  if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)) throw new HttpError(403, '无效的本地访问地址。')
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      const address = server.address()
      resolve(typeof address === 'object' && address ? address.port : port)
    })
  })
}

function closeServer(server: http.Server) {
  server.close()
  server.closeAllConnections()
}

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

export class AppServer {
  readonly real: Workspace
  demo: Workspace
  activeDemo: boolean
  readonly uiToken = secret()
  uiPort = 0
  agentPort = 0
  callbackPort = 0
  private errors: string[] = []
  private ui: http.Server
  private agent: http.Server
  private callback: http.Server
  private options: ServerOptions

  constructor(real: Workspace, options: ServerOptions) {
    this.real = real
    this.demo = this.createDemo()
    this.activeDemo = !!options.initialDemo
    this.options = options
    this.ui = this.makeServer((req, res) => this.handleUi(req, res))
    this.agent = this.makeServer((req, res) => this.handleAgent(req, res))
    this.callback = this.makeServer((req, res) => this.handleCallback(req, res))
  }

  private createDemo() {
    const store = new Store(undefined, undefined, demoData())
    if (this.real.store.dir) store.enableDemoStorage(path.join(this.real.store.dir, 'demo'))
    return new Workspace(store, true)
  }

  private makeServer(handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) {
    const server = http.createServer((req, res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      void handler(req, res).catch(e => {
        if (res.headersSent) { res.end(); return }
        json(res, e instanceof HttpError ? e.status : 400, { error: errorText(e) })
      })
    })
    server.requestTimeout = 120000
    server.headersTimeout = 15000
    return server
  }

  async start() {
    this.uiPort = await listen(this.ui, this.options.uiPort)
    try {
      this.agentPort = await listen(this.agent, this.options.agentPort)
    } catch (e) {
      this.errors.push(`外部 Agent 接口无法启动：${errorText(e)}`)
    }
    try {
      this.callbackPort = await listen(this.callback, this.options.callbackPort)
    } catch (e) {
      this.errors.push(`消息回调接口无法启动：${errorText(e)}`)
    }
    this.real.start()
    this.demo.start()
  }

  close() {
    this.real.close()
    this.demo.close()
    closeServer(this.ui)
    closeServer(this.agent)
    closeServer(this.callback)
  }

  private get active() { return this.activeDemo ? this.demo : this.real }

  state(): PublicState {
    const w = this.active
    const d = w.data
    const { apiKey, webhookToken, externalToken: _external, ...settings } = d.settings
    void _external
    return {
      demo: w.demo,
      revision: w.store.revision,
      accounts: d.accounts.map(({ config, ...a }) => ({
        ...a,
        config: { botId: config.botId, corpId: config.corpId, agentId: config.agentId, watchDir: config.watchDir },
        configured: a.connector === 'local' || a.connector !== 'wechat-clawbot' || !!config.token,
        status: w.demo
          ? { state: a.enabled ? 'connected' : 'disconnected', detail: '演示账号' }
          : w.connectors.statuses.get(a.id) ?? { state: 'disconnected' },
      })),
      conversations: d.conversations.map(({ contextToken: _token, ...c }) => { void _token; return c }),
      messages: d.messages,
      tasks: d.tasks,
      notes: d.notes,
      drafts: d.drafts,
      agentChat: d.agentChat,
      audit: d.audit,
      settings: { ...settings, hasApiKey: !!apiKey, hasWebhookToken: !!webhookToken },
      agentPort: this.agentPort,
      callbackPort: this.callbackPort,
      serverErrors: [
        ...this.errors,
        ...[...(w.store.local?.errors ?? [])].map(([id, error]) =>
          `账号「${d.accounts.find(a => a.id === id)?.name ?? id}」的本地存储失败：${error}`),
      ],
      login: w.connectors.loginState,
      platform: process.platform,
      storage: w.store.local?.info(d),
    }
  }

  private async handleUi(req: IncomingMessage, res: ServerResponse) {
    localHost(req)
    crossSite(req)
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (url.pathname === '/api/session' && req.method === 'POST') {
      if (!this.options.devSession || req.headers['x-workbench'] !== '1') throw new HttpError(403, '无法创建浏览器会话。')
      json(res, 200, { token: this.uiToken })
      return
    }
    if (url.pathname.startsWith('/api/')) {
      if (!safeEqual(bearer(req), this.uiToken)) throw new HttpError(401, '本地会话已失效，请重新打开应用。')
      if (url.pathname === '/api/state' && req.method === 'GET') {
        json(res, 200, this.state())
        return
      }
      if (url.pathname === '/api/rpc' && req.method === 'POST') {
        const body = await readJson(req, 15_000_000)
        const action = str(body.action, '操作', 100)
        const input = (body.input && typeof body.input === 'object' && !Array.isArray(body.input) ? body.input : {}) as Input
        if (action === 'workspace.switch') {
          this.activeDemo = input.demo === true
          json(res, 200, { result: {} })
          return
        }
        if (body.workspace !== (this.activeDemo ? 'demo' : 'real')) throw new HttpError(409, '工作区已切换，请重试。')
        const result = await this.dispatch(this.active, action, input)
        json(res, 200, { result: result ?? {} })
        return
      }
      throw new HttpError(404, '找不到此接口。')
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '不支持此请求方法。')
    const root = this.options.staticDir
    if (!root) { text(res, 404, 'Not found'); return }
    const requested = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname))
    if (!requested.startsWith(path.resolve(root) + path.sep)) throw new HttpError(403, '无效路径。')
    if (!fs.existsSync(requested) || !fs.statSync(requested).isFile()) { text(res, 404, 'Not found'); return }
    res.writeHead(200, {
      'Content-Type': mime[path.extname(requested)] || 'application/octet-stream',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Cache-Control': 'no-cache',
    })
    if (req.method === 'HEAD') res.end()
    else fs.createReadStream(requested).pipe(res)
  }

  private async dispatch(w: Workspace, action: string, input: Input): Promise<unknown> {
    const d = w.data
    switch (action) {
      case 'account.add': return w.addAccount(input)
      case 'account.update': return w.updateAccount(input)
      case 'account.delete': return w.deleteAccount(input.id)
      case 'account.reconnect': {
        const a = w.account(input.id)
        if (w.demo) return {}
        a.enabled = true
        w.store.save()
        w.connectors.start(a)
        return {}
      }
      case 'account.login': {
        const a = w.account(input.id)
        if (w.demo || a.connector !== 'wechat-clawbot') throw new Error('此账号不支持微信扫码。')
        await w.connectors.startLogin(a, d.accounts.map(x => x.config.token).filter((x): x is string => !!x))
        return {}
      }
      case 'account.pin':
        w.connectors.submitPin(str(input.id, '账号'), str(input.pin, '验证码', 12))
        return {}
      case 'account.cancelLogin':
        w.connectors.cancelLogin()
        return {}
      case 'account.bridgeToken': {
        const a = w.account(input.id)
        if (w.demo) throw new Error('演示账号没有桥接密钥。')
        if (input.rotate === true || !a.config.ingestToken) {
          a.config.ingestToken = secret()
          w.store.save()
        }
        return { token: a.config.ingestToken }
      }
      case 'messages.import': return w.import(input)
      case 'attachment.save': return w.saveLocalAttachment(input)
      case 'attachment.read': return w.readAttachment(input)
      case 'attachment.retry': return w.retryAttachment(input)
      case 'storage.sync':
        w.store.local?.sync(w.data, true)
        w.store.save()
        return {}
      case 'conversation.update': {
        const c = w.conversation(input.id)
        if (input.title !== undefined) c.title = str(input.title, '会话名称', 300)
        if (typeof input.archived === 'boolean') c.archived = input.archived
        if (typeof input.pinned === 'boolean') c.pinned = input.pinned
        if (typeof input.muted === 'boolean') c.muted = input.muted
        if (input.read === true) c.unread = 0
        if (input.read === false && c.unread === 0) c.unread = 1
        w.store.save()
        return {}
      }
      case 'conversation.composer': {
        const c = w.conversation(input.id)
        if (typeof input.content !== 'string' || typeof input.quote !== 'string') throw new Error('草稿格式无效。')
        if (input.content.length > 20000 || input.quote.length > 2000) throw new Error('草稿内容过长。')
        if (typeof input.client === 'string' && typeof input.sequence === 'number') {
          const orderKey = `${w.demo ? 'demo' : 'real'}:${input.client}:${c.id}`
          if ((composerSequences.get(orderKey) ?? 0) > input.sequence) return {}
          composerSequences.delete(orderKey)
          composerSequences.set(orderKey, input.sequence)
          if (composerSequences.size > 1000) composerSequences.delete(composerSequences.keys().next().value!)
        }
        if (input.content) c.composerDraft = input.content
        else delete c.composerDraft
        if (input.quote) c.composerQuote = input.quote
        else delete c.composerQuote
        w.store.save()
        return {}
      }
      case 'conversation.delete': {
        const c = w.conversation(input.id)
        d.conversations = d.conversations.filter(x => x.id !== c.id)
        d.messages = d.messages.filter(m => m.conversationId !== c.id)
        d.drafts = d.drafts.filter(x => x.conversationId !== c.id)
        for (const t of d.tasks) if (t.conversationId === c.id) delete t.conversationId
        for (const n of d.notes) if (n.conversationId === c.id) delete n.conversationId
        w.cleanupAttachments()
        w.store.log('删除会话', c.title)
        w.store.save()
        return {}
      }
      case 'message.favorite': {
        const m = d.messages.find(x => x.id === input.id)
        if (!m) throw new Error('找不到此消息。')
        m.favorite = input.favorite === true
        w.store.save()
        return {}
      }
      case 'task.save': return w.saveTask(input)
      case 'task.delete':
        d.tasks = d.tasks.filter(t => t.id !== input.id)
        w.store.save()
        return {}
      case 'note.save': return w.saveNote(input)
      case 'note.delete':
        d.notes = d.notes.filter(n => n.id !== input.id)
        w.store.save()
        return {}
      case 'draft.create': return w.createDraft(input, '手动回复')
      case 'draft.send': return w.sendDraft(input)
      case 'draft.update': {
        const draft = d.drafts.find(x => x.id === input.id)
        if (!draft) throw new Error('找不到此回复。')
        if (!['pending', 'failed'].includes(draft.status)) throw new Error('此回复已处理或正在发送。')
        if (input.content !== undefined) draft.content = str(input.content, '回复内容', 6000)
        if (input.status === 'rejected') draft.status = 'rejected'
        if (input.status === 'copied') {
          const c = w.conversation(draft.conversationId)
          draft.status = 'copied'
          d.messages.push({
            id: crypto.randomUUID(), accountId: c.accountId, conversationId: c.id,
            sender: '我（手动记录）', content: draft.content, direction: 'out', timestamp: Date.now(),
          })
          c.updatedAt = Date.now()
        }
        w.store.save()
        return {}
      }
      case 'ai.ask': return w.ask(input)
      case 'ai.clear':
        d.agentChat = []
        w.store.save()
        return {}
      case 'settings.save': return w.updateSettings(input)
      case 'account.agentToken': {
        if (w.demo) throw new Error('外部 Agent 连接的是我的工作区，请先切换工作区。')
        const a = w.account(input.id)
        if (!a.aiAccess) throw new Error('此账号未允许 AI 访问。')
        return { token: accountAgentToken(w, a.id) }
      }
      case 'settings.token': {
        if (w.demo) throw new Error('外部 Agent 连接的是我的工作区，请先切换工作区。')
        if (input.rotate === true) {
          d.settings.externalToken = secret()
          w.store.save()
        }
        return { token: d.settings.externalToken }
      }
      case 'data.export':
        return {
          exportedAt: new Date().toISOString(),
          accounts: d.accounts.map(a => ({ id: a.id, name: a.name, platform: a.platform })),
          conversations: d.conversations.map(({ contextToken: _c, ...c }) => { void _c; return c }),
          messages: d.messages,
          tasks: d.tasks,
          notes: d.notes,
        }
      case 'demo.reset':
        if (!w.demo) throw new Error('只能重置演示工作区。')
        this.demo.close()
        this.demo = this.createDemo()
        this.demo.start()
        return {}
      default: throw new HttpError(404, '不支持此操作。')
    }
  }

  private async handleAgent(req: IncomingMessage, res: ServerResponse) {
    localHost(req)
    crossSite(req)
    const s = this.real.data.settings
    if (!s.externalEnabled) throw new HttpError(403, '外部 Agent 访问尚未开启。')
    const token = bearer(req)
    let target = this.real
    if (!safeEqual(token, s.externalToken)) {
      const accountId = findAgentAccount(this.real, token)
      if (!accountId) throw new HttpError(401, 'Agent 访问令牌无效。')
      if (!this.real.account(accountId).aiAccess) throw new HttpError(403, 'AI 无权访问此账号。')
      target = scopedWorkspace(this.real, accountId)
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (url.pathname === '/v1/tools' && req.method === 'GET') {
      json(res, 200, {
        tools: Object.entries(agentTools(target)).map(([name, t]) => ({
          name, description: t.description, parameters: Object.keys(t.schema), readOnly: !!t.readOnly,
        })),
      })
      return
    }
    const match = url.pathname.match(/^\/v1\/tools\/([a-z_]+)$/)
    if (match && req.method === 'POST') {
      const body = await readJson(req)
      json(res, 200, { result: callTool(target, match[1], body) })
      return
    }
    if (url.pathname === '/mcp') {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        throw new HttpError(405, 'MCP 接口仅接受 POST 请求。')
      }
      const body = await readJson(req)
      const server = new McpServer({ name: 'wechat-workbench', version: '0.1.0' })
      for (const [name, tool] of Object.entries(agentTools(target))) {
        server.registerTool(name, {
          description: tool.description,
          inputSchema: tool.schema,
          annotations: { readOnlyHint: !!tool.readOnly, destructiveHint: false, openWorldHint: false },
        }, async (args: Record<string, unknown>) => {
          try {
            if (!this.real.data.settings.externalEnabled) throw new Error('外部 Agent 访问已关闭。')
            const result = callTool(target, name, args)
            return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
          } catch (e) {
            return { isError: true, content: [{ type: 'text' as const, text: errorText(e) }] }
          }
        })
      }
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      res.on('close', () => {
        void transport.close()
        void server.close()
      })
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
      return
    }
    throw new HttpError(404, '找不到此接口。')
  }

  private async handleCallback(req: IncomingMessage, res: ServerResponse) {
    crossSite(req)
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const match = url.pathname.match(/^\/(wecom|ingest)\/([a-zA-Z0-9-]+)$/)
    if (!match) throw new HttpError(404, '找不到此接口。')
    const a = this.real.data.accounts.find(x => x.id === match[2])
    if (!a || !a.enabled) throw new HttpError(404, '账号不存在或已暂停。')
    if (match[1] === 'ingest') {
      if (req.method !== 'POST') throw new HttpError(405, '仅接受 POST 请求。')
      if (!a.config.ingestToken || !safeEqual(bearer(req), a.config.ingestToken)) throw new HttpError(401, '桥接令牌无效。')
      const body = await readJson(req, 15_000_000)
      json(res, 200, this.real.bridgeReceive(a.id, body))
      return
    }
    if (a.connector !== 'wecom-app') throw new HttpError(404, '此账号未配置企业微信自建应用。')
    const config = {
      token: a.config.callbackToken || '',
      encodingAESKey: a.config.encodingAESKey || '',
      corpId: a.config.corpId || '',
    }
    const query = {
      signature: url.searchParams.get('msg_signature') || '',
      timestamp: url.searchParams.get('timestamp') || '',
      nonce: url.searchParams.get('nonce') || '',
    }
    if (req.method === 'GET') {
      let plain: string
      try { plain = decryptWecom(config, query, url.searchParams.get('echostr') || '') }
      catch { throw new HttpError(403, '企业微信回调验证失败。') }
      text(res, 200, plain)
      return
    }
    if (req.method !== 'POST') throw new HttpError(405, '不支持此请求方法。')
    const raw = await readBody(req, 1_000_000)
    let m: Record<string, string>
    try {
      const outer = parseXml(raw)
      m = parseXml(decryptWecom(config, query, outer.Encrypt || ''))
    } catch {
      throw new HttpError(403, '企业微信回调验证失败。')
    }
    if (m.AgentID && m.AgentID !== a.config.agentId) throw new HttpError(403, '企业微信应用 ID 不匹配。')
    if (m.FromUserName && m.MsgType !== 'event') {
      const labels: Record<string, string> = {
        image: '[图片]', voice: '[语音]', video: '[视频]', file: '[文件]',
        location: '[位置]', link: '[链接]',
      }
      const content = m.MsgType === 'text' ? m.Content
        : m.MsgType === 'voice' && m.Recognition ? `[语音] ${m.Recognition}`
        : `${labels[m.MsgType] || `[${m.MsgType || '消息'}]`} ${m.Title || m.Label || m.Description || '请在企业微信中查看。'}`
      if (content?.trim()) {
        this.real.receive(a.id, [{
          conversation: m.FromUserName,
          sender: m.FromUserName,
          content: content.slice(0, 20000),
          timestamp: Number(m.CreateTime) ? Number(m.CreateTime) * 1000 : Date.now(),
          externalId: m.MsgId || hash(JSON.stringify(m)),
          ...(['image', 'voice', 'video', 'file'].includes(m.MsgType) && m.MediaId ? {
            attachments: [{
              kind: m.MsgType as 'image' | 'voice' | 'video' | 'file',
              name: m.FileName || ({ image: 'image.jpg', voice: 'voice.amr', video: 'video.mp4', file: 'file.bin' } as Record<string, string>)[m.MsgType],
              source: { protocol: 'wecom-app' as const, mediaId: m.MediaId },
            }],
          } : {}),
        }], 'live')
      }
    }
    text(res, 200, '')
  }
}
