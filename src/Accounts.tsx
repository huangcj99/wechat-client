import { useState } from 'react'
import { ClipboardPaste, Copy, FileDown, FolderOpen, Plus, QrCode, RefreshCw, Settings2, Trash2 } from 'lucide-react'
import { Empty, Field, Modal, PlatformMark, useApp } from './api'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'
import { connectorNames, platformNames, type Connector, type Platform, type PublicAccount } from '../shared/types'

export function statusLabel(a: PublicAccount) {
  return { connected: '已连接', connecting: '连接中', disconnected: '未连接', error: '连接异常', local: '本地导入' }[a.status.state]
}

export function Accounts() {
  const { state, run, openImport, notify } = useApp()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [loginId, setLoginId] = useState<string | null>(null)
  const [pin, setPin] = useState('')
  const edit = state.accounts.find(a => a.id === editing)

  async function login(id: string) {
    setLoginId(id)
    setPin('')
    const r = await run('account.login', { id })
    if (!r) setLoginId(null)
  }
  function closeLogin() {
    void run('account.cancelLogin')
    setLoginId(null)
  }

  return <div className="page">
    <div className="page-heading">
      <div><h1>账号管理</h1><p>分别连接多个微信和企业微信账号，并控制每个账号的 AI 访问权限。</p></div>
      <Button onClick={() => {
        if (state.demo) { notify('请先切换到“我的工作区”，再添加真实账号。'); return }
        setAdding(true)
      }}><Plus />添加账号</Button>
    </div>
    <div className="notice">
      微信 ClawBot 和企业微信机器人、自建应用只能接收发送给相应机器人或应用的消息。普通好友聊天和群聊可以通过导入记录、自动导入文件夹或自定义消息桥接汇总到这里。
    </div>
    <div className="account-grid">
      {state.accounts.map(a => <article className="card account-card" key={a.id}>
        <div className="row">
          <PlatformMark platform={a.platform} />
          <div className="grow min-w-0"><h2>{a.name}</h2><p className="muted small-text">{platformNames[a.platform]} · {connectorNames[a.connector]}</p></div>
          <span className={`status ${a.status.state}`}><i />{statusLabel(a)}</span>
        </div>
        {a.status.detail && <p className={a.status.state === 'error' ? 'error-text' : 'muted small-text'}>{a.status.detail}</p>}
        <div className="account-stats">
          <span><strong>{state.conversations.filter(c => c.accountId === a.id).length}</strong> 个会话</span>
          <span><strong>{state.messages.filter(m => m.accountId === a.id).length}</strong> 条消息</span>
        </div>
        <label className="toggle-row"><span><strong>允许 AI 访问</strong><small>内置 AI 和已连接的外部 Agent 可读取此账号</small></span>
          <input type="checkbox" role="switch" checked={a.aiAccess} onChange={e => void run('account.update', { id: a.id, aiAccess: e.target.checked })} />
        </label>
        <label className="toggle-row"><span><strong>自动处理新消息</strong><small>生成摘要、待办和待确认的回复草稿</small></span>
          <input type="checkbox" role="switch" disabled={!a.aiAccess} checked={a.autoProcess} onChange={e => void run('account.update', { id: a.id, autoProcess: e.target.checked })} />
        </label>
        <div className="row wrap account-actions">
          {a.connector === 'wechat-clawbot' && <Button size="sm" variant="outline" onClick={() => void login(a.id)}><QrCode />{a.configured ? '重新扫码' : '扫码连接'}</Button>}
          {!state.demo && a.connector !== 'wechat-clawbot' && <Button size="sm" variant="outline" onClick={() => void run('account.reconnect', { id: a.id })}><RefreshCw />{a.enabled ? '重新连接' : '启用'}</Button>}
          <Button size="sm" variant="outline" onClick={() => openImport(a.id)}><FileDown />导入消息</Button>
          <div className="grow" />
          <Button size="icon-sm" variant="ghost" aria-label={`设置账号：${a.name}`} onClick={() => setEditing(a.id)}><Settings2 /></Button>
        </div>
      </article>)}
    </div>
    {!state.accounts.length && <div className="card"><Empty title="添加第一个账号">
      支持多个微信账号和多个企业微信账号。
      <div><Button onClick={() => setAdding(true)}><Plus />添加账号</Button></div>
    </Empty></div>}

    {adding && <AccountForm onClose={() => setAdding(false)} onCreated={(id, connector) => {
      setAdding(false)
      if (connector === 'wechat-clawbot') void login(id)
    }} />}
    {edit && <AccountForm account={edit} onClose={() => setEditing(null)} />}
    {loginId && <Modal title="扫码连接微信" description="使用手机微信扫描二维码，并在手机上确认连接 ClawBot。" onClose={closeLogin}>
      <div className="login-box">
        {!state.login && <p>正在获取二维码…</p>}
        {state.login?.image && <img src={state.login.image} alt="微信登录二维码" width={240} height={240} />}
        {state.login && <p role="status">{state.login.detail || {
          wait: '等待扫码', scaned: '已扫码，请在手机上确认', need_verifycode: '请输入验证码',
          confirmed: '微信连接成功', expired: '二维码已过期', error: '连接失败',
        }[state.login.status]}</p>}
        {state.login?.status === 'need_verifycode' && <form className="row" onSubmit={async e => {
          e.preventDefault()
          if (await run('account.pin', { id: loginId, pin })) setPin('')
        }}><Input aria-label="微信验证码" inputMode="numeric" value={pin} onChange={e => setPin(e.target.value)} /><Button type="submit">提交</Button></form>}
        {state.login && ['expired', 'error'].includes(state.login.status) && <Button onClick={() => void login(loginId)}>重新生成二维码</Button>}
        {state.login?.status === 'confirmed' && <Button onClick={closeLogin}>完成</Button>}
      </div>
    </Modal>}
  </div>
}

function AccountForm({ account, onClose, onCreated }: {
  account?: PublicAccount
  onClose: () => void
  onCreated?: (id: string, connector: Connector) => void
}) {
  const { state, run, copy, notify } = useApp()
  const [name, setName] = useState(account?.name || '')
  const [connector, setConnector] = useState<Connector>(account?.connector || 'wechat-clawbot')
  const [platform, setPlatform] = useState<Platform>(account?.platform || 'wechat')
  const [aiAccess, setAiAccess] = useState(account?.aiAccess ?? true)
  const [values, setValues] = useState<Record<string, string>>({
    botId: account?.connector === 'wecom-bot' ? account.config.botId || '' : '',
    corpId: account?.config.corpId || '',
    agentId: account?.config.agentId || '',
    watchDir: account?.config.watchDir || '',
  })
  const [busy, setBusy] = useState(false)
  const [bridge, setBridge] = useState('')
  const set = (key: string, value: string) => setValues(v => ({ ...v, [key]: value }))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    if (account) {
      const r = await run('account.update', { id: account.id, name, ...values }, '账号已保存')
      setBusy(false)
      if (r) onClose()
    } else {
      const r = await run<{ id: string }>('account.add', { name, connector, platform, aiAccess, ...values }, '账号已添加')
      setBusy(false)
      if (r) onCreated?.(r.id, connector)
    }
  }

  const input = (key: string, label: string, secret = false, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input type={secret ? 'password' : 'text'} autoComplete="off" required={!account || !secret}
        placeholder={account && secret ? '留空以保留现有密钥' : ''}
        value={values[key] || ''} onChange={e => set(key, e.target.value)} />
    </Field>
  )

  return <Modal title={account ? '账号设置' : '添加账号'} description={account ? connectorNames[account.connector] : '为每个账号设置一个便于区分的名称。'} onClose={onClose}>
    <form className="stack" onSubmit={e => void submit(e)}>
      {!account && <Field label="接入方式">
        <select value={connector} onChange={e => setConnector(e.target.value as Connector)}>
          {Object.entries(connectorNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>}
      <Field label="账号名称"><Input required autoFocus maxLength={80} placeholder="例如：工作微信、产品团队企业微信" value={name} onChange={e => setName(e.target.value)} /></Field>
      {connector === 'wechat-clawbot' && <div className="notice">保存后将显示二维码。请在手机微信的「我 → 设置 → 插件」中确认已启用 ClawBot。</div>}
      {connector === 'wecom-bot' && <>
        <div className="notice">在企业微信中创建智能机器人，开启 API 模式并选择「长连接」，然后填写 Bot ID 和 Secret。无需公网地址。</div>
        {input('botId', 'Bot ID')}
        {input('secret', 'Secret', true)}
      </>}
      {connector === 'wecom-app' && <>
        <div className="notice">接收企业成员发送给企业微信自建应用的消息。需要将本应用的回调端口通过 HTTPS 反向代理提供给企业微信。</div>
        <div className="grid-two">{input('corpId', '企业 ID（CorpID）')}{input('agentId', 'Agent ID')}</div>
        {input('secret', '应用 Secret', true)}
        {input('callbackToken', '回调 Token', true)}
        {input('encodingAESKey', 'EncodingAESKey', true)}
        {account && <Field label="本地回调地址"><CopyLine value={`http://127.0.0.1:${state.callbackPort}/wecom/${account.id}`} /></Field>}
      </>}
      {connector === 'local' && !account && <Field label="所属平台">
        <select value={platform} onChange={e => setPlatform(e.target.value as Platform)}>
          <option value="wechat">微信</option><option value="wecom">企业微信</option>
        </select>
      </Field>}
      {!state.demo && <Field label="自动导入文件夹（可选）" hint="应用会每 5 秒检查此文件夹，自动导入其中的 .txt 和 .json 文件。每个账号请使用单独的文件夹。">
        <div className="row">
          <Input value={values.watchDir || ''} placeholder="/Users/你的用户名/Documents/微信导入" onChange={e => set('watchDir', e.target.value)} />
          {window.desktop && <Button type="button" variant="outline" onClick={async () => {
            try {
              const dir = await window.desktop!.chooseFolder()
              if (dir) set('watchDir', dir)
            } catch (e) { notify((e as Error).message, true) }
          }}><FolderOpen />选择</Button>}
        </div>
      </Field>}
      {!account && <label className="check-label"><input type="checkbox" checked={aiAccess} onChange={e => setAiAccess(e.target.checked)} />允许 AI 读取和处理此账号的消息</label>}
      <div className="form-actions">
        <Button type="button" variant="outline" onClick={onClose}>取消</Button>
        <Button type="submit" disabled={busy}>{busy ? '正在保存…' : '保存账号'}</Button>
      </div>
    </form>
    {account && !state.demo && <div className="dialog-section">
      <h3>自定义消息桥接</h3>
      <p className="muted small-text">你自己的桥接程序可以通过以下地址向此账号提交消息。</p>
      <CopyLine value={`http://127.0.0.1:${state.callbackPort}/ingest/${account.id}`} />
      {bridge ? <CopyLine value={bridge} /> : <Button variant="outline" size="sm" onClick={async () => {
        const r = await run<{ token: string }>('account.bridgeToken', { id: account.id })
        if (r) setBridge(r.token)
      }}>显示桥接令牌</Button>}
      {bridge && <div className="row">
        <Button variant="ghost" size="sm" onClick={() => void copy(`Authorization: Bearer ${bridge}`)}><Copy />复制认证请求头</Button>
        <Button variant="ghost" size="sm" onClick={async () => {
          const r = await run<{ token: string }>('account.bridgeToken', { id: account.id, rotate: true })
          if (r) setBridge(r.token)
        }}>重置令牌</Button>
      </div>}
    </div>}
    {account && <div className="dialog-section row wrap">
      {!state.demo && <Button variant="outline" onClick={async () => {
        if (await run('account.update', { id: account.id, enabled: !account.enabled })) onClose()
      }}>{account.enabled ? '暂停账号' : '启用账号'}</Button>}
      <div className="grow" />
      <Button variant="destructive" onClick={async () => {
        if (window.confirm(`确定删除「${account.name}」及其全部本地消息、关联待办和笔记吗？`)) {
          if (await run('account.delete', { id: account.id }, '账号已删除')) onClose()
        }
      }}><Trash2 />删除账号及数据</Button>
    </div>}
  </Modal>
}

export function CopyLine({ value }: { value: string }) {
  const { copy } = useApp()
  return <div className="copy-line"><code>{value}</code><Button type="button" variant="ghost" size="icon-sm" aria-label="复制" onClick={() => void copy(value)}><Copy /></Button></div>
}

export function ImportDialog({ accountId, onClose }: { accountId?: string; onClose: () => void }) {
  const { state, run, notify, openConversation, navigate } = useApp()
  const enabled = state.accounts.filter(a => a.enabled)
  const [account, setAccount] = useState(accountId || enabled[0]?.id || '')
  const [conversation, setConversation] = useState('')
  const [sender, setSender] = useState('')
  const [content, setContent] = useState('')
  const [busy, setBusy] = useState(false)

  return <Modal title="导入聊天记录" description="将微信或企业微信中复制的聊天内容汇总到指定账号。" onClose={onClose} wide>
    {!enabled.length ? <Empty title="请先添加并启用一个账号"><Button onClick={() => { onClose(); navigate('accounts') }}>前往账号管理</Button></Empty> :
      <form className="stack" onSubmit={async e => {
        e.preventDefault()
        setBusy(true)
        const r = await run<{ added: number; skipped: number; conversationId?: string }>('messages.import', { accountId: account, conversation, sender, content })
        setBusy(false)
        if (r) {
          notify(`已导入 ${r.added} 条消息${r.skipped ? `，跳过 ${r.skipped} 条重复消息` : ''}`)
          onClose()
          if (r.conversationId) openConversation(r.conversationId)
        }
      }}>
        <div className="grid-three">
          <Field label="导入到账号"><select required value={account} onChange={e => setAccount(e.target.value)}>
            {enabled.map(a => <option key={a.id} value={a.id}>{platformNames[a.platform]} · {a.name}</option>)}
          </select></Field>
          <Field label="会话名称"><Input value={conversation} onChange={e => setConversation(e.target.value)} placeholder="例如：林悦" /></Field>
          <Field label="默认发送人（可选）"><Input value={sender} onChange={e => setSender(e.target.value)} placeholder="默认为会话名称" /></Field>
        </div>
        <div className="row wrap">
          <label className="file-button"><FileDown size={15} />选择 TXT 或 JSON 文件
            <input type="file" accept=".txt,.json,.md" hidden onChange={async e => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              if (f.size > 2_000_000) { notify('文件不能超过 2 MB。', true); return }
              setContent(await f.text())
              if (!conversation) setConversation(f.name.replace(/\.[^.]+$/, ''))
            }} />
          </label>
          <Button type="button" variant="outline" onClick={async () => {
            try {
              setContent(window.desktop ? await window.desktop.readClipboard() : await navigator.clipboard.readText())
            } catch { notify('无法读取剪贴板，请直接粘贴到输入框。', true) }
          }}><ClipboardPaste />读取剪贴板</Button>
        </div>
        <Field label="聊天内容"><Textarea required rows={10} value={content} onChange={e => setContent(e.target.value)} placeholder={'林悦 2026-12-27 10:20\n请把报价单发给我。\n\n我 2026-12-27 10:22\n好的，下午发给你。'} /></Field>
        <p className="muted small-text">支持纯文本、带发送人和时间的聊天记录，以及包含 conversation、sender、content 字段的 JSON 消息数组。重复导入相同内容会自动去重。</p>
        <div className="form-actions"><Button type="button" variant="outline" onClick={onClose}>取消</Button><Button type="submit" disabled={busy || !content.trim()}>{busy ? '正在导入…' : '导入'}</Button></div>
      </form>}
  </Modal>
}
