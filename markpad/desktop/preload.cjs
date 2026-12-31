// The only bridge between the shell page and the main process: named functions, nothing else.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const send = (channel) => (...args) => ipcRenderer.send(channel, ...args);
const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('api', {
  ready: send('ready'),
  change: send('change'),
  stats: send('stats'),
  link: send('link'),
  open: send('open'),
  back: invoke('back'),
  drop: invoke('drop'),
  list: invoke('list'),
  search: send('search'),
  context: send('context'),
  create: send('create'),
  set: send('set'),
  action: send('action'),
  copy: send('copy'),
  zoom: send('zoom'),
  popup: send('popup'),
  newDocument: send('new'),
  maximize: send('maximize'),
  pathFor: (file) => webUtils.getPathForFile(file),
  onMessage: (handler) => ipcRenderer.on('shell', (_event, message) => handler(message)),
});
