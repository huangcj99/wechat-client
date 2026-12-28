import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createCipheriv, randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { emptyData, Store } from '../server/store.ts'
import { Workspace } from '../server/workspace.ts'
import { AppServer } from '../server/http.ts'
import { md5 } from '../server/files.ts'
import { decodeWechat, decodeWecom } from '../server/media.ts'
import { callTool } from '../server/tools.ts'
import { scopedWorkspace } from '../server/scoped-agent.ts'

function query(file: string, sql: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  try { return db.prepare(sql).all().map(row => ({ ...row })) }
  finally { db.close() }
}

function allFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? allFiles(full) : [full]
  })
}

test('不同账号按官方目录结构隔离保存消息、附件和定时任务队列', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-'))
  const w = new Workspace(new Store(dir))
  const app = new AppServer(w, { uiPort: 0, agentPort: 0, callbackPort: 0 })
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }) })

  const a = w.addAccount({ name: '微信一', connector: 'local', platform: 'wechat', aiAccess: true }).id
  const b = w.addAccount({ name: '微信二', connector: 'local', platform: 'wechat', aiAccess: true }).id
  const c = w.addAccount({ name: '企业微信', connector: 'local', platform: 'wecom', aiAccess: true }).id
  const local = w.store.local!
  const da = local.accountDir(w.account(a))
  const db = local.accountDir(w.account(b))
  const dc = local.accountDir(w.account(c))
  assert.equal(new Set([da, db, dc]).size, 3)

  w.bridgeReceive(a, {
    conversation: '同一联系人', content: '账号一的私密消息', id: '1',
    attachments: [{ name: '../../报价单.txt', contentBase64: Buffer.from('账号一附件').toString('base64') }],
  })
  w.bridgeReceive(b, { conversation: '同一联系人', content: '账号二的私密消息', id: '1' })
  w.bridgeReceive(c, { conversation: '同一联系人', content: '企业微信私密消息', id: '1' })

  const table = `Msg_${md5('同一联系人')}`
  assert.equal(query(path.join(da, 'db_storage/message/message_0.db'), `SELECT message_content FROM ${table}`)[0].message_content, '账号一的私密消息')
  assert.equal(query(path.join(db, 'db_storage/message/message_0.db'), `SELECT message_content FROM ${table}`)[0].message_content, '账号二的私密消息')
  assert.equal(query(path.join(dc, 'message.db'), 'SELECT content FROM message_table')[0].content, '企业微信私密消息')
  assert.equal(query(path.join(dc, 'session.db'), 'SELECT name FROM conversation_table')[0].name, '同一联系人')

  const message = w.data.messages.find(m => m.accountId === a)!
  const attachment = message.attachments![0]
  assert.equal(attachment.status, 'saved')
  assert.equal(fs.readFileSync(path.join(da, attachment.path!), 'utf8'), '账号一附件')
  assert.equal(path.basename(attachment.path!).includes('..'), false)

  for (const [root, forbidden] of [[da, '账号二的私密消息'], [db, '账号一的私密消息'], [dc, '账号一附件']] as const) {
    for (const file of allFiles(root)) {
      assert.equal(fs.readFileSync(file).includes(Buffer.from(forbidden)), false, file)
    }
  }
  const encrypted = fs.readFileSync(path.join(da, '.private/account.enc'))
  assert.equal(encrypted.includes(Buffer.from('账号一的私密消息')), false)

  const inbox = path.join(da, 'agent/inbox')
  const queued = fs.readdirSync(inbox)
  assert.equal(queued.length, 1)
  fs.renameSync(path.join(inbox, queued[0]), path.join(da, 'agent/processed', queued[0]))
  w.store.save()
  assert.equal(fs.readdirSync(inbox).length, 0)

  const restored = new Store(dir)
  assert.equal(restored.data.messages.length, 3)
  assert.equal(fs.readdirSync(inbox).length, 0)

  const other = w.data.messages.find(m => m.accountId === b)!
  fs.writeFileSync(path.join(db, 'agent/results', `${other.id}.json`), JSON.stringify({
    accountId: b, messageId: other.id,
    tasks: [{ title: '跟进账号二' }],
    reply: '收到，稍后处理。',
  }))
  w.readAgentResults()
  assert.equal(w.data.tasks.find(t => t.title === '跟进账号二')?.accountId, b)
  assert.equal(w.data.drafts.at(-1)?.status, 'pending')
  assert.equal(fs.readdirSync(path.join(db, 'agent/inbox')).length, 0)

  fs.writeFileSync(path.join(dc, 'agent/results', `${other.id}.json`), JSON.stringify({
    accountId: b, messageId: other.id, tasks: [{ title: '不应创建' }],
  }))
  w.readAgentResults()
  assert.equal(w.data.tasks.some(t => t.title === '不应创建'), false)

  const scoped = scopedWorkspace(w, a)
  const listed = callTool(scoped, 'list_accounts', {}) as { id: string }[]
  assert.deepEqual(listed.map(x => x.id), [a])
  assert.throws(() => callTool(scoped, 'get_messages', { conversationId: other.conversationId }))
  const created = callTool(scoped, 'create_task', { title: '仅账号一' }) as { accountId: string }
  assert.equal(created.accountId, a)

  w.updateAccount({ id: a, aiAccess: false })
  assert.equal(fs.existsSync(path.join(da, 'agent')), false)
  assert.equal(fs.existsSync(path.join(da, 'db_storage')), false)
  assert.equal(w.readAttachment({ messageId: message.id, attachmentId: attachment.id }).contentBase64, Buffer.from('账号一附件').toString('base64'))
  w.updateAccount({ id: a, aiAccess: true })
  assert.equal(fs.existsSync(path.join(da, attachment.path!)), true)

  w.deleteAccount(a)
  assert.equal(fs.existsSync(da), false)
  assert.equal(fs.existsSync(db), true)
  assert.equal(new Store(dir).data.accounts.length, 2)
})

test('迁移旧版统一存储并拒绝使用官方客户端目录', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-migration-'))
  try {
    const data = emptyData()
    data.accounts.push({
      id: 'legacy-account', name: '旧账号', platform: 'wechat', connector: 'local',
      enabled: true, aiAccess: true, autoProcess: false, config: {}, createdAt: Date.now(),
    })
    data.conversations.push({
      id: 'legacy-chat', accountId: 'legacy-account', key: 'import:客户', title: '客户',
      peer: '客户', isGroup: false, transport: 'import', unread: 1, archived: false, updatedAt: Date.now(),
    })
    data.messages.push({
      id: 'legacy-message', accountId: 'legacy-account', conversationId: 'legacy-chat',
      sender: '客户', content: '旧版消息', direction: 'in', timestamp: Date.now(),
    })
    const key = randomBytes(32)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()])
    fs.writeFileSync(path.join(dir, 'key.json'), JSON.stringify({ type: 'local', value: key.toString('base64') }))
    fs.writeFileSync(path.join(dir, 'workspace.enc'), Buffer.concat([iv, cipher.getAuthTag(), encrypted]))

    const store = new Store(dir)
    assert.equal(store.data.messages[0].content, '旧版消息')
    assert.equal(new Store(dir).data.messages[0].content, '旧版消息')
    assert.ok(fs.existsSync(path.join(store.local!.accountDir(data.accounts[0]), 'agent/messages.jsonl')))

    const official = path.join(dir, 'Library', 'Containers', 'com.tencent.xinWeChat', 'Data')
    fs.mkdirSync(official, { recursive: true })
    assert.throws(() => new Store(official), /官方/)
    const w = new Workspace(store)
    assert.throws(() => w.addAccount({ name: '错误目录', connector: 'local', platform: 'wechat', watchDir: official }), /官方/)
    const link = path.join(dir, 'official-link')
    fs.symlinkSync(official, link)
    assert.throws(() => w.addAccount({ name: '链接目录', connector: 'local', platform: 'wechat', watchDir: link }), /官方/)

    const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-imports-'))
    w.addAccount({ name: '导入一', connector: 'local', platform: 'wechat', watchDir: shared })
    assert.throws(() => w.addAccount({ name: '导入二', connector: 'local', platform: 'wechat', watchDir: shared }), /重叠/)
    w.close()
    fs.rmSync(shared, { recursive: true, force: true })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('微信和企业微信收到的附件会下载并保存到对应账号', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-media-'))
  const w = new Workspace(new Store(dir))
  const originalFetch = globalThis.fetch
  t.after(() => { w.close(); globalThis.fetch = originalFetch; fs.rmSync(dir, { recursive: true, force: true }) })

  const wx = w.addAccount({ name: '微信', connector: 'local', platform: 'wechat', aiAccess: true }).id
  const wc = w.addAccount({ name: '企业微信', connector: 'local', platform: 'wecom', aiAccess: true }).id

  const wxKey = randomBytes(16)
  const wxCipher = createCipheriv('aes-128-ecb', wxKey, null)
  const wxEncrypted = Buffer.concat([wxCipher.update(Buffer.from('微信文件内容')), wxCipher.final()])

  const wcKey = randomBytes(32)
  const wcCipher = createCipheriv('aes-256-cbc', wcKey, wcKey.subarray(0, 16))
  wcCipher.setAutoPadding(false)
  const plain = Buffer.from('企业微信文件内容')
  const pad = 32 - plain.length % 32
  const wcEncrypted = Buffer.concat([wcCipher.update(Buffer.concat([plain, Buffer.alloc(pad, pad)])), wcCipher.final()])

  assert.equal(decodeWechat(wxEncrypted, wxKey.toString('base64')).toString(), '微信文件内容')
  assert.equal(decodeWecom(wcEncrypted, wcKey.toString('base64')).toString(), '企业微信文件内容')

  globalThis.fetch = (async input => {
    const url = String(input)
    if (url.includes('wx-file')) return new Response(new Uint8Array(wxEncrypted))
    if (url.includes('wc-file')) return new Response(new Uint8Array(wcEncrypted))
    throw new Error('未知请求')
  }) as typeof fetch

  w.receive(wx, [{
    conversation: '客户', sender: '客户', content: '[文件] 微信.txt',
    attachments: [{ kind: 'file', name: '微信.txt', source: { protocol: 'wechat', url: 'https://8.8.8.8/wx-file', aesKey: wxKey.toString('base64') } }],
  }], 'live')
  w.receive(wc, [{
    conversation: '客户', sender: '客户', content: '[文件] 企业微信.txt',
    attachments: [{ kind: 'file', name: '企业微信.txt', source: { protocol: 'wecom', url: 'https://8.8.8.8/wc-file', aesKey: wcKey.toString('base64') } }],
  }], 'live')

  const end = Date.now() + 5000
  while (w.data.messages.some(m => m.attachments?.some(f => f.status === 'pending')) && Date.now() < end) {
    await new Promise(r => setTimeout(r, 20))
  }
  for (const m of w.data.messages) {
    const f = m.attachments![0]
    assert.equal(f.status, 'saved', f.error)
    const root = w.store.local!.accountDir(w.account(m.accountId))
    assert.equal(fs.readFileSync(path.join(root, f.path!), 'utf8'), m.accountId === wx ? '微信文件内容' : '企业微信文件内容')
    assert.equal(fs.readdirSync(path.join(root, 'agent/inbox')).length, 1)
  }
})

test('未发送的输入草稿按账号加密保存，重启后可以恢复', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'composer-'))
  const w = new Workspace(new Store(dir))
  const app = new AppServer(w, { uiPort: 0, agentPort: 0, callbackPort: 0 })
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }) })
  const a = w.addAccount({ name: '微信', connector: 'local', platform: 'wechat', aiAccess: true }).id
  const b = w.addAccount({ name: '企业微信', connector: 'local', platform: 'wecom', aiAccess: true }).id
  w.bridgeReceive(a, { conversation: '客户', content: '你好', id: '1' })
  w.bridgeReceive(b, { conversation: '客户', content: '你好', id: '1' })
  const ca = w.data.conversations.find(c => c.accountId === a)!
  const cb = w.data.conversations.find(c => c.accountId === b)!
  const dispatch = (input: Record<string, unknown>) =>
    (app as unknown as { dispatch(w: Workspace, action: string, input: Record<string, unknown>): Promise<unknown> })
      .dispatch(w, 'conversation.composer', input)

  await dispatch({ id: ca.id, content: '微信未发送草稿\n', quote: '客户：你好', client: 'test', sequence: 2 })
  await dispatch({ id: ca.id, content: '过时的草稿', quote: '', client: 'test', sequence: 1 })
  await dispatch({ id: cb.id, content: '企业微信未发送草稿', quote: '' })

  const restored = new Store(dir)
  assert.equal(restored.data.conversations.find(c => c.id === ca.id)?.composerDraft, '微信未发送草稿\n')
  assert.equal(restored.data.conversations.find(c => c.id === ca.id)?.composerQuote, '客户：你好')
  assert.equal(restored.data.conversations.find(c => c.id === cb.id)?.composerDraft, '企业微信未发送草稿')
  for (const file of allFiles(dir)) {
    const content = fs.readFileSync(file)
    assert.equal(content.includes(Buffer.from('微信未发送草稿')), false, file)
    assert.equal(content.includes(Buffer.from('企业微信未发送草稿')), false, file)
  }
  assert.equal(JSON.stringify(callTool(w, 'list_conversations', {})).includes('未发送草稿'), false)

  await dispatch({ id: ca.id, content: '', quote: '' })
  assert.equal(new Store(dir).data.conversations.find(c => c.id === ca.id)?.composerDraft, undefined)
})
