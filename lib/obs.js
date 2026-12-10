'use strict';
// Optional: OBS-Browserquelle unter http://localhost:3333 (zeigt dieselben Toasts).

const http = require('http');
const fs = require('fs');

function createObsServer({ WebSocketServer, overlayFile, scriptFile = null, getSync, getSound = () => null, port = 3333 }) {
  let server = null;
  let wss = null;

  function start() {
    if (server) return;
    server = http.createServer((req, res) => {
      const m = /^\/sound\/([^/?#]+)/.exec(req.url || '');
      if (m) {      // eigene Sounds für die Browserquelle
        let id = '';
        try { id = decodeURIComponent(m[1]); } catch (_) { /* kaputte Kodierung */ }
        const s = getSound(id);
        if (!s) { res.writeHead(404); return res.end('nicht gefunden'); }
        res.writeHead(200, { 'Content-Type': s.mime, 'Content-Length': s.buf.length, 'Cache-Control': 'no-store' });
        return res.end(s.buf);
      }
      if (scriptFile && /^\/sounds\.js(\?|$)/.test(req.url || '')) {   // Klang-Engine für die Browserquelle
        return fs.readFile(scriptFile, (err, buf) => {
          if (err) { res.writeHead(500); return res.end('sounds.js fehlt'); }
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
          res.end(buf);
        });
      }
      fs.readFile(overlayFile, (err, buf) => {
        if (err) { res.writeHead(500); return res.end('overlay.html fehlt'); }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(buf);
      });
    });
    wss = new WebSocketServer({ server });
    wss.on('connection', ws => {
      for (const m of getSync()) ws.send(JSON.stringify(m));
    });
    server.on('error', e => console.error('OBS-Server:', e.message));
    server.listen(port, '127.0.0.1');
  }

  function stop() {
    if (wss) { try { wss.close(); } catch (_) {} wss = null; }
    if (server) { try { server.close(); } catch (_) {} server = null; }
  }

  function broadcast(msg) {
    if (!wss) return;
    const s = JSON.stringify(msg);
    for (const c of wss.clients) if (c.readyState === 1) c.send(s);
  }

  return { start, stop, broadcast, port };
}

module.exports = { createObsServer };
