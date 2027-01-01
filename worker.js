// 파이썬 일꾼. 화면과 따로 돌아서, AI를 기다리는 동안에도 사무실이 움직인다.
import { loadPyodide } from './py/pyodide.mjs';
let py, api, queue = Promise.resolve();
const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(u + ' ' + r.status); return r.arrayBuffer(); };

async function init(m) {
  const say = t => postMessage({ kind: 'boot', text: t });
  say('사무실 문 여는 중');
  const app = get('./app.zip?v=' + m.v);
  py = await loadPyodide({ indexURL: './py/', packageBaseUrl: new URL('./py/', self.location.href).href });
  say('카드 그리는 도구 꺼내는 중');
  await py.loadPackage('pillow');
  say('직원들 출근하는 중');
  py.FS.mkdirTree('/app');
  py.unpackArchive(await app, 'zip', { extractDir: '/app' });
  for (const [p, b] of m.files) {   // 이 기기에 저장해 둔 기록이 처음 기록보다 우선
    py.FS.mkdirTree('/app/' + p.slice(0, p.lastIndexOf('/')));
    py.FS.writeFile('/app/' + p, b);
  }
  py.runPython("import sys; sys.path.insert(0, '/app')");
  api = py.pyimport('browser');
  api.boot(m.env, m.demo);
  postMessage({ kind: 'ready' });
  work();
}

function work() {
  postMessage({ kind: 'busy', on: true });
  let more = true;
  try { while (more) more = api.work(); } finally { postMessage({ kind: 'busy', on: false }); }
}

async function handle(m) {
  if (m.kind === 'init') return init(m);
  if (m.kind === 'call') {
    const r = api.call(m.method, m.path, m.body || '');
    postMessage({ kind: 'reply', id: m.id, status: r[0], type: r[1], body: r[2] });
    if (m.method === 'POST' && r[0] === 200) work();
  }
  if (m.kind === 'photo') {
    postMessage({ kind: 'busy', on: true });
    let t = '';
    try { t = api.photo(m.action, m.n || 0, m.raw || null); } finally { postMessage({ kind: 'busy', on: false }); }
    postMessage({ kind: 'reply', id: m.id, status: 200, body: t });
  }
}
onmessage = e => {
  const m = e.data;
  queue = queue.then(() => handle(m)).catch(x => {
    const text = String(x && x.message || x).trim().split('\n').pop().slice(0, 300);
    postMessage(m.id ? { kind: 'reply', id: m.id, status: 500, type: 'application/json', body: JSON.stringify({ error: text }) } : { kind: 'fail', text });
  });
};
