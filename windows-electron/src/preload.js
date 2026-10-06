'use strict'

const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (cfg) => ipcRenderer.invoke('config:set', cfg),
  getTodos: () => ipcRenderer.invoke('todos:get'),
  setTodos: (todos) => ipcRenderer.invoke('todos:set', todos),
  getLayout: () => ipcRenderer.invoke('layout:get'),
  setLayout: (layout) => ipcRenderer.invoke('layout:set', layout),
  getTicketStatus:() => ipcRenderer.invoke('ticketStatus:get'),
  setTicketStatus: (statuses) => ipcRenderer.invoke('ticketStatus:set', statuses),
  fetchJira: () => ipcRenderer.invoke('jira:fetch'),
  fetchCalendar: () => ipcRenderer.invoke('calendar:fetch'),
  openTicket: (url, key) => ipcRenderer.invoke('ticket:open', { url, key }),
  showTicketMenu: (url, key) => ipcRenderer.invoke('ticket:menu', { url, key }),
  openDataFolder: () => ipcRenderer.invoke('data:openFolder'),
  getDataDir: () => ipcRenderer.invoke('data:dir'),
  getNotifications: () => ipcRenderer.invoke('notifications:get'),
  markNotificationsRead: (id) => ipcRenderer.invoke('notifications:markRead', id),
  clearNotifications: () => ipcRenderer.invoke('notifications:clear'),
  getAutostart: () => ipcRenderer.invoke('autostart:get'),
  setAutostart: (enabled) => ipcRenderer.invoke('autostart:set', enabled)
})
