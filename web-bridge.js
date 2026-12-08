const crypto = require('node:crypto');

const loopback = hostname => ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
function siteAddress(value) {
  const url = new URL(value);
  if (url.username || url.password || String(value).length > 2048 || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback(url.hostname)))) throw new Error('Geçerli bir HTTPS site adresi gir.');
  url.hash = '';
  return url;
}
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));

function createWebBridge({ now = Date.now, lifetime = 12 * 60 * 60 * 1000 } = {}) {
  const sessions = new Map();
  function prune() { for (const [key, session] of sessions) if (session.expires <= now()) sessions.delete(key); }
  function local(req) {
    try {
      const host = new URL(`http://${req.headers.host}`);
      const address = req.socket.remoteAddress || '';
      return loopback(host.hostname) && (address === '::1' || /^(::ffff:)?127\./.test(address));
    } catch { return false; }
  }
  function json(res, status, body) {
    res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' });
    res.end(JSON.stringify(body));
  }
  function cors(res, origin, req) {
    res.setHeader('access-control-allow-origin', origin);
    res.setHeader('vary', 'Origin');
    if (req.headers['access-control-request-private-network'] === 'true') res.setHeader('access-control-allow-private-network', 'true');
  }
  async function readJson(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) throw new Error('JSON isteği gerekli.');
    const chunks = []; let length = 0;
    for await (const chunk of req) {
      length += chunk.length; if (length > 8192) throw new Error('İstek çok büyük.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  async function handle(req, res, url, health) {
    const origin = req.headers.origin;
    const ownOrigin = `http://${req.headers.host}`;
    prune();
    if (url.pathname === '/api/web/status') {
      let allowed = !origin;
      try { allowed ||= siteAddress(origin).origin === origin; } catch { /* Invalid origins stay blocked. */ }
      if (!local(req) || !allowed) { json(res, 403, { error:'Yerel bağlantı gerekli.' }); return true; }
      if (origin) cors(res, origin, req);
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-methods':'GET' }); res.end(); return true; }
      if (req.method !== 'GET') { json(res, 405, { error:'GET gerekli.' }); return true; }
      const status = health();
      json(res, 200, { service:status.service, current:status.current, revision:status.revision, webBridge:true, latestUrl:status.latestUrl });
      return true;
    }
    if (url.pathname === '/web-connect') {
      if (!local(req) || req.method !== 'GET') { json(res, 403, { error:'Bu ekranı aynı bilgisayardan aç.' }); return true; }
      const status = health();
      if (!status.current && status.latestUrl && new URL(status.latestUrl).origin !== ownOrigin) {
        res.writeHead(302, { location:new URL(url.pathname + url.search, status.latestUrl).href }); res.end(); return true;
      }
      let site;
      try { site = siteAddress(url.searchParams.get('site')); } catch (error) { json(res, 400, { error:error.message }); return true; }
      const siteJson = JSON.stringify(site.href).replace(/</g, '\\u003c');
      const nonce = crypto.randomBytes(18).toString('base64');
      res.writeHead(200, {
        'content-type':'text/html; charset=utf-8', 'cache-control':'no-store', 'referrer-policy':'no-referrer', 'x-frame-options':'DENY',
        'content-security-policy':`default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
      });
      res.end(`<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Monitör bağlantısı</title><style nonce="${nonce}">body{font:16px system-ui;color:#182230;background:#f6f8fb;margin:0;display:grid;min-height:100vh;place-items:center}main{max-width:520px;padding:32px;margin:20px;border:1px solid #d0d7e2;border-radius:18px;background:white}h1{font-size:24px}p{line-height:1.6;overflow-wrap:anywhere}button{font:inherit;background:#0f766e;color:white;padding:12px 20px;border:0;border-radius:9px;cursor:pointer}button:disabled{opacity:.5}#status{color:#667085}</style><main><h1>Siteyi bu bilgisayara bağla</h1><p><strong>${escapeHtml(site.origin)}</strong> sitesine bağlı cihazlarını izleme ve Android scriptlerini çalıştırma izni veriyorsun.</p><p>Olaylar ve kayıtlı scriptler bu bilgisayarda kalır. Bağlantı servisi kapanınca veya 12 saat sonra eşleştirme sona erer.</p><button id="allow">Bağla ve siteye dön</button><p id="status" role="status">Yalnızca kendi kullandığın siteyi bağla.</p></main><script nonce="${nonce}">document.querySelector('#allow').onclick=async function(){this.disabled=true;const status=document.querySelector('#status');status.textContent='Bağlanıyor…';try{const response=await fetch('/api/web/pair',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({site:${siteJson}})});const result=await response.json();if(!response.ok)throw Error(result.error);const target=new URL(${siteJson});target.hash=new URLSearchParams({monitorBridge:JSON.stringify({origin:location.origin,token:result.token,expires:result.expires})});location.replace(target.href);}catch(error){status.textContent=error.message;this.disabled=false;}};</script></html>`);
      return true;
    }
    if (url.pathname === '/api/web/pair') {
      if (!local(req) || req.method !== 'POST' || origin !== ownOrigin) { json(res, 403, { error:'Eşleştirmeyi yerel onay ekranından yap.' }); return true; }
      try {
        const site = siteAddress((await readJson(req)).site);
        const token = crypto.randomBytes(32).toString('base64url');
        const expires = now() + lifetime;
        if (sessions.size >= 64) sessions.delete(sessions.keys().next().value);
        sessions.set(token, { origin:site.origin, expires });
        json(res, 200, { token, expires });
      } catch (error) { json(res, 400, { error:error.message }); }
      return true;
    }
    if (!url.pathname.startsWith('/api/') || !origin || origin === ownOrigin || url.pathname === '/api/health') return false;
    // A foreign website cannot even send a device command until paired locally.
    if (!local(req)) { json(res, 403, { error:'Yerel bağlantı gerekli.' }); return true; }
    const knownOrigin = [...sessions.values()].some(session => session.origin === origin);
    if (!knownOrigin) { json(res, 403, { error:'Önce siteyi bilgisayarındaki servise bağla.' }); return true; }
    cors(res, origin, req);
    if (req.method === 'OPTIONS') {
      const requested = String(req.headers['access-control-request-headers'] || '').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
      if (requested.some(header => !['authorization', 'content-type'].includes(header))) { json(res, 403, { error:'İzin verilmeyen başlık.' }); return true; }
      res.writeHead(204, { 'access-control-allow-methods':'GET, POST, OPTIONS', 'access-control-allow-headers':'Authorization, Content-Type', 'access-control-max-age':'600' }); res.end(); return true;
    }
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    const session = sessions.get(token);
    if (!session || session.origin !== origin) { json(res, 401, { error:'Bağlantının süresi doldu. Bilgisayarı yeniden bağla.' }); return true; }
    return false;
  }
  return { handle };
}

module.exports = { createWebBridge, siteAddress };
