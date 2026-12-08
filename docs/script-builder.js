(() => {
  const bootstrapRequested = document.currentScript?.getAttribute('data-monitor-runtime') === 'true';
  const apiFetch = (...args) => (window.monitorTransport?.fetch || fetch)(...args);
  const button = document.querySelector('#scriptButton');
  const dialog = document.createElement('dialog');
  dialog.className = 'script-dialog';
  dialog.setAttribute('aria-labelledby', 'scriptTitle');
  dialog.innerHTML = `
    <header class="script-header">
      <div class="script-titlebar"><div class="script-heading"><div class="script-eyebrow">ANDROID AUTOMATION</div><div class="script-title-line"><h2 id="scriptTitle">Script oluştur</h2><span data-count>0 adım</span><span class="script-save-state" data-save-state>Yeni script</span></div><p>Dıştaki gri alana tıkla veya Esc ile küçült; script çalışmaya devam eder.</p></div><div class="script-window-actions"><button class="button" data-minimize type="button" aria-label="Script penceresini küçült" title="Scripti kapatmadan verileri göster (Esc)">Küçült</button><button class="button" data-close type="button" aria-label="Script penceresini kapat ve oturumu sonlandır" title="Scripti durdur ve pencereyi kapat">Kapat</button></div></div>
      <div class="script-library-bar">
        <label>Script adı<input data-script-name type="text" maxlength="80" value="Yeni script" placeholder="Örn. Ürünü sepete ekle" autocomplete="off"></label>
        <label>Kayıtlı scriptler<select data-saved-scripts aria-label="Kayıtlı script seç"><option value="">Henüz kayıt yok</option></select></label>
        <button class="button" data-load-script type="button" title="Seçilen scripti dosyasından yeniden aç">Aç</button>
        <details class="script-file-menu"><summary class="button">Dosya ▾</summary><div class="script-file-actions"><button class="button" data-new-script type="button">Yeni script</button><button class="button" data-save-copy type="button">Kopyasını kaydet</button><button class="button" data-export-script type="button">TXT indir</button><button class="button" data-import-script type="button">TXT yükle</button><p>TXT dosyasını Not Defteri’nde düzenleyip tekrar yükleyebilirsin. Script adı değişince Kaydet, aynı kaydı yeniden adlandırır.</p></div></details>
        <input data-import-file type="file" accept=".txt,.json,text/plain,application/json" hidden>
      </div>
      <div class="script-toolbar" role="toolbar" aria-label="Script işlemleri">
        <div class="script-run-actions"><button class="button primary" data-run type="button" disabled>▶ Çalıştır</button><button class="button danger" data-stop type="button" disabled>Durdur</button></div>
        <div class="script-edit-actions"><button class="button" data-add-wait type="button">+ Bekleme ekle</button><button class="button" data-refresh type="button">Ekranı yenile</button><button class="button" data-save type="button" title="Scripti kaydet (Ctrl+S / ⌘S)">Kaydet</button><button class="button" data-undo type="button" title="Son düzenlemeyi geri al">Geri al</button><button class="button" data-clear type="button">Temizle</button></div>
        <div class="script-view-options"><label class="script-preview-toggle"><input type="checkbox" data-auto-refresh checked> Otomatik yenile</label><label class="script-preview-toggle"><input type="checkbox" data-preview> Ekran görüntüsü</label></div>
      </div>
      <div class="script-switch-prompt" data-switch-prompt hidden><p>Bu scriptte kaydedilmemiş değişiklikler var.</p><div><button class="button primary" data-switch-save type="button">Kaydet ve devam et</button><button class="button" data-switch-discard type="button">Kaydetmeden devam et</button><button class="button" data-switch-cancel type="button">Vazgeç</button></div></div>
      <div class="script-status" role="status" aria-live="polite">Android bağlantısı hazırlanıyor…</div>
    </header>
    <div class="script-layout">
      <section class="script-device-panel" aria-label="Android ekranından hedef seç">
        <div class="script-screen-status" role="status" aria-live="polite"><span aria-hidden="true"></span><span data-screen-status>Ekran hazırlanıyor…</span></div>
        <div class="script-phone" tabindex="0" role="button" aria-label="Hedef seçme alanı. Fareyle bir alanın üzerine gel ve adım eklemek için tıkla."><img alt="Bağlı Android cihazın ekranı" hidden><div data-wires></div><div class="script-phone-hint">Android ekranı hazırlanıyor…</div><div class="script-rect" hidden></div></div>
        <div class="script-target-info">Boş telefon alanında gezin; aynı alan emülatörde vurgulanır.</div>
        <select class="script-mode" aria-label="Ekrana tıklayınca eklenecek adım"><option value="tap">Seçilen yere tıkla</option><option value="waitFor">Seçilen öğe görünene kadar bekle</option></select>
      </section>
      <section class="script-editor" aria-label="Script adımları">
        <div class="script-section-head"><h3>Adımlar</h3><span>Hedef seç → düzenle → çalıştır</span></div>
        <p class="script-help">Örnek: hedefe tıkla → yeni sayfadaki öğeyi bekle → 5 sn bekle → diğer hedefe tıkla. Sonraki sayfayı telefonda aç; hedef alanları otomatik güncellenir.</p>
        <ol class="script-steps"></ol>
        <div class="script-repeat"><label><input data-repeat type="checkbox"> Sürekli tekrarla</label><label>Turlar arası <input data-repeat-delay type="number" min="0" max="300" step="0.5" value="1" aria-label="Turlar arası bekleme saniyesi"> sn</label><p>Son adımdan sonra başa döner; Durdur’a basana kadar çalışır.</p></div>
      </section>
    </div>`;
  document.body.append(dialog);
  const $ = selector => dialog.querySelector(selector);
  const phone = $('.script-phone'), rectangle = $('.script-rect'), info = $('.script-target-info');
  const status = $('.script-status'), list = $('.script-steps');
  let sessionId = '', snapshot = null, steps = [], busy = false, running = false, opening = false;
  let generation = 0, pollTimer, hoverTimer, hovered = null, hoverPending = false, lastHoverKey = '', repick = -1, runState = null;
  let history = [], savedFingerprint = '', lastDraft = '', hasSaved = false, backdropPointerDown = false, expandedScrollTop = 0;
  let library = [], activeScriptId = '', activeRevision = '', activePackage = '', libraryBusy = false, libraryOnline = true, pendingSwitch = null;
  let autoTimer = null, autoInFlight = null, autoController = null, autoLoadingTimer = null, autoFailures = 0, autoUnavailable = false;
  let pointerPressed = false, queuedSnapshot = null, lastPointer = null;
  let hoverRetryAt = 0, nativeOverlayStatus = 'connected', nativeOverlayMessage = '';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
  const message = (text, error = false) => { status.textContent = text; status.classList.toggle('error', error); };
  const draft = () => ({ name:$('[data-script-name]').value, steps, repeat:$('[data-repeat]').checked, repeatDelay:Number($('[data-repeat-delay]').value) });
  const fingerprint = () => JSON.stringify(draft());
  function remember(previous = fingerprint()) { history.push(previous); if (history.length > 20) history.shift(); }
  function savedState() {
    const dirty = savedFingerprint !== fingerprint();
    const label = $('[data-save-state]');
    const text = dirty ? 'Kaydedilmedi' : hasSaved ? 'Kaydedildi' : 'Yeni script';
    if (label.textContent !== text) label.textContent = text;
    label.classList.toggle('is-dirty', dirty);
    label.title = dirty ? 'Son değişiklikleri Kaydet ile sakla (Ctrl+S / ⌘S).' : 'Script bilgisayarda düzenlenebilir bir TXT dosyasında saklanır.';
  }

  async function api(action, data = {}, id = sessionId, signal) {
    const response = await apiFetch(`/api/android-script/${action}`, {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ sessionId:id, ...data }), signal
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || 'Script işlemi başarısız.'), { status:response.status, code:result.code, retryAfterMs:result.retryAfterMs });
    return result;
  }

  async function libraryApi(route = '', body) {
    const response = await apiFetch(`/api/scripts${route}`, body === undefined ? undefined : {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Script dosyası işlemi başarısız.');
    return result;
  }

  function renderLibrary() {
    $('[data-saved-scripts]').innerHTML = '<option value="">' + (library.length ? 'Script seç…' : 'Henüz kayıt yok') + '</option>'
      + library.map(item => `<option value="${esc(item.id)}">${esc(item.name)} · ${item.stepCount} adım</option>`).join('');
    $('[data-saved-scripts]').value = activeScriptId;
  }

  function applyDocument(document, saved = false) {
    steps = JSON.parse(JSON.stringify(document.steps || []));
    $('[data-script-name]').value = document.name || 'Yeni script';
    $('[data-repeat]').checked = document.repeat === true;
    $('[data-repeat-delay]').value = document.repeatDelay ?? 1;
    activeScriptId = document.id || '';
    activeRevision = document.revision || '';
    hasSaved = saved; history = []; repick = -1; runState = null;
    savedFingerprint = saved || !steps.length && document.name === 'Yeni script' ? fingerprint() : '';
    renderLibrary(); renderSteps();
  }

  async function initializeLibrary(token, packageName) {
    const result = await libraryApi(`?package=${encodeURIComponent(packageName)}`);
    if (token !== generation) return;
    library = result.scripts;
    let migrated = ''; const warnings = [...(result.warnings || [])];
    try {
      const old = JSON.parse(localStorage.getItem(`mobile-monitor-script:v1:${packageName}`) || 'null');
      if (old?.version === 1 && Array.isArray(old.steps) && !library.some(item => item.migrationKey === 'local-v1')) {
        const document = await libraryApi('', { ...old, name:'Önceki script', packageName, migrationKey:'local-v1' });
        if (token !== generation) return;
        library.unshift({ ...document, stepCount:document.steps.length }); migrated = document.id;
      }
    } catch (error) { warnings.push(`Önceki kayıt korunuyor; aktarılamadı: ${error.message}`); }
    let lastId = '';
    try { lastId = localStorage.getItem(`mobile-monitor-script:last:${packageName}`) || ''; } catch (_) {}
    const initialId = library.find(item => item.id === lastId)?.id || migrated || library[0]?.id;
    if (initialId) {
      const document = await libraryApi(`/${encodeURIComponent(initialId)}`);
      if (token !== generation) return;
      applyDocument(document, true);
    } else renderLibrary();
    return warnings.join(' · ');
  }

  async function saveScript(copy = false) {
    if (!sessionId || busy || libraryBusy || !libraryOnline) return false;
    libraryBusy = true; controls();
    const token = generation;
    try {
      const data = { ...draft(), packageName:activePackage };
      if (copy) {
        const base = data.name.trim().slice(0, 60) || 'Script';
        let index = 1;
        do { data.name = `${base} (kopya${index === 1 ? '' : ' ' + index})`; index++; }
        while (library.some(item => item.name.toLocaleLowerCase('tr') === data.name.toLocaleLowerCase('tr')));
      } else if (activeScriptId) { data.id = activeScriptId; data.expectedRevision = activeRevision; }
      const document = await libraryApi('', data);
      if (token !== generation) return false;
      activeScriptId = document.id; activeRevision = document.revision; hasSaved = true;
      steps = document.steps; $('[data-script-name]').value = document.name;
      savedFingerprint = fingerprint();
      if (copy) history = [];
      library = [{ ...document, stepCount:steps.length }, ...library.filter(item => item.id !== document.id)];
      renderLibrary(); renderSteps();
      try { localStorage.setItem(`mobile-monitor-script:last:${activePackage}`, activeScriptId); } catch (_) {}
      message(`“${document.name}” kaydedildi. TXT indir ile düzenlenebilir dosyasını alabilirsin.`);
      return true;
    } catch (error) { if (token === generation) message(error.message, true); return false; }
    finally { if (token === generation) { libraryBusy = false; controls(); } }
  }

  function requestSwitch(action) {
    if (busy || running || libraryBusy || !sessionId) return;
    $('.script-file-menu').open = false;
    if (savedFingerprint !== fingerprint()) {
      pendingSwitch = action; $('[data-switch-prompt]').hidden = false; controls();
    } else action();
  }
  function cancelSwitch() { pendingSwitch = null; $('[data-switch-prompt]').hidden = true; controls(); }
  async function loadSelected(id) {
    if (!id) return;
    libraryBusy = true; controls(); const token = generation;
    try {
      const document = await libraryApi(`/${encodeURIComponent(id)}`);
      if (token !== generation) return;
      if (document.packageName !== activePackage) throw new Error('Script başka bir uygulamaya ait.');
      applyDocument(document, true);
      try { localStorage.setItem(`mobile-monitor-script:last:${activePackage}`, id); } catch (_) {}
      message(`“${document.name}” açıldı. Hedefleri kontrol edip Çalıştır’a basabilirsin.`);
    } catch (error) { if (token === generation) message(error.message, true); }
    finally { if (token === generation) { libraryBusy = false; controls(); } }
  }

  function controls() {
    const locked = busy || running || libraryBusy || Boolean(pendingSwitch) || !sessionId;
    $('[data-run]').disabled = locked || !steps.length;
    $('[data-stop]').disabled = !running;
    for (const selector of ['[data-refresh]', '[data-add-wait]', '.script-mode']) $(selector).disabled = locked;
    $('[data-clear]').disabled = locked || !steps.length;
    $('[data-undo]').disabled = locked || !history.length;
    $('[data-save]').disabled = busy || libraryBusy || !sessionId || !libraryOnline;
    for (const selector of ['[data-script-name]', '[data-saved-scripts]', '[data-new-script]', '[data-save-copy]', '[data-import-script]']) $(selector).disabled = locked;
    if (!libraryOnline) { $('[data-save-copy]').disabled = true; $('[data-import-script]').disabled = true; }
    $('[data-load-script]').disabled = locked || !$('[data-saved-scripts]').value;
    $('[data-export-script]').disabled = busy || libraryBusy || !sessionId;
    $('[data-switch-save]').disabled = busy || libraryBusy || !libraryOnline;
    $('[data-switch-discard]').disabled = busy || libraryBusy;
    $('[data-repeat]').disabled = locked;
    $('[data-auto-refresh]').disabled = !sessionId || opening;
    $('[data-repeat-delay]').disabled = locked || !$('[data-repeat]').checked;
    list.querySelectorAll('button, input, select').forEach(node => { node.disabled = locked; });
    list.querySelector('[data-index="0"] [data-up]')?.toggleAttribute('disabled', true);
    list.querySelector(`[data-index="${steps.length - 1}"] [data-down]`)?.toggleAttribute('disabled', true);
    phone.setAttribute('aria-disabled', String(locked));
    savedState();
    lastDraft = fingerprint();
    if (canAutoRefresh()) scheduleAutoRefresh();
    else { pauseAutoRefresh(); updateScreenStatus(); }
  }

  function renderSteps() {
    $('[data-count]').textContent = `${steps.length} adım`;
    list.innerHTML = steps.length ? steps.map((step, i) => {
      const target = step.target;
      const label = target ? target.selector.text || target.selector.description || target.selector.resourceId || `Koordinat: %${Math.round(target.x*100)}, %${Math.round(target.y*100)}` : 'Telefon alanından hedef seç';
      const current = runState?.current === i;
      const done = runState && i < runState.completed;
      return `<li class="script-step ${done ? 'done' : ''} ${current && running || repick === i ? 'active' : ''} ${current && runState?.status === 'error' ? 'failed' : ''}" data-index="${i}">
        <span class="script-number">${done ? '✓' : i+1}</span><div class="script-step-main">
          <div class="script-step-head"><select data-type aria-label="${i+1}. adım türü"><option value="tap" ${step.type === 'tap' ? 'selected' : ''}>Tıkla</option><option value="wait" ${step.type === 'wait' ? 'selected' : ''}>Süre bekle</option><option value="waitFor" ${step.type === 'waitFor' ? 'selected' : ''}>Öğe görünmesini bekle</option></select><div class="script-step-actions"><button class="script-icon" data-up aria-label="Adımı yukarı taşı">↑</button><button class="script-icon" data-down aria-label="Adımı aşağı taşı">↓</button><button class="script-icon" data-remove aria-label="Adımı sil">×</button></div></div>
          ${step.type !== 'wait' ? `<div class="script-step-target">${esc(label)}<small>${target?.selector.resourceId ? esc(target.selector.resourceId) : target ? 'Koordinat hedefi · ekran düzeni aynı kalmalı' : 'Hedef henüz seçilmedi'}</small></div>` : ''}
          <div class="script-step-setting"><label>${step.type === 'waitFor' ? 'En fazla' : step.type === 'tap' ? 'Tıklamadan önce' : 'Bekle'} <input data-seconds aria-label="${i+1}. adım bekleme saniyesi" type="number" min="${step.type === 'waitFor' ? 1 : 0}" max="300" step="0.5" value="${esc(step.type === 'waitFor' ? step.timeout ?? 30 : step.seconds ?? 0)}"> sn</label>${step.type !== 'wait' ? `<button class="script-icon" data-repick>${repick === i ? 'Telefondan seç…' : 'Hedefi değiştir'}</button>` : ''}</div>
        </div></li>`;
    }).join('') : '<li class="script-empty"><strong>İlk hedefini seç</strong><span>Soldaki telefon alanında gezin.<br>Emülatörde vurgulanan yere tıklayarak ilk adımı ekle.</span></li>';
    controls();
  }

  function drawSnapshot(data, automatic = false) {
    const sameStructure = snapshot && data.structureRevision && snapshot.structureRevision === data.structureRevision;
    const sameImage = snapshot && data.imageRevision && snapshot.imageRevision === data.imageRevision;
    snapshot = data;
    if (automatic && sameStructure) {
      if (!sameImage) phone.querySelector('img').src = data.image;
      return;
    }
    setHovered(null); lastHoverKey = '';
    // Both dimensions are explicit so landscape screens remain correctly mapped.
    const maxHeight = Math.min(window.innerHeight * (window.innerWidth <= 760 ? .38 : .52), 580);
    phone.style.width = `${Math.min(280, maxHeight * data.width/data.height)}px`;
    phone.style.aspectRatio = `${data.width}/${data.height}`;
    phone.querySelector('img').src = data.image;
    $('.script-phone-hint').hidden = true;
    $('[data-wires]').innerHTML = data.nodes.filter(n => n.enabled && n.clickable).slice(0, 300).map(n => {
      const b = n.bounds;
      return `<div class="script-wire" style="left:${b.left/data.width*100}%;top:${b.top/data.height*100}%;width:${(b.right-b.left)/data.width*100}%;height:${(b.bottom-b.top)/data.height*100}%"></div>`;
    }).join('');
    applyPreview();
    if (automatic && lastPointer) setHovered(pointerTarget(lastPointer));
  }

  function screenStatus(text, updating = false, error = false) {
    if ($('[data-screen-status]').textContent !== text) $('[data-screen-status]').textContent = text;
    $('.script-screen-status').classList.toggle('is-updating', updating);
    $('.script-screen-status').classList.toggle('error', error);
  }
  function updateScreenStatus() {
    if (!sessionId) return screenStatus('Ekran bağlantısı bekleniyor…');
    if (nativeOverlayStatus !== 'connected') return screenStatus(nativeOverlayMessage, nativeOverlayStatus === 'reconnecting', nativeOverlayStatus !== 'reconnecting');
    if (autoUnavailable) return;
    if (snapshot?.hierarchyWarning && !busy && !running) return screenStatus('Öğe alanları okunamadı; koordinatla seçebilir veya elle yenileyebilirsin.', false, true);
    screenStatus(!$('[data-auto-refresh]').checked ? 'Elle yenileme açık' : running ? 'Script çalışırken otomatik yenileme duraklatıldı'
      : busy ? 'Ekran hazırlanıyor…' : 'Ekran otomatik izleniyor');
  }
  function consumeOverlayState(data) {
    if (!data.overlayStatus) return;
    const changed = nativeOverlayStatus !== data.overlayStatus || nativeOverlayMessage !== (data.overlayMessage || '');
    nativeOverlayStatus = data.overlayStatus; nativeOverlayMessage = data.overlayMessage || '';
    if (nativeOverlayStatus === 'connected') hoverRetryAt = 0;
    if (changed) updateScreenStatus();
  }
  function overlayFailure(error) {
    if (!error.code?.startsWith('overlay_') && !/Emülatör vurgusu|ECONNREFUSED|Vurgu bağlantısı/.test(error.message)) return false;
    const delay = error.retryAfterMs || 5000;
    hoverRetryAt = Date.now() + delay;
    nativeOverlayStatus = error.code === 'overlay_in_use' ? 'in_use' : 'unavailable';
    nativeOverlayMessage = error.code ? error.message : 'Vurgu bağlantısı koptu. Güncel monitörde scripti yeniden aç.';
    updateScreenStatus(); return true;
  }
  function canAutoRefresh() {
    return sessionId && dialog.open && !dialog.classList.contains('script-minimized') && !document.hidden
      && !busy && !running && !opening && !libraryBusy && !pendingSwitch && !autoUnavailable && $('[data-auto-refresh]').checked;
  }
  function pauseAutoRefresh() {
    clearTimeout(autoTimer); autoTimer = null;
    clearTimeout(autoLoadingTimer); autoLoadingTimer = null;
    autoController?.abort(); autoController = null; autoInFlight = null; queuedSnapshot = null;
  }
  function scheduleAutoRefresh(delay = 1500) {
    if (!canAutoRefresh()) return;
    if (delay === 0 && autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    if (autoTimer || autoInFlight) return;
    autoTimer = setTimeout(() => { autoTimer = null; autoRefresh(); }, delay);
  }
  function applyQueuedSnapshot() {
    if (!pointerPressed && queuedSnapshot && canAutoRefresh()) {
      const data = queuedSnapshot; queuedSnapshot = null; drawSnapshot(data, true);
    }
  }
  async function autoRefresh() {
    if (!canAutoRefresh() || autoInFlight) return;
    const id = sessionId, token = generation, controller = new AbortController(); autoController = controller;
    const request = api('check', { structureRevision:snapshot?.structureRevision, imageRevision:snapshot?.imageRevision, preview:$('[data-preview]').checked }, id, controller.signal);
    autoInFlight = request;
    let minimumRetry = 0;
    autoLoadingTimer = setTimeout(() => { if (id === sessionId && canAutoRefresh()) screenStatus('Yeni ekran okunuyor…', true); }, 700);
    try {
      const data = await request;
      if (id !== sessionId || token !== generation || !canAutoRefresh()) return;
      consumeOverlayState(data);
      if (!data.unchanged && data.width && Array.isArray(data.nodes)) {
        if (pointerPressed) queuedSnapshot = data;
        else drawSnapshot(data, true);
      }
      autoFailures = 0; updateScreenStatus();
    } catch (error) {
      if (id !== sessionId || token !== generation || controller.signal.aborted) return;
      if (overlayFailure(error)) { autoFailures++; minimumRetry = error.retryAfterMs || 5000; }
      else if (error.status === 404 || error.status === 400) {
        autoUnavailable = true;
        screenStatus('Otomatik yenileme kullanılamıyor; güncel monitörde scripti yeniden aç.', false, true);
      } else if (error.status !== 409) {
        autoFailures++; screenStatus('Ekran okunamadı; otomatik olarak tekrar denenecek.', false, true);
      } else updateScreenStatus();
    } finally {
      if (autoInFlight === request) {
        autoInFlight = null; autoController = null;
        clearTimeout(autoLoadingTimer); autoLoadingTimer = null;
      }
      if (id === sessionId && token === generation) scheduleAutoRefresh(Math.max(minimumRetry, Math.min(10000, 1500 * (2 ** autoFailures))));
    }
  }

  function applyPreview() {
    phone.querySelector('img').hidden = !$('[data-preview]').checked;
    $('[data-wires]').hidden = $('[data-preview]').checked;
  }

  function setMinimized(minimized) {
    if (!dialog.open || dialog.classList.contains('script-minimized') === minimized) return;
    if (minimized) expandedScrollTop = dialog.scrollTop;
    backdropPointerDown = false;
    // Leave the modal top layer so the event stream can receive clicks and focus.
    // Closing only the dialog element keeps the Android session and polling alive.
    dialog.close();
    dialog.classList.toggle('script-minimized', minimized);
    const toggle = $('[data-minimize]');
    toggle.textContent = minimized ? 'Büyüt' : 'Küçült';
    toggle.setAttribute('aria-label', `Script penceresini ${minimized ? 'büyüt' : 'küçült'}`);
    toggle.title = minimized ? 'Script düzenleyicisine dön' : 'Scripti kapatmadan verileri göster';
    if (minimized) {
      pauseAutoRefresh();
      setHovered(null);
      sendHover();
      dialog.show();
      dialog.scrollTop = 0;
    } else {
      dialog.showModal();
      dialog.scrollTop = expandedScrollTop;
      scheduleAutoRefresh(0);
    }
    toggle.focus({ preventScroll:true });
  }

  function setHovered(target) {
    hovered = target;
    if (!target) { rectangle.hidden = true; return; }
    const b = target.bounds;
    Object.assign(rectangle.style, { left:`${b.left/snapshot.width*100}%`, top:`${b.top/snapshot.height*100}%`, width:`${(b.right-b.left)/snapshot.width*100}%`, height:`${(b.bottom-b.top)/snapshot.height*100}%` });
    rectangle.hidden = false;
    info.textContent = `${target.node?.text || target.node?.description || target.node?.resourceId || 'Koordinat hedefi'} · ${Math.round(target.x*snapshot.width)}, ${Math.round(target.y*snapshot.height)}`;
  }

  function pointerTarget(event) {
    if (!snapshot || busy || running || !sessionId) return null;
    const rect = phone.getBoundingClientRect();
    const x = Math.max(0, Math.min(.999999, (event.clientX - rect.left - phone.clientLeft) / phone.clientWidth));
    const y = Math.max(0, Math.min(.999999, (event.clientY - rect.top - phone.clientTop) / phone.clientHeight));
    const px = x*snapshot.width, py = y*snapshot.height;
    const candidates = snapshot.nodes.filter(n => n.enabled && n.bounds.left <= px && n.bounds.right > px && n.bounds.top <= py && n.bounds.bottom > py);
    const area = n => (n.bounds.right - n.bounds.left)*(n.bounds.bottom - n.bounds.top);
    // Prefer the smallest actionable box. Text leaves remain selectable otherwise.
    const actionable = candidates.filter(n => n.clickable);
    const node = (actionable.length ? actionable : candidates.filter(n => (n.text || n.description || n.resourceId) && area(n) < snapshot.width*snapshot.height*.85)).sort((a,b) => area(a)-area(b))[0];
    const bounds = node ? { left:Math.max(0,node.bounds.left), top:Math.max(0,node.bounds.top), right:Math.min(snapshot.width,node.bounds.right), bottom:Math.min(snapshot.height,node.bounds.bottom) }
      : { left:Math.max(0,Math.floor(px)-20), top:Math.max(0,Math.floor(py)-20), right:Math.min(snapshot.width,Math.floor(px)+21), bottom:Math.min(snapshot.height,Math.floor(py)+21) };
    return { x:node ? (bounds.left+bounds.right)/2/snapshot.width : x, y:node ? (bounds.top+bounds.bottom)/2/snapshot.height : y, bounds, node };
  }

  async function sendHover() {
    if (hoverPending || !sessionId || busy || running || Date.now() < hoverRetryAt) return;
    const id = sessionId, target = hovered, key = JSON.stringify(target?.bounds || null);
    if (!target && key === lastHoverKey) return;
    hoverPending = true; lastHoverKey = key;
    try {
      await api('highlight', { bounds:target?.bounds || null }, id);
      if (id === sessionId) consumeOverlayState({ overlayStatus:'connected', overlayMessage:'' });
    }
    catch (error) { if (id === sessionId) { lastHoverKey = ''; if (!overlayFailure(error) && error.status !== 409) message(error.message, true); } }
    finally { hoverPending = false; }
  }

  async function refresh() {
    if (!sessionId || busy || running) return;
    pauseAutoRefresh(); busy = true; setHovered(null); controls(); message('Android ekranı ve seçilebilir alanlar okunuyor…');
    const id = sessionId;
    try {
      const data = await api('capture');
      if (id !== sessionId) return;
      drawSnapshot(data); message(data.hierarchyWarning ? 'Öğe ağacı okunamadı; koordinatla hedef seçebilirsin. Öğe bekleme için ekranı tekrar yenile.' : 'Ekran hazır. Hover emülatörde de görünür; tıklayarak adım ekle.', Boolean(data.hierarchyWarning));
    } catch (error) { if (id === sessionId) message(error.message, true); }
    finally { if (id === sessionId) { busy = false; controls(); } }
  }

  async function open() {
    if (dialog.open) { setMinimized(false); return; }
    if (opening || state.selectedPlatform !== 'android' || !state.source) return;
    const myGeneration = ++generation;
    pauseAutoRefresh(); autoFailures = 0; autoUnavailable = false; pointerPressed = false; lastPointer = null;
    hoverRetryAt = 0; nativeOverlayStatus = 'connected'; nativeOverlayMessage = '';
    opening = true; busy = true; sessionId = ''; snapshot = null; libraryBusy = false; pendingSwitch = null;
    activePackage = state.selectedPackage; library = []; libraryOnline = true; $('[data-switch-prompt]').hidden = true; $('.script-file-menu').open = false;
    applyDocument({ name:'Yeni script', steps:[], repeat:false, repeatDelay:1 });
    dialog.classList.remove('script-minimized');
    $('[data-minimize]').textContent = 'Küçült';
    $('[data-minimize]').setAttribute('aria-label', 'Script penceresini küçült');
    $('[data-minimize]').title = 'Scripti kapatmadan verileri göster';
    dialog.showModal(); renderSteps(); message('Emülatör vurgusu kuruluyor ve Android ekranı okunuyor…');
    $('.script-phone-hint').hidden = false; $('.script-phone-hint').textContent = 'Android ekranı hazırlanıyor…';
    phone.querySelector('img').hidden = true; $('[data-wires]').innerHTML = ''; rectangle.hidden = true;
    try {
      let libraryWarning = '';
      try { libraryWarning = await initializeLibrary(myGeneration, activePackage) || ''; }
      catch (error) {
        libraryOnline = false;
        libraryWarning = `Bu adreste script dosyaları açılamadı: ${error.message}. VBS ile güncel monitörü aç. Eski tarayıcı kaydını TXT indir ile taşıyabilirsin.`;
        try {
          const old = JSON.parse(localStorage.getItem(`mobile-monitor-script:v1:${activePackage}`) || 'null');
          if (old?.version === 1 && Array.isArray(old.steps) && old.steps.length <= 100 && old.steps.every(step => step && ['tap','wait','waitFor'].includes(step.type))) {
            applyDocument({ ...old, name:'Önceki script', steps:old.steps.map(step => ({ ...step, ...(step.target ? { target:{ ...step.target, selector:step.target.selector || {} } } : {}) })) });
          }
        } catch (_) { /* Keep the original legacy data untouched. */ }
      }
      if (myGeneration !== generation || !dialog.open) return;
      const data = await api('open', { serial:state.selectedDevice, platform:'android', packageName:state.selectedPackage });
      if (myGeneration !== generation || !dialog.open) { await api('close', {}, data.sessionId); return; }
      sessionId = data.sessionId; consumeOverlayState(data); drawSnapshot(data);
      message(libraryWarning || (data.hierarchyWarning ? 'Öğe ağacı okunamadı; koordinatla hedef seçebilirsin. Öğe bekleme için ekranı tekrar yenile.' : steps.length ? 'Kaydedilen script yüklendi. Hedeflerin ekranla eşleştiğini kontrol edip çalıştır.' : 'Hazır. Telefon üzerinde gezin; hedef emülatörde vurgulanır.'), Boolean(libraryWarning || data.hierarchyWarning));
      hoverTimer = setInterval(sendHover, 450);
      pollTimer = setInterval(poll, 1200);
    } catch (error) { if (myGeneration === generation) message(error.message, true); }
    finally { if (myGeneration === generation) { opening = false; busy = false; controls(); } }
  }

  async function shutdown() {
    pauseAutoRefresh();
    ++generation; opening = false;
    const id = sessionId;
    sessionId = ''; busy = false; running = false; libraryBusy = false; pendingSwitch = null; hovered = null; lastHoverKey = '';
    $('[data-switch-prompt]').hidden = true;
    clearInterval(hoverTimer); clearInterval(pollTimer);
    if (dialog.open) dialog.close();
    if (id) { try { await api('close', {}, id); } catch (_) {} }
  }

  let polling = false;
  async function poll() {
    if (!sessionId || polling) return;
    polling = true;
    const id = sessionId;
    try {
      const data = await api('status');
      if (id !== sessionId) return;
      consumeOverlayState(data);
      if (data.status !== 'idle') {
        const wasRunning = running;
        const changed = JSON.stringify(data) !== JSON.stringify(runState);
        running = data.status === 'running'; runState = data;
        if ((running || wasRunning) && changed) { message(data.message, data.status === 'error'); renderSteps(); }
        if (wasRunning && !running) scheduleAutoRefresh(0);
      }
    } catch (error) {
      if (id === sessionId) { message(error.message, true); running = false; controls(); }
    } finally { polling = false; }
  }

  function addTarget(event) {
    const hit = pointerTarget(event);
    if (!hit) return;
    if (steps.length >= 100 && repick < 0) return message('En fazla 100 adım ekleyebilirsin.', true);
    const target = { x:hit.x, y:hit.y, width:snapshot.width, height:snapshot.height,
      selector:hit.node ? { resourceId:hit.node.resourceId, text:hit.node.text, description:hit.node.description, className:hit.node.className, packageName:hit.node.packageName } : {} };
    const type = repick >= 0 ? steps[repick].type : $('.script-mode').value;
    if (type === 'waitFor' && !target.selector.resourceId && !target.selector.text && !target.selector.description) return message('Görünmesini beklemek için metni veya kimliği olan bir öğe seç.', true);
    remember();
    if (repick >= 0) { steps[repick].target = target; repick = -1; }
    else steps.push({ type, target, seconds:0, timeout:30 });
    runState = null; renderSteps();
    list.lastElementChild?.scrollIntoView({ block:'nearest' });
    message('Hedef eklendi. Sonraki sayfayı telefonda aç; alanlar otomatik güncellenir.');
  }

  button.addEventListener('click', open);
  // The connection UI owns the active device; availability follows its state.
  const updateAvailability = () => { button.disabled = !state.source || state.selectedPlatform !== 'android' || !state.selectedPackage; button.title = state.selectedPlatform !== 'android' ? 'Script şu an yalnızca Android için kullanılabilir' : state.selectedPackage ? 'Android script oluşturucu' : 'Cihazda uygulamayı açıp yeniden bağlan'; };
  new MutationObserver(updateAvailability).observe(nodes.monitorView, { attributes:true, attributeFilter:['style'] });
  updateAvailability();
  window.scriptBuilder = { updateAvailability, disconnect:() => { shutdown(); button.disabled = true; } };
  $('[data-close]').addEventListener('click', shutdown);
  $('[data-minimize]').addEventListener('click', () => setMinimized(!dialog.classList.contains('script-minimized')));
  dialog.addEventListener('cancel', event => { event.preventDefault(); setMinimized(true); });
  const outsideDialog = event => {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  };
  dialog.addEventListener('pointerdown', event => {
    backdropPointerDown = event.button === 0 && event.target === dialog && outsideDialog(event);
  });
  dialog.addEventListener('pointercancel', () => { backdropPointerDown = false; });
  dialog.addEventListener('click', event => {
    const minimize = backdropPointerDown && event.target === dialog && outsideDialog(event);
    backdropPointerDown = false;
    if (minimize) setMinimized(true);
  });
  document.addEventListener('keydown', event => {
    if (!dialog.open) return;
    if (event.key === 'Escape') { event.preventDefault(); setMinimized(true); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      const input = document.activeElement;
      if (dialog.contains(input) && input.matches('[data-seconds], [data-repeat-delay]')) input.dispatchEvent(new Event('change', { bubbles:true }));
      $('[data-save]').click();
    }
  });
  $('[data-refresh]').addEventListener('click', refresh);
  $('[data-preview]').addEventListener('change', () => { applyPreview(); scheduleAutoRefresh(0); });
  $('[data-auto-refresh]').addEventListener('change', () => { pauseAutoRefresh(); autoFailures = 0; autoUnavailable = false; updateScreenStatus(); scheduleAutoRefresh(0); });
  phone.addEventListener('pointermove', event => { lastPointer = { clientX:event.clientX, clientY:event.clientY }; setHovered(pointerTarget(event)); });
  phone.addEventListener('pointerenter', event => { lastPointer = { clientX:event.clientX, clientY:event.clientY }; setHovered(pointerTarget(event)); sendHover(); });
  phone.addEventListener('pointerleave', () => { lastPointer = null; setHovered(null); sendHover(); info.textContent = 'Boş telefon alanında gezin; aynı alan emülatörde vurgulanır.'; });
  phone.addEventListener('pointerdown', () => { pointerPressed = true; });
  document.addEventListener('pointerup', () => { pointerPressed = false; setTimeout(applyQueuedSnapshot, 0); });
  document.addEventListener('pointercancel', () => { pointerPressed = false; applyQueuedSnapshot(); });
  phone.addEventListener('click', addTarget);
  phone.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && hovered) {
      event.preventDefault();
      const r = phone.getBoundingClientRect();
      addTarget({ clientX:r.left+phone.clientLeft+hovered.x*phone.clientWidth, clientY:r.top+phone.clientTop+hovered.y*phone.clientHeight });
    }
  });
  $('[data-add-wait]').addEventListener('click', () => {
    if (steps.length >= 100) return message('En fazla 100 adım ekleyebilirsin.', true);
    remember();
    steps.push({ type:'wait', seconds:5 }); repick = -1; runState = null; renderSteps(); list.lastElementChild.scrollIntoView({ block:'nearest' });
  });
  $('[data-save]').addEventListener('click', () => saveScript());
  $('[data-save-copy]').addEventListener('click', () => { $('.script-file-menu').open = false; saveScript(true); });
  $('[data-script-name]').addEventListener('input', () => { if (lastDraft !== fingerprint()) remember(lastDraft); controls(); });
  $('[data-saved-scripts]').addEventListener('change', controls);
  $('[data-load-script]').addEventListener('click', () => { const id = $('[data-saved-scripts]').value; requestSwitch(() => loadSelected(id)); });
  $('[data-new-script]').addEventListener('click', () => requestSwitch(() => {
    applyDocument({ name:'Yeni script', steps:[], repeat:false, repeatDelay:1 });
    message('Yeni script hazır. İsim verip adımlarını ekleyebilirsin.'); $('[data-script-name]').focus();
  }));
  $('[data-switch-cancel]').addEventListener('click', cancelSwitch);
  $('[data-switch-discard]').addEventListener('click', () => { const action = pendingSwitch; cancelSwitch(); action?.(); });
  $('[data-switch-save]').addEventListener('click', async () => {
    const action = pendingSwitch;
    if (await saveScript()) { cancelSwitch(); action?.(); }
  });
  $('[data-export-script]').addEventListener('click', async () => {
    $('.script-file-menu').open = false;
    libraryBusy = true; controls(); const token = generation;
    try {
      const document = libraryOnline ? await libraryApi('/validate', { ...draft(), packageName:activePackage })
        : { format:'mobile-monitor-script', version:2, ...draft(), packageName:activePackage };
      if (token !== generation) return;
      let name = document.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'script';
      if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) name = `script-${name}`;
      const link = window.document.createElement('a');
      const exported = { ...document, ...(activeScriptId ? { id:activeScriptId, revision:activeRevision } : {}) };
      link.href = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2) + '\n'], { type:'text/plain;charset=utf-8' }));
      link.download = `${name}.txt`; window.document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      message('TXT indirildi. Not Defteri’nde düzenleyip TXT yükle ile tekrar açabilirsin.');
    } catch (error) { if (token === generation) message(error.message, true); }
    finally { if (token === generation) { libraryBusy = false; controls(); } }
  });
  $('[data-import-script]').addEventListener('click', () => { $('.script-file-menu').open = false; $('[data-import-file]').click(); });
  $('[data-import-file]').addEventListener('change', async event => {
    const file = event.target.files[0]; event.target.value = ''; if (!file) return;
    const token = generation;
    libraryBusy = true; controls();
    try {
      if (file.size > 256 * 1024) throw new Error('TXT dosyası 256 KiB sınırını aşıyor.');
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Dosya okunamadı.')); reader.readAsText(file);
      });
      if (token !== generation) return;
      let parsed;
      try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (_) { throw new Error('TXT içindeki JSON geçersiz. Tırnakları ve virgülleri kontrol et.'); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('TXT bir script JSON nesnesi içermeli.');
      if (parsed.packageName && parsed.packageName !== activePackage) throw new Error('TXT başka bir uygulamaya ait. Doğru uygulamaya bağlan.');
      const document = await libraryApi('/validate', { ...parsed, name:parsed.name || file.name.replace(/\.[^.]+$/, ''), packageName:parsed.packageName || activePackage });
      if (token !== generation) return;
      if (library.some(item => item.id === parsed.id)) {
        document.id = parsed.id;
        document.revision = parsed.revision || (await libraryApi(`/${encodeURIComponent(parsed.id)}`)).revision;
        if (token !== generation) return;
      }
      libraryBusy = false; controls();
      requestSwitch(() => { applyDocument(document); message('TXT yüklendi. Hedefleri kontrol et; kitaplığa eklemek için Kaydet’e bas.'); });
    } catch (error) { if (token === generation) message(error.message, true); }
    finally { if (token === generation) { libraryBusy = false; controls(); } }
  });
  $('[data-clear]').addEventListener('click', () => { remember(); steps = []; repick = -1; runState = null; renderSteps(); message('Adımlar temizlendi. Geri al ile geri getirebilirsin.'); });
  $('[data-undo]').addEventListener('click', () => {
    if (busy || running || !sessionId || !history.length) return;
    const previous = JSON.parse(history.pop());
    steps = previous.steps; $('[data-script-name]').value = previous.name || 'Yeni script'; $('[data-repeat]').checked = previous.repeat; $('[data-repeat-delay]').value = previous.repeatDelay;
    repick = -1; runState = null; renderSteps(); message('Son düzenleme geri alındı.');
  });
  list.addEventListener('click', event => {
    if (busy || running) return;
    const row = event.target.closest('[data-index]'); if (!row) return;
    const i = Number(row.dataset.index);
    if (event.target.closest('[data-remove]')) { remember(); steps.splice(i,1); repick = -1; }
    else if (event.target.closest('[data-up]') && i > 0) { remember(); [steps[i-1],steps[i]] = [steps[i],steps[i-1]]; repick = -1; }
    else if (event.target.closest('[data-down]') && i < steps.length-1) { remember(); [steps[i+1],steps[i]] = [steps[i],steps[i+1]]; repick = -1; }
    else if (event.target.closest('[data-repick]')) { repick = repick === i ? -1 : i; message('Bu adımın yeni hedefini soldaki telefon alanından seç.'); }
    else return;
    runState = null; renderSteps();
  });
  list.addEventListener('change', event => {
    if (busy || running) return;
    const row = event.target.closest('[data-index]'); if (!row) return;
    const i = Number(row.dataset.index), step = steps[i];
    if (event.target.matches('[data-type]')) { remember(); step.type = event.target.value; step.seconds ??= 0; step.timeout ??= 30; repick = step.type !== 'wait' && !step.target ? i : -1; renderSteps(); }
    if (event.target.matches('[data-seconds]')) {
      const key = step.type === 'waitFor' ? 'timeout' : 'seconds', value = Number(event.target.value);
      if (step[key] !== value) { remember(); step[key] = value; controls(); }
    }
    runState = null;
  });
  $('[data-run]').addEventListener('click', async () => {
    if (steps.some(step => step.type !== 'wait' && (!step.target || step.target.width !== snapshot.width || step.target.height !== snapshot.height))) return message('Bir hedef eksik veya ekran boyutu değişmiş. İlgili adımlarda “Hedefi değiştir” ile tekrar seç.', true);
    busy = true; setHovered(null); controls();
    const id = sessionId;
    try { await api('run', { ...draft() }); if (id !== sessionId) return; running = true; runState = null; message($('[data-repeat]').checked ? 'Script durdurulana kadar sürekli tekrarlanıyor…' : 'Script Android cihazda çalışıyor…'); }
    catch (error) { if (id === sessionId) message(error.message, true); }
    finally { if (id === sessionId) { busy = false; controls(); } }
  });
  $('[data-stop]').addEventListener('click', async () => {
    $('[data-stop]').disabled = true;
    try { await api('stop'); await poll(); }
    catch (error) { message(error.message, true); }
    finally { controls(); }
  });
  for (const selector of ['[data-repeat]', '[data-repeat-delay]']) $(selector).addEventListener('change', () => { if (lastDraft !== fingerprint()) remember(lastDraft); controls(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pauseAutoRefresh(); setHovered(null); sendHover(); }
    else scheduleAutoRefresh(0);
  });
  window.addEventListener('pagehide', () => {
    if (sessionId) apiFetch('/api/android-script/close', { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ sessionId }), keepalive:true }).catch(() => {});
  });

  async function bootstrapMonitorRuntime() {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return;
    const transferPrefix = 'mobile-monitor-transfer:';
    if (window.name.startsWith(transferPrefix)) {
      try {
        const transferred = JSON.parse(window.name.slice(transferPrefix.length));
        window.name = typeof transferred.previousName === 'string' ? transferred.previousName : '';
        if (Array.isArray(transferred.storage) && transferred.storage.length <= 100) {
          for (const entry of transferred.storage) {
            if (Array.isArray(entry) && /^mobile-monitor-script:(v1|last):[a-zA-Z]\w*(?:\.[\w]+)+$/.test(entry[0])
              && typeof entry[1] === 'string' && entry[1].length <= 256 * 1024 && localStorage.getItem(entry[0]) === null) {
              localStorage.setItem(entry[0], entry[1]);
            }
          }
        }
      } catch (_) { window.name = ''; }
    }
    window.monitorCompatibilityPending = true;
    nodes.connectButton.disabled = true;
    const required = ['namedScripts', 'screenWatch', 'overlayRecovery', 'runtimeDiscovery', 'webBridge'];
    const compatible = health => health?.service === 'mobile-device-event-monitor' && health.current === true && Array.isArray(health.features) && required.every(feature => health.features.includes(feature));
    function localOrigin(value) {
      try {
        const candidate = new URL(value);
        if (candidate.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(candidate.hostname)) return null;
        const port = Number(candidate.port || 80);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
        return `http://${location.hostname}:${port}`;
      } catch (_) { return null; }
    }
    async function probe(origin) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      try {
        const response = await fetch(`${origin}/api/health`, { cache:'no-store', credentials:'omit', signal:controller.signal });
        if (!response.ok) return null;
        const health = await response.json();
        return health.service === 'mobile-device-event-monitor' ? { origin, health } : null;
      } catch (_) { return null; }
      finally { clearTimeout(timeout); }
    }
    const current = await probe(location.origin);
    let fresh = compatible(current?.health) ? current : null;
    if (!fresh) {
      nodes.setupStatus.textContent = 'Güncel monitör servisi aranıyor…';
      const origins = new Set();
      try { const previous = localOrigin(localStorage.getItem('mobile-monitor-runtime-url')); if (previous) origins.add(previous); } catch (_) {}
      const currentLatest = localOrigin(current?.health.latestUrl); if (currentLatest) origins.add(currentLatest);
      for (let port = 5174; port <= 5184; port++) origins.add(`http://${location.hostname}:${port}`);
      origins.delete(location.origin);
      const candidates = (await Promise.all([...origins].map(probe))).filter(Boolean);
      const workspaceId = current?.health.workspaceId;
      const sameWorkspace = candidate => !workspaceId || candidate.health.workspaceId === workspaceId;
      const latestOrigins = new Set(candidates.filter(sameWorkspace).map(candidate => localOrigin(candidate.health.latestUrl)).filter(Boolean));
      const latest = (await Promise.all([...latestOrigins].map(probe))).filter(candidate => candidate && sameWorkspace(candidate) && compatible(candidate.health));
      fresh = latest[0] || candidates.filter(candidate => sameWorkspace(candidate) && compatible(candidate.health)).sort((a, b) => (b.health.revision || 0) - (a.health.revision || 0))[0];
    }
    if (!fresh) {
      window.monitorCompatibilityPending = false; window.monitorCompatibilityBlocked = true;
      nodes.setupStatus.textContent = 'Güncel monitör servisi çalışmıyor. Open Android Monitor.vbs ile başlatıp sayfayı yenile.';
      nodes.setupStatus.classList.add('bad'); nodes.connectButton.disabled = true;
      return;
    }
    try { localStorage.setItem('mobile-monitor-runtime-url', fresh.origin); } catch (_) {}
    if (fresh.origin !== location.origin) {
      const storage = [];
      try {
        for (let index = 0; index < localStorage.length && storage.length < 100; index++) {
          const key = localStorage.key(index);
          if (/^mobile-monitor-script:(v1|last):[a-zA-Z]\w*(?:\.[\w]+)+$/.test(key)) {
            const value = localStorage.getItem(key); if (value?.length <= 256 * 1024) storage.push([key, value]);
          }
        }
        const transferred = JSON.stringify({ storage, previousName:window.name });
        if (transferred.length <= 1024 * 1024) window.name = transferPrefix + transferred;
      } catch (_) { /* Old browser records remain untouched in the original origin. */ }
      nodes.setupStatus.textContent = 'Güncel monitör açılıyor…';
      location.replace(`${fresh.origin}/`);
      return;
    }
    window.monitorCompatibilityPending = false; window.monitorCompatibilityBlocked = false;
    nodes.setupStatus.classList.remove('bad');
    if (state.devices.length) nodes.setupStatus.textContent = `${state.devices.length} ready`;
    nodes.connectButton.disabled = !state.selectedDevice;
  }
  if (bootstrapRequested) {
    window.monitorRuntimeReady = bootstrapMonitorRuntime().catch(() => {
      window.monitorCompatibilityPending = false; window.monitorCompatibilityBlocked = true;
      nodes.connectButton.disabled = true;
      nodes.setupStatus.textContent = 'Monitör servisine bağlanılamadı. VBS açıcıyı çalıştırıp sayfayı yenile.';
    });
  }
})();
