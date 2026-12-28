import { useRef, useState } from 'react'
import { Download, FileText, Paperclip, RotateCw } from 'lucide-react'
import { useApp } from './api'
import type { Attachment, Message } from '../shared/types'

export function MessageAttachments({ message }: { message: Message }) {
  const { run } = useApp()
  if (!message.attachments?.length) return null

  async function save(f: Attachment) {
    const r = await run<{ name: string; contentBase64: string }>('attachment.read', { messageId: message.id, attachmentId: f.id })
    if (!r) return
    const binary = atob(r.contentBase64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
    const link = document.createElement('a')
    link.href = url
    link.download = r.name
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <div className="message-attachments">
    {message.attachments.map(f => <div className="message-attachment" key={f.id}>
      <FileText size={17} />
      <div className="grow min-w-0">
        <strong>{f.name}</strong>
        <small>{f.status === 'pending' ? '正在保存到本地…' : f.status === 'failed' ? `保存失败：${f.error || '未知错误'}` : `已保存到此账号 · ${formatSize(f.size ?? 0)}`}</small>
      </div>
      {f.status === 'saved' && <button aria-label={`下载附件 ${f.name}`} title="下载附件" onClick={() => void save(f)}><Download size={16} /></button>}
      {f.status === 'failed' && <button aria-label={`重试下载 ${f.name}`} title="重试下载" onClick={() => void run('attachment.retry', { messageId: message.id, attachmentId: f.id })}><RotateCw size={16} /></button>}
    </div>)}
  </div>
}

function formatSize(size: number) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

export function SaveLocalFile({ conversationId }: { conversationId: string }) {
  const { run, notify } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  async function select(file?: File) {
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      notify('手动保存的文件不能超过 10 MB。', true)
      return
    }
    setBusy(true)
    try {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
        reader.onerror = () => reject(new Error('无法读取文件。'))
        reader.readAsDataURL(file)
      })
      await run('attachment.save', { conversationId, name: file.name, contentBase64 }, '文件已保存到此账号，未发送给对方')
    } catch (e) {
      notify((e as Error).message, true)
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return <>
    <button disabled={busy} title="将文件保存到当前账号的本地目录，不会发送" aria-label="保存本地文件" onClick={() => input.current?.click()}>
      <Paperclip size={18} /><span>{busy ? '正在保存…' : '存文件'}</span>
    </button>
    <input ref={input} type="file" hidden aria-label="选择要保存的本地文件" onChange={e => void select(e.target.files?.[0])} />
  </>
}
