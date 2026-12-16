/**
 * 시약관리 앱 서버 (sjfgl401@gmail.com 계정의 구글 시트에 붙이는 Apps Script)
 * 설치 방법은 '설치안내서.md'를 참고하세요.
 */

// ===== 꼭 바꿔야 하는 값 =====
const SECRET = 'change-me';                    // 앱과 서버가 공유하는 비밀번호 (config.js 의 key 와 같게)
const ADMINS = ['tglim@sejong.ac.kr'];           // 관리자(앱 주인) 이메일: 구성원 탈퇴, 구매 담당자 지정, 전체 주문 관리

// ===== 앱 푸시 알림 (Firebase 사용 시에만 채우기, 비워두면 이메일로 알림) =====
const FIREBASE_PROJECT = '';    // Firebase 프로젝트 ID (예: 'reagent-app-lab')
const FIREBASE_APP_ID = '';     // Firebase 웹 앱 ID (예: '1:4246…:web:…'). 웹 설정값은 서버가 자동으로 가져옴
const VAPID_KEY = '';           // 비워두면 Firebase 기본 키 사용
// (선택) 서비스 계정 키를 쓰려면 스크립트 속성 FCM_SERVICE_ACCOUNT 에 JSON을 넣기. 없으면 스크립트 소유자 권한으로 발송

const APP_URL = 'https://tgtg-create.github.io/reagent-app/';  // 앱 주소 (알림 메일 링크)
const SHEET_ID = '';            // 데이터 시트 ID (독립 스크립트일 때). 비워두면 이 스크립트가 붙은 시트를 사용
// ================================================

const SHEETS = { users: '사용자', reagents: '시약', orders: '주문', logs: '기록', deliveries: '납품서', notices: '알림', tokens: '알림기기', config: '설정', primers: 'Primer' };
const SYNC_TABLES = ['users', 'reagents', 'orders', 'logs', 'deliveries', 'primers'];
const WRITABLE = ['reagents', 'orders', 'logs', 'primers'];
const PENDING = ['요청', '주문완료', '부분납품'];

// ---------- 진입점 ----------
function doGet(e) {
  const p = e.parameter || {};
  if ((p.key || '') !== SECRET) return out({ ok: false, error: '비밀번호가 맞지 않습니다' });
  const email = norm(p.email);
  if (email && isRemoved(email)) return out({ ok: false, removed: true, error: '탈퇴 처리된 계정입니다. 관리자에게 문의해 주세요' });
  const data = {};
  SYNC_TABLES.forEach(t => data[t] = readAll(sheet(t)));
  data.notices = email ? readAll(sheet('notices')).filter(n => n.to === email).slice(-100) : [];
  return out({ ok: true, data: data, config: publicConfig() });
}

function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: '잘못된 요청' }); }
  if ((b.key || '') !== SECRET) return out({ ok: false, error: '비밀번호가 맞지 않습니다' });
  const action = b.action || 'rows';
  if (b.email && action !== 'register' && isRemoved(norm(b.email))) return out({ ok: false, removed: true, error: '탈퇴 처리된 계정입니다. 관리자에게 문의해 주세요' });
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    if (action === 'rows') return out(saveRows(b));
    if (action === 'register') return out(register(b));
    if (action === 'setPurchaser') return out(setPurchaser(b));
    if (action === 'setMember') return out(setMember(b));
    if (action === 'upload') return out(uploadDelivery(b));
    if (action === 'lookup') return out({ ok: true, result: lookupStorage(b.name, b.cas, b.catNo) });
    if (action === 'token') return out(saveToken(b));
    if (action === 'readNotices') return out(readNotices(b));
    return out({ ok: false, error: '알 수 없는 요청: ' + action });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  } finally { lock.releaseLock(); }
}

// ---------- 사용자 ----------
function register(b) {
  const email = norm(b.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: '이메일 형식이 올바르지 않습니다' };
  if (!b.lastName || !b.firstName) return { ok: false, error: '성과 이름을 모두 입력해 주세요' };
  const sh = sheet('users');
  const found = findRow(sh, email);
  if (found && found.obj.status === 'removed') return { ok: false, removed: true, error: '탈퇴 처리된 계정입니다. 관리자에게 문의해 주세요' };
  const user = Object.assign({}, found ? found.obj : { createdAt: new Date().toISOString() }, {
    id: email, email: email, lastName: String(b.lastName).trim(), firstName: String(b.firstName).trim(), updatedAt: Date.now()
  });
  writeRow(sh, user, true);
  return { ok: true, user: user, config: publicConfig() };
}

function setPurchaser(b) {
  if (!isAdmin(b.by)) return { ok: false, error: '관리자만 구매 담당자를 지정할 수 있습니다' };
  const target = norm(b.target);
  if (target && (!findRow(sheet('users'), target) || isRemoved(target))) return { ok: false, error: '가입한 구성원만 지정할 수 있습니다' };
  setConfig('purchaserEmail', target);
  if (target) notify([target], '구매 담당자로 지정되었습니다', '이제 앱 첫 화면에서 "미주문 물품" 버튼을 볼 수 있습니다.');
  return { ok: true, config: publicConfig() };
}

// 관리자: 구성원 탈퇴(졸업 등) / 복구
function setMember(b) {
  if (!isAdmin(b.by)) return { ok: false, error: '관리자만 할 수 있습니다' };
  const email = norm(b.target);
  if (ADMINS.map(norm).indexOf(email) >= 0) return { ok: false, error: '관리자 계정은 탈퇴시킬 수 없습니다' };
  const sh = sheet('users'); const f = findRow(sh, email);
  if (!f) return { ok: false, error: '가입하지 않은 이메일입니다' };
  const status = b.status === 'removed' ? 'removed' : 'active';
  writeRow(sh, Object.assign({}, f.obj, { status: status, removedAt: status === 'removed' ? new Date().toISOString() : '', updatedAt: Date.now() }), true, f);
  if (status === 'removed') {
    // 알림 기기 해제, 구매 담당자였다면 해제
    const tsh = sheet('tokens');
    readAll(tsh).filter(t => t.email === email).forEach(t => { const r = findRow(tsh, t.id); if (r) tsh.deleteRow(r.row); });
    if (getConfig('purchaserEmail') === email) setConfig('purchaserEmail', '');
  }
  return { ok: true, config: publicConfig() };
}

function isAdmin(email) { return ADMINS.map(norm).indexOf(norm(email)) >= 0; }
function isRemoved(email) { const f = findRow(sheet('users'), email); return !!(f && f.obj.status === 'removed'); }

function publicConfig() {
  return {
    purchaserEmail: getConfig('purchaserEmail') || '',
    admins: ADMINS.map(norm),
    firebaseConfig: getFirebaseConfig(),
    vapidKey: VAPID_KEY
  };
}

function userName(email) {
  const u = findRow(sheet('users'), norm(email));
  return u ? (u.obj.lastName || '') + (u.obj.firstName || '') : email;
}

// ---------- 데이터 저장 + 자동 알림 ----------
function saveRows(b) {
  const rows = (b.rows || []).filter(item => WRITABLE.indexOf(item.table) >= 0 && item.row && item.row.id);
  // 시약 등 대량 신규 행은 한 번에 추가 (빠르게)
  const bulk = {};
  rows.filter(item => item.table !== 'orders').forEach(item => (bulk[item.table] = bulk[item.table] || []).push(item));
  const done = new Set();
  Object.keys(bulk).forEach(t => {
    if (bulk[t].length < 5) return;
    const sh = sheet(t), last = sh.getLastRow();
    const ids = new Set(last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0])) : []);
    const fresh = bulk[t].filter(item => !ids.has(String(item.row.id)));
    if (!fresh.length) return;
    let head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
    const keys = []; fresh.forEach(item => Object.keys(item.row).forEach(k => { if (head.indexOf(k) < 0 && keys.indexOf(k) < 0) keys.push(k); }));
    if (keys.length) { sh.getRange(1, head.length + 1, 1, keys.length).setValues([keys]); head = head.concat(keys); }
    const vals = fresh.map(item => head.map(h => { const v = item.row[h]; return v === undefined || v === null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v)); }));
    const rng = sh.getRange(sh.getLastRow() + 1, 1, vals.length, head.length);
    rng.setNumberFormat('@'); rng.setValues(vals);
    fresh.forEach(item => done.add(item));
  });
  rows.forEach(item => {
    if (done.has(item)) return;
    const sh = sheet(item.table);
    const before = findRow(sh, item.row.id);
    // 남이 올린 주문 삭제는 관리자만
    if (item.table === 'orders' && String(item.row.deleted) === 'true' && before && before.obj.requesterEmail !== norm(b.email) && !isAdmin(b.email)) return;
    const written = writeRow(sh, item.row, false, before);
    if (written && item.table === 'orders') orderTriggers(before ? before.obj : null, item.row);
  });
  return { ok: true };
}

function orderTriggers(before, o) {
  const label = orderLabel(o);
  const purchaser = getConfig('purchaserEmail');
  if (!before && o.status === '요청' && purchaser) {
    notify([purchaser], '새 구입 희망: ' + label, (o.requesterName || o.requesterEmail || '') + ' · 수량 ' + (o.qty || '') + ' ' + (o.unit || ''));
  }
  if (before && before.status !== o.status) {
    if (o.status === '주문완료' && o.requesterEmail) notify([o.requesterEmail], '주문 진행: ' + label, '구매 담당자가 주문을 진행했습니다.');
    if (o.status === '납품완료' || o.status === '부분납품') {
      // 납품 알림: 주문한 사람 + 구매 담당자 (같은 사람이면 한 번만)
      const to = [o.requesterEmail, purchaser].filter(Boolean).map(norm).filter((e, i, a) => a.indexOf(e) === i);
      notify(to, (o.status === '납품완료' ? '납품 완료: ' : '일부 납품: ') + label, '주문자: ' + (o.requesterName || o.requesterEmail || '') + ' · 수령: ' + (o.receivedByName || o.receivedBy || ''));
    }
  }
}

function orderLabel(o) {
  return [o.name, o.catNo ? '(Cat. ' + o.catNo + ')' : ''].filter(String).join(' ') || '물품';
}

// ---------- 납품서 업로드 → 글자 인식 → 자동 납품 처리 ----------
function uploadDelivery(b) {
  if (!b.data) return { ok: false, error: '파일이 없습니다' };
  const folder = getFolder('시약관리_납품서');
  const mime = b.mime || 'image/jpeg';
  const fname = new Date().toISOString().slice(0, 10) + '_' + (b.fileName || 'delivery.jpg');
  const blob = Utilities.newBlob(Utilities.base64Decode(b.data), mime, fname);
  const file = folder.createFile(blob);

  // 구글 드라이브 OCR (고급 서비스 Drive 필요)
  const ocrDoc = Drive.Files.create({ name: 'OCR_' + fname, mimeType: 'application/vnd.google-apps.document', parents: [folder.getId()] }, blob, { ocrLanguage: 'ko' });
  let text = '';
  try { text = DocumentApp.openById(ocrDoc.id).getBody().getText(); }
  finally { DriveApp.getFileById(ocrDoc.id).setTrashed(true); }

  const email = norm(b.email);
  const receiverName = userName(email);
  const today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const deliveryId = 'D' + Date.now().toString(36);
  const orders = readAll(sheet('orders')).filter(o => PENDING.indexOf(o.status) >= 0 && o.deleted !== 'true');
  const T = squash(text);
  const auto = [], suggest = [];

  orders.forEach(o => {
    const cat = squash(o.catNo);
    let score = 0;
    if (cat.length >= 4 && T.indexOf(cat) >= 0) score += 10;
    const words = String(o.name || '').split(/[\s(),/\[\]]+/).map(squash).filter(w => w.length >= 3);
    if (words.length) {
      const hit = words.filter(w => T.indexOf(w) >= 0).length;
      if (hit === words.length) score += 5; else if (hit / words.length >= 0.5) score += 2;
    }
    if (o.maker && squash(o.maker).length >= 3 && T.indexOf(squash(o.maker)) >= 0) score += 1;
    if (o.vendor && squash(o.vendor).length >= 3 && T.indexOf(squash(o.vendor)) >= 0) score += 1;
    if (score >= 10) auto.push(o); else if (score >= 3) suggest.push({ order: o, score: score });
  });

  auto.forEach(o => markDelivered(o, email, receiverName, today, deliveryId));

  writeRow(sheet('deliveries'), {
    id: deliveryId, at: new Date().toISOString(), uploaderEmail: email, uploaderName: receiverName,
    fileId: file.getId(), fileUrl: file.getUrl(), matchedOrderIds: auto.map(o => o.id).join(','),
    textExcerpt: text.slice(0, 800), updatedAt: Date.now()
  }, true);

  return {
    ok: true, deliveryId: deliveryId, fileUrl: file.getUrl(), text: text.slice(0, 3000),
    autoDone: auto.map(o => o.id),
    suggestions: suggest.sort((a, b) => b.score - a.score).slice(0, 10).map(s => s.order.id)
  };
}

function markDelivered(o, email, receiverName, today, deliveryId) {
  const before = Object.assign({}, o);
  const reagent = o.kind === 'primer' ? upsertPrimerFromOrder(o, today) : upsertReagentFromOrder(o, today);
  const upd = Object.assign({}, o, {
    status: '납품완료', deliveredQty: o.qty, deliveredAt: today, receivedBy: email, receivedByName: receiverName,
    deliveryId: deliveryId, updatedAt: Date.now()
  });
  upd[o.kind === 'primer' ? 'primerId' : 'reagentId'] = reagent.id;
  writeRow(sheet('orders'), upd, true);
  writeRow(sheet('logs'), {
    id: 'L' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: new Date().toISOString(),
    reagentId: reagent.id, reagentName: reagent.name || orderLabel(o), change: o.qty || '', unit: o.unit || '',
    reason: '납품 입고 (명세서 자동 인식)', user: receiverName, updatedAt: Date.now()
  }, true);
  orderTriggers(before, upd);
}

function upsertPrimerFromOrder(o, today) {
  const sh = sheet('primers');
  const seq = s => String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
  const F = seq(o.fwd), R = seq(o.rev);
  let p = (F || R) ? readAll(sh).filter(x => x.deleted !== 'true').find(x => seq(x.fwd) === F && seq(x.rev) === R) : null;
  if (p) p = Object.assign({}, p, { quantity: (Number(p.quantity) || 0) + (Number(o.qty) || 1) });
  else p = { id: 'P' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), gene: o.gene || o.name, species: o.species || '', fwd: F, rev: R,
    maker: o.maker || '', spec: o.spec || '', quantity: Number(o.qty) || 1, unit: '세트', location: '냉동고 (primer)', createdAt: new Date().toISOString() };
  Object.assign(p, { deliveredAt: today, orderedAt: o.orderedAt || o.requestedAt || '', requesterName: o.requesterName || '', orderId: o.id, updatedAt: Date.now() });
  writeRow(sh, p, true);
  return p;
}

function upsertReagentFromOrder(o, today) {
  const sh = sheet('reagents');
  const all = readAll(sh).filter(r => r.deleted !== 'true');
  const cat = squash(o.catNo);
  let r = all.find(x => cat && squash(x.catNo) === cat) || all.find(x => !cat && squash(x.name) === squash(o.name));
  if (r) {
    r = Object.assign({}, r, { quantity: (Number(r.quantity) || 0) + (Number(o.qty) || 0), lastDeliveredAt: today, lastOrderedAt: o.orderedAt || o.requestedAt || '' });
  } else {
    r = {
      id: 'R' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: o.name || o.catNo, maker: o.maker || '', vendor: o.vendor || '',
      catNo: o.catNo || '', spec: o.spec || '', quantity: Number(o.qty) || 0, unit: o.unit || '', location: '',
      lastDeliveredAt: today, lastOrderedAt: o.orderedAt || o.requestedAt || '', createdAt: new Date().toISOString()
    };
  }
  if (!r.storageTemp) {
    try { const s = lookupStorage(r.name, r.cas, r.catNo); if (s && s.temp) { r.storageTemp = s.temp; r.storageSource = s.source; } } catch (e) {}
  }
  r.updatedAt = Date.now();
  writeRow(sh, r, true);
  return r;
}

// ---------- 보관온도 조회 (PubChem + 품목별 추정) ----------
function lookupStorage(name, cas, catNo) {
  const key = 'st:' + squash(cas || name);
  const cache = CacheService.getScriptCache();
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  let result = guessByName(name);
  if (!result) {
    const q = cas || name;
    try {
      const r1 = UrlFetchApp.fetch('https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/' + encodeURIComponent(q) + '/cids/JSON', { muteHttpExceptions: true });
      if (r1.getResponseCode() === 200) {
        const cid = JSON.parse(r1.getContentText()).IdentifierList.CID[0];
        const r2 = UrlFetchApp.fetch('https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/' + cid + '/JSON?heading=Storage+Conditions', { muteHttpExceptions: true });
        if (r2.getResponseCode() === 200) {
          const strings = [];
          (function walk(x) { if (!x || typeof x !== 'object') return; if (typeof x.String === 'string') strings.push(x.String); Object.keys(x).forEach(k => walk(x[k])); })(JSON.parse(r2.getContentText()));
          const t = classifyTemp(strings.join(' \n '));
          if (t) result = { temp: t, source: 'PubChem', note: strings.slice(0, 2).join(' / ').slice(0, 300) };
        }
        if (!result) result = { temp: '실온', source: 'PubChem (보관조건 정보 없음 · 일반 화학물질 기준 추정)', note: '' };
      }
    } catch (e) {}
  }
  if (!result) result = { temp: '', source: '찾지 못함', note: '제품 라벨이나 판매처 정보를 확인해 직접 입력해 주세요' };
  result.place = placeFor(result.temp);
  cache.put(key, JSON.stringify(result), 21600);
  return result;
}

function classifyTemp(s) {
  s = String(s || '').toLowerCase().replace(/−|–|—/g, '-');
  if (/-\s*(70|80)\s*°?\s*c|-\s*80|liquid nitrogen/.test(s)) return '-80℃';
  if (/-\s*20\s*°?\s*c|-\s*20|freez|frozen/.test(s)) return '-20℃';
  if (/2\s*(-|to|~)\s*8\s*°?\s*c|refrigerat|fridge|\b4\s*°\s*c|0\s*-\s*6\s*°?\s*c/.test(s)) return '2–8℃';
  if (/room temp|ambient|15\s*(-|to|~)\s*(25|30)|20\s*(-|to|~)\s*25|below 30|cool,? dry|dry,? cool|well-ventilated|dry place/.test(s)) return '실온';
  return '';
}

function guessByName(name) {
  const n = String(name || '').toLowerCase();
  const has = list => list.some(k => n.indexOf(k) >= 0);
  if (has(['competent cell', 'glycerol stock', '컴피턴트'])) return { temp: '-80℃', source: '품목 기준 추정', note: '' };
  if (has(['fbs', 'fetal bovine', 'serum', '혈청', 'trypsin', '트립신', 'polymerase', 'taq', 'dntp', 'primer', '프라이머', 'restriction', 'ligase', 'rnase', 'dnase', 'proteinase', 'enzyme', '효소', 'penicillin', 'streptomycin', 'pen strep', 'ampicillin', 'kanamycin', 'dtt', 'insulin', 'growth factor', 'cytokine', 'sirna', 'cdna', 'master mix', 'premix', 'reverse transcriptase', 'protease inhibitor'])) return { temp: '-20℃', source: '품목 기준 추정', note: '' };
  if (has(['antibody', '항체', 'dmem', 'rpmi', 'mem ', 'medium', 'media', '배지', 'bsa', 'elisa', 'kit', '키트', 'ecl', 'hrp', 'agar plate'])) return { temp: '2–8℃', source: '품목 기준 추정', note: '' };
  return null;
}

function placeFor(t) {
  return { '-80℃': '초저온 냉동고(딥프리저)', '-20℃': '냉동고', '2–8℃': '냉장고', '실온': '실온 시약장' }[t] || '';
}

// ---------- 알림 ----------
function notify(emails, title, body) {
  emails.filter(Boolean).map(norm).forEach(to => {
    writeRow(sheet('notices'), { id: 'N' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), to: to, title: title, body: body, at: new Date().toISOString(), read: 'false', updatedAt: Date.now() }, true);
    let pushed = 0;
    try { pushed = sendPush(to, title, body); } catch (e) {}
    if (!pushed) {
      try { MailApp.sendEmail({ to: to, subject: '[시약관리] ' + title, body: body + (APP_URL ? '\n\n앱 열기: ' + APP_URL : '') }); } catch (e) {}
    }
  });
}

function saveToken(b) {
  if (!b.token || !b.email) return { ok: false, error: '토큰 없음' };
  writeRow(sheet('tokens'), { id: String(b.token).slice(-48), email: norm(b.email), token: b.token, device: String(b.device || '').slice(0, 120), updatedAt: Date.now() }, true);
  return { ok: true };
}

function readNotices(b) {
  const sh = sheet('notices'); const email = norm(b.email); const ids = b.ids || [];
  ids.forEach(id => { const f = findRow(sh, id); if (f && f.obj.to === email) writeRow(sh, Object.assign({}, f.obj, { read: 'true', updatedAt: Date.now() }), true, f); });
  return { ok: true };
}

function sendPush(to, title, body) {
  const fb = getFirebaseConfig();
  if (!fb) return 0;
  const access = fcmAccessToken();
  if (!access) return 0;
  const sh = sheet('tokens');
  const toks = readAll(sh).filter(t => t.email === to);
  let sent = 0;
  toks.forEach(t => {
    const res = UrlFetchApp.fetch('https://fcm.googleapis.com/v1/projects/' + fb.projectId + '/messages:send', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + access, 'x-goog-user-project': fb.projectId },
      payload: JSON.stringify({ message: { token: t.token, data: { title: title, body: body, url: APP_URL || '' }, webpush: { headers: { Urgency: 'high', TTL: '86400' } } } })
    });
    const code = res.getResponseCode();
    if (code === 200) sent++;
    else if (code === 404 || code === 400) { const f = findRow(sh, t.id); if (f) sh.deleteRow(f.row); }
  });
  return sent;
}

// Firebase 웹 설정값을 관리 API로 가져와 보관 (소유자 권한)
function getFirebaseConfig() {
  if (!FIREBASE_PROJECT || !FIREBASE_APP_ID) return null;
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('FIREBASE_WEB_CONFIG');
  if (saved) { const c = JSON.parse(saved); if (c.appId === FIREBASE_APP_ID) return c; }
  const res = UrlFetchApp.fetch('https://firebase.googleapis.com/v1beta1/projects/' + FIREBASE_PROJECT + '/webApps/' + FIREBASE_APP_ID + '/config', {
    muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': FIREBASE_PROJECT }
  });
  if (res.getResponseCode() !== 200) { Logger.log('Firebase 설정 조회 실패: ' + res.getContentText()); return null; }
  const c = JSON.parse(res.getContentText());
  const cfg = { apiKey: c.apiKey, authDomain: c.authDomain, projectId: c.projectId, storageBucket: c.storageBucket, messagingSenderId: c.messagingSenderId, appId: c.appId };
  props.setProperty('FIREBASE_WEB_CONFIG', JSON.stringify(cfg));
  return cfg;
}

function fcmAccessToken() {
  const cache = CacheService.getScriptCache();
  const c = cache.get('fcm_access'); if (c) return c;
  const raw = PropertiesService.getScriptProperties().getProperty('FCM_SERVICE_ACCOUNT');
  // 서비스 계정 키가 없으면 스크립트 소유자(Firebase 프로젝트 소유자) 권한으로 보냄
  if (!raw) return ScriptApp.getOAuthToken();
  const sa = JSON.parse(raw);
  const now = Math.floor(Date.now() / 1000);
  const enc = o => Utilities.base64EncodeWebSafe(JSON.stringify(o)).replace(/=+$/, '');
  const unsigned = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeRsaSha256Signature(unsigned, sa.private_key)).replace(/=+$/, '');
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', { method: 'post', payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig } });
  const tok = JSON.parse(res.getContentText()).access_token;
  cache.put('fcm_access', tok, 3000);
  return tok;
}

// 설정 확인용: 편집기에서 이 함수를 한 번 실행하면 권한 승인 창이 뜹니다.
function 권한승인_테스트() {
  getFolder('시약관리_납품서');
  SYNC_TABLES.concat(['notices', 'tokens', 'config']).forEach(sheet);
  Logger.log('시트 준비 완료. 보관온도 조회 예시: ' + JSON.stringify(lookupStorage('Ethanol', '64-17-5')));
  Logger.log('메일 남은 할당량: ' + MailApp.getRemainingDailyQuota());
  Logger.log('Firebase 설정: ' + (getFirebaseConfig() ? '정상 (' + FIREBASE_PROJECT + ')' : '없음'));
}

// ---------- 시트 도우미 ----------
function sheet(table) {
  const ss = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  const name = SHEETS[table];
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange('A:AZ').setNumberFormat('@');
    sh.getRange(1, 1, 1, 2).setValues([table === 'config' ? ['id', 'value'] : ['id', 'updatedAt']]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readAll(sh) {
  const v = sh.getDataRange().getValues();
  if (v.length < 2) return [];
  const head = v[0];
  return v.slice(1).filter(r => r[0] !== '').map(r => {
    const o = {};
    head.forEach((h, i) => { if (h !== '') o[h] = r[i] instanceof Date ? Utilities.formatDate(r[i], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(r[i]); });
    return o;
  });
}

function findRow(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return null;
  const lastCol = sh.getLastColumn();
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      const head = sh.getRange(1, 1, 1, lastCol).getValues()[0];
      const vals = sh.getRange(i + 2, 1, 1, lastCol).getValues()[0];
      const obj = {}; head.forEach((h, j) => { if (h !== '') obj[h] = String(vals[j]); });
      return { row: i + 2, obj: obj };
    }
  }
  return null;
}

// force=false 이면 시트의 값이 더 최근일 때 덮어쓰지 않음
function writeRow(sh, row, force, found) {
  if (found === undefined) found = findRow(sh, row.id);
  if (!force && found && Number(found.obj.updatedAt || 0) > Number(row.updatedAt || 0)) return false;
  let head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
  const missing = Object.keys(row).filter(k => head.indexOf(k) < 0);
  if (missing.length) { sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]); head = head.concat(missing); }
  const values = head.map(h => row[h] === undefined || row[h] === null ? (found && found.obj[h] !== undefined ? found.obj[h] : '') : (typeof row[h] === 'object' ? JSON.stringify(row[h]) : String(row[h])));
  const r = found ? found.row : sh.getLastRow() + 1;
  const rng = sh.getRange(r, 1, 1, head.length);
  rng.setNumberFormat('@');
  rng.setValues([values]);
  return true;
}

function getConfig(k) { const f = findRow(sheet('config'), k); return f ? f.obj.value : ''; }
function setConfig(k, v) { writeRow(sheet('config'), { id: k, value: v }, true); }

function getFolder(name) {
  const it = DriveApp.getFoldersByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFolder(name);
}

const norm = s => String(s || '').trim().toLowerCase();
const squash = s => String(s || '').toUpperCase().replace(/[\s\-_.·,:;'"`]/g, '');
function out(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

// 관리자에게 테스트 알림 1건 보내기 (실행 로그에 결과 표시)
function 알림_테스트() {
  const to = ADMINS[0];
  const n = sendPush(to, '알림 테스트', '시약관리 앱 알림이 정상적으로 도착했습니다.');
  Logger.log('푸시 성공 기기 수: ' + n);
}
