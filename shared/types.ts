export type Platform = 'wechat' | 'wecom'
export type Connector = 'wechat-clawbot' | 'wecom-bot' | 'wecom-app' | 'local'
export type Priority = 'high' | 'normal' | 'low'

export interface AccountConfig {
  botId?: string
  secret?: string
  corpId?: string
  agentId?: string
  callbackToken?: string
  encodingAESKey?: string
  token?: string
  baseUrl?: string
  botUserId?: string
  cursor?: string
  ingestToken?: string
  watchDir?: string
}

export interface Account {
  id: string
  name: string
  platform: Platform
  connector: Connector
  enabled: boolean
  aiAccess: boolean
  autoProcess: boolean
  config: AccountConfig
  createdAt: number
}

export interface Conversation {
  id: string
  accountId: string
  key: string
  title: string
  peer: string
  isGroup: boolean
  transport: 'live' | 'import'
  unread: number
  archived: boolean
  pinned?: boolean
  muted?: boolean
  updatedAt: number
  contextToken?: string
  summary?: string
  storageName?: string
  composerDraft?: string
  composerQuote?: string
}

export type AttachmentKind = 'image' | 'file' | 'voice' | 'video'

export interface Attachment {
  id: string
  kind: AttachmentKind
  name: string
  status: 'pending' | 'saved' | 'failed'
  path?: string
  size?: number
  md5?: string
  error?: string
}

export interface AttachmentSource {
  accountId: string
  messageId: string
  protocol: 'wechat' | 'wecom' | 'wecom-app'
  url?: string
  aesKey?: string
  mediaId?: string
}

export interface Message {
  id: string
  accountId: string
  conversationId: string
  externalId?: string
  sender: string
  content: string
  direction: 'in' | 'out'
  timestamp: number
  favorite?: boolean
  attachments?: Attachment[]
  agentPublished?: boolean
}

export interface Task {
  id: string
  title: string
  notes: string
  priority: Priority
  due: string
  done: boolean
  accountId?: string
  conversationId?: string
  sourceAccountIds?: string[]
  createdAt: number
}

export interface Note {
  id: string
  title: string
  content: string
  accountId?: string
  conversationId?: string
  sourceAccountIds?: string[]
  updatedAt: number
}

export interface Draft {
  id: string
  conversationId: string
  content: string
  source: string
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'rejected' | 'copied'
  error?: string
  createdAt: number
}

export interface AgentSettings {
  mode: 'openai' | 'webhook'
  baseUrl: string
  model: string
  apiKey: string
  webhookUrl: string
  webhookToken: string
  instructions: string
  externalEnabled: boolean
  externalToken: string
  notifications: boolean
}

export interface AgentChat {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  demo?: boolean
}

export interface Audit {
  id: string
  action: string
  detail: string
  timestamp: number
}

export interface Data {
  version: 1
  accounts: Account[]
  conversations: Conversation[]
  messages: Message[]
  tasks: Task[]
  notes: Note[]
  drafts: Draft[]
  agentChat: AgentChat[]
  audit: Audit[]
  importedFiles: Record<string, string>
  settings: AgentSettings
  attachmentSources?: Record<string, AttachmentSource>
  storageLayout?: 2
}

export interface ConnectionStatus {
  state: 'connected' | 'connecting' | 'disconnected' | 'error' | 'local'
  detail?: string
}

export type PublicAccount = Omit<Account, 'config'> & {
  config: Pick<AccountConfig, 'botId' | 'corpId' | 'agentId' | 'watchDir'>
  configured: boolean
  status: ConnectionStatus
}

export interface PublicState {
  demo: boolean
  revision: number
  accounts: PublicAccount[]
  conversations: Omit<Conversation, 'contextToken'>[]
  messages: Message[]
  tasks: Task[]
  notes: Note[]
  drafts: Draft[]
  agentChat: AgentChat[]
  audit: Audit[]
  settings: Omit<AgentSettings, 'apiKey' | 'webhookToken' | 'externalToken'> & {
    hasApiKey: boolean
    hasWebhookToken: boolean
  }
  agentPort: number
  callbackPort: number
  serverErrors: string[]
  login: LoginState | null
  platform: string
  storage?: {
    root: string
    accounts: { accountId: string; path: string; readable: boolean; error?: string }[]
  }
}

export interface LoginState {
  accountId: string
  status: 'wait' | 'scaned' | 'need_verifycode' | 'confirmed' | 'expired' | 'error'
  image?: string
  detail?: string
}

export const connectorNames: Record<Connector, string> = {
  'wechat-clawbot': '微信 ClawBot 扫码',
  'wecom-bot': '企业微信智能机器人',
  'wecom-app': '企业微信自建应用',
  local: '导入与自定义桥接',
}

export const platformNames: Record<Platform, string> = {
  wechat: '微信',
  wecom: '企业微信',
}
