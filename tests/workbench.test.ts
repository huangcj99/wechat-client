import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { Store } from '../server/store.ts'
import { Workspace } from '../server/workspace.ts'
import { AppServer } from '../server/http.ts'
import { parseImport } from '../server/importer.ts'
import { encryptWecom, signature } from '../server/wecom-crypto.ts'

async function until(fn: () => boolean, timeout = 5000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (fn()) return
    await new Promise(r => setTimeout(r, 25))
  }
  throw new Error('等待条件超时')
}

test('导入聊天记录并识别发送人和多行内容', () => {
  const parsed = parseImport('林悦 2026-12-27 10:20\n请发报价单。\n谢谢。\n\n我 2026-12-27 10:22\n好的。', '林悦', '')
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].content, '请发报价单。\n谢谢。')
  assert.equal(parsed[1].direction, 'out')
  const json = parseImport(JSON.stringify([{ conversation: '项目组', content: '明天开会' }]), '', '')
  assert.equal(json[0].conversation, '项目组')
  assert.throws(() => parseImport('[{bad]', '', ''))
})

test('本地工作区加密保存并恢复', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-'))
  try {
    const store = new Store(dir)
    const w = new Workspace(store)
    const { id } = w.addAccount({ name: '测试微信', connector: 'local', platform: 'wechat', aiAccess: true })
    w.import({ accountId: id, conversation: '客户', content: '这是一条私密工作消息' })
    w.close()
    const raw = fs.readFileSync(path.join(dir, 'workspace.enc'))
    assert.equal(raw.includes(Buffer.from('这是一条私密工作消息')), false)
    const restored = new Store(dir)
    assert.equal(restored.data.messages[0].content, '这是一条私密工作消息')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('多账号消息、AI、企业微信回调和 MCP 集成', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-'))
  const w = new Workspace(new Store(dir))
  const app = new AppServer(w, { uiPort: 0, agentPort: 0, callbackPort: 0 })
  await app.start()

  let aiRequests = 0
  const ai = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    aiRequests++
    const body = JSON.parse(raw) as { messages: { content: string }[] }
    const payload = JSON.parse(body.messages.at(-1)!.content) as { context: { conversations: { id: string }[] } }
    const cid = payload.context.conversations[0]?.id
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        answer: '客户需要报价单。',
        tasks: [{ title: '发送报价单', conversationId: cid, priority: 'high' }],
        drafts: [{ conversationId: cid, content: '好的，今天下午发给您。' }],
        notes: [],
      }) } }],
    }))
  })
  await new Promise<void>(r => ai.listen(0, '127.0.0.1', r))
  const aiPort = (ai.address() as { port: number }).port

  const ws = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise<void>(r => ws.once('listening', r))
  const wsPort = (ws.address() as { port: number }).port
  w.connectors.wecomUrl = `ws://127.0.0.1:${wsPort}`
  const sent: Record<string, unknown>[] = []
  ws.on('connection', socket => {
    socket.on('message', raw => {
      const frame = JSON.parse(raw.toString()) as { cmd: string; headers: { req_id: string }; body?: Record<string, unknown> }
      socket.send(JSON.stringify({ headers: frame.headers, errcode: 0, errmsg: 'ok' }))
      if (frame.cmd === 'aibot_subscribe') {
        const message = {
          cmd: 'aibot_msg_callback', headers: { req_id: 'incoming' },
          body: { msgid: 'm1', chattype: 'single', from: { userid: 'zhangsan' }, msgtype: 'text', text: { content: '请发一下报价单' } },
        }
        socket.send(JSON.stringify(message))
        socket.send(JSON.stringify(message))
      }
      if (frame.cmd === 'aibot_send_msg') sent.push(frame.body!)
    })
  })

  t.after(() => {
    app.close()
    ai.closeAllConnections()
    ai.close()
    for (const c of ws.clients) c.terminate()
    ws.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const ui = `http://127.0.0.1:${app.uiPort}`
  const external = `http://127.0.0.1:${app.agentPort}`
  const callback = `http://127.0.0.1:${app.callbackPort}`
  async function rpc<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
    const res = await fetch(ui + '/api/rpc', {
      method: 'POST',
      headers: { Authorization: `Bearer ${app.uiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, input, workspace: 'real' }),
    })
    const data = await res.json() as { result: T; error?: string }
    if (!res.ok) throw new Error(data.error)
    return data.result
  }

  assert.equal((await fetch(ui + '/api/state')).status, 401)
  assert.equal((await fetch(ui + '/api/rpc', {
    method: 'POST', headers: { Authorization: `Bearer ${app.uiToken}`, 'Sec-Fetch-Site': 'cross-site' },
  })).status, 403)

  const a = await rpc<{ id: string }>('account.add', { name: '工作微信', connector: 'local', platform: 'wechat', aiAccess: false })
  const b = await rpc<{ id: string }>('account.add', { name: '企业微信', connector: 'wecom-bot', botId: 'bot-1', secret: 'secret-1', aiAccess: true })
  await until(() => w.data.messages.length === 1 && w.connectors.statuses.get(b.id)?.state === 'connected')
  assert.equal(w.data.messages.length, 1)

  const imported = await rpc<{ added: number }>('messages.import', { accountId: a.id, conversation: '私人客户', content: '不允许 AI 读取的内容' })
  assert.equal(imported.added, 1)
  const duplicate = await rpc<{ added: number; skipped: number }>('messages.import', { accountId: a.id, conversation: '私人客户', content: '不允许 AI 读取的内容' })
  assert.equal(duplicate.skipped, 1)

  const conv = w.data.conversations.find(c => c.accountId === b.id)!
  await rpc('settings.save', { mode: 'openai', baseUrl: `http://127.0.0.1:${aiPort}/v1`, model: 'test-model' })
  const result = await rpc<{ taskCount: number; draftCount: number }>('ai.ask', { action: 'process', conversationId: conv.id })
  assert.equal(aiRequests, 1)
  assert.equal(result.taskCount, 1)
  assert.equal(result.draftCount, 1)
  assert.equal(sent.length, 0)

  const draft = w.data.drafts[0]
  await rpc('draft.send', { id: draft.id, content: '确认后的报价回复' })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].chatid, 'zhangsan')
  assert.equal(w.data.drafts[0].status, 'sent')
  await assert.rejects(rpc('draft.send', { id: draft.id }))

  const token = w.data.settings.externalToken
  assert.equal((await fetch(external + '/v1/tools', { headers: { Authorization: `Bearer ${token}` } })).status, 403)
  await rpc('settings.save', { externalEnabled: true })
  assert.equal((await fetch(external + '/v1/tools')).status, 401)

  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(external + '/mcp'), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }))
  try {
    const tools = await client.listTools()
    assert.ok(tools.tools.some(t => t.name === 'create_reply_draft'))
    const accounts = await client.callTool({ name: 'list_accounts', arguments: {} })
    const accountText = JSON.stringify(accounts)
    assert.ok(accountText.includes('企业微信'))
    assert.equal(accountText.includes('工作微信'), false)
    assert.equal(accountText.includes('secret-1'), false)

    const denied = await client.callTool({
      name: 'get_messages',
      arguments: { conversationId: w.data.conversations.find(c => c.accountId === a.id)!.id },
    })
    assert.equal(denied.isError, true)
    const created = await client.callTool({ name: 'create_task', arguments: { title: '外部 Agent 创建的待办' } })
    assert.notEqual(created.isError, true)
    assert.ok(w.data.tasks.some(t => t.title === '外部 Agent 创建的待办'))
  } finally {
    await client.close()
  }

  const bridgeToken = (await rpc<{ token: string }>('account.bridgeToken', { id: a.id })).token
  const bridgeBody = JSON.stringify({ conversation: '桥接会话', sender: '李四', content: '桥接消息', externalId: 'bridge-1' })
  assert.equal((await fetch(`${callback}/ingest/${a.id}`, { method: 'POST', body: bridgeBody })).status, 401)
  assert.equal((await fetch(`${callback}/ingest/${a.id}`, {
    method: 'POST', headers: { Authorization: `Bearer ${bridgeToken}`, 'Content-Type': 'application/json' }, body: bridgeBody,
  })).status, 200)

  // 避免访问真实企业微信；仅验证本地加密回调。
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (String(input).startsWith('https://qyapi.weixin.qq.com/')) {
      return new Response(JSON.stringify({ errcode: 0, access_token: 'mock-token', expires_in: 7200 }), { headers: { 'Content-Type': 'application/json' } })
    }
    return originalFetch(input, init)
  }) as typeof fetch
  try {
    const aes = Buffer.alloc(32, 7).toString('base64').slice(0, 43)
    const corp = await rpc<{ id: string }>('account.add', {
      name: '企业自建应用', connector: 'wecom-app', corpId: 'corp1', agentId: '100001',
      secret: 'corp-secret', callbackToken: 'Callback123', encodingAESKey: aes, aiAccess: true,
    })
    const makeQuery = (encrypted: string) => new URLSearchParams({
      msg_signature: signature('Callback123', '123', '456', encrypted),
      timestamp: '123', nonce: '456',
    })
    const echo = encryptWecom('verified', aes, 'corp1')
    const q = makeQuery(echo)
    q.set('echostr', echo)
    const verified = await fetch(`${callback}/wecom/${corp.id}?${q}`)
    assert.equal(await verified.text(), 'verified')

    const encrypted = encryptWecom('<xml><FromUserName><![CDATA[lisi]]></FromUserName><CreateTime>1700000000</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[企业微信回调消息]]></Content><MsgId>12345</MsgId><AgentID>100001</AgentID></xml>', aes, 'corp1')
    const posted = await fetch(`${callback}/wecom/${corp.id}?${makeQuery(encrypted)}`, {
      method: 'POST', body: `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    })
    assert.equal(posted.status, 200)
    assert.ok(w.data.messages.some(m => m.content === '企业微信回调消息'))
    const bad = await fetch(`${callback}/wecom/${corp.id}?${makeQuery('bad')}`, {
      method: 'POST', body: `<xml><Encrypt><![CDATA[${encrypted}]]></Encrypt></xml>`,
    })
    assert.equal(bad.status, 403)
  } finally {
    globalThis.fetch = originalFetch
  }

  const publicState = JSON.stringify(app.state())
  assert.equal(publicState.includes('secret-1'), false)
  assert.equal(publicState.includes(token), false)

  await rpc('account.update', { id: b.id, aiAccess: false })
  const privateResult = await rpc<{ answer: string }>('ai.ask', { action: 'chat', prompt: '查看工作' })
  assert.ok(privateResult.answer)
  assert.equal(w.aiContext().conversations.some(c => c.accountId === b.id), false)
})

test('微信扫码、接收和发送消息', async t => {
  const w = new Workspace(new Store())
  const originalFetch = globalThis.fetch
  const requests: { endpoint: string; body: Record<string, unknown> }[] = []
  let delivered = false
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = new URL(String(input))
    if (url.hostname !== 'ilinkai.weixin.qq.com') return originalFetch(input, init)
    const endpoint = url.pathname.split('/').at(-1)!
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    requests.push({ endpoint, body })
    const respond = (value: unknown) => new Response(JSON.stringify(value), { status: 200 })
    if (endpoint === 'get_bot_qrcode') return respond({ qrcode: 'qr', qrcode_img_content: 'https://example.com/qr' })
    if (endpoint === 'get_qrcode_status') return respond({
      status: 'confirmed', bot_token: 'wx-token', ilink_bot_id: 'wx-bot', ilink_user_id: 'wx-user', baseurl: 'https://ilinkai.weixin.qq.com',
    })
    if (endpoint === 'getupdates') {
      if (!delivered) {
        delivered = true
        return new Response('{"ret":0,"msgs":[{"message_id":1234567890123456789,"from_user_id":"wx-user","message_type":1,"create_time_ms":1700000000000,"context_token":"ctx","item_list":[{"type":1,"text_item":{"text":"整理今天的工作"}}]}],"get_updates_buf":"next"}')
      }
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 100)
        init?.signal?.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
      if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      return respond({ ret: 0, msgs: [] })
    }
    return respond({ ret: 0 })
  }) as typeof fetch
  t.after(() => { w.close(); globalThis.fetch = originalFetch })

  const { id } = w.addAccount({ name: '我的微信', connector: 'wechat-clawbot', aiAccess: true })
  await w.connectors.startLogin(w.account(id), [])
  await until(() => w.data.messages.length === 1)
  assert.equal(w.data.messages[0].externalId, '1234567890123456789')
  const c = w.data.conversations[0]
  const d = w.createDraft({ conversationId: c.id, content: '已经整理好了' }, '测试')
  await w.sendDraft({ id: d.id })
  const sent = requests.find(r => r.endpoint === 'sendmessage')!.body.msg as Record<string, unknown>
  assert.equal(sent.to_user_id, 'wx-user')
  assert.equal(sent.context_token, 'ctx')
})
