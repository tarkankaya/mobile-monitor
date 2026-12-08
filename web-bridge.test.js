const assert = require('node:assert/strict');
const http = require('node:http');
const { createWebBridge, siteAddress } = require('./web-bridge');

async function main() {
  let clock = 1000, calls = 0;
  const bridge = createWebBridge({ now:() => clock, lifetime:2000 });
  const health = () => ({ service:'mobile-device-event-monitor', revision:8, current:true });
  const server = http.createServer(async (req, res) => {
    if (await bridge.handle(req, res, new URL(req.url, `http://${req.headers.host}`), health)) return;
    calls++; res.writeHead(200, { 'content-type':'application/json' }); res.end('{"ok":true}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`, site = 'https://monitor.example';
  async function request(route, origin, extra = {}) {
    return fetch(base + route, { ...extra, headers:{ ...(origin ? { Origin:origin } : {}), ...extra.headers } });
  }
  try {
    for (const value of ['http://other.example', 'javascript:alert(1)', 'https://user:pass@example.com']) assert.throws(() => siteAddress(value));
    let response = await request('/api/devices', site);
    assert.equal(response.status, 403); assert.equal(calls, 0);
    response = await request('/api/android-script/run', site, { method:'POST', body:'{}' });
    assert.equal(response.status, 403); assert.equal(calls, 0, 'Unpaired sites cannot trigger mutations');
    response = await request('/api/web/status', site);
    assert.equal(response.status, 200); assert.equal(response.headers.get('access-control-allow-origin'), site);
    assert.equal((await response.json()).webBridge, true);
    assert.equal((await request('/api/web/status', 'null')).status, 403);
    const pairBody = { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ site:site + '/app/' }) };
    assert.equal((await request('/api/web/pair', site, pairBody)).status, 403, 'Pairing requires the local confirmation page');
    assert.equal((await request('/api/web/pair', null, pairBody)).status, 403);
    response = await request('/web-connect?site=' + encodeURIComponent(site + '/?x=<script>alert(1)</script>'));
    const page = await response.text();
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert(response.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
    assert(!page.includes('<script>alert(1)</script>'));
    response = await request('/api/web/pair', base, pairBody);
    assert.equal(response.status, 200);
    const { token } = await response.json(); assert.match(token, /^[\w-]{43}$/);
    response = await request('/api/scripts', site, { method:'OPTIONS', headers:{ 'Access-Control-Request-Headers':'Authorization, Content-Type', 'Access-Control-Request-Private-Network':'true' } });
    assert.equal(response.status, 204); assert.equal(response.headers.get('access-control-allow-private-network'), 'true');
    assert.equal((await request('/api/scripts', site)).status, 401);
    assert.equal((await request('/api/scripts', 'https://attacker.example', { headers:{ Authorization:`Bearer ${token}` } })).status, 403);
    response = await request('/api/scripts', site, { headers:{ Authorization:`Bearer ${token}` } });
    assert.equal(response.status, 200); assert.equal(calls, 1);
    assert.equal(response.headers.get('access-control-allow-origin'), site);
    assert.equal((await request('/api/scripts', site, { method:'OPTIONS', headers:{ 'Access-Control-Request-Headers':'X-Forbidden' } })).status, 403);
    clock += 3000;
    assert.equal((await request('/api/scripts', site, { headers:{ Authorization:`Bearer ${token}` } })).status, 403);
    assert.equal(calls, 1, 'Expired sessions cannot reach device or file APIs');
    assert.equal((await request('/api/devices', base)).status, 200, 'Local UI remains available without web pairing');
    console.log('Web bridge tests OK (explicit pairing, origin/token isolation, expiry, CORS, CSRF, confirmation escaping and local compatibility)');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
