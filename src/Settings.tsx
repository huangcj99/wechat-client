import { useState } from 'react'
import { Download, Plug, Save } from 'lucide-react'
import { download, Field, fullTime, useApp } from './api'
import { CopyLine } from './Accounts'
import { Button } from './components/ui/button'
import { Input } from './components/ui/input'
import { Textarea } from './components/ui/textarea'
import { StorageSettings } from './StorageSettings'

export function Settings() {
  const { state, run, notify } = useApp()
  const s = state.settings
  const [form, setForm] = useState({
    mode: s.mode, baseUrl: s.baseUrl, model: s.model, webhookUrl: s.webhookUrl,
    instructions: s.instructions, apiKey: '', webhookToken: '',
  })
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    const r = await run('settings.save', form, 'AI 设置已保存')
    setSaving(false)
    if (r) setForm(f => ({ ...f, apiKey: '', webhookToken: '' }))
  }

  async function showToken(rotate = false) {
    if (rotate && !window.confirm('重置后，已连接的外部 Agent 需要使用新令牌。确定重置吗？')) return
    const r = await run<{ token: string }>('settings.token', { rotate })
    if (r) setToken(r.token)
  }

  const mcpUrl = `http://127.0.0.1:${state.agentPort || 4785}/mcp`
  const mcpConfig = JSON.stringify({
    mcpServers: {
      'wechat-workbench': {
        url: mcpUrl,
        headers: { Authorization: `Bearer ${token || '<在此填入访问令牌>'}` },
      },
    },
  }, null, 2)

  return <div className="page settings-page">
    <div className="page-heading"><div><h1>设置</h1><p>管理各账号的本地存储，配置 AI 助手，或让你现有的 Agent 通过 MCP 和 HTTP 接口处理工作。</p></div></div>
    {state.demo && <div className="notice">当前是演示工作区。这里的设置与我的工作区相互独立。</div>}

    <form className="card settings-card stack" onSubmit={e => void save(e)}>
      <div><h2>内置 AI 助手</h2><p className="muted">使用 AI 时，相关的已授权消息和工作内容会发送到你配置的服务。</p></div>
      <div className="choice-row">
        <label className={form.mode === 'openai' ? 'choice active' : 'choice'}><input type="radio" name="mode" checked={form.mode === 'openai'} onChange={() => setForm({ ...form, mode: 'openai' })} /><span><strong>AI 模型接口</strong><small>OpenAI 兼容接口、DeepSeek、Ollama 等</small></span></label>
        <label className={form.mode === 'webhook' ? 'choice active' : 'choice'}><input type="radio" name="mode" checked={form.mode === 'webhook'} onChange={() => setForm({ ...form, mode: 'webhook' })} /><span><strong>自定义 Agent</strong><small>将请求转发给你自己的 HTTP 服务</small></span></label>
      </div>
      {form.mode === 'openai' ? <>
        <div className="row wrap">
          <span className="muted small-text">常用地址：</span>
          <Button type="button" size="sm" variant="outline" onClick={() => setForm({ ...form, baseUrl: 'https://api.openai.com/v1' })}>OpenAI</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setForm({ ...form, baseUrl: 'https://api.deepseek.com/v1' })}>DeepSeek</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setForm({ ...form, baseUrl: 'http://127.0.0.1:11434/v1' })}>本地 Ollama</Button>
        </div>
        <div className="grid-two">
          <Field label="接口地址"><Input type="url" required value={form.baseUrl} onChange={e => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" /></Field>
          <Field label="模型名称"><Input required value={form.model} onChange={e => setForm({ ...form, model: e.target.value })} placeholder="填写服务商提供的模型名称" /></Field>
        </div>
        <Field label="API Key" hint={s.hasApiKey ? '已保存密钥。留空会保留现有密钥；更换接口地址时需要重新填写。' : '本地模型可以不填写密钥。'}>
          <Input type="password" autoComplete="off" value={form.apiKey} onChange={e => setForm({ ...form, apiKey: e.target.value })} placeholder={s.hasApiKey ? '••••••••（已保存）' : '输入 API Key'} />
        </Field>
        {s.hasApiKey && <div><Button type="button" variant="ghost" size="sm" onClick={() => void run('settings.save', { clearApiKey: true }, 'API Key 已清除')}>清除已保存的 API Key</Button></div>}
      </> : <>
        <Field label="Agent 接口地址" hint="应用会以 POST 方式发送 JSON，其中包含 request 对应的 prompt、context 和 history。"><Input type="url" required value={form.webhookUrl} onChange={e => setForm({ ...form, webhookUrl: e.target.value })} placeholder="http://127.0.0.1:9000/agent" /></Field>
        <Field label="Bearer Token（可选）"><Input type="password" autoComplete="off" value={form.webhookToken} onChange={e => setForm({ ...form, webhookToken: e.target.value })} placeholder={s.hasWebhookToken ? '••••••••（已保存）' : '输入访问令牌'} /></Field>
        {s.hasWebhookToken && <div><Button type="button" variant="ghost" size="sm" onClick={() => void run('settings.save', { clearWebhookToken: true }, '令牌已清除')}>清除已保存的令牌</Button></div>}
        <details><summary>查看自定义 Agent 的返回格式</summary><pre>{JSON.stringify({ answer: '处理结果', tasks: [], drafts: [], notes: [] }, null, 2)}</pre></details>
      </>}
      <Field label="工作说明"><Textarea rows={4} value={form.instructions} onChange={e => setForm({ ...form, instructions: e.target.value })} placeholder="说明你的工作背景、回复语气和处理规则" /></Field>
      <div className="form-actions"><Button type="submit" disabled={saving}><Save />{saving ? '正在保存…' : '保存 AI 设置'}</Button></div>
    </form>

    <section className="card settings-card stack">
      <div className="row"><Plug size={19} /><h2>连接外部 Agent</h2></div>
      <p className="muted">Cursor、Claude Desktop 或其他支持 MCP 的 Agent 可以读取已授权账号、创建待办和笔记，以及起草回复。外部 Agent 只能访问我的工作区，发送回复前仍需你确认。</p>
      {state.demo ? <p className="notice">请切换到我的工作区以配置外部 Agent。</p> : <>
        <label className="toggle-row"><span><strong>启用外部 Agent 接口</strong><small>接口仅监听本机地址，并要求访问令牌</small></span>
          <input type="checkbox" role="switch" checked={s.externalEnabled} onChange={e => void run('settings.save', { externalEnabled: e.target.checked })} />
        </label>
        <Field label="MCP 地址"><CopyLine value={mcpUrl} /></Field>
        <Field label="HTTP 接口地址"><CopyLine value={`http://127.0.0.1:${state.agentPort || 4785}/v1/tools`} /></Field>
        <div className="row wrap">
          {token ? <div className="grow"><CopyLine value={token} /></div> : <Button variant="outline" onClick={() => void showToken()}>显示访问令牌</Button>}
          {token && <Button variant="ghost" onClick={() => void showToken(true)}>重置令牌</Button>}
        </div>
        <details><summary>查看 MCP 配置示例</summary><pre>{mcpConfig}</pre><Button variant="outline" size="sm" onClick={async () => {
          try {
            if (window.desktop) await window.desktop.copy(mcpConfig)
            else await navigator.clipboard.writeText(mcpConfig)
            notify('配置已复制')
          } catch { notify('复制失败，请手动复制。', true) }
        }}>复制配置</Button></details>
      </>}
    </section>

    <StorageSettings />

    <section className="card settings-card stack">
      <h2>通知与本地数据</h2>
      <label className="toggle-row"><span><strong>新消息桌面通知</strong><small>在 Mac 应用中收到新消息时显示通知</small></span>
        <input type="checkbox" role="switch" checked={s.notifications} onChange={e => void run('settings.save', { notifications: e.target.checked })} />
      </label>
      <div className="row wrap">
        <Button variant="outline" onClick={async () => {
          const data = await run('data.export')
          if (data) download(`消息工作台-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2))
        }}><Download />导出工作数据</Button>
        {state.demo && <Button variant="outline" onClick={() => void run('demo.reset', {}, '演示数据已重置')}>重置演示数据</Button>}
      </div>
      <p className="muted small-text">应用内部的工作数据和登录凭据会按账号加密保存；为已授权 AI 的账号生成的可读文件见上方说明。导出的 JSON 文件是未加密的明文，请妥善保管；导出内容不包含账号密钥。</p>
    </section>

    <section className="card settings-card">
      <h2>操作记录</h2>
      <div className="audit-list">
        {state.audit.slice(0, 50).map(a => <div key={a.id}><time>{fullTime(a.timestamp)}</time><strong>{a.action}</strong><span>{['演示助手处理', 'AI 助手处理'].includes(a.action) ? a.detail.replace('根据当前会话起草一条回复，放入 drafts。', '根据当前会话起草一条回复，保存为待确认回复。') : a.detail}</span></div>)}
        {!state.audit.length && <p className="muted">暂无操作记录。</p>}
      </div>
    </section>
  </div>
}
