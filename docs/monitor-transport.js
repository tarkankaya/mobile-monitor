(() => {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const nativeFetch = window.fetch.bind(window);
  const NativeEventSource = window.EventSource;
  const storageKey = 'mobile-monitor-web-bridge:v1';
  let bridge = null, panel, lastStatus;
  function readBridge(value) {
    const candidate = typeof value === 'string' ? JSON.parse(value) : value;
    const origin = new URL(candidate.origin);
    if (origin.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) || !origin.port || origin.origin !== candidate.origin
      || !/^[\w-]{43}$/.test(candidate.token) || !Number.isFinite(candidate.expires) || candidate.expires <= Date.now()) throw new Error('Bağlantı bilgisi geçersiz veya süresi dolmuş.');
    return candidate;
  }
  if (!local) {
    try {
      const fragment = new URLSearchParams(location.hash.slice(1));
      if (fragment.has('monitorBridge')) {
        // Tokens are transferred in the fragment and never sent to the host.
        const value = fragment.get('monitorBridge');
        fragment.delete('monitorBridge');
        history.replaceState(null, '', location.pathname + location.search + (fragment.size ? '#' + fragment : ''));
        bridge = readBridge(value);
        sessionStorage.setItem(storageKey, JSON.stringify(bridge));
      } else {
        const saved = sessionStorage.getItem(storageKey);
        if (saved) bridge = readBridge(saved);
      }
    } catch (_) { bridge = null; try { sessionStorage.removeItem(storageKey); } catch {} }
  }
  function status(text, failed = false) {
    lastStatus = { text, failed };
    if (!panel) return;
    panel.querySelector('[data-bridge-status]').textContent = text;
    panel.querySelector('[data-bridge-status]').classList.toggle('bad', failed);
  }
  async function loopbackPermission() {
    try { return (await navigator.permissions.query({ name:'loopback-network' })).state; }
    catch (_) { return 'unknown'; }
  }
  async function apiFetch(input, init = {}) {
    if (local) return nativeFetch(input, init);
    if (!bridge || bridge.expires <= Date.now()) throw new Error('Önce “Bilgisayarı bağla” ile yerel bağlantı servisini bağla.');
    const permission = await loopbackPermission();
    // A prompt is not a denial: the actual request lets the browser ask for
    // permission. Blocking it here strands an already-paired tab in a loop.
    if (permission === 'denied') {
      const message = 'Tarayıcının site ayarlarında yerel ağ/loopback erişimine izin ver, ardından bilgisayarı yeniden bağla.';
      status(message, true);
      throw new Error(message);
    }
    const route = new URL(input, location.origin);
    if (route.origin !== location.origin || !route.pathname.startsWith('/api/')) throw new Error('Geçersiz monitör isteği.');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${bridge.token}`);
    let response;
    try {
      response = await nativeFetch(bridge.origin + route.pathname + route.search, { ...init, headers, credentials:'omit', mode:'cors', redirect:'error', targetAddressSpace:'loopback' });
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      status('Servise ulaşılamıyor. VBS’yi aç; tarayıcı sorarsa yerel ağ erişimine izin ver.', true);
      throw new Error('Bilgisayardaki servise ulaşılamıyor. VBS’yi aç ve tarayıcının yerel ağ iznini kontrol et.');
    }
    if (response.status === 401 || response.status === 403) status('Bağlantı sona erdi. “Bilgisayarı bağla” ile yeniden bağlan.', true);
    else if (response.ok) status('Bu sekme bilgisayarına bağlı.');
    return response;
  }

  class BridgeEventSource extends EventTarget {
    constructor(url) {
      super();
      if (local) return new NativeEventSource(url);
      this.url = url; this.readyState = 0; this.retry = 2000; this.closed = false;
      this.controller = new AbortController();
      this.read();
    }
    emit(type, data) {
      const event = type === 'message' ? new MessageEvent(type, { data }) : new Event(type);
      this.dispatchEvent(event);
      this[`on${type}`]?.(event);
    }
    async read() {
      try {
        const response = await apiFetch(this.url, { headers:{ Accept:'text/event-stream' }, signal:this.controller.signal });
        if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
          if ([401, 403].includes(response.status)) this.closed = true;
          throw new Error('Olay akışı açılamadı.');
        }
        if (this.closed) return;
        this.readyState = 1; this.emit('open');
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let buffer = '', data = [];
        while (!this.closed) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream:true });
          let index;
          while ((index = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, index).replace(/\r$/, ''); buffer = buffer.slice(index + 1);
            if (!line) { if (data.length) this.emit('message', data.join('\n')); data = []; }
            else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
            else if (/^retry: ?\d+$/.test(line)) this.retry = Math.min(30000, Math.max(500, Number(line.slice(6).trim())));
          }
        }
      } catch (_) { /* Error status is surfaced by the stream UI. */ }
      if (this.controller.signal.aborted) return;
      this.readyState = this.closed ? 2 : 0;
      this.emit('error');
      if (!this.closed) this.timer = setTimeout(() => this.read(), this.retry);
    }
    close() { this.closed = true; this.readyState = 2; clearTimeout(this.timer); this.controller.abort(); }
  }
  BridgeEventSource.CONNECTING = 0; BridgeEventSource.OPEN = 1; BridgeEventSource.CLOSED = 2;
  window.monitorTransport = { fetch:apiFetch, EventSource:BridgeEventSource, hosted:!local };

  async function findService(preferred) {
    if (await loopbackPermission() === 'denied') throw new Error('Tarayıcının site ayarlarında bu site için yerel ağ/loopback erişimine izin verip tekrar dene.');
    const origins = new Set();
    if (preferred) {
      let origin;
      try { const url = new URL(preferred); if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.port) origin = url.origin; } catch {}
      if (!origin) throw new Error('Yerel adres http://localhost:PORT biçiminde olmalı.');
      origins.add(origin);
    }
    if (bridge) origins.add(bridge.origin);
    for (let port = 5174; port <= 5184; port++) origins.add(`http://localhost:${port}`);
    async function probe(origin) {
      try {
        const response = await nativeFetch(`${origin}/api/web/status`, { signal:AbortSignal.timeout(15000), credentials:'omit', targetAddressSpace:'loopback' });
        if (!response.ok) return null;
        const result = await response.json();
        if (result.service !== 'mobile-device-event-monitor' || !result.webBridge) return null;
        return { origin, ...result };
      } catch { return null; }
    }
    const candidates = (await Promise.all([...origins].map(probe))).filter(Boolean);
    const current = candidates.find(item => item.current);
    if (current) return current.origin;
    for (const item of candidates) {
      try {
        const url = new URL(item.latestUrl);
        if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) continue;
        const latest = await probe(url.origin);
        if (latest?.current) return latest.origin;
      } catch {}
    }
    throw new Error('Güncel servis bulunamadı. Bilgisayarda Open Android Monitor.vbs dosyasını aç. Tarayıcı sorarsa yerel ağ erişimine izin ver.');
  }

  function renderPanel() {
    if (local) return;
    const style = document.createElement('style');
    style.textContent = '.bridge-panel{padding:18px 20px;border:1px solid #d0d7e2;border-radius:14px;background:#fff;grid-column:1/-1}.bridge-panel p{margin:8px 0;color:#667085;line-height:1.6}.bridge-panel .bridge-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.bridge-panel details{margin-top:10px;color:#667085;font-size:13px}.bridge-panel input{max-width:260px;margin-top:8px}.bridge-panel [data-bridge-status].bad{color:#b42318}';
    document.head.append(style);
    panel = document.createElement('section'); panel.className = 'bridge-panel';
    panel.innerHTML = '<strong>Bilgisayar bağlantısı</strong><p>Telefonunu kullandığın bilgisayarda Open Android Monitor.vbs dosyasını aç, ardından bu siteyi bağla.</p><div class="bridge-actions"><button class="button primary" type="button" data-bridge-connect>Bilgisayarı bağla</button><span class="status" role="status" data-bridge-status></span></div><details><summary>Yerel servis adresini elle gir</summary><label>VBS’nin açtığı adres<input data-bridge-address type="url" placeholder="http://localhost:5182" autocomplete="off"></label></details>';
    document.querySelector('#startView .setup').prepend(panel);
    status(lastStatus?.text || (bridge ? 'Eşleştirme kayıtlı. Bağlantı kontrol ediliyor…' : 'Henüz bağlı değil.'), lastStatus?.failed || false);
    const connect = panel.querySelector('[data-bridge-connect]');
    connect.addEventListener('click', async () => {
      connect.disabled = true; status('Bilgisayardaki servis aranıyor…');
      try {
        const preferred = panel.querySelector('[data-bridge-address]').value.trim();
        if (bridge && bridge.expires > Date.now() && (!preferred || preferred.replace(/\/$/, '') === bridge.origin)) {
          // Retry from the user's click so browsers that require a gesture can
          // show their prompt without discarding a valid pairing.
          let response;
          try { response = await apiFetch('/api/devices'); }
          catch (error) {
            if (await loopbackPermission() === 'denied') throw error;
            // A restarted service may have moved to a new port. Rediscover it
            // below rather than trapping the tab on a stale saved address.
          }
          if (response?.ok) {
            window.dispatchEvent(new Event('monitor-bridge-ready'));
            return;
          }
          if (response && ![401, 403].includes(response.status)) throw new Error('Cihaz listesi alınamadı. Tekrar dene.');
        }
        const origin = await findService(preferred);
        const site = new URL(location.href); site.hash = '';
        location.assign(`${origin}/web-connect?site=${encodeURIComponent(site.href)}`);
      } catch (error) { status(error.message, true); }
      finally { connect.disabled = false; }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderPanel, { once:true });
  else renderPanel();
})();
