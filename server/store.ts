import fs from 'node:fs'
import path from 'node:path'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Account, Data, Platform } from '../shared/types.ts'
import { accountRelativeDir, assertIndependentPath, atomicWrite, decryptAccount, encryptAccount, ensureDir, safePath, writeIn } from './files.ts'
import { assignStorageNames, LocalStorage, partition, type AccountData } from './local-storage.ts'

export const uid = () => randomUUID()
export const secret = () => randomBytes(32).toString('base64url')

export function emptyData(): Data {
  return {
    version: 1,
    accounts: [],
    conversations: [],
    messages: [],
    tasks: [],
    notes: [],
    drafts: [],
    agentChat: [],
    audit: [],
    importedFiles: {},
    settings: {
      mode: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: '',
      apiKey: '',
      webhookUrl: '',
      webhookToken: '',
      instructions: '使用简体中文，回答简洁、专业。提取工作事项时保留对应账号和联系人。',
      externalEnabled: false,
      externalToken: secret(),
      notifications: true,
    },
  }
}

export interface KeyProtector {
  encrypt(key: Buffer): Buffer
  decrypt(data: Buffer): Buffer
}

interface Manifest extends Data {
  storageAccounts?: { id: string; platform: Platform }[]
  storageOrder?: Partial<Record<'conversations' | 'messages' | 'tasks' | 'notes' | 'drafts', string[]>>
}

export class Store {
  data: Data
  revision = 1
  private key?: Buffer
  private listeners = new Set<() => void>()
  private accountCache = new Map<string, string>()
  private previousAccounts = new Map<string, Pick<Account, 'id' | 'platform'>>()
  local?: LocalStorage

  readonly dir?: string

  constructor(dir?: string, protector?: KeyProtector, initial?: Data) {
    this.dir = dir ? path.resolve(dir) : undefined
    this.data = initial ?? emptyData()
    if (!this.dir) return
    dir = this.dir
    assertIndependentPath(dir)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    fs.chmodSync(dir, 0o700)
    const keyFile = path.join(dir, 'key.json')
    const dataFile = path.join(dir, 'workspace.enc')
    if (fs.existsSync(keyFile)) {
      const saved = JSON.parse(fs.readFileSync(keyFile, 'utf8')) as { type: string; value: string }
      const value = Buffer.from(saved.value, 'base64')
      if (saved.type === 'protected') {
        if (!protector) throw new Error('此工作区需要通过 Mac 应用打开，以读取系统钥匙串中的加密密钥。')
        this.key = protector.decrypt(value)
      } else if (saved.type === 'local') {
        if (protector) {
          this.key = value
          this.write(keyFile, JSON.stringify({ type: 'protected', value: protector.encrypt(value).toString('base64') }))
        } else {
          this.key = value
        }
      } else {
        throw new Error('无法识别工作区密钥。')
      }
    } else {
      if (fs.existsSync(dataFile)) throw new Error('工作区密钥丢失，无法读取已有数据。')
      this.key = randomBytes(32)
      this.write(keyFile, JSON.stringify({
        type: protector ? 'protected' : 'local',
        value: (protector ? protector.encrypt(this.key) : this.key).toString('base64'),
      }))
    }

    this.local = new LocalStorage(dir, this.key)
    const journal = path.join(dir, 'storage-transaction.enc')
    if (fs.existsSync(dataFile)) {
      const saved = this.decrypt(fs.readFileSync(dataFile)) as Manifest
      if (saved.version !== 1) throw new Error('不支持此工作区数据版本。')
      for (const a of saved.storageAccounts ?? []) {
        this.previousAccounts.set(a.id, a)
        this.local.remember(a)
      }
      if (!fs.existsSync(journal)) {
        if (saved.storageLayout === 2) this.data = this.loadAccounts(saved)
        else this.data = saved
      }
    }
    if (fs.existsSync(journal)) {
      const recovered = this.decrypt(fs.readFileSync(journal)) as Manifest
      for (const a of recovered.storageAccounts ?? []) {
        this.previousAccounts.set(a.id, a)
        this.local.remember(a)
      }
      delete recovered.storageAccounts
      this.data = recovered
    }
    if (this.data.version !== 1) throw new Error('不支持此工作区数据版本。')
    for (const draft of this.data.drafts) {
      if (draft.status === 'sending') {
        draft.status = 'failed'
        draft.error = '应用在发送过程中退出，请先到原客户端确认是否已送达。'
      }
    }
    this.save()
  }

  enableDemoStorage(dir: string) {
    assertIndependentPath(dir)
    if (fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw new Error('演示数据目录不能是符号链接。')
    this.key = randomBytes(32)
    this.local = new LocalStorage(dir, this.key)
    // 演示数据每次启动重新生成。
    for (const name of ['xwechat_files', 'WeWorkMac']) {
      fs.rmSync(path.join(this.local.root, name), { recursive: true, force: true })
    }
    this.save()
  }

  private encrypt(value: unknown) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key!, iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
  }

  private decrypt(buf: Buffer): unknown {
    const decipher = createDecipheriv('aes-256-gcm', this.key!, buf.subarray(0, 12))
    decipher.setAuthTag(buf.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8'))
  }

  private loadAccounts(saved: Manifest): Data {
    const { storageAccounts = [], storageOrder = {}, ...rest } = saved
    const data: Data = rest
    data.accounts = []
    data.attachmentSources ??= {}
    for (const entry of storageAccounts) {
      const dir = path.join(this.dir!, accountRelativeDir(entry))
      safePath(this.dir!, accountRelativeDir(entry))
      const file = safePath(dir, '.private/account.enc')
      if (!fs.existsSync(file)) throw new Error('账号的本地数据文件丢失，无法读取工作区。')
      const a = JSON.parse(decryptAccount(this.key!, entry.id, 'account', fs.readFileSync(file)).toString('utf8')) as AccountData
      if (a.account.id !== entry.id || a.account.platform !== entry.platform) throw new Error('账号的本地数据与存储目录不匹配。')
      data.accounts.push(a.account)
      data.conversations.push(...a.conversations)
      data.messages.push(...a.messages)
      data.tasks.push(...a.tasks)
      data.notes.push(...a.notes)
      data.drafts.push(...a.drafts)
      Object.assign(data.importedFiles, a.importedFiles)
      Object.assign(data.attachmentSources, a.attachmentSources)
    }
    for (const field of ['conversations', 'messages', 'tasks', 'notes', 'drafts'] as const) {
      const order = storageOrder[field]
      if (!order) continue
      const positions = new Map(order.map((id, i) => [id, i]))
      const list = data[field] as { id: string }[]
      list.sort((a, b) => (positions.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (positions.get(b.id) ?? Number.MAX_SAFE_INTEGER))
    }
    return data
  }

  private write(file: string, content: string | Buffer) {
    atomicWrite(file, content, true)
  }

  saveAttachment(a: Account, attachmentId: string, content: Buffer) {
    if (!this.local || !this.key) throw new Error('本地存储尚未启用。')
    const dir = this.local.ensureAccount(a)
    writeIn(dir, path.join('.private', 'attachments', `${createHash('md5').update(attachmentId).digest('hex')}.enc`),
      encryptAccount(this.key, a.id, `attachment:${attachmentId}`, content), true)
  }

  private published = new Map<string, boolean>()

  save() {
    if (this.dir && this.key && this.local) {
      assignStorageNames(this.data)
      this.persist()
      this.local.sync(this.data)
      // 保存定时任务队列的发布状态，避免重启后重复发布。
      if (this.publicationChanged()) this.persist()
    } else if (this.local) {
      this.local.sync(this.data)
    }
    this.changed()
  }

  private publicationChanged() {
    return this.data.messages.some(m => !!m.agentPublished !== !!this.published.get(m.id))
  }

  private persist() {
    const dir = this.dir!
    const { accounts, global } = partition(this.data)
    const changed: { id: string; data: AccountData; serialized: string; digest: string }[] = []
    for (const [id, data] of accounts) {
      const serialized = JSON.stringify(data)
      const digest = createHash('sha256').update(serialized).digest('hex')
      if (this.accountCache.get(id) !== digest) changed.push({ id, data, serialized, digest })
    }
    const removed = [...this.previousAccounts.values()].filter(a => !accounts.has(a.id))
    const journal = path.join(dir, 'storage-transaction.enc')
    const allPrevious = new Map(this.previousAccounts)
    for (const a of this.data.accounts) allPrevious.set(a.id, { id: a.id, platform: a.platform })

    // 恢复日志保证多个账号文件和全局索引在异常退出后保持一致。
    this.write(journal, this.encrypt({ ...this.data, storageAccounts: [...allPrevious.values()] }))
    for (const item of changed) {
      const a = item.data.account
      const accountDir = this.local!.ensureAccount(a)
      ensureDir(accountDir, '.private')
      writeIn(accountDir, '.private/account.enc',
        encryptAccount(this.key!, a.id, 'account', Buffer.from(item.serialized)), true)
    }
    const manifest: Manifest = {
      ...global,
      storageLayout: 2,
      storageAccounts: this.data.accounts.map(a => ({ id: a.id, platform: a.platform })),
      storageOrder: {
        conversations: this.data.conversations.map(x => x.id),
        messages: this.data.messages.map(x => x.id),
        tasks: this.data.tasks.map(x => x.id),
        notes: this.data.notes.map(x => x.id),
        drafts: this.data.drafts.map(x => x.id),
      },
    }
    this.write(path.join(dir, 'workspace.enc'), this.encrypt(manifest))
    for (const item of changed) this.accountCache.set(item.id, item.digest)
    for (const a of removed) {
      this.accountCache.delete(a.id)
      try { this.local!.removeAccount(a) } catch (e) {
        this.local!.remember(a)
        this.local!.errors.set(a.id, (e as Error).message)
      }
    }
    this.previousAccounts = new Map(this.data.accounts.map(a => [a.id, { id: a.id, platform: a.platform }]))
    fs.rmSync(journal, { force: true })
    this.published = new Map(this.data.messages.map(m => [m.id, !!m.agentPublished]))
  }

  changed() {
    this.revision++
    for (const listener of this.listeners) listener()
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  log(action: string, detail: string) {
    this.data.audit.unshift({ id: uid(), action, detail, timestamp: Date.now() })
    this.data.audit = this.data.audit.slice(0, 200)
  }
}
