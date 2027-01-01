// 사이트에서만 쓰는 부분: 서버 대신 이 기기의 파이썬 일꾼에게 요청을 보내고, 기록을 이 기기에 저장한다.
(() => {
  const demo = new URLSearchParams(location.search).has('demo'), V = document.documentElement.dataset.v;
  const KEYS = [['MAGAZINE_API_KEY', '매거진용 Claude 키 (필수)', 'sk-ant-'], ['GEMINI_API_KEY', '제미나이 키 (선택, AI 사진)', '']];
  const CAPS = [['MAGAZINE_BUDGET_USD', '한 호의 글 비용 상한 ($)', '1'], ['MAGAZINE_IMAGE_BUDGET_USD', '한 호의 사진 비용 상한 ($)', '0.5']];
  const env = (() => { try { return JSON.parse(localStorage.getItem('munder-env')) || {}; } catch { return {}; } })();
  const real = window.fetch.bind(window), wait = new Map(), worker = new Worker('./worker.js?v=' + V, { type: 'module' });
  let id = 0, snap = '', busy = false, ready, lock = null, saving = Promise.resolve(), db;
  const started = new Promise(ok => ready = ok);

  // ---------- 기기 저장소 ----------
  const open = () => new Promise((ok, no) => {
    const r = indexedDB.open(demo ? 'munder-demo' : 'munder', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const tx = (mode, f) => new Promise((ok, no) => {
    const t = db.transaction('files', mode), out = f(t.objectStore('files'));
    t.oncomplete = () => ok(out && out.result); t.onerror = t.onabort = () => no(t.error);
  });
  const all = async () => { const k = await tx('readonly', s => s.getAllKeys()), v = await tx('readonly', s => s.getAll()); return k.map((x, i) => [x, v[i]]); };
  const save = m => saving = saving.then(() => tx('readwrite', s => { for (const [p, b] of m.files) s.put(b, p); for (const p of m.gone) s.delete(p); }))
    .catch(e => say('이 기기에 저장하지 못했습니다. 저장 공간을 확인해 주세요 (' + (e && e.name) + ')'));

  // ---------- 일꾼과 이야기하기 ----------
  const ask = m => new Promise(ok => { m.id = ++id; wait.set(m.id, ok); worker.postMessage(m); });
  const json = (status, x) => new Response(typeof x === 'string' ? x : JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (u, o = {}) => {
    if (typeof u !== 'string' || !u.startsWith('/api/')) return real(u, o);
    await started;
    if (u === '/api/data') return json(200, snap);
    if (o.method === 'POST') {
      const b = JSON.parse(o.body);
      if (busy) return json(409, { error: '직원들이 일하는 중입니다. 끝난 뒤에 눌러 주세요' });
      if (!demo && !env.MAGAZINE_API_KEY && b.choice !== 'stop' && ['start', 'tips', 'retro', 'resume'].includes(b.kind)) { setTimeout(settings, 50); return json(409, { error: '먼저 Claude 키를 넣어 주세요' }); }
    }
    const r = await ask({ kind: 'call', method: o.method || 'GET', path: u, body: o.body });
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.type } });
  };
  // 만드는 동안 화면이 꺼지지 않게 한다. 꺼지면 요청이 끊긴다
  const awake = async () => { try { if (busy && !lock && document.visibilityState === 'visible') { lock = await navigator.wakeLock.request('screen'); lock.onrelease = () => lock = null; if (!busy && lock) lock.release(); } } catch {} };
  document.addEventListener('visibilitychange', awake);
  addEventListener('beforeunload', e => { if (busy) e.preventDefault(); });

  const cover = el('div'), line = el('p', '', '사무실 문 여는 중');
  cover.id = 'cover'; cover.append(el('h2', '', '먼더 매거진'), line, el('p', 'muted', '처음 한 번은 30초쯤 걸립니다'));
  const bar = el('div', '', '직원들이 일하는 중입니다. 화면을 켜 두세요'); bar.id = 'working'; bar.hidden = true;
  const gear = btn('설정', '', () => settings()); gear.id = 'gear';
  document.body.append(cover); $('app').prepend(bar);
  if (demo) { const a = el('a', '', '시험판입니다. 무엇을 골라도 같은 울 코트 견본이 나옵니다. 내 주제로 만들려면 여기를 누르세요'); a.id = 'demo'; a.href = './'; $('app').prepend(a); } $('disc').before(gear);

  worker.onerror = e => { line.textContent = '열지 못했습니다. 새로고침해 주세요. ' + (e.message || ''); };
  worker.onmessage = ({ data: m }) => {
    if (m.kind === 'boot') line.textContent = m.text;
    else if (m.kind === 'fail') { line.textContent = '열지 못했습니다: ' + m.text; say(m.text); }
    else if (m.kind === 'files') save(m);
    else if (m.kind === 'data') { snap = m.json; if (cover.isConnected === false) pull(); }
    else if (m.kind === 'busy') { busy = m.on; bar.hidden = !busy; if (busy) awake(); else if (lock) lock.release(); }
    else if (m.kind === 'ready') { ready(); cover.remove(); pull(true); if (!demo && !env.MAGAZINE_API_KEY) settings(); }
    else if (m.kind === 'reply') { const f = wait.get(m.id); wait.delete(m.id); if (f) f(m); }
  };

  // ---------- 설정 ----------
  const field = ([k, label, hint], secret) => {
    const x = el('input'); x.type = secret ? 'password' : 'text'; x.inputMode = secret ? 'text' : 'decimal'; x.autocomplete = 'off'; x.id = 'f-' + k;
    x.placeholder = secret && env[k] ? '저장됨 (바꿀 때만 입력)' : hint; if (!secret) x.value = env[k] || hint;
    const l = el('label', '', label); l.htmlFor = x.id; return [l, x];
  };
  const wide = b => { b.style.cssText = 'width:100%;margin-top:10px'; return b; };
  function settings() {
    const rows = [...KEYS.map(k => [k, ...field(k, true)]), ...CAPS.map(k => [k, ...field(k, false)])];
    const keep = wide(btn('저장', 'pri', () => {
      for (const [k, , x] of rows) {
        const v = x.value.trim();
        if (KEYS.includes(k)) { if (v) env[k[0]] = v; } else if (+v > 0) env[k[0]] = String(+v);
      }
      if (env.MAGAZINE_API_KEY && !env.MAGAZINE_API_KEY.startsWith('sk-ant-')) { delete env.MAGAZINE_API_KEY; return say('Claude 키는 sk-ant- 로 시작합니다. 다시 확인해 주세요'); }
      if (busy) return say('직원들이 일하는 중입니다. 끝난 뒤에 저장해 주세요');
      localStorage.setItem('munder-env', JSON.stringify(env)); location.reload();
    }));
    const pick = el('input'); pick.type = 'file'; pick.accept = '.json,application/json'; pick.hidden = true; pick.onchange = () => restore(pick.files[0]);
    sheet('설정', el('p', 'muted', '키는 이 아이폰에만 저장되고, Claude와 Google로만 보냅니다. 코인 앱이 쓰는 키는 넣지 마세요.'),
      ...rows.flatMap(r => [r[1], r[2]]), keep,
      wide(twice('키 지우기', '한 번 더 누르면 지웁니다', '', () => { if (busy) return say('직원들이 일하는 중입니다'); localStorage.removeItem('munder-env'); location.reload(); })),
      el('h2', '', '백업'), el('p', 'muted', '기록은 이 아이폰에만 있습니다. 가끔 백업해 파일 앱에 두세요. 키는 백업에 들어가지 않습니다.'),
      wide(btn('백업 파일 만들기', '', backup)), wide(btn('백업에서 되살리기', '', () => busy ? say('직원들이 일하는 중입니다') : pick.click())), pick);
  }
  const b64 = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
  async function backup() {
    await saving;
    const files = (await all()).filter(([p]) => !/\/assets\/old\//.test(p)).map(([p, b]) => [p, b64(b)]);
    const f = new File([JSON.stringify({ munder: 1, files })], `munder-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [f] })) return navigator.share({ files: [f] }).catch(() => {});
    const a = el('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  async function restore(f) {
    if (!f) return;
    try {
      const d = JSON.parse(await f.text()), ok = /^(memory|workspace|\.claude\/agents)\/[^\\]+$/;
      if (d.munder !== 1 || !d.files.length || d.files.some(([p]) => !ok.test(p) || p.split('/').includes('..'))) throw 0;
      const files = d.files.map(([p, t]) => [p, Uint8Array.from(atob(t), c => c.charCodeAt(0))]);
      await saving; await tx('readwrite', s => { s.clear(); for (const [p, b] of files) s.put(b, p); }); location.reload();
    } catch { say('백업 파일을 읽지 못했습니다. 지금 기록은 그대로입니다'); }
  }

  // ---------- 카드 사진 (텔레그램 봇이 하던 일) ----------
  async function photo(action, n, raw) {
    if (busy) return say('직원들이 일하는 중입니다. 끝난 뒤에 눌러 주세요');
    closeSheet(); say(action === 'new' || action === 'all' ? '사진을 만드는 중입니다. 화면을 켜 두세요' : '카드를 다시 그리는 중입니다');
    const r = await ask({ kind: 'photo', action, n, raw }); sheet('카드 사진', el('p', '', r.body)); pull(true);
  }
  function photos() {
    const pick = el('input'); let n = 0; pick.type = 'file'; pick.accept = 'image/*'; pick.hidden = true;
    pick.onchange = async () => { const f = pick.files[0]; if (!f) return; const b = await shrink(f); b ? photo('put', n, b) : say('열 수 없는 사진입니다'); };
    sheet('카드 사진', el('p', 'muted', env.GEMINI_API_KEY ? 'AI로 만들기는 한 장에 약 $0.04입니다.' : '제미나이 키를 설정에 넣으면 AI로 만들 수 있습니다. 내 사진 넣기는 무료입니다.'),
      ...[1, 2, 3, 4, 5, 6, 7].map(i => el('div', 'card', null, el('h3', '', i + '장'), el('div', 'row', null,
        btn('내 사진', '', () => { n = i; pick.click(); }), ...(env.GEMINI_API_KEY ? [twice('AI로', '한 번 더 (약 $0.04)', '', () => photo('new', i))] : []), btn('빼기', '', () => photo('off', i))))),
      ...(env.GEMINI_API_KEY ? [wide(twice('없는 사진 모두 AI로 만들기', '한 번 더 누르면 시작 (최대 약 $0.25)', 'pri', () => photo('all')))] : []),
      wide(btn('이미지 프롬프트 보기', '', prompts)), pick);
  }
  async function shrink(f) {   // 아이폰 사진(HEIC)도 JPG로 바꾸고 크기를 줄인다
    const u = URL.createObjectURL(f);
    try {
      const i = new Image(); i.src = u; await i.decode();
      const k = Math.min(1, 2400 / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
      const g = c.getContext('2d'); g.fillStyle = '#dededb'; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height);
      return new Uint8Array(await (await new Promise(ok => c.toBlob(ok, 'image/jpeg', .94))).arrayBuffer());
    } catch { return null; } finally { URL.revokeObjectURL(u); }
  }
  async function prompts() {
    if (busy) return say('직원들이 일하는 중입니다. 끝난 뒤에 눌러 주세요');
    const r = await ask({ kind: 'photo', action: 'prompts' }); let l; try { l = JSON.parse(r.body); } catch { return say(r.body); }
    sheet('이미지 프롬프트', el('p', 'muted', '복사해서 제미나이 앱에 붙여넣고, 나온 사진을 내 사진으로 넣으세요.'),
      ...l.map(([n, t, p]) => el('div', 'card', null, el('h3', '', `${n}장 ${t}`), btn('복사', '', () => copy(p, `${n}장 프롬프트를`)))));
  }
  const old = gallery;
  window.gallery = () => { const g = old(); return live && D.final && D.final.copy_bundle ? [...g, wide(btn('카드 사진 바꾸기', '', photos))] : g; };

  (async () => {
    // 같은 사이트를 두 군데서 열어 비용이 두 번 나가지 않게 한다
    if (navigator.locks && !await new Promise(ok => navigator.locks.request('munder', { ifAvailable: true }, l => { ok(!!l); return l && new Promise(() => {}); }))) { line.textContent = '다른 탭에서 이미 열려 있습니다. 그 탭을 닫고 새로고침해 주세요'; return; }
    db = await open();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    worker.postMessage({ kind: 'init', v: V, demo, env, files: await all() });
  })().catch(() => { line.textContent = '이 브라우저가 저장을 막고 있습니다. 개인정보 보호 모드가 아닌 사파리에서 열어 주세요'; });
})();
