'use strict';
// Census EventStream (WebSocket) mit Auto-Reconnect und Heartbeat-Watchdog.

const { EventEmitter } = require('events');

const EVENTS = ['Death', 'PlayerLogin', 'PlayerLogout', 'GainExperience'];

class Stream extends EventEmitter {
  constructor({ WebSocketImpl, serviceId, reconnectMs = 5000, watchdogMs = 75000 } = {}) {
    super();
    this.WS = WebSocketImpl;
    this.serviceId = serviceId;
    this.reconnectMs = reconnectMs;
    this.watchdogMs = watchdogMs;
    this.ids = [];
    this.loginIds = [];
    this.ws = null;
    this.running = false;
    this.connected = false;
    this._retry = null;
    this._dog = null;
  }

  url() {
    return `wss://push.planetside2.com/streaming?environment=ps2&service-id=${this.serviceId}`;
  }

  setServiceId(id) {
    if (id === this.serviceId) return;
    this.serviceId = id;
    if (this.running) this._reconnect();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._open();
  }

  stop() {
    this.running = false;
    clearTimeout(this._retry);
    clearTimeout(this._dog);
    if (this.ws) { try { this.ws.close(); } catch (_) {} }
    this.ws = null;
    this._setConnected(false);
  }

  // ids: Spieler, von denen alle Events kommen (Tod, XP, Login). loginIds: zusätzlich nur Login/Logout (z. B. restliche Outfit-Mitglieder).
  setCharacters(ids, loginIds = []) {
    this.ids = [...new Set(ids)];
    const have = new Set(this.ids);
    this.loginIds = [...new Set(loginIds)].filter(id => !have.has(id));
    this._subscribe();
  }

  _setConnected(v) {
    if (this.connected !== v) {
      this.connected = v;
      this.emit('state', v);
    }
  }

  _send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  _subscribe() {
    if (!this.ws || this.ws.readyState !== 1) return;
    this._send({ service: 'event', action: 'clearSubscribe', all: 'true' });
    if (this.ids.length) this._send({ service: 'event', action: 'subscribe', characters: this.ids, eventNames: EVENTS });
    if (this.loginIds.length) this._send({ service: 'event', action: 'subscribe', characters: this.loginIds, eventNames: ['PlayerLogin', 'PlayerLogout'] });
  }

  _kick() {
    clearTimeout(this._dog);
    if (!this.running) return;
    this._dog = setTimeout(() => {
      this.emit('log', 'Kein Heartbeat – Verbindung wird neu aufgebaut');
      this._reconnect();
    }, this.watchdogMs);
  }

  _open() {
    if (!this.running) return;
    let ws;
    try { ws = new this.WS(this.url()); }
    catch (e) { this.emit('log', 'WS-Fehler: ' + e.message); return this._scheduleRetry(); }
    this.ws = ws;
    ws.on('open', () => {
      if (this.ws !== ws) return;
      this._setConnected(true);
      this._kick();
      this._subscribe();
    });
    ws.on('message', data => {
      if (this.ws !== ws) return;
      this._kick();
      let msg;
      try { msg = JSON.parse(String(data)); } catch (_) { return; }
      if (msg.type === 'serviceMessage' && msg.payload) this.emit('event', msg.payload);
    });
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this._setConnected(false);
      this._scheduleRetry();
    });
    ws.on('error', e => this.emit('log', 'WS-Fehler: ' + (e && e.message)));
  }

  _scheduleRetry() {
    clearTimeout(this._dog);
    if (!this.running) return;
    clearTimeout(this._retry);
    this._retry = setTimeout(() => this._open(), this.reconnectMs);
  }

  _reconnect() {
    const old = this.ws;
    this.ws = null;
    this._setConnected(false);
    if (old) { try { old.close(); } catch (_) {} }
    this._scheduleRetry();
  }
}

module.exports = { Stream, EVENTS };
