import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, safeStorage, shell, Tray } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { AppServer } from '../server/http.ts'
import { Store, type KeyProtector } from '../server/store.ts'
import { Workspace } from '../server/workspace.ts'
import { errorText } from '../server/connectors.ts'
import { assertIndependentPath } from '../server/files.ts'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let server: AppServer | null = null
let quitting = false

app.setName('消息工作台')
if (process.env.WORKBENCH_DATA_DIR) app.setPath('userData', path.resolve(process.env.WORKBENCH_DATA_DIR))
else app.setPath('userData', path.join(app.getPath('appData'), 'wechat-workbench'))

function show() {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', show)
  void app.whenReady().then(start).catch(e => {
    dialog.showErrorBox('消息工作台启动失败', errorText(e))
    quitting = true
    app.quit()
  })
}

async function start() {
  let protector: KeyProtector | undefined
  if (process.platform === 'darwin') {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('macOS 钥匙串当前不可用，无法安全保存工作数据。')
    protector = {
      encrypt: key => safeStorage.encryptString(key.toString('base64')),
      decrypt: data => Buffer.from(safeStorage.decryptString(data), 'base64'),
    }
  }
  const store = new Store(app.getPath('userData'), protector)
  const workspace = new Workspace(store)
  const root = path.resolve(__dirname, '..')
  server = new AppServer(workspace, {
    uiPort: 0,
    agentPort: Number(process.env.WORKBENCH_AGENT_PORT || 4785),
    callbackPort: Number(process.env.WORKBENCH_CALLBACK_PORT || 4786),
    staticDir: path.join(root, 'dist'),
  })
  await server.start()
  const origin = `http://127.0.0.1:${server.uiPort}`

  win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 900,
    minHeight: 620,
    title: '消息工作台',
    backgroundColor: '#f5f6f4',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const trusted = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error('无效的应用请求。')
    }
  }
  ipcMain.on('desktop:token', event => {
    try {
      trusted(event)
      event.returnValue = server?.uiToken ?? ''
    } catch {
      event.returnValue = ''
    }
  })
  ipcMain.handle('desktop:choose-folder', async event => {
    trusted(event)
    const result = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? '' : result.filePaths[0]
  })
  ipcMain.handle('desktop:copy', (event, value: unknown) => {
    trusted(event)
    if (typeof value !== 'string') throw new Error('复制内容无效。')
    clipboard.writeText(value)
  })
  ipcMain.handle('desktop:read-clipboard', event => {
    trusted(event)
    return clipboard.readText()
  })
  ipcMain.handle('desktop:open-storage', async (event, accountId: unknown) => {
    trusted(event)
    if (!server || typeof accountId !== 'string') throw new Error('无效的存储目录。')
    const storage = server.state().storage
    const entry = storage?.accounts.find(a => a.accountId === accountId)
    if (!entry) throw new Error('找不到此账号的存储目录。')
    assertIndependentPath(entry.path)
    const error = await shell.openPath(entry.path)
    if (error) throw new Error(error)
  })
  ipcMain.handle('desktop:open-client', async (event, platform: unknown) => {
    trusted(event)
    if (process.platform !== 'darwin') throw new Error('此功能仅在 macOS 上可用。')
    const candidates = platform === 'wechat'
      ? ['/Applications/WeChat.app', '/Applications/微信.app']
      : platform === 'wecom'
        ? ['/Applications/企业微信.app', '/Applications/WeCom.app', '/Applications/WXWork.app']
        : []
    if (!candidates.length) throw new Error('未知的客户端。')
    const home = app.getPath('home')
    const found = [...candidates, ...candidates.map(p => path.join(home, p))].find(p => fs.existsSync(p))
    if (!found) throw new Error('未找到对应的 Mac 客户端，请先安装微信或企业微信。')
    const error = await shell.openPath(found)
    if (error) throw new Error(error)
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(origin + '/')) event.preventDefault()
  })
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  win.on('close', event => {
    if (!quitting && process.platform === 'darwin') {
      event.preventDefault()
      win?.hide()
    }
  })

  workspace.onIncoming = (account, message) => {
    const conversation = workspace.data.conversations.find(c => c.id === message.conversationId)
    if (workspace.data.settings.notifications && !conversation?.muted && Notification.isSupported()) {
      const notification = new Notification({
        title: `${account.name} · ${message.sender}`,
        body: message.content.slice(0, 120),
      })
      notification.on('click', show)
      notification.show()
    }
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{
      label: app.name,
      submenu: [
        { role: 'about' as const, label: '关于消息工作台' },
        { type: 'separator' as const },
        { role: 'hide' as const, label: '隐藏消息工作台' },
        { role: 'hideOthers' as const },
        { role: 'unhide' as const },
        { type: 'separator' as const },
        { role: 'quit' as const, label: '退出消息工作台' },
      ],
    }] : []),
    { label: '编辑', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ] },
    { label: '显示', submenu: [
      { role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      { role: 'togglefullscreen' },
    ] },
    { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'close' }] },
  ]))

  if (process.platform === 'darwin') {
    const iconPath = path.join(root, 'dist', 'trayTemplate.png')
    const icon = nativeImage.createFromPath(iconPath)
    icon.setTemplateImage(true)
    tray = new Tray(icon)
    tray.setToolTip('消息工作台')
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '打开消息工作台', click: show },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() },
    ]))
    tray.on('click', show)
  }
  globalShortcut.register('CommandOrControl+Shift+M', show)
  await win.loadURL(origin + '/')
}

app.on('activate', show)
app.on('before-quit', () => {
  quitting = true
  globalShortcut.unregisterAll()
  server?.close()
  server = null
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
