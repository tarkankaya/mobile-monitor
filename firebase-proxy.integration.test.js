const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { expandProxyEvents } = require('./server');
const { payload } = require('./test-fixtures/firebase-payload');

async function main() {
  const bytes = Buffer.from(payload.base64, 'base64');
  let received;
  const origin = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received = Buffer.concat(chunks);
    res.writeHead(204); res.end();
  });
  await new Promise(resolve => origin.listen(0, '127.0.0.1', resolve));
  const reserve = net.createServer();
  await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const proxyPort = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const proxy = spawn(process.platform === 'win32' ? 'py' : 'python3', [
    '-c', 'from mitmproxy.tools.main import mitmdump; mitmdump()', '--listen-host', '127.0.0.1', '--listen-port', String(proxyPort),
    '-s', path.join(__dirname, 'proxy_capture.py')
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '', output = '';
  proxy.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  let resolveCapture, rejectCapture;
  const capture = new Promise((resolve, reject) => { resolveCapture = resolve; rejectCapture = reject; });
  capture.catch(() => {});
  proxy.on('error', rejectCapture);
  proxy.on('exit', code => { if (code) rejectCapture(new Error(`Proxy exited: ${code}\n${stderr}`)); });
  proxy.stdout.on('data', chunk => {
    output += chunk;
    let newline;
    while ((newline = output.indexOf('\n')) >= 0) {
      const line = output.slice(0, newline); output = output.slice(newline + 1);
      const index = line.indexOf('MONITOR_EVENT:');
      if (index >= 0) {
        try { resolveCapture(JSON.parse(line.slice(index + 'MONITOR_EVENT:'.length))); }
        catch (error) { rejectCapture(error); }
      }
    }
  });
  const timer = setTimeout(() => rejectCapture(new Error(`Proxy capture timed out\n${stderr}`)), 15000);
  try {
    let ready = false;
    for (let attempt = 0; attempt < 80 && !ready; attempt++) {
      ready = await new Promise(resolve => {
        const socket = net.connect(proxyPort, '127.0.0.1');
        socket.on('connect', () => { socket.destroy(); resolve(true); });
        socket.on('error', () => resolve(false));
      });
      if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert(ready, `mitmproxy did not become ready\n${stderr}`);
    // Host affects the displayed endpoint; absolute target routes only to localhost.
    await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: proxyPort, method: 'POST',
        path: `http://127.0.0.1:${origin.address().port}/a`, headers: { host: 'app-analytics-services-att.com',
          'content-type': 'application/x-www-form-urlencoded', 'content-encoding': 'gzip', 'content-length': bytes.length,
          'user-agent': 'SyntheticTest/1702 CFNetwork' } }, res => {
        res.resume(); res.on('end', () => res.statusCode === 204 ? resolve() : reject(new Error(`HTTP ${res.statusCode}`)));
      });
      req.setTimeout(10000, () => req.destroy(new Error('Request timed out')));
      req.on('error', reject); req.end(bytes);
    });
    const captured = await capture;
    assert(received.equals(bytes), 'Proxy must not change the uploaded entity');
    assert.equal(captured.params.requestBody.base64, payload.base64, 'Python must retain every original gzip byte');
    const records = expandProxyEvents(captured);
    assert.equal(records.length, 4);
    assert.equal(records[2].title, 'screen_view');
    assert.equal(records[3].title, 'add_to_cart');
    assert.equal(records[3].params.items[0].price, 719.9);
    console.log('Firebase proxy integration OK (real mitmproxy, local 204, misleading form header, gzip bytes, decoded events)');
  } finally {
    clearTimeout(timer);
    if (!proxy.killed) proxy.kill();
    await new Promise(resolve => origin.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
