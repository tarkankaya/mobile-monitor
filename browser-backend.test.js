const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

async function main() {
  let server, foreground = 'com.shop.android';
  const commands = [], children = [];
  // Exercise the real HTTP routes while replacing only unavailable device tools.
  const childProcess = {
    execFile(command, args, options, callback) {
      commands.push({ command, args });
      const stdout = args.includes('dumpsys') && foreground
        ? `topResumedActivity=ActivityRecord{abc u0 ${foreground}/.Product t1}` : '';
      setImmediate(() => callback(null, stdout, ''));
    },
    spawn(command, args) {
      const child = new EventEmitter();
      Object.assign(child, { command, args, stdout: new PassThrough(), stderr: new PassThrough(), killed: false,
        kill() { this.killed = true; this.stdout.end(); this.stderr.end(); } });
      children.push(child);
      return child;
    }
  };
  const sandbox = {
    require(name) {
      if (name === 'child_process') return childProcess;
      if (name === 'http') return { ...http, createServer(handler) { server = http.createServer(handler); return server; } };
      return require(name);
    },
    module: { exports: {} }, __dirname, process, URL, Buffer, console, setTimeout, clearTimeout, setInterval, clearInterval
  };
  vm.runInNewContext(fs.readFileSync('server.js', 'utf8'), sandbox, { filename: 'server.js' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const controllers = [];
  async function connect(query) {
    const controller = new AbortController(); controllers.push(controller);
    const response = await fetch(`${base}/api/stream?${query}`, { signal: controller.signal });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    let data = '';
    while (!data.includes('data: ')) data += new TextDecoder().decode((await reader.read()).value);
    const event = JSON.parse(data.match(/data: (.+)\n/)[1]);
    return { event, controller };
  }
  try {
    const health = await fetch(`${base}/api/health`).then(r => r.json());
    assert.equal(health.service, 'mobile-device-event-monitor');
    let connection = await connect('platform=android&serial=emulator-5554');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(connection.event.packageName, foreground);
    assert(commands.some(c => c.args.includes('debug.firebase.analytics.app') && c.args.at(-1) === foreground));
    assert(!commands.some(c => c.args.includes('monkey')), 'Attaching must preserve the app screen');
    assert(children.some(c => c.args.includes('logcat')));
    assert(children.some(c => c.args.includes('getevent')));
    connection.controller.abort();

    foreground = '';
    connection = await connect('platform=android&serial=emulator-5554');
    assert.equal(connection.event.packageName, '');
    assert(commands.some(c => c.args.includes('window')), 'Activity detection falls back to window focus');
    connection.controller.abort();

    connection = await connect('platform=ios&serial=iphone');
    assert.equal(connection.event.platform, 'ios');
    assert(children.some(c => c.command === 'idevicesyslog'));
    assert(!commands.some(c => c.args.includes('devicectl')), 'Without an app selection, iOS must attach without a launch');
    connection.controller.abort();

    const invalid = await fetch(`${base}/api/stream?platform=android&serial=emulator-5554&package=bad%2Fid`);
    assert.equal(invalid.status, 400);
  } finally {
    controllers.forEach(controller => controller.abort());
    await new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
  }
  assert(children.every(child => child.killed), 'Disconnect closes device subprocesses');
  console.log('Browser backend tests OK (health, automatic app detection, fallback, Android/iOS attach, cleanup)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
