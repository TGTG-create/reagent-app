/* 시약관리 · 주문/납품 앱 (PWA) v2 */
'use strict';

// ================= 저장소 =================
const SYNC = ['users', 'reagents', 'orders', 'logs', 'deliveries', 'primers'];
const NUM = ['quantity', 'qty', 'deliveredQty', 'change', 'updatedAt'];
const LS = { db: 'rg-db', set: 'rg-settings', q: 'rg-queue', seen: 'rg-seen', temp: 'rg-temp' };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const AC = window.APP_CONFIG || {};

let db = load(LS.db, {});
SYNC.forEach(t => db[t] = db[t] || []);
db.notices = db.notices || [];
db.config = db.config || { purchaserEmail: '', admins: [] };
let settings = Object.assign({ url: AC.url || '', key: AC.key || '', me: null, localOnly: false }, load(LS.set, {}));
if (!settings.url && AC.url) { settings.url = AC.url; settings.key = AC.key; }
let queue = load(LS.q, []);
let seen = new Set(load(LS.seen, []));
let tempCache = load(LS.temp, {});

const saveDb = () => localStorage.setItem(LS.db, JSON.stringify(db));
const saveSet = () => localStorage.setItem(LS.set, JSON.stringify(settings));
const saveQ = () => localStorage.setItem(LS.q, JSON.stringify(queue));
const saveSeen = () => localStorage.setItem(LS.seen, JSON.stringify([...seen].slice(-500)));
const saveTemp = () => localStorage.setItem(LS.temp, JSON.stringify(tempCache));

const uid = p => (p || '') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const ymd = d => { const x = d || new Date(); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const today = () => ymd();
const nowIso = () => new Date().toISOString();
const me = () => settings.me;
const myName = () => me() ? (me().lastName || '') + (me().firstName || '') : '';
const isPurchaser = () => !!me() && db.config.purchaserEmail && db.config.purchaserEmail === me().email;
const isAdmin = () => !!me() && (db.config.admins || []).includes(me().email);
const online = () => !!settings.url && !settings.localOnly;

function normalize(r) {
  NUM.forEach(f => { if (r[f] !== undefined && r[f] !== '' && !isNaN(r[f])) r[f] = Number(r[f]); });
  r.deleted = r.deleted === true || r.deleted === 'true' || r.deleted === 'TRUE';
  return r;
}
function upsert(table, row) {
  row.updatedAt = Date.now();
  const L = db[table], i = L.findIndex(r => r.id === row.id);
  if (i >= 0) L[i] = row; else L.push(row);
  saveDb();
  if (online()) { queue.push({ table, row }); saveQ(); flush(); }
}
const live = t => db[t].filter(r => !r.deleted);
const byId = (t, id) => db[t].find(r => r.id === id);
const userLabel = email => { const u = db.users.find(x => x.email === email); return u ? (u.lastName || '') + (u.firstName || '') : (email || ''); };

function addLog(reagent, change, reason) {
  upsert('logs', { id: uid('L'), at: nowIso(), reagentId: reagent?.id || '', reagentName: reagent?.name || '', change, unit: reagent?.unit || '', reason, user: myName() });
}

// ================= 서버 통신 =================
let syncing = false, lastSync = null, syncErr = '';
async function api(action, payload) {
  const res = await fetch(settings.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ key: settings.key, action, email: me()?.email || '' }, payload)) });
  const j = await res.json();
  if (j.removed && action !== 'register') kickOut(j.error);
  if (!j.ok) throw new Error(j.error || '서버 오류');
  return j;
}
function setSyncState() {
  const el = document.getElementById('syncState');
  if (!online()) { el.textContent = settings.localOnly ? '체험 모드' : ''; return; }
  if (syncErr) el.textContent = '⚠ 연결 안 됨' + (queue.length ? ` · 대기 ${queue.length}` : '');
  else el.textContent = queue.length ? `저장 중 ${queue.length}건${queue.length > 40 ? ' (창을 닫지 마세요)' : ''}` : '';
}
window.addEventListener('beforeunload', e => { if (online() && queue.length > 5) { e.preventDefault(); e.returnValue = ''; } });
async function flush() {
  setSyncState();
  if (!online() || syncing || !queue.length || !navigator.onLine) return;
  syncing = true;
  const batch = queue.slice(0, 40);
  try { await api('rows', { rows: batch }); queue = queue.slice(batch.length); saveQ(); syncErr = ''; lastSync = new Date(); }
  catch (e) { syncErr = String(e.message || e); }
  syncing = false; setSyncState();
  if (queue.length && !syncErr) flush();
}
async function pull(showToast) {
  if (!online() || !me()) return;
  try {
    await flush();
    const u = settings.url + (settings.url.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(settings.key) + '&email=' + encodeURIComponent(me().email);
    const j = await (await fetch(u)).json();
    if (j.removed) return kickOut(j.error);
    if (!j.ok) throw new Error(j.error || '불러오기 실패');
    const pending = new Set(queue.map(q => q.table + ':' + q.row.id));
    SYNC.forEach(t => {
      const map = new Map(db[t].map(r => [r.id, r]));
      (j.data[t] || []).forEach(raw => {
        const r = normalize(raw); if (!r.id || pending.has(t + ':' + r.id)) return;
        const cur = map.get(r.id);
        if (!cur || (r.updatedAt || 0) >= (cur.updatedAt || 0)) map.set(r.id, r);
      });
      db[t] = [...map.values()];
    });
    db.notices = (j.data.notices || []).map(normalize);
    db.config = j.config || db.config;
    saveDb(); syncErr = ''; lastSync = new Date();
    announceNew();
    if (showToast) toast('최신 내용으로 업데이트했습니다');
    softRender();
  } catch (e) { syncErr = String(e.message || e); if (showToast) toast('연결 실패: ' + syncErr); }
  setSyncState();
}

function kickOut(msg) {
  settings.me = null; settings.pushOn = false; saveSet();
  [LS.db, LS.q, LS.seen].forEach(k => localStorage.removeItem(k));
  db = { config: { purchaserEmail: '', admins: [] }, notices: [] }; SYNC.forEach(t => db[t] = []); queue = [];
  alert(msg || '탈퇴 처리된 계정입니다'); location.reload();
}
const activeUsers = () => db.users.filter(u => !u.deleted && u.status !== 'removed');

// ================= 알림 =================
function unread() { return db.notices.filter(n => n.read !== 'true' && n.read !== true); }
async function announceNew() {
  const fresh = db.notices.filter(n => !seen.has(n.id));
  const first = seen.size === 0;
  fresh.forEach(n => seen.add(n.id)); saveSeen();
  updateBell();
  // 앱 푸시(Firebase)가 켜져 있으면 서버가 이미 보냈으므로 중복 표시하지 않음
  if (first || settings.pushOn || !fresh.length || !('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await navigator.serviceWorker?.getRegistration();
  fresh.slice(-3).forEach(n => reg ? reg.showNotification(n.title, { body: n.body, icon: 'icon-192.png', tag: n.id }) : new Notification(n.title, { body: n.body }));
}
function updateBell() {
  const n = unread().length, d = document.getElementById('bellDot');
  d.style.display = n ? 'block' : 'none'; d.textContent = n > 9 ? '9+' : n;
}
function openNotices() {
  const list = [...db.notices].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  openDialog(`<h2>알림</h2>
    ${list.length ? list.map(n => `<div class="item" style="${n.read === 'true' ? 'opacity:.6' : ''}"><div class="name" style="font-size:16px">${esc(n.title)}</div><div class="meta">${esc(n.body)}</div><div class="meta">${fmtTime(n.at)}</div></div>`).join('') : '<div class="empty">받은 알림이 없습니다</div>'}
    ${pushStatusHtml()}
    <div class="actions"><button class="btn pri" value="cancel">닫기</button></div>`, () => {});
  const ids = unread().map(n => n.id);
  if (ids.length && online()) { api('readNotices', { email: me().email, ids }).catch(() => {}); db.notices.forEach(n => { if (ids.includes(n.id)) n.read = 'true'; }); saveDb(); updateBell(); }
}
function pushStatusHtml() {
  if (!('Notification' in window)) return '<p class="hint">이 브라우저는 알림을 지원하지 않습니다.</p>';
  if (Notification.permission === 'granted' && (settings.pushOn || !db.config.firebaseConfig)) return '';
  return `<p class="hint">휴대폰·PC로 알림을 받으려면 <button class="btn sm pri" type="button" onclick="enablePush()">알림 켜기</button></p>`;
}
let fbLoaded = null;
function loadScript(src) { return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
async function enablePush() {
  if (!('Notification' in window)) { toast('이 브라우저는 알림을 지원하지 않습니다'); return; }
  toast('알림 권한을 요청하는 중…');
  const p = await Promise.race([Notification.requestPermission(), new Promise(r => setTimeout(() => r('timeout'), 15000))]);
  if (p === 'timeout') { toast('알림 권한 창이 뜨지 않았습니다. 휴대폰 설정 → 앱 → 시약관리(또는 Chrome) → 알림을 허용한 뒤 다시 눌러 주세요'); return; }
  if (p !== 'granted') { toast('알림이 차단되어 있습니다. 브라우저 설정에서 허용해 주세요'); return; }
  const cfg = db.config.firebaseConfig;
  if (cfg && online()) {
    try {
      if (!fbLoaded) fbLoaded = (async () => {
        await loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
        await loadScript('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
        if (!firebase.apps.length) firebase.initializeApp(cfg);
      })();
      await fbLoaded;
      const reg = await navigator.serviceWorker.ready;
      const opts = { serviceWorkerRegistration: reg }; if (db.config.vapidKey) opts.vapidKey = db.config.vapidKey;
      const token = await firebase.messaging().getToken(opts);
      await api('token', { email: me().email, token, device: navigator.userAgent });
      settings.pushOn = true; saveSet();
      toast('앱 알림을 켰습니다');
    } catch (e) { toast('푸시 등록 실패: ' + (e.message || e) + ' (앱이 열려 있을 때만 알림이 표시됩니다)'); }
  } else toast('알림을 켰습니다 (앱이 열려 있을 때 표시)');
  if (dlg.open) dlg.close();
  render();
}
window.enablePush = enablePush;

// ================= 보관온도 =================
const PLACE = { '-80℃': '초저온 냉동고(딥프리저)', '-20℃': '냉동고', '2–8℃': '냉장고', '실온': '실온 시약장' };
const tempClass = t => ({ '-80℃': 'c80', '-20℃': 'c20', '2–8℃': 'c4', '실온': 'rt' }[t] || 'rt');
const tempIcon = t => ({ '-80℃': '🧊', '-20℃': '❄️', '2–8℃': '🌡️', '실온': '🏠' }[t] || '🌡️');
const tempChip = t => t ? `<span class="temp ${tempClass(t)}">${tempIcon(t)} ${esc(t)}</span>` : '';
const lookupTried = new Set();
async function lookupTemp(key, name, cas, catNo) {
  if (!online() || lookupTried.has(key)) return null;
  lookupTried.add(key);
  try { const j = await api('lookup', { name, cas, catNo }); tempCache[key] = j.result; saveTemp(); return j.result; } catch { return null; }
}

// ================= 유틸 =================
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtN = n => (n === '' || n == null || isNaN(n)) ? '' : Number(n).toLocaleString('ko-KR');
const fmtTime = s => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? esc(s) : d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const squash = s => String(s || '').toUpperCase().replace(/[\s\-_.·,:;'"`]/g, '');
const keyOf = x => squash(x.catNo) || squash(x.name);
function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', 3200); }
const STATUS = { '요청': 't-info', '주문완료': 't-warn', '부분납품': 't-warn', '납품완료': 't-ok', '취소': 't-mute' };
const STATUS_LABEL = { '요청': '구입 희망', '주문완료': '주문 완료', '부분납품': '일부 납품', '납품완료': '납품 완료', '취소': '취소' };
const stTag = s => `<span class="tag ${STATUS[s] || 't-mute'}">${esc(STATUS_LABEL[s] || s)}</span>`;
const prodLine = o => esc([o.maker, o.vendor && o.vendor !== o.maker ? o.vendor : '', o.catNo && 'Cat. ' + o.catNo, o.spec].filter(Boolean).join(' · ')) + (o.kind === 'primer' ? seqHtml(o) : '');
const seqHtml = o => (o.fwd || o.rev) ? `<div class="seq">${o.fwd ? `F 5′-${esc(seqN(o.fwd))}-3′` : ''}${o.fwd && o.rev ? '<br>' : ''}${o.rev ? `R 5′-${esc(seqN(o.rev))}-3′` : ''}</div>` : '';
const daysSince = d => d ? Math.floor((new Date(today()) - new Date(d)) / 86400000) : null;

// ================= 대화상자 =================
const dlg = document.getElementById('dlg'), dlgForm = document.getElementById('dlgForm');
function openDialog(html, onSubmit, onReady) {
  dlgForm.innerHTML = html;
  dlgForm.onsubmit = e => {
    e.preventDefault();
    const v = e.submitter ? e.submitter.value : '';
    if (v === 'cancel') { dlg.close(); return; }
    if (onSubmit(Object.fromEntries(new FormData(dlgForm).entries()), v) !== false) dlg.close();
  };
  dlg.showModal(); onReady && onReady();
}
const F = (name, label, val = '', type = 'text', attrs = '', cls = '') =>
  `<label class="${cls}">${label}<input name="${name}" type="${type}" value="${esc(val)}" ${attrs}></label>`;
const datalists = () => {
  const uniq = a => [...new Set(a.filter(Boolean))].sort();
  const all = live('orders').concat(live('reagents'));
  return `<datalist id="dl-name">${uniq(all.map(x => x.name)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <datalist id="dl-maker">${uniq(all.map(x => x.maker)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <datalist id="dl-vendor">${uniq(all.map(x => x.vendor)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <datalist id="dl-loc">${uniq(live('reagents').map(x => x.location)).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
};

// ================= 화면 전환 =================
let current = 'home';
const view = document.getElementById('view');
function go(v) { current = v; render(); window.scrollTo(0, 0); }
function navHtml() {
  const req = live('orders').filter(o => o.status === '요청').length;
  const wait = live('orders').filter(o => ['주문완료', '부분납품'].includes(o.status)).length;
  const tabs = [['home', '홈'], ['order', '주문'], ['delivery', '납품확인' + (wait ? `<span class="badge">${wait}</span>` : '')], ['search', '시약검색'], ['primer', 'Primer']];
  if (isPurchaser() || isAdmin()) tabs.push(['purchase', '구매관리' + (req ? `<span class="badge">${req}</span>` : '')]);
  if (isAdmin()) tabs.push(['admin', '관리자']);
  tabs.push(['settings', '설정']);
  return tabs.map(([k, l]) => `<button data-v="${k}" class="${current === k ? 'on' : ''}">${l}</button>`).join('');
}
function render() {
  const nav = document.getElementById('nav');
  document.getElementById('who').textContent = me() ? myName() + (isPurchaser() ? ' (구매 담당)' : '') : '';
  document.getElementById('bell').style.display = me() ? '' : 'none';
  if (!me()) { nav.style.display = 'none'; renderAuth(); setSyncState(); return; }
  nav.style.display = ''; nav.innerHTML = navHtml();
  if (current === 'purchase' && !isPurchaser() && !isAdmin()) current = 'home';
  if (current === 'admin' && !isAdmin()) current = 'home';
  ({ admin: renderAdmin, home: renderHome, order: renderOrder, delivery: renderDelivery, search: renderSearch, primer: renderPrimer, purchase: renderPurchase, settings: renderSettings })[current]();
  updateBell(); setSyncState();
}
// 입력 중인 화면은 다시 그리지 않음 (동기화로 인해 입력이 지워지지 않도록)
function softRender() {
  if (dlg.open) return;
  const a = document.activeElement;
  if (a && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && view.contains(a)) {
    document.getElementById('nav').innerHTML = navHtml(); updateBell();
    if (current === 'search') renderSearchResults();
    return;
  }
  if (current === 'primer' && view.querySelector('#primerForm') && [...view.querySelectorAll('#primerForm input, #primerForm textarea')].some(i => i.value && !['qty', 'unit', 'maker', 'spec'].includes(i.name))) { document.getElementById('nav').innerHTML = navHtml(); return; }
  if (current === 'order' && view.querySelector('#orderForm') && [...view.querySelectorAll('#orderForm input')].some(i => i.value && i.name !== 'qty' && i.name !== 'unit')) { document.getElementById('nav').innerHTML = navHtml(); return; }
  render();
}

// ================= 가입 =================
function renderAuth() {
  const needServer = !settings.url || !settings.key;
  view.innerHTML = `<div class="auth">
    <div class="logo">🧪</div>
    <h2 class="title" style="text-align:center">시약관리 시작하기</h2>
    <p class="lead" style="text-align:center">잔디에서 쓰는 이메일과 같은 이메일로 가입해 주세요.<br>PC와 휴대폰에서 같은 이메일로 들어오면 같은 정보가 보입니다.</p>
    <form id="authForm" class="panel">
      <div class="grid">
        ${F('email', '이메일 (잔디 계정)', me()?.email || '', 'email', 'required autocomplete="email" placeholder="name@example.com"', 'full')}
        ${F('lastName', '성', '', 'text', 'required autocomplete="family-name" placeholder="홍"')}
        ${F('firstName', '이름', '', 'text', 'required autocomplete="given-name" placeholder="길동"')}
      </div>
      <details ${needServer ? 'open' : ''} style="margin-top:14px"><summary class="hint" style="cursor:pointer">연구실 비밀번호 · 서버 연결 ${needServer ? '(처음 한 번 입력)' : ''}</summary>
        <div class="grid" style="margin-top:10px">
          ${F('url', '서버 주소', settings.url, 'url', 'placeholder="https://script.google.com/macros/s/…/exec"', 'full')}
          ${F('key', '연구실 비밀번호 <span class="opt">(관리자가 잔디로 알려준 값)</span>', settings.key, 'text', 'autocomplete="off"', 'full')}
        </div></details>
      <div class="actions"><button class="btn pri lg" style="width:100%">가입하고 시작하기</button></div>
      <p class="hint" style="text-align:center;margin:14px 0 0"><a href="#" id="tryLocal">서버 없이 이 기기에서 체험해 보기</a></p>
    </form></div>`;
  document.getElementById('authForm').onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target).entries());
    settings.url = (d.url || '').trim(); settings.key = (d.key || '').trim(); settings.localOnly = false;
    if (!settings.url) { toast('서버 주소를 입력해 주세요'); return; }
    if (!settings.key) { toast('연구실 비밀번호를 입력해 주세요 (잔디 공지 참고)'); return; }
    const btn = e.target.querySelector('button.pri'); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 가입 중…';
    try {
      const j = await api('register', { email: d.email, lastName: d.lastName, firstName: d.firstName });
      settings.me = { email: j.user.email, lastName: j.user.lastName, firstName: j.user.firstName };
      db.config = j.config; saveDb(); saveSet();
      toast(`${myName()}님, 환영합니다`); current = 'home'; render(); pull(false);
    } catch (err) { toast('가입 실패: ' + (err.message || err)); btn.disabled = false; btn.textContent = '가입하고 시작하기'; }
  };
  document.getElementById('tryLocal').onclick = e => {
    e.preventDefault();
    const f = document.getElementById('authForm');
    const d = Object.fromEntries(new FormData(f).entries());
    if (!d.email || !d.lastName || !d.firstName) { toast('이메일과 성/이름을 입력해 주세요'); return; }
    settings.localOnly = true;
    settings.me = { email: d.email.trim().toLowerCase(), lastName: d.lastName.trim(), firstName: d.firstName.trim() };
    db.config = { purchaserEmail: settings.me.email, admins: [settings.me.email] };
    upsert('users', { id: settings.me.email, ...settings.me });
    saveDb(); saveSet(); render();
    toast('체험 모드: 이 기기에만 저장되고, 구매 담당자 화면도 보입니다');
  };
}

// ================= 홈 =================
function renderHome() {
  const os = live('orders');
  const mine = os.filter(o => o.requesterEmail === me().email && o.status !== '취소');
  const myOpen = mine.filter(o => o.status !== '납품완료').length;
  const req = os.filter(o => o.status === '요청').length;
  const wait = os.filter(o => ['주문완료', '부분납품'].includes(o.status)).length;
  const h = new Date().getHours();
  view.innerHTML = `
    <h2 class="title">${h < 12 ? '좋은 아침입니다' : h < 18 ? '안녕하세요' : '수고 많으셨습니다'}, ${esc(me().firstName || myName())}님</h2>
    <p class="lead">무엇을 하시겠어요?</p>
    <div class="home-btns">
      ${isPurchaser() || isAdmin() ? `<button class="big mgr" data-go="purchase"><span class="ic">📋</span><span><div class="t">미주문 물품 보기 · ${req}건</div><div class="d">${isPurchaser() ? '구매 담당자 전용' : '관리자 보기'}</div></span></button>` : ''}
      <button class="big" data-go="order"><span class="ic">🛒</span><span><div class="t">주문</div><div class="d">구입 희망 물품 등록${myOpen ? ` · 내 진행 ${myOpen}건` : ''}</div></span></button>
      <button class="big" data-go="delivery"><span class="ic">📦</span><span><div class="t">납품 확인</div><div class="d">명세서 사진 올리기${wait ? ` · 대기 ${wait}건` : ''}</div></span></button>
      <button class="big" data-go="search"><span class="ic">🔍</span><span><div class="t">시약 검색</div><div class="d">위치·보관온도·주문 이력</div></span></button>
      <button class="big" data-go="primer"><span class="ic">🧬</span><span><div class="t">Primer</div><div class="d">서열 주문 · 보유 primer 검색</div></span></button>
    </div>
    ${pushCard()}
    ${mine.length ? `<div class="panel"><h3>내 최근 주문</h3>${mine.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 4).map(orderItem).join('')}</div>` : ''}`;
}
function pushCard() {
  if (!('Notification' in window) || settings.localOnly) return '';
  if (Notification.permission === 'granted' && (settings.pushOn || !db.config.firebaseConfig)) return '';
  if (Notification.permission === 'denied') return '';
  return `<div class="panel" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:200px"><b>🔔 알림을 켜 주세요</b><div class="hint">${isPurchaser() ? '새 구입 희망이 등록되면' : '주문한 물품이 납품되면'} 휴대폰·PC로 알려 드립니다.</div></div><button class="btn pri" onclick="enablePush()">알림 켜기</button></div>`;
}

// ================= 주문 =================
function orderItem(o, opts = {}) {
  const dates = [o.requestedAt && `요청 ${o.requestedAt}`, o.orderedAt && `주문 ${o.orderedAt}`, o.deliveredAt && `납품 ${o.deliveredAt}`].filter(Boolean).join(' · ');
  const btns = [];
  if (o.status === '요청' && o.requesterEmail === me().email) btns.push(`<button class="btn sm" data-edit-order="${o.id}">수정</button>`, `<button class="btn sm bad" data-cancel="${o.id}">취소</button>`);
  if (opts.receive && ['요청', '주문완료', '부분납품'].includes(o.status)) btns.push(`<button class="btn sm ok" data-recv="${o.id}">받았어요</button>`);
  return `<div class="item">
    <div class="top"><div><div class="name">${esc(o.name || o.catNo)}</div><div class="meta">${prodLine(o)}</div></div>
      <div style="text-align:right">${stTag(o.status)}<div style="font-weight:700;margin-top:4px">${fmtN(o.qty)} ${esc(o.unit || '')}</div></div></div>
    <div class="meta" style="margin-top:6px">${esc(o.requesterName || userLabel(o.requesterEmail))} · ${esc(dates)}${o.purpose ? ' · ' + esc(o.purpose) : ''}</div>
    ${btns.length ? `<div class="row">${btns.join('')}</div>` : ''}</div>`;
}
function orderFormHtml(o) {
  return `<div class="grid">
      ${F('name', '제품명', o.name, 'text', 'list="dl-name" placeholder="예: DMSO, Anti-GAPDH antibody"', 'full')}
      ${F('catNo', 'Cat. No <span class="opt">(카탈로그 번호)</span>', o.catNo, 'text', 'placeholder="예: D2650"')}
      ${F('spec', '제품 규격', o.spec, 'text', 'placeholder="예: 100 mL, 25 g"')}
      ${F('maker', '생산업체', o.maker, 'text', 'list="dl-maker" placeholder="예: Sigma-Aldrich"')}
      ${F('vendor', '판매업체', o.vendor, 'text', 'list="dl-vendor" placeholder="예: OO사이언스"')}
      ${F('qty', '수량', o.qty ?? 1, 'number', 'min="0" step="any" required')}
      ${F('unit', '단위', o.unit ?? '개', 'text', 'placeholder="개, 병, box"')}
      <label class="full">용도 · 메모 <span class="opt">(선택)</span><textarea name="purpose" placeholder="예: OO 실험용, 급함">${esc(o.purpose || '')}</textarea></label>
    </div>${datalists()}
    <p class="hint" style="margin:10px 0 0">모두 적을 필요는 없습니다. <b>제품명 또는 Cat. No</b>로 어떤 제품인지 알 수 있으면 됩니다.</p>`;
}
function validOrder(d) {
  if (!d.name.trim() && !d.catNo.trim()) { toast('제품명 또는 Cat. No 중 하나는 입력해 주세요'); return false; }
  if (!d.name.trim() && !d.maker.trim() && !d.vendor.trim()) { toast('Cat. No만으로는 헷갈릴 수 있어요. 생산업체나 판매업체도 적어 주세요'); return false; }
  return true;
}
function autofillByCat(form) {
  const cat = squash(form.catNo.value); if (!cat) return;
  const src = [...live('orders'), ...live('reagents')].sort((a, b) => b.updatedAt - a.updatedAt).find(x => squash(x.catNo) === cat);
  if (!src) return;
  ['name', 'maker', 'vendor', 'spec', 'unit'].forEach(k => { if (!form[k].value && src[k]) form[k].value = src[k]; });
  toast('예전에 주문한 정보로 채웠습니다');
}
function renderOrder() {
  const mine = live('orders').filter(o => o.requesterEmail === me().email).sort((a, b) => b.updatedAt - a.updatedAt);
  const active = mine.filter(o => !['납품완료', '취소'].includes(o.status));
  const done = mine.filter(o => ['납품완료', '취소'].includes(o.status)).slice(0, 10);
  view.innerHTML = `
    <h2 class="title">🛒 구입 희망 등록</h2>
    <p class="lead">등록하면 구매 담당자${db.config.purchaserEmail ? `(${esc(userLabel(db.config.purchaserEmail))})` : ''}에게 바로 알림이 갑니다.</p>
    <form id="orderForm" class="panel">${orderFormHtml({})}
      <div id="dupBox"></div>
      <div class="actions"><button class="btn pri lg">구입 희망 등록</button></div></form>
    <div class="group-h">내 진행 중인 주문 (${active.length})</div>
    ${active.length ? active.map(o => orderItem(o)).join('') : '<div class="empty">진행 중인 주문이 없습니다</div>'}
    ${done.length ? `<div class="group-h">최근 완료</div>${done.map(o => orderItem(o)).join('')}` : ''}`;
  const f = document.getElementById('orderForm');
  const dupBox = document.getElementById('dupBox');
  const showDup = () => { const h = reagentDups(f.catNo.value, f.name.value); dupBox.innerHTML = h.length ? dupHtml(h) : ''; };
  f.catNo.addEventListener('change', () => { autofillByCat(f); showDup(); });
  f.name.addEventListener('change', showDup);
  f.onsubmit = e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f).entries());
    if (!validOrder(d)) return;
    const o = { id: uid('O'), ...trimAll(d), qty: Number(d.qty) || 1, status: '요청', requesterEmail: me().email, requesterName: myName(), requestedAt: today() };
    const save = () => { upsert('orders', o); toast(online() ? '등록했습니다. 구매 담당자에게 알림을 보냈습니다' : '등록했습니다'); renderOrder(); };
    const h = reagentDups(d.catNo, d.name);
    if (!h.length) return save();
    openDialog(`<h2>⚠️ 이미 실험실에 있는 제품입니다</h2>${dupHtml(h)}
      <p class="hint">보유 중인 제품을 먼저 확인해 주세요. 그래도 필요하면 '그래도 주문'을 누르세요.</p>
      <div class="actions"><button class="btn" value="cancel" formnovalidate>주문 안 함</button><button class="btn pri" value="go">그래도 주문</button></div>`, () => { save(); });
  };
}
const trimAll = d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
function editOrder(id) {
  const o = { ...byId('orders', id) };
  openDialog(`<h2>주문 수정</h2>${orderFormHtml(o)}
    ${isPurchaser() ? `<div class="grid" style="margin-top:12px">${F('price', '금액 (원)', o.price, 'number')}${F('poNo', '발주번호', o.poNo)}</div>` : ''}
    <div class="actions"><button class="btn" value="cancel" formnovalidate>닫기</button><button class="btn pri" value="save">저장</button></div>`,
    d => { if (!validOrder(d)) return false; Object.assign(o, trimAll(d), { qty: Number(d.qty) || 1 }); upsert('orders', o); toast('저장했습니다'); render(); },
    () => dlgForm.catNo.addEventListener('change', () => autofillByCat(dlgForm)));
}
function cancelOrder(id) {
  const o = byId('orders', id);
  if (!confirm(`'${o.name || o.catNo}' 구입 희망을 취소할까요?`)) return;
  upsert('orders', { ...o, status: '취소', canceledAt: today() }); toast('취소했습니다'); render();
}

// ================= 납품 확인 =================
let lastUpload = null;
function renderDelivery() {
  const wait = live('orders').filter(o => ['주문완료', '부분납품', '요청'].includes(o.status))
    .sort((a, b) => (a.status === '요청') - (b.status === '요청') || String(a.orderedAt || a.requestedAt).localeCompare(String(b.orderedAt || b.requestedAt)));
  const ordered = wait.filter(o => o.status !== '요청'), notYet = wait.filter(o => o.status === '요청');
  view.innerHTML = `
    <h2 class="title">📦 납품 확인</h2>
    <p class="lead">받은 물품의 거래명세서(납품서)를 사진으로 찍거나 스캔해서 올려 주세요. 글자를 읽어 해당 주문을 자동으로 납품 처리하고 주문한 사람에게 알려 줍니다.</p>
    <div class="panel">
      <label class="drop" id="drop"><input type="file" id="file" accept="image/*,application/pdf" style="display:none">
        <div class="ic">📷</div><div class="t">사진 찍기 / 파일 선택</div><div class="hint">JPG, PNG, PDF · 글자가 잘 보이게 정면에서 찍어 주세요</div></label>
      <div id="upResult">${lastUpload ? uploadResultHtml(lastUpload) : ''}</div>
    </div>
    <div class="group-h">납품 대기 중 (${ordered.length}) <span class="hint" style="font-weight:400">· 명세서가 없으면 직접 '받았어요'를 누르세요</span></div>
    ${ordered.length ? ordered.map(o => orderItem(o, { receive: true })).join('') : '<div class="empty">주문 완료된 물품이 없습니다</div>'}
    ${notYet.length ? `<details><summary class="group-h" style="cursor:pointer">아직 주문 전인 구입 희망 (${notYet.length})</summary>${notYet.map(o => orderItem(o, { receive: true })).join('')}</details>` : ''}`;
  document.getElementById('file').onchange = e => uploadFile(e.target.files[0]);
}
function uploadResultHtml(r) {
  if (r.loading) return `<p style="margin-top:14px"><span class="spinner"></span> 글자를 읽는 중입니다… (10~30초)</p>${r.preview ? `<img class="preview" src="${r.preview}">` : ''}`;
  if (r.error) return `<p style="margin-top:14px;color:var(--bad)">⚠ ${esc(r.error)}</p>`;
  const auto = r.autoDone.map(id => byId('orders', id)).filter(Boolean);
  const sug = r.suggestions.map(id => byId('orders', id)).filter(o => o && o.status !== '납품완료');
  return `<div style="margin-top:16px">
    ${auto.length ? `<h3 style="color:var(--ok)">✓ 자동 납품 처리 ${auto.length}건</h3>${auto.map(o => `<div class="item"><div class="name">${esc(o.name || o.catNo)}</div><div class="meta">${prodLine(o)} · 주문자 ${esc(o.requesterName || '')}에게 알림 보냄</div></div>`).join('')}` : ''}
    ${sug.length ? `<h3>이 물품인가요? 맞으면 눌러 주세요</h3>${sug.map(o => orderItem(o, { receive: true })).join('')}` : ''}
    ${!auto.length && !sug.length ? '<p>명세서에서 일치하는 주문을 찾지 못했습니다. 아래 목록에서 직접 \'받았어요\'를 눌러 주세요.</p>' : ''}
    <details style="margin-top:8px"><summary class="hint" style="cursor:pointer">인식된 글자 보기</summary><pre style="white-space:pre-wrap;font-family:inherit;font-size:13px;background:#f6f8fa;padding:10px;border-radius:8px">${esc(r.text || '')}</pre></details>
    ${r.fileUrl ? `<a class="hint" href="${esc(r.fileUrl)}" target="_blank" rel="noopener">구글 드라이브에 저장된 원본 보기</a>` : ''}</div>`;
}
async function toJpegBase64(file) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(file); });
  const max = 2200, s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const url = c.toDataURL('image/jpeg', 0.85);
  return { data: url.split(',')[1], preview: url, mime: 'image/jpeg' };
}
const fileToBase64 = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
async function uploadFile(file) {
  if (!file) return;
  const box = () => document.getElementById('upResult');
  if (!online()) { lastUpload = { error: '서버에 연결된 상태에서만 명세서 자동 인식을 쓸 수 있습니다. 아래에서 직접 \'받았어요\'를 눌러 주세요.' }; box().innerHTML = uploadResultHtml(lastUpload); return; }
  try {
    let payload;
    if (file.type === 'application/pdf') payload = { data: await fileToBase64(file), mime: 'application/pdf' };
    else payload = await toJpegBase64(file);
    lastUpload = { loading: true, preview: payload.preview }; box().innerHTML = uploadResultHtml(lastUpload);
    const j = await api('upload', { email: me().email, data: payload.data, mime: payload.mime, fileName: file.name.replace(/\.[^.]+$/, '') + (payload.mime === 'application/pdf' ? '.pdf' : '.jpg') });
    lastUpload = j;
    await pull(false);
    if (current === 'delivery') renderDelivery();
    toast(j.autoDone.length ? `${j.autoDone.length}건 자동 납품 처리했습니다` : '일치하는 주문을 확인해 주세요');
  } catch (e) { lastUpload = { error: '업로드 실패: ' + (e.message || e) }; if (box()) box().innerHTML = uploadResultHtml(lastUpload); }
}
function findReagentFor(o) {
  const L = live('reagents'), cat = squash(o.catNo);
  return (o.reagentId && byId('reagents', o.reagentId) && !byId('reagents', o.reagentId).deleted ? byId('reagents', o.reagentId) : null)
    || L.find(r => cat && squash(r.catNo) === cat) || L.find(r => !cat && squash(r.name) === squash(o.name));
}
function receiveOrder(id) {
  const o = byId('orders', id);
  if (o.kind === 'primer') return receivePrimer(o);
  const remain = Math.max(0, Number(o.qty || 0) - Number(o.deliveredQty || 0)) || o.qty;
  const r = findReagentFor(o);
  const t = r?.storageTemp || tempCache[keyOf(o)]?.temp || '';
  openDialog(`<h2>납품 받음</h2>
    <p><b>${esc(o.name || o.catNo)}</b><br><span class="hint">${prodLine(o)} · 주문 ${fmtN(o.qty)} ${esc(o.unit || '')} · 주문자 ${esc(o.requesterName || '')}</span></p>
    <div class="grid">
      ${F('q', '받은 수량', remain, 'number', 'min="0" step="any" required')}
      ${F('date', '받은 날', today(), 'date')}
      ${F('location', '보관 위치', r?.location || PLACE[t] || '', 'text', 'list="dl-loc" placeholder="예: 냉장고 2칸"', 'full')}
    </div>${datalists()}
    ${t ? `<p class="hint">권장 보관온도 ${tempChip(t)}</p>` : ''}
    <div class="actions"><button class="btn" value="cancel" formnovalidate>취소</button><button class="btn ok" value="ok">납품 처리</button></div>`,
    d => { applyReceive(o, Number(d.q), d.date, d.location.trim()); });
}
function applyReceive(o, q, date, location) {
  const delivered = Number(o.deliveredQty || 0) + q;
  let r = findReagentFor(o);
  if (r) r = { ...r, quantity: Number(r.quantity || 0) + q, lastDeliveredAt: date };
  else r = { id: uid('R'), name: o.name || o.catNo, maker: o.maker || '', vendor: o.vendor || '', catNo: o.catNo || '', spec: o.spec || '', quantity: q, unit: o.unit || '', createdAt: nowIso(), lastDeliveredAt: date };
  if (location) r.location = location;
  r.lastOrderedAt = o.orderedAt || o.requestedAt || '';
  const tc = tempCache[keyOf(o)];
  if (!r.storageTemp && tc?.temp) { r.storageTemp = tc.temp; r.storageSource = tc.source; }
  upsert('reagents', r);
  addLog(r, q, '납품 입고');
  upsert('orders', { ...o, deliveredQty: delivered, deliveredAt: date, receivedBy: me().email, receivedByName: myName(), reagentId: r.id, status: delivered >= Number(o.qty || 0) ? '납품완료' : '부분납품' });
  toast(`납품 처리했습니다${online() ? '. 주문자에게 알림을 보냈습니다' : ''}`);
  if (!r.storageTemp) lookupTemp(keyOf(r), r.name, r.cas, r.catNo).then(res => { if (res?.temp) { const cur = byId('reagents', r.id); upsert('reagents', { ...cur, storageTemp: res.temp, storageSource: res.source }); } });
  render();
}

// ================= 시약 검색 =================
let searchQ = '';
function renderSearch() {
  view.innerHTML = `
    <h2 class="title">🔍 실험실 시약 검색</h2>
    <p class="lead">제품명, Cat. No, 생산업체로 찾을 수 있습니다. 언제 주문·납품됐는지와 보관온도(대략적인 위치)를 알려 드립니다.</p>
    <input type="search" class="search" id="sq" placeholder="예: DMSO, D2650, Gibco" value="${esc(searchQ)}" autocomplete="off">
    <div id="results" style="margin-top:14px"></div>`;
  const sq = document.getElementById('sq');
  sq.oninput = () => { searchQ = sq.value; renderSearchResults(); };
  if (!searchQ) sq.focus();
  renderSearchResults();
}
function buildGroups(q) {
  q = q.trim().toLowerCase();
  const qs = squash(q);
  const match = x => !q || [x.name, x.maker, x.vendor, x.catNo, x.cas, x.spec, x.location].join(' ').toLowerCase().includes(q) || (qs.length >= 3 && squash(x.catNo).includes(qs));
  const groups = new Map();
  const add = (x, kind) => {
    const k = keyOf(x); if (!k) return;
    if (!groups.has(k)) groups.set(k, { key: k, reagent: null, orders: [], ref: x });
    const g = groups.get(k);
    if (kind === 'r') { g.reagent = x; g.ref = x; } else g.orders.push(x);
  };
  live('reagents').filter(match).forEach(r => add(r, 'r'));
  live('orders').filter(o => o.status !== '취소').filter(match).forEach(o => add(o, 'o'));
  // 같은 품목의 시약/주문 연결 (검색어가 한쪽에만 맞아도 함께 표시)
  groups.forEach(g => {
    if (!g.reagent) g.reagent = live('reagents').find(r => keyOf(r) === g.key) || null;
    if (g.reagent && !g.orders.length) g.orders = live('orders').filter(o => o.status !== '취소' && (o.reagentId === g.reagent.id || keyOf(o) === g.key));
  });
  return [...groups.values()].sort((a, b) => lastDate(b).localeCompare(lastDate(a)));
}
const lastDate = g => [g.reagent?.lastDeliveredAt, ...g.orders.map(o => o.deliveredAt || o.orderedAt || o.requestedAt)].filter(Boolean).sort().pop() || '';
function renderSearchResults() {
  const box = document.getElementById('results'); if (!box) return;
  const groups = buildGroups(searchQ);
  if (!groups.length) { box.innerHTML = `<div class="empty">${searchQ ? `'${esc(searchQ)}'에 해당하는 시약이 없습니다.<br><br><button class="btn pri" data-go="order">구입 희망 등록하기</button>` : '아직 등록된 시약이 없습니다. 납품이 처리되면 자동으로 쌓입니다.'}</div>`; return; }
  const shown = groups.slice(0, 40);
  box.innerHTML = `<div class="hint" style="margin-bottom:8px">${groups.length}개 품목${groups.length > 40 ? ' (상위 40개 표시)' : ''}</div>` + shown.map(groupHtml).join('');
  // 보관온도 자동 조회 (화면에 보이는 상위 품목 중 정보 없는 것)
  shown.slice(0, 6).forEach(g => {
    const x = g.reagent || g.ref;
    if (g.reagent?.storageTemp || tempCache[g.key]) return;
    lookupTemp(g.key, x.name, x.cas, x.catNo).then(res => {
      if (!res) return;
      if (g.reagent && res.temp) upsert('reagents', { ...byId('reagents', g.reagent.id), storageTemp: res.temp, storageSource: res.source });
      renderSearchResults();
    });
  });
}
function groupHtml(g) {
  const x = g.reagent || g.ref, r = g.reagent;
  const tc = tempCache[g.key];
  const temp = r?.storageTemp || tc?.temp || '';
  const src = r?.storageTemp ? (r.storageSource || '직접 입력') : tc?.source || '';
  const loading = !temp && online() && !tc && lookupTried.has(g.key);
  const place = r?.location ? esc(r.location) : temp ? `${esc(PLACE[temp] || '')} <span class="hint">(보관온도 기준 추정)</span>` : '<span class="hint">미등록</span>';
  const ords = [...g.orders].sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
  return `<div class="item">
    <div class="top"><div><div class="name">${esc(x.name || x.catNo)}</div><div class="meta">${prodLine(x)}${x.cas ? ' · CAS ' + esc(x.cas) : ''}</div></div>
      <div style="text-align:right">${temp ? tempChip(temp) : loading ? '<span class="spinner"></span>' : ''}</div></div>
    <dl class="kv">
      <dt>보관온도</dt><dd>${temp ? esc(temp) + (src ? ` <span class="hint">· ${esc(src)}</span>` : '') : loading ? '조회 중…' : (tc ? '<span class="hint">찾지 못함 · 직접 입력해 주세요</span>' : '<span class="hint">정보 없음</span>')}</dd>
      <dt>위치</dt><dd>${place}</dd>
      ${r ? `<dt>재고</dt><dd>${fmtN(r.quantity)} ${esc(r.unit || '')}</dd>` : ''}
      <dt>최근 주문</dt><dd>${ords[0] ? esc(ords[0].orderedAt || ords[0].requestedAt) + (ords[0].orderedAt ? '' : ' (요청)') : '<span class="hint">기록 없음</span>'}</dd>
      <dt>최근 납품</dt><dd>${esc(r?.lastDeliveredAt || ords.find(o => o.deliveredAt)?.deliveredAt || '') || '<span class="hint">기록 없음</span>'}</dd>
    </dl>
    ${ords.length ? `<details style="margin-top:8px"><summary class="hint" style="cursor:pointer">주문·납품 이력 ${ords.length}건</summary><ul class="timeline">
      ${ords.map(o => `<li>${stTag(o.status)} <span>${esc(o.requesterName || userLabel(o.requesterEmail))}</span>
        <span class="hint">요청 ${esc(o.requestedAt || '-')} · 주문 ${esc(o.orderedAt || '-')} · 납품 ${esc(o.deliveredAt || '-')}${o.receivedByName ? ' (' + esc(o.receivedByName) + ' 수령)' : ''}</span>
        <span class="hint">${fmtN(o.qty)} ${esc(o.unit || '')}</span></li>`).join('')}</ul></details>` : ''}
    <div class="row">
      ${r ? `<button class="btn sm" data-edit-reagent="${r.id}">위치·온도 수정</button>` : ''}
      <button class="btn sm" data-reorder="${esc(g.key)}">다시 주문</button>
    </div></div>`;
}
function editReagent(id) {
  const r = { ...byId('reagents', id) };
  const temps = ['실온', '2–8℃', '-20℃', '-80℃'];
  openDialog(`<h2>시약 정보 수정</h2>
    <div class="grid">
      ${F('name', '제품명', r.name, 'text', 'required', 'full')}
      ${F('catNo', 'Cat. No', r.catNo)}${F('cas', 'CAS 번호', r.cas)}
      ${F('maker', '생산업체', r.maker, 'text', 'list="dl-maker"')}${F('vendor', '판매업체', r.vendor, 'text', 'list="dl-vendor"')}
      ${F('spec', '규격', r.spec)}
      <label>보관온도<select name="storageTemp"><option value="">모름</option>${temps.map(t => `<option ${r.storageTemp === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      ${F('location', '보관 위치', r.location, 'text', 'list="dl-loc" placeholder="예: 냉장고 2칸, 시약장 A-3"', 'full')}
      ${F('quantity', '재고 수량', r.quantity, 'number', 'step="any" min="0"')}${F('unit', '단위', r.unit)}
      <label class="full">메모<textarea name="note">${esc(r.note || '')}</textarea></label>
    </div>${datalists()}
    <div class="actions"><button class="btn bad left" value="delete" formnovalidate>삭제</button><button class="btn" value="cancel" formnovalidate>취소</button><button class="btn pri" value="save">저장</button></div>`,
    (d, act) => {
      if (act === 'delete') { if (!confirm('이 시약 정보를 삭제할까요?')) return false; upsert('reagents', { ...r, deleted: true }); addLog(r, 0, '시약 삭제'); render(); return; }
      const before = Number(r.quantity || 0);
      const changedTemp = d.storageTemp !== (r.storageTemp || '');
      Object.assign(r, trimAll(d), { quantity: Number(d.quantity) || 0 });
      if (changedTemp) r.storageSource = '직접 입력';
      upsert('reagents', r);
      if (before !== r.quantity) addLog(r, r.quantity - before, '수량 수정');
      toast('저장했습니다'); render();
    });
}
function reorder(key) {
  const src = [...live('reagents'), ...live('orders')].filter(x => keyOf(x) === key).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  go('order');
  const f = document.getElementById('orderForm');
  ['name', 'catNo', 'maker', 'vendor', 'spec', 'unit'].forEach(k => { if (src?.[k]) f[k].value = src[k]; });
  f.qty.focus();
}

// ================= 구매 담당자 =================
const selected = new Set();
function renderPurchase() {
  const os = live('orders');
  const req = os.filter(o => o.status === '요청').sort((a, b) => String(a.requestedAt).localeCompare(String(b.requestedAt)));
  const wait = os.filter(o => ['주문완료', '부분납품'].includes(o.status)).sort((a, b) => String(a.orderedAt).localeCompare(String(b.orderedAt)));
  [...selected].forEach(id => { if (!req.find(o => o.id === id)) selected.delete(id); });
  const groups = {};
  req.forEach(o => { const k = o.vendor || o.maker || '판매업체 미정'; (groups[k] = groups[k] || []).push(o); });
  view.innerHTML = `
    <h2 class="title">📋 미주문 물품</h2>
    <p class="lead">아직 주문하지 않은 구입 희망 ${req.length}건입니다. 주문한 물품을 선택해 '주문 완료'로 바꾸면 요청자에게 알림이 갑니다.</p>
    ${req.length ? `<div class="toolbar">
        <button class="btn" id="selAll">${selected.size === req.length ? '전체 해제' : '전체 선택'}</button>
        <button class="btn" id="csv">주문 목록 엑셀 저장</button>
        <span style="flex:1"></span>
        <button class="btn pri" id="markOrdered" ${selected.size ? '' : 'disabled'}>선택 ${selected.size}건 주문 완료</button></div>
      ${Object.entries(groups).sort().map(([v, list]) => `<div class="group-h">${esc(v)} · ${list.length}건</div>
        ${list.map(o => `<div class="item"><label class="check" style="font-weight:400;color:inherit;font-size:inherit">
          <input type="checkbox" data-sel="${o.id}" ${selected.has(o.id) ? 'checked' : ''}>
          <div style="flex:1"><div class="top"><div><div class="name">${esc(o.name || o.catNo)}</div><div class="meta">${prodLine(o)}</div></div>
            <div style="text-align:right;font-weight:700;white-space:nowrap">${fmtN(o.qty)} ${esc(o.unit || '')}</div></div>
            <div class="meta">${esc(o.requesterName || '')} · ${esc(o.requestedAt || '')} (${daysSince(o.requestedAt) ?? 0}일 전)${o.purpose ? ' · ' + esc(o.purpose) : ''}</div></div></label>
          <div class="row"><button class="btn sm" data-edit-order="${o.id}">수정</button></div></div>`).join('')}`).join('')}`
      : '<div class="empty">미주문 물품이 없습니다 👍</div>'}
    <div class="group-h" style="margin-top:28px">주문 완료 · 납품 대기 (${wait.length})</div>
    ${wait.length ? wait.map(o => `<div class="item"><div class="top"><div><div class="name">${esc(o.name || o.catNo)}</div><div class="meta">${prodLine(o)}</div></div>
        <div style="text-align:right">${stTag(o.status)}<div class="meta">주문 ${esc(o.orderedAt || '')} · ${daysSince(o.orderedAt) ?? 0}일 경과</div></div></div>
        <div class="meta">${esc(o.requesterName || '')} · ${fmtN(o.qty)} ${esc(o.unit || '')}</div>
        <div class="row"><button class="btn sm ok" data-recv="${o.id}">받았어요</button><button class="btn sm" data-unorder="${o.id}">미주문으로 되돌리기</button></div></div>`).join('')
      : '<div class="empty">납품 대기 중인 물품이 없습니다</div>'}`;
  const sa = document.getElementById('selAll');
  if (sa) {
    sa.onclick = () => { if (selected.size === req.length) selected.clear(); else req.forEach(o => selected.add(o.id)); renderPurchase(); };
    document.getElementById('csv').onclick = () => exportOrders(selected.size ? req.filter(o => selected.has(o.id)) : req);
    document.getElementById('markOrdered').onclick = () => {
      if (!confirm(`${selected.size}건을 주문 완료로 처리할까요?`)) return;
      [...selected].forEach(id => upsert('orders', { ...byId('orders', id), status: '주문완료', orderedAt: today(), orderedBy: me().email }));
      toast(`${selected.size}건 주문 완료. 요청자에게 알림을 보냈습니다`); selected.clear(); render();
    };
    view.querySelectorAll('[data-sel]').forEach(cb => cb.onchange = () => { cb.checked ? selected.add(cb.dataset.sel) : selected.delete(cb.dataset.sel); const b = document.getElementById('markOrdered'); b.disabled = !selected.size; b.textContent = `선택 ${selected.size}건 주문 완료`; sa.textContent = selected.size === req.length ? '전체 해제' : '전체 선택'; });
  }
}

// ================= 관리자 =================
let adminF = { q: '', st: '' };
function renderAdmin() {
  const users = [...db.users].filter(u => !u.deleted).sort((a, b) => (a.status === 'removed') - (b.status === 'removed') || userLabel(a.email).localeCompare(userLabel(b.email), 'ko'));
  const act = users.filter(u => u.status !== 'removed'), gone = users.filter(u => u.status === 'removed');
  const cnt = e => live('orders').filter(o => o.requesterEmail === e).length;
  let os = live('orders');
  const q = adminF.q.trim().toLowerCase();
  if (q) os = os.filter(o => [o.name, o.catNo, o.maker, o.vendor, o.requesterName, o.purpose].join(' ').toLowerCase().includes(q));
  if (adminF.st) os = os.filter(o => o.status === adminF.st);
  os.sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
  const memberRow = u => `<div class="item"><div class="top"><div><div class="name">${esc(userLabel(u.email))}
      ${(db.config.admins || []).includes(u.email) ? '<span class="tag t-info">관리자</span>' : ''} ${u.email === db.config.purchaserEmail ? '<span class="tag t-warn">구매 담당</span>' : ''} ${u.status === 'removed' ? '<span class="tag t-mute">탈퇴</span>' : ''}</div>
      <div class="meta">${esc(u.email)} · 가입 ${esc(String(u.createdAt || '').slice(0, 10))} · 주문 ${cnt(u.email)}건${u.removedAt ? ' · 탈퇴 ' + esc(String(u.removedAt).slice(0, 10)) : ''}</div></div>
      <div>${(db.config.admins || []).includes(u.email) ? '' : u.status === 'removed' ? `<button class="btn sm" data-member="${esc(u.email)}" data-mst="active">복구</button>` : `<button class="btn sm bad" data-member="${esc(u.email)}" data-mst="removed">탈퇴</button>`}</div></div></div>`;
  view.innerHTML = `
    <h2 class="title">⚙️ 관리자</h2>
    <p class="lead">구성원, 구매 담당자, 전체 주문을 관리합니다.</p>
    <div class="panel"><h3>구매 담당자 지정</h3>
      <div class="toolbar"><select id="pSel"><option value="">— 지정 안 함 —</option>${act.map(u => `<option value="${esc(u.email)}" ${u.email === db.config.purchaserEmail ? 'selected' : ''}>${esc(userLabel(u.email))} · ${esc(u.email)}</option>`).join('')}</select>
      <button class="btn pri" id="pSet">지정</button></div>
      <p class="hint">지정된 사람에게 새 구입 희망 알림이 가고, '미주문 물품' 화면이 보입니다.</p></div>
    <div class="panel"><h3>구성원 (${act.length}명)</h3>
      <p class="hint" style="margin-top:-6px">졸업·퇴직한 구성원은 '탈퇴'를 누르세요. 더 이상 로그인할 수 없고, 주문 기록은 그대로 남습니다.</p>
      ${act.map(memberRow).join('') || '<div class="empty">가입한 구성원이 없습니다</div>'}
      ${gone.length ? `<details><summary class="group-h" style="cursor:pointer">탈퇴한 구성원 (${gone.length})</summary>${gone.map(memberRow).join('')}</details>` : ''}</div>
    <div class="panel"><h3>전체 주문 (${os.length})</h3>
      <div class="toolbar"><input type="search" id="aq" placeholder="제품명, 요청자, 업체 검색" value="${esc(adminF.q)}">
        <select id="ast"><option value="">전체 상태</option>${Object.keys(STATUS_LABEL).map(k => `<option value="${k}" ${adminF.st === k ? 'selected' : ''}>${STATUS_LABEL[k]}</option>`).join('')}</select>
        <button class="btn" id="aex">엑셀 저장</button></div>
      ${os.slice(0, 100).map(o => `<div class="item"><div class="top"><div><div class="name">${esc(o.name || o.catNo)}</div><div class="meta">${prodLine(o)}</div>
          <div class="meta">${esc(o.requesterName || '')} · 요청 ${esc(o.requestedAt || '-')} · 주문 ${esc(o.orderedAt || '-')} · 납품 ${esc(o.deliveredAt || '-')}</div></div>
          <div style="text-align:right">${stTag(o.status)}<div style="font-weight:700">${fmtN(o.qty)} ${esc(o.unit || '')}</div></div></div>
        <div class="row"><select data-ostatus="${o.id}" style="width:auto;padding:6px 10px;font-size:14px">${Object.keys(STATUS_LABEL).map(k => `<option value="${k}" ${o.status === k ? 'selected' : ''}>${STATUS_LABEL[k]}</option>`).join('')}</select>
          <button class="btn sm" data-edit-order="${o.id}">수정</button><button class="btn sm bad" data-del-order="${o.id}">삭제</button></div></div>`).join('') || '<div class="empty">주문이 없습니다</div>'}
      ${os.length > 100 ? '<p class="hint">최근 100건만 표시합니다. 전체는 엑셀로 저장하세요.</p>' : ''}</div>
    ${legacyPrimers().length ? `<div class="panel"><h3>Primer DB 분리</h3><p class="hint" style="margin-top:-6px">시약 목록에 섞여 있는 primer ${legacyPrimers().length}건을 Primer DB로 옮깁니다. 한 번만 하면 됩니다.</p><button class="btn pri" data-migrate-primers>Primer DB로 옮기기</button></div>` : ''}
    <div class="panel"><h3>기존 시약 목록 가져오기</h3>
      <p class="hint" style="margin-top:-6px">엑셀에서 'CSV UTF-8'로 저장한 파일을 올리면 시약 검색에 추가됩니다. 첫 줄 제목: 제품명, Cat. No, CAS, 생산업체, 판매업체, 규격, 재고, 단위, 보관온도, 위치, 분류, 메모 (일부만 있어도 됨). 이미 있는 항목(같은 제품명·Cat. No·위치)은 건너뜁니다.</p>
      <div class="toolbar"><input type="file" id="impFile" accept=".csv,text/csv"></div>
      <p class="hint" id="impMsg"></p></div>`;
  document.getElementById('pSet').onclick = async () => {
    const target = document.getElementById('pSel').value;
    if (settings.localOnly) { db.config.purchaserEmail = target; saveDb(); toast('지정했습니다'); return render(); }
    try { const j = await api('setPurchaser', { target, by: me().email }); db.config = j.config; saveDb(); toast(target ? `${userLabel(target)}님을 구매 담당자로 지정했습니다` : '구매 담당자를 해제했습니다'); render(); } catch (e) { toast('실패: ' + e.message); }
  };
  const aq = document.getElementById('aq');
  aq.oninput = () => { adminF.q = aq.value; const pos = aq.selectionStart; renderAdmin(); const n = document.getElementById('aq'); n.focus(); n.setSelectionRange(pos, pos); };
  document.getElementById('ast').onchange = e => { adminF.st = e.target.value; renderAdmin(); };
  document.getElementById('aex').onclick = () => exportOrders(os);
  document.getElementById('impFile').onchange = e => { const f = e.target.files[0]; if (f) importReagents(f); };
  view.querySelectorAll('[data-ostatus]').forEach(sel => sel.onchange = () => {
    const o = byId('orders', sel.dataset.ostatus), st = sel.value, t = today();
    const patch = { status: st };
    if (st === '주문완료' && !o.orderedAt) patch.orderedAt = t;
    if (st === '납품완료' && !o.deliveredAt) Object.assign(patch, { deliveredAt: t, deliveredQty: o.qty });
    upsert('orders', { ...o, ...patch }); toast('상태를 바꿨습니다'); renderAdmin();
  });
}
async function setMember(email, status) {
  const name = userLabel(email);
  if (status === 'removed' && !confirm(`${name}님을 탈퇴 처리할까요?\n더 이상 로그인할 수 없고, 주문 기록은 남습니다.`)) return;
  try {
    if (!settings.localOnly) { const j = await api('setMember', { target: email, status, by: me().email }); db.config = j.config; }
    const u = db.users.find(x => x.email === email);
    Object.assign(u, { status, removedAt: status === 'removed' ? nowIso() : '' });
    if (status === 'removed' && db.config.purchaserEmail === email) db.config.purchaserEmail = '';
    saveDb(); toast(status === 'removed' ? `${name}님을 탈퇴 처리했습니다` : `${name}님을 복구했습니다`); render();
  } catch (e) { toast('실패: ' + e.message); }
}

// ================= 설정 =================
function renderSettings() {
  view.innerHTML = `
    <h2 class="title">설정</h2>
    <div class="panel"><h3>내 정보</h3>
      <form id="meForm"><div class="grid">
        ${F('email', '이메일', me().email, 'email', 'disabled', 'full')}
        ${F('lastName', '성', me().lastName, 'text', 'required')}${F('firstName', '이름', me().firstName, 'text', 'required')}
      </div><div class="actions"><button class="btn bad left" type="button" id="logout">다른 계정으로 로그인</button><button class="btn pri">저장</button></div></form>
    </div>
    <div class="panel"><h3>알림</h3>
      <p>${!('Notification' in window) ? '이 브라우저는 알림을 지원하지 않습니다.' : Notification.permission === 'granted' ? (settings.pushOn ? '✓ 앱 푸시 알림이 켜져 있습니다.' : db.config.firebaseConfig ? '알림 권한은 있지만 푸시 등록이 안 되어 있습니다.' : '✓ 알림이 켜져 있습니다. (푸시 서버 설정 전에는 앱이 열려 있을 때 표시되고, 이메일로도 보내 드립니다)') : Notification.permission === 'denied' ? '알림이 차단되어 있습니다. PC는 주소창 왼쪽 자물쇠 → 알림 허용, 휴대폰은 설정 → 앱 → 시약관리 → 알림 허용으로 바꿔 주세요.' : '알림이 꺼져 있습니다.'}</p>
      ${'Notification' in window && Notification.permission !== 'denied' && !(Notification.permission === 'granted' && (settings.pushOn || !db.config.firebaseConfig)) ? '<button class="btn pri" onclick="enablePush()">알림 켜기</button>' : ''}
    </div>
    <div class="panel"><h3>구매 담당자</h3><p>${db.config.purchaserEmail ? esc(userLabel(db.config.purchaserEmail)) + ' (' + esc(db.config.purchaserEmail) + ')' : '지정되지 않음'}${isAdmin() ? ' · <a href="#" data-go="admin">관리자 메뉴에서 변경</a>' : ''}</p></div>
    <div class="panel"><h3>엑셀로 내보내기</h3>
      <div class="toolbar"><button class="btn" id="exO">주문·납품 내역</button><button class="btn" id="exR">시약 목록</button><button class="btn" id="exL">입출고 기록</button></div>
      <p class="hint">원본 데이터는 구글 드라이브의 시트에도 그대로 저장되어 있습니다.</p>
    </div>
    <div class="panel"><h3>앱으로 설치하기</h3>
      <p><b>Windows</b> · Edge 또는 Chrome에서 주소창 오른쪽의 <b>앱 설치</b> 아이콘을 누르거나, 메뉴(⋯) → 앱 → <b>이 사이트를 앱으로 설치</b>.<br>
      <b>Android</b> · Chrome 메뉴(⋮) → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>.</p>
      ${deferredInstall ? '<button class="btn pri" id="inst">지금 설치</button>' : ''}
    </div>
    <div class="panel"><h3>서버 연결</h3>
      <p class="hint">${settings.localOnly ? '체험 모드 (이 기기에만 저장)' : esc(settings.url) || '연결 안 됨'}${syncErr ? '<br>⚠ ' + esc(syncErr) : lastSync ? '<br>마지막 동기화 ' + lastSync.toLocaleTimeString('ko-KR') : ''}</p>
      <div class="toolbar"><button class="btn" id="syncNow">지금 동기화</button></div>
    </div>
    <p class="hint" style="text-align:center">시약관리 v2.0</p>`;
  document.getElementById('meForm').onsubmit = async e => {
    e.preventDefault(); const d = Object.fromEntries(new FormData(e.target).entries());
    try { if (online()) await api('register', { email: me().email, lastName: d.lastName, firstName: d.firstName }); settings.me = { ...me(), lastName: d.lastName.trim(), firstName: d.firstName.trim() }; saveSet(); toast('저장했습니다'); pull(false); render(); }
    catch (err) { toast('저장 실패: ' + err.message); }
  };
  document.getElementById('logout').onclick = () => { if (!confirm('로그아웃할까요? 이 기기의 임시 데이터가 지워집니다.')) return; settings.me = null; settings.pushOn = false; settings.localOnly = false; saveSet(); localStorage.removeItem(LS.db); localStorage.removeItem(LS.q); localStorage.removeItem(LS.seen); location.reload(); };
  document.getElementById('exO').onclick = () => exportOrders(live('orders'));
  document.getElementById('exR').onclick = () => downloadCsv(`시약목록_${today()}.csv`, [['제품명', 'Cat. No', 'CAS', '생산업체', '판매업체', '규격', '재고', '단위', '보관온도', '위치', '최근 납품', '메모'], ...live('reagents').map(r => [r.name, r.catNo, r.cas, r.maker, r.vendor, r.spec, r.quantity, r.unit, r.storageTemp, r.location, r.lastDeliveredAt, r.note])]);
  document.getElementById('exL').onclick = () => downloadCsv(`입출고기록_${today()}.csv`, [['일시', '시약', '변동', '단위', '사유', '사용자'], ...live('logs').map(l => [l.at, l.reagentName, l.change, l.unit, l.reason, l.user])]);
  document.getElementById('syncNow').onclick = async () => { await pull(true); renderSettings(); };
  const ib = document.getElementById('inst'); if (ib) ib.onclick = () => { deferredInstall.prompt(); deferredInstall = null; };
}
function exportOrders(list) {
  downloadCsv(`주문목록_${today()}.csv`, [['요청일', '제품명', 'Cat. No', '생산업체', '판매업체', '규격', '수량', '단위', '요청자', '용도/메모', '상태', '주문일', '납품일', '수령자', 'Forward 서열', 'Reverse 서열'],
    ...list.map(o => [o.requestedAt, o.name, o.catNo, o.maker, o.vendor, o.spec, o.qty, o.unit, o.requesterName, o.purpose, STATUS_LABEL[o.status] || o.status, o.orderedAt, o.deliveredAt, o.receivedByName, o.fwd, o.rev])]);
}
const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
// ---- 시약 목록 가져오기 (CSV) ----
function parseCsv(t) {
  t = t.replace(/^\uFEFF/, ''); const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}
const IMP_COLS = { '제품명': 'name', '화학물질명': 'name', '이름': 'name', 'cat. no': 'catNo', 'cat no': 'catNo', 'cat no.': 'catNo', 'cas': 'cas', 'cas no.': 'cas', '생산업체': 'maker', '회사': 'maker', 'company': 'maker', '판매업체': 'vendor', '규격': 'spec', '용량': 'spec', '재고': 'quantity', '수량': 'quantity', '단위': 'unit', '보관온도': 'storageTemp', '위치': 'location', '분류': 'category', '메모': 'note' };
const TEMP_NORM = t => { t = String(t || '').replace(/\s/g, ''); if (!t) return ''; if (/-80|초저온|딥/.test(t)) return '-80℃'; if (/-20|냉동/.test(t)) return '-20℃'; if (/2.?8|4℃|냉장/.test(t)) return '2–8℃'; if (/실온|상온|RT/i.test(t)) return '실온'; return t; };
async function importReagents(file) {
  const msg = document.getElementById('impMsg');
  try {
    const rows = parseCsv(await file.text());
    if (rows.length < 2) throw new Error('내용이 없습니다');
    const head = rows[0].map(h => IMP_COLS[String(h).trim().toLowerCase()] || IMP_COLS[String(h).trim()] || '');
    if (!head.includes('name') && !head.includes('catNo')) throw new Error("첫 줄에 '제품명' 또는 'Cat. No' 제목이 필요합니다");
    const sig = r => [squash(r.name), squash(r.catNo), squash(r.maker), String(r.location || '').trim()].join('|');
    const have = new Set(live('reagents').map(sig));
    const now = Date.now(), created = new Date().toISOString(); let add = 0, skip = 0;
    rows.slice(1).forEach((cells, i) => {
      const r = {};
      head.forEach((k, j) => { const v = String(cells[j] ?? '').trim(); if (k && v && !r[k]) r[k] = v; });
      if (!r.name && !r.catNo) return;
      if (!r.name) r.name = r.catNo;
      if (r.storageTemp) { r.storageTemp = TEMP_NORM(r.storageTemp); r.storageSource = '보유 목록'; }
      if (have.has(sig(r))) { skip++; return; }
      have.add(sig(r));
      Object.assign(r, { id: 'R' + now.toString(36) + i.toString(36) + Math.random().toString(36).slice(2, 5), createdAt: created, updatedAt: now });
      db.reagents.push(r); if (online()) queue.push({ table: 'reagents', row: r }); add++;
    });
    saveDb(); saveQ(); flush();
    const m = `${add}건 추가, ${skip}건은 이미 있어 건너뜀.` + (online() && add ? ' 서버에 저장 중입니다 (수백 건이면 몇 분 걸립니다. 앱을 닫지 말아 주세요).' : '');
    toast(m); render(); const mm = document.getElementById('impMsg'); if (mm) mm.textContent = m;
  } catch (e) { toast('가져오기 실패: ' + (e.message || e)); if (msg) msg.textContent = '가져오기 실패: ' + (e.message || e); }
}

function downloadCsv(name, rows) {
  const blob = new Blob(['﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ================= 보유 중복 확인 (시약) =================
function reagentDups(catNo, name) {
  const cat = squash(catNo), nm = squash(name);
  if (!cat && nm.length < 3) return [];
  const hit = x => cat ? squash(x.catNo) === cat : (nm && squash(x.name) === nm);
  const have = live('reagents').filter(hit).map(x => ({ src: 'have', x }));
  const ord = live('orders').filter(o => ['요청', '주문완료', '부분납품'].includes(o.status) && hit(o)).map(x => ({ src: 'order', x }));
  return [...have, ...ord];
}
function dupHtml(list) {
  return `<div class="panel" style="background:#fff8e6;border-color:#f3d48a;margin:10px 0">${list.slice(0, 6).map(({ src, x }) => src === 'have'
    ? `<div class="meta" style="color:inherit">✅ <b>보유 중</b> · ${esc(x.name || x.gene || x.catNo)}${x.location ? ' · 📍 ' + esc(x.location) : ''}${x.quantity !== undefined && x.quantity !== '' ? ' · 재고 ' + esc(x.quantity) : ''}</div>`
    : `<div class="meta" style="color:inherit">🛒 <b>주문 진행 중</b> · ${esc(x.name || x.catNo)} · ${esc(x.requesterName || '')} ${esc(STATUS_LABEL[x.status] || x.status)} (${esc(x.requestedAt || '')})</div>`).join('')}</div>`;
}

// ================= Primer =================
const seqN = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
const geneN = s => squash(String(s || '').replace(/\s*primer.*$/i, '').replace(/[_\s]\d+$/, ''));
const spN = s => { s = String(s || '').trim().toLowerCase(); if (!s) return ''; if (/hum|homo|^h$/.test(s)) return 'human'; if (/mus|mouse|^m$/.test(s)) return 'mouse'; if (/rat|^r$/.test(s)) return 'rat'; return s; };
const SPECIES = ['human', 'mouse', 'rat', '기타'];
const PRIMER_LOC = '냉동고 (primer)';
let primerQ = '', primerSp = '', primerMode = 'search';
const primerTitle = p => `${p.gene || '?'}${p.species ? ` (${p.species})` : ''}`;
function primerMatches(p, exceptId) {
  const g = geneN(p.gene), sp = spN(p.species), F = seqN(p.fwd), R = seqN(p.rev);
  const pool = [...live('primers').map(x => ({ src: 'have', x })),
    ...live('orders').filter(o => o.kind === 'primer' && ['요청', '주문완료', '부분납품'].includes(o.status)).map(x => ({ src: 'order', x }))].filter(it => it.x.id !== exceptId);
  const sameSeq = [], sameGene = [];
  pool.forEach(it => {
    const xf = seqN(it.x.fwd), xr = seqN(it.x.rev);
    const seqHit = (F.length >= 10 && (F === xf || F === xr)) || (R.length >= 10 && (R === xr || R === xf));
    const geneHit = g && geneN(it.x.gene) === g && (!sp || !spN(it.x.species) || spN(it.x.species) === sp);
    if (seqHit) sameSeq.push(it); else if (geneHit) sameGene.push(it);
  });
  return { sameSeq, sameGene };
}
function primerCard(it, compact) {
  const x = it.x, have = it.src === 'have';
  return `<div class="item"><div class="top"><div><div class="name">🧬 ${esc(primerTitle(x))}</div>
      <div class="meta">${esc([x.maker, x.spec].filter(Boolean).join(' · '))}</div>${seqHtml(x) || '<div class="meta">서열 정보 없음</div>'}</div>
      <div style="text-align:right">${have ? `<span class="tag t-ok">보유</span>${x.quantity !== undefined && x.quantity !== '' ? `<div class="meta">${esc(x.quantity)} ${esc(x.unit || '')}</div>` : ''}` : stTag(x.status)}</div></div>
    <div class="meta" style="margin-top:6px">${have ? `📍 ${esc(x.location || '위치 미입력')}${x.deliveredAt ? ' · 입고 ' + esc(x.deliveredAt) : ''}${x.requesterName ? ' · ' + esc(x.requesterName) : ''}${x.note ? ' · ' + esc(x.note) : ''}` : `${esc(x.requesterName || '')} · 요청 ${esc(x.requestedAt || '')}${x.orderedAt ? ' · 주문 ' + esc(x.orderedAt) : ''}`}</div>
    ${compact ? '' : `<div class="row">${have ? `<button class="btn sm" data-edit-primer="${x.id}">수정</button><button class="btn sm" data-reorder-primer="${x.id}">같은 서열 재주문</button>` : (x.status === '요청' && x.requesterEmail === me().email ? `<button class="btn sm bad" data-cancel="${x.id}">취소</button>` : '')}</div>`}</div>`;
}
function matchHtml(m) {
  if (!m.sameSeq.length && !m.sameGene.length) return '';
  return `${m.sameSeq.length ? `<div class="panel" style="background:#e9f7ef;border-color:#9fd8b5;margin:10px 0"><b>✅ 같은 서열의 primer가 이미 있습니다</b>${m.sameSeq.map(it => primerCard(it, true)).join('')}</div>` : ''}
    ${m.sameGene.length ? `<div class="panel" style="background:#fff8e6;border-color:#f3d48a;margin:10px 0"><b>ℹ️ 같은 유전자 primer를 보유·주문 중입니다 (서열이 다르거나 서열 정보 없음)</b>${m.sameGene.map(it => primerCard(it, true)).join('')}</div>` : ''}`;
}
function primerFormHtml(p) {
  const makers = [...new Set(['Bioneer', 'Macrogen', 'Cosmogenetech', ...live('primers').map(x => x.maker)].filter(Boolean))];
  return `<div class="grid">
    ${F('gene', '유전자 이름 (Target)', p.gene, 'text', 'required placeholder="예: GAPDH, IL-6, Tnf"')}
    <label>종<select name="species">${SPECIES.map(s => `<option ${spN(p.species) === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
    <label class="full">Forward 서열 (5′→3′)<textarea name="fwd" class="mono" rows="2" placeholder="예: ACCACAGTCCATGCCATCAC">${esc(p.fwd || '')}</textarea></label>
    <label class="full">Reverse 서열 (5′→3′)<textarea name="rev" class="mono" rows="2" placeholder="예: TCCACCACCCTGTTGCTGTA">${esc(p.rev || '')}</textarea></label>
    ${F('maker', '합성 업체', p.maker || 'Bioneer', 'text', 'list="dl-pmaker"')}
    ${F('spec', '스케일 · 정제', p.spec || '', 'text', 'placeholder="예: 25 nmol, desalting"')}
    ${F('qty', '수량 (세트)', p.qty ?? 1, 'number', 'min="1" step="1"')}
    <label class="full">용도 · 메모 <span class="opt">(선택)</span><textarea name="purpose" placeholder="예: qPCR, 앰플리콘 120 bp">${esc(p.purpose || '')}</textarea></label>
  </div><datalist id="dl-pmaker">${makers.map(m => `<option value="${esc(m)}">`).join('')}</datalist>`;
}
function renderPrimer() {
  const tabs = `<div class="toolbar"><button class="btn ${primerMode === 'search' ? 'pri' : ''}" data-pmode="search">🔍 보유 primer 검색</button><button class="btn ${primerMode === 'order' ? 'pri' : ''}" data-pmode="order">🧬 Primer 주문</button></div>`;
  if (primerMode === 'order') {
    const mine = live('orders').filter(o => o.kind === 'primer' && o.requesterEmail === me().email).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 10);
    view.innerHTML = `<h2 class="title">🧬 Primer 주문</h2>
      <p class="lead">설계한 서열을 넣으면 실험실에 같은 primer가 있는지 먼저 알려 드립니다. 등록하면 구매 담당자에게 알림이 갑니다.</p>${tabs}
      <form id="primerForm" class="panel">${primerFormHtml({})}<div id="pmatch"></div>
        <div class="actions"><button class="btn pri lg">Primer 주문 등록</button></div></form>
      ${mine.length ? `<div class="group-h">내 primer 주문</div>${mine.map(o => primerCard({ src: 'order', x: o })).join('')}` : ''}`;
    const f = document.getElementById('primerForm');
    const check = () => { document.getElementById('pmatch').innerHTML = matchHtml(primerMatches(formP(f))); };
    ['gene', 'species', 'fwd', 'rev'].forEach(n => f[n].addEventListener('change', check));
    f.onsubmit = e => { e.preventDefault(); submitPrimer(formP(f)); };
    return;
  }
  view.innerHTML = `<h2 class="title">🧬 보유 Primer</h2>
    <p class="lead">유전자 이름이나 서열 일부로 찾을 수 있습니다. 실험실 primer ${live('primers').length}건.</p>${tabs}
    <div class="toolbar"><input type="search" id="pq" placeholder="예: GAPDH, IL6, ACCACAGT…" value="${esc(primerQ)}" style="flex:1;min-width:200px">
      <select id="psp"><option value="">전체 종</option>${SPECIES.map(s => `<option ${primerSp === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <div id="pres"></div>`;
  const pq = document.getElementById('pq');
  pq.oninput = () => { primerQ = pq.value; renderPrimerResults(); };
  document.getElementById('psp').onchange = e => { primerSp = e.target.value; renderPrimerResults(); };
  renderPrimerResults();
}
function renderPrimerResults() {
  const box = document.getElementById('pres'); if (!box) return;
  const q = primerQ.trim(), qs = seqN(q), qg = geneN(q);
  const ok = x => (!primerSp || spN(x.species) === primerSp) && (!q || geneN(x.gene).includes(qg) || (qs.length >= 6 && (seqN(x.fwd).includes(qs) || seqN(x.rev).includes(qs))) || String(x.note || '').toLowerCase().includes(q.toLowerCase()));
  const have = live('primers').filter(ok).sort((a, b) => String(a.gene).localeCompare(String(b.gene), 'ko', { sensitivity: 'base' }));
  const ord = live('orders').filter(o => o.kind === 'primer' && ['요청', '주문완료', '부분납품'].includes(o.status) && ok(o));
  box.innerHTML = (ord.length ? `<div class="group-h">주문 진행 중 (${ord.length})</div>${ord.map(x => primerCard({ src: 'order', x })).join('')}` : '')
    + `<div class="group-h">보유 (${have.length})${have.length > 60 ? ' · 상위 60개 표시' : ''}</div>`
    + (have.length ? have.slice(0, 60).map(x => primerCard({ src: 'have', x })).join('') : `<div class="empty">${q ? `'${esc(q)}' primer가 없습니다.<br><br><button class="btn pri" data-pmode="order">Primer 주문하기</button>` : '등록된 primer가 없습니다.'}</div>`);
}
const formP = f => trimAll(Object.fromEntries(new FormData(f).entries()));
function submitPrimer(p) {
  if (!p.gene) { toast('유전자 이름을 입력해 주세요'); return; }
  const F_ = seqN(p.fwd), R_ = seqN(p.rev);
  if ((p.fwd && F_.length < 10) || (p.rev && R_.length < 10)) { toast('서열이 너무 짧습니다. 5′→3′ 염기서열을 확인해 주세요'); return; }
  const o = { id: uid('O'), kind: 'primer', name: `${p.gene} primer (${p.species})`, gene: p.gene, species: p.species, fwd: F_, rev: R_, maker: p.maker, vendor: p.maker, spec: p.spec, qty: Number(p.qty) || 1, unit: '세트', purpose: p.purpose,
    status: '요청', requesterEmail: me().email, requesterName: myName(), requestedAt: today() };
  const save = () => { upsert('orders', o); toast(online() ? 'Primer 주문을 등록했습니다. 구매 담당자에게 알림을 보냈습니다' : '등록했습니다'); primerMode = 'order'; renderPrimer(); };
  const m = primerMatches(p);
  if (m.sameSeq.length) return openDialog(`<h2>✅ 같은 서열의 primer가 이미 있습니다</h2>${m.sameSeq.map(it => primerCard(it, true)).join('')}
      <p class="hint">보유 중인 primer를 사용해 주세요. 꼭 새로 필요하면 '그래도 주문'을 누르세요.</p>
      <div class="actions"><button class="btn" value="cancel" formnovalidate>주문 안 함</button><button class="btn" value="go">그래도 주문</button></div>`, save);
  if (m.sameGene.length) return openDialog(`<h2>ℹ️ 같은 유전자 primer가 있습니다</h2>${m.sameGene.map(it => primerCard(it, true)).join('')}
      <p class="hint">서열이 다르면 새로 주문할 수 있습니다.</p>
      <div class="actions"><button class="btn" value="cancel" formnovalidate>주문 안 함</button><button class="btn pri" value="go">다른 서열로 추가 주문</button></div>`, save);
  save();
}
function editPrimer(id) {
  const x = { ...byId('primers', id) };
  openDialog(`<h2>Primer 정보 수정</h2>${primerFormHtml(x).replace(/<label class="">수량 \(세트\)[\s\S]*?<\/label>/, '')}
    <div class="grid" style="margin-top:12px">${F('location', '보관 위치', x.location, 'text', 'placeholder="예: 냉동고 primer Box 2"')}${F('quantity', '보유 수량', x.quantity, 'text')}${F('note', '메모', x.note, 'text', '', 'full')}</div>
    <div class="actions"><button class="btn bad" value="del" formnovalidate>삭제</button><span style="flex:1"></span><button class="btn" value="cancel" formnovalidate>닫기</button><button class="btn pri" value="save">저장</button></div>`,
    (d, v) => {
      if (v === 'del') { if (!confirm('이 primer를 목록에서 삭제할까요?')) return false; upsert('primers', { ...x, deleted: true }); render(); return; }
      Object.assign(x, { gene: d.gene.trim(), species: d.species, fwd: seqN(d.fwd), rev: seqN(d.rev), maker: d.maker.trim(), spec: d.spec.trim(), location: d.location.trim(), quantity: d.quantity.trim(), note: d.note.trim() });
      upsert('primers', x); toast('저장했습니다'); render();
    });
}
function reorderPrimer(id) {
  const x = byId('primers', id); primerMode = 'order'; renderPrimer();
  const f = document.getElementById('primerForm');
  f.gene.value = x.gene || ''; f.species.value = spN(x.species) || 'human'; f.fwd.value = x.fwd || ''; f.rev.value = x.rev || ''; if (x.maker) f.maker.value = x.maker; if (x.spec) f.spec.value = x.spec;
  document.getElementById('pmatch').innerHTML = matchHtml(primerMatches(formP(f)));
}
function findPrimerFor(o) {
  const F_ = seqN(o.fwd), R_ = seqN(o.rev);
  if (o.primerId && byId('primers', o.primerId) && !byId('primers', o.primerId).deleted) return byId('primers', o.primerId);
  if (!F_ && !R_) return null;
  return live('primers').find(x => seqN(x.fwd) === F_ && seqN(x.rev) === R_) || null;
}
function receivePrimer(o) {
  const ex = findPrimerFor(o);
  openDialog(`<h2>Primer 납품 받음</h2>
    <p><b>🧬 ${esc(primerTitle(o))}</b><br><span class="hint">${esc(o.maker || '')} · 주문자 ${esc(o.requesterName || '')}</span></p>${seqHtml(o)}
    <div class="grid">${F('date', '받은 날', today(), 'date')}${F('location', '보관 위치', ex?.location || PRIMER_LOC, 'text', 'placeholder="예: 냉동고 primer Box 2"', 'full')}</div>
    <div class="actions"><button class="btn" value="cancel" formnovalidate>취소</button><button class="btn ok" value="ok">납품 처리</button></div>`,
    d => {
      const x = ex ? { ...ex, quantity: (Number(ex.quantity) || 0) + (Number(o.qty) || 1) } : { id: uid('P'), gene: o.gene, species: o.species, fwd: seqN(o.fwd), rev: seqN(o.rev), maker: o.maker || '', spec: o.spec || '', quantity: Number(o.qty) || 1, unit: '세트', createdAt: nowIso() };
      Object.assign(x, { location: d.location.trim() || x.location || PRIMER_LOC, deliveredAt: d.date, orderedAt: o.orderedAt || o.requestedAt || '', requesterName: o.requesterName || '', orderId: o.id, note: x.note || o.purpose || '' });
      upsert('primers', x);
      upsert('orders', { ...o, deliveredQty: o.qty, deliveredAt: d.date, receivedBy: me().email, receivedByName: myName(), primerId: x.id, status: '납품완료' });
      toast(`납품 처리했습니다${online() ? '. 주문자에게 알림을 보냈습니다' : ''}`); render();
    });
}
// 관리자: 기존 시약 목록의 primer → Primer DB로 옮기기
function legacyPrimers() { return live('reagents').filter(r => r.category === 'Primer' || /\sprimer\s*\(/i.test(r.name || '')); }
function migratePrimers() {
  const list = legacyPrimers(); if (!list.length) return toast('옮길 primer가 없습니다');
  if (!confirm(`시약 목록의 primer ${list.length}건을 Primer DB로 옮길까요? (시약 검색에서는 빠지고 Primer 화면에서 보입니다)`)) return;
  const now = Date.now(); let n = 0;
  list.forEach((r, i) => {
    const m = String(r.name || '').match(/^(.*?)\s*primer\s*\((.*?)\)/i);
    const x = { id: 'P' + now.toString(36) + i.toString(36) + Math.random().toString(36).slice(2, 5), gene: (m ? m[1] : r.name).trim(), species: spN(m ? m[2] : '') || '', fwd: '', rev: '', maker: r.maker || '', spec: r.spec || '', quantity: r.quantity ?? '', unit: r.unit || '', location: r.location || PRIMER_LOC, note: r.note || '', createdAt: r.createdAt || nowIso(), updatedAt: now, fromReagent: r.id };
    db.primers.push(x); queue.push({ table: 'primers', row: x });
    const del = { ...r, deleted: true, updatedAt: now }; const k = db.reagents.findIndex(y => y.id === r.id); db.reagents[k] = del; queue.push({ table: 'reagents', row: del }); n++;
  });
  saveDb(); saveQ(); flush(); toast(`${n}건을 Primer DB로 옮겼습니다. 서버에 저장 중입니다 (창을 닫지 마세요)`); render();
}

// ================= 이벤트 =================
document.getElementById('nav').onclick = e => { const b = e.target.closest('button'); if (b) go(b.dataset.v); };
document.getElementById('homeLink').onclick = () => me() && go('home');
document.getElementById('bell').onclick = openNotices;
view.addEventListener('click', e => {
  const t = e.target, c = s => t.closest(s);
  let el;
  if ((el = c('[data-go]'))) return go(el.dataset.go);
  if ((el = c('[data-pmode]'))) { primerMode = el.dataset.pmode; if (current !== 'primer') return go('primer'); return renderPrimer(); }
  if ((el = c('[data-edit-primer]'))) return editPrimer(el.dataset.editPrimer);
  if ((el = c('[data-reorder-primer]'))) return reorderPrimer(el.dataset.reorderPrimer);
  if ((el = c('[data-migrate-primers]'))) return migratePrimers();
  if ((el = c('[data-recv]'))) return receiveOrder(el.dataset.recv);
  if ((el = c('[data-cancel]'))) return cancelOrder(el.dataset.cancel);
  if ((el = c('[data-edit-order]'))) return editOrder(el.dataset.editOrder);
  if ((el = c('[data-edit-reagent]'))) return editReagent(el.dataset.editReagent);
  if ((el = c('[data-reorder]'))) return reorder(el.dataset.reorder);
  if ((el = c('[data-member]'))) return setMember(el.dataset.member, el.dataset.mst);
  if ((el = c('[data-del-order]'))) { const o = byId('orders', el.dataset.delOrder); if (confirm(`'${o.name || o.catNo}' 주문을 삭제할까요?`)) { upsert('orders', { ...o, deleted: true }); render(); } return; }
  if ((el = c('[data-unorder]'))) { const o = byId('orders', el.dataset.unorder); upsert('orders', { ...o, status: '요청', orderedAt: '' }); return render(); }
});
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; if (current === 'settings' && me()) renderSettings(); });
window.addEventListener('online', flush);
document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(false); });
setInterval(() => { if (!document.hidden) pull(false); }, 45000);
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

// 알림을 눌러 열었을 때 해당 화면으로
const startView = new URLSearchParams(location.search).get('v');
if (['home', 'order', 'delivery', 'search', 'primer', 'purchase', 'admin', 'settings'].includes(startView)) current = startView;
render();
pull(false);
