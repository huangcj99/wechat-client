import { useState } from 'react'
import { FolderOpen, HardDrive, RefreshCw } from 'lucide-react'
import { Modal, useApp } from './api'
import { CopyLine } from './Accounts'
import { Button } from './components/ui/button'
import { platformNames } from '../shared/types'

export function StorageSettings() {
  const { state, run, copy, notify } = useApp()
  const [token, setToken] = useState<{ name: string; value: string } | null>(null)
  const storage = state.storage

  return <section className="card settings-card stack">
    <div className="row"><HardDrive size={19} /><h2>按账号保存本地数据</h2><div className="grow" />
      <Button variant="outline" size="sm" disabled={!storage} onClick={() => void run('storage.sync', {}, '本地存储已更新')}><RefreshCw />重新同步</Button>
    </div>
    <p className="muted">收到的消息、发送的回复和附件会自动保存到各自账号的目录。微信账号采用微信 4.x 的目录结构，企业微信账号采用企业微信 5.x 的目录结构。</p>
    <div className="notice">本应用使用独立的官方机器人或应用接口，数据保存在本应用自己的目录中，不会修改官方客户端的登录状态或文件。{state.demo ? ' 演示数据与我的工作区分开保存。' : ''}</div>
    {!storage && <p className="muted">当前工作区未启用本地文件存储。</p>}
    {storage && !storage.accounts.length && <p className="muted">添加账号后，这里会显示各账号的存储目录。</p>}
    {storage?.accounts.map(entry => {
      const a = state.accounts.find(x => x.id === entry.accountId)
      if (!a) return null
      const prompt = `请只读取 ${entry.path} 目录中的数据。先阅读该目录下的 AGENTS.md，再处理 agent/inbox/ 中属于「${a.name}」的新消息，提取工作待办并按说明写回处理结果。不要读取其他账号目录，不要自动发送消息。`
      return <div className="storage-account" key={a.id}>
        <div className="row wrap">
          <strong className="grow">{a.name}</strong>
          <span className="muted small-text">{platformNames[a.platform]} · {entry.readable ? '可供本地 Agent 读取' : '仅加密保存'}</span>
        </div>
        <CopyLine value={entry.path} />
        {entry.error && <p className="error-text">{entry.error}</p>}
        <div className="row wrap">
          {window.desktop && <Button variant="outline" size="sm" onClick={() => void window.desktop!.openStorage(a.id).catch(e => notify(String(e.message || e), true))}><FolderOpen />在访达中打开</Button>}
          {entry.readable ? <>
            <Button variant="outline" size="sm" onClick={() => void copy(prompt)}>复制定时任务说明</Button>
            {!state.demo && <Button variant="ghost" size="sm" onClick={async () => {
              const r = await run<{ token: string }>('account.agentToken', { id: a.id })
              if (r) setToken({ name: a.name, value: r.token })
            }}>查看此账号的 Agent 令牌</Button>}
          </> : <Button variant="outline" size="sm" onClick={() => void run('account.update', { id: a.id, aiAccess: true }, '已允许此账号生成可读文件')}>允许 AI 读取此账号</Button>}
        </div>
      </div>
    })}
    <p className="muted small-text">登录凭据始终加密保存。开启“允许 AI 访问”的账号会另外生成本机可读的数据库、附件和待处理消息，供 Codex、WorkBuddy 等工具的定时任务读取。请为每个定时任务指定一个账号目录。关闭 AI 访问后，本应用会删除该账号的可读副本，并保留加密数据。</p>
    <details><summary>查看目录结构</summary>
      <pre>{`xwechat_files/<微信账号>/
  db_storage/message/message_0.db
  db_storage/contact/contact.db
  db_storage/session/session.db
  msg/attach/、msg/file/、msg/video/
  agent/inbox/          等待定时任务处理的消息

WeWorkMac/Profiles/<企业微信账号>/
  message.db
  session.db
  user.db
  Caches/Images/、Caches/Files/
  agent/inbox/`}</pre>
    </details>
    {token && <Modal title={`「${token.name}」的 Agent 令牌`} onClose={() => setToken(null)}>
      <div className="stack">
        <p>使用此令牌连接 MCP 或 HTTP 接口时，Agent 只能访问这个账号。请先在下方启用外部 Agent 接口。</p>
        <CopyLine value={token.value} />
        <CopyLine value={`http://127.0.0.1:${state.agentPort || 4785}/mcp`} />
      </div>
    </Modal>}
  </section>
}
