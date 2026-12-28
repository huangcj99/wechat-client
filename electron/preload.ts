import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('desktop', {
  token: ipcRenderer.sendSync('desktop:token') as string,
  chooseFolder: () => ipcRenderer.invoke('desktop:choose-folder') as Promise<string>,
  copy: (value: string) => ipcRenderer.invoke('desktop:copy', value) as Promise<void>,
  readClipboard: () => ipcRenderer.invoke('desktop:read-clipboard') as Promise<string>,
  openStorage: (accountId: string) => ipcRenderer.invoke('desktop:open-storage', accountId) as Promise<void>,
  openClient: (platform: 'wechat' | 'wecom') => ipcRenderer.invoke('desktop:open-client', platform) as Promise<void>,
})
