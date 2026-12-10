'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set([
  'state:get', 'config:patch', 'roster:refresh', 'track:bulk', 'track:clear',
  'player:add', 'player:remove', 'outfit:add', 'outfit:remove', 'toast:test',
  'import:analyze', 'import:locate', 'import:search', 'import:apply',
  'toast:test-player', 'sound:set-general', 'sound:set-player', 'sound:set-setting', 'sound:reset-setting',
  'session:get', 'session:reset', 'session:open', 'session:pin',
  'vision:get', 'vision:sources', 'vision:set', 'vision:map', 'vision:turn', 'vision:compass', 'vision:calibrate', 'vision:list', 'vision:status', 'vision:thumb', 'vision:debug', 'vision:clear', 'crosshair:get', 'crosshair:set', 'ring:get', 'ring:set', 'vision:snapshot', 'vision:save', 'vision:panelmove', 'radar:drag', 'radar:hover',
  'update:state', 'update:check', 'update:download', 'update:install', 'update:release', 'update:auto',
  'sound:rename', 'sound:remove', 'sound:import', 'sound:import-data', 'sound:data',
]);
const ON = new Set(['roster', 'status', 'dead', 'tracked', 'log', 'import:progress', 'session', 'vision:cmd', 'vision:info', 'vision:preview', 'radar', 'crosshair', 'ring', 'ringcfg', 'lock', 'update']);

contextBridge.exposeInMainWorld('api', {
  invoke: (ch, ...args) => (INVOKE.has(ch) ? ipcRenderer.invoke(ch, ...args) : Promise.reject(new Error('Kanal gesperrt: ' + ch))),
  on: (ch, cb) => { if (ON.has(ch)) ipcRenderer.on(ch, (_e, d) => cb(d)); },
  onEvent: cb => ipcRenderer.on('event', (_e, d) => cb(d)),
});
