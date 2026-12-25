/* ================= 授权码管理后台 + 跨设备线上码库校验（模块增强） ================= */
const INLINE_AUTH_CODES = __AUTH_CODES_JSON__;
const AA_LEDGER_KEY = 'sywl_auth_admin_ledger_v1';
const AA_USES_KEY = 'sywl_code_uses_v1';
const AA_REMOTE_CACHE_KEY = 'sywl_auth_remote_cache_v1';
const AA_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // 去掉易混淆的 0/O/1/I/L
const AA_PRESETS_DAYS = 30;
let AA_REMOTE = aaNormPack(INLINE_AUTH_CODES);
let AA_FETCH = { loading:false, ok:null, at:0, err:'' };
let AA_FAIL = { n:0, until:0 };
let AA_UI = {
  q:'', status:'all', page:1, pageSize:20,
  form:{ count:'1', prefix:'SY', note:'', maxUses:'1', validType:'days', validDays:'30', fixedDate:'', customCode:'' },
  lastNew:[]
};

function aaNormPack(j){
  if(!j || typeof j !== 'object') return {version:1, updatedAt:0, legacyEnabled:true, items:[], revoked:[]};
  return {
    version:1,
    updatedAt:Number(j.updatedAt)||0,
    legacyEnabled: j.legacyEnabled === undefined ? true : !!j.legacyEnabled,
    items: Array.isArray(j.items) ? j.items.filter(x=>x && typeof x.h === 'string') : [],
    revoked: Array.isArray(j.revoked) ? j.revoked.filter(x=>typeof x === 'string') : []
  };
}
function aaLoadLedger(){
  try{
    const j = JSON.parse(localStorage.getItem(AA_LEDGER_KEY) || 'null');
    if(j && Array.isArray(j.codes)){
      return { version:1, settings:Object.assign({legacyEnabled:true}, j.settings||{}), deleted:Array.isArray(j.deleted)?j.deleted:[], codes:j.codes };
    }
  }catch(e){}
  return { version:1, settings:{legacyEnabled:true}, deleted:[], codes:[] };
}
function aaSaveLedger(l){
  try{ localStorage.setItem(AA_LEDGER_KEY, JSON.stringify(l)); }catch(e){ toast('浏览器本地存储空间不足，请先备份并清理旧码'); }
}
function aaLoadUses(){
  try{ return JSON.parse(localStorage.getItem(AA_USES_KEY) || '{}') || {}; }catch(e){ return {}; }
}
function aaSaveUses(u){ try{ localStorage.setItem(AA_USES_KEY, JSON.stringify(u)); }catch(e){} }
function aaNormCode(s){ return String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,''); }
function aaHashCode(s){ return sha256(aaNormCode(s)); }
function aaRandChars(n){
  const arr = new Uint32Array(n);
  if(window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
  else for(let i=0;i<n;i++) arr[i] = Math.floor(Math.random()*4294967296);
  let out = '';
  for(let i=0;i<n;i++) out += AA_ALPHABET[arr[i] % AA_ALPHABET.length];
  return out;
}
function aaGenCode(prefix){
  const p = (prefix || 'SY').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,6) || 'SY';
  return p + '-' + aaRandChars(4) + '-' + aaRandChars(4);
}
function aaFmtDate(ts){
  if(!ts) return '—';
  const d = new Date(ts);
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
function aaFmtTime(ts){
  if(!ts) return '—';
  const d = new Date(ts);
  return aaFmtDate(ts) + ' ' + String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
}
function aaIsLegacyHash(h){
  return AUTH_CODES.some(x=> (x.hash && x.hash === h) || (x.code && sha256(aaNormCode(x.code)) === h));
}
function aaLegacyEnabled(){
  const l = aaLoadLedger();
  if(AA_REMOTE && AA_FETCH.ok && typeof AA_REMOTE.legacyEnabled === 'boolean') return AA_REMOTE.legacyEnabled;
  if(AA_REMOTE && typeof AA_REMOTE.legacyEnabled === 'boolean' && AA_REMOTE.updatedAt > 0) return AA_REMOTE.legacyEnabled;
  return l.settings.legacyEnabled !== false;
}
function isCodeRevokedOnline(h){
  if(!h || !AA_REMOTE) return false;
  if(AA_REMOTE.revoked.indexOf(h) >= 0) return true;
  const r = AA_REMOTE.items.find(x=>x.h === h);
  if(r && r.a === false) return true;
  if(AA_REMOTE.legacyEnabled === false && aaIsLegacyHash(h)) return true;
  return false;
}

/* ---- 会话与登录增强（覆盖前面的同名函数，追加 role / ch / 自定义到期时间） ---- */
function getSession(){
  try{
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if(!raw) return null;
    const s = JSON.parse(raw);
    if(!s || !s.u || !s.exp || s.exp < Date.now()){ localStorage.removeItem(AUTH_STORAGE_KEY); return null; }
    if(s.via === 'code' && s.ch && isCodeRevokedOnline(s.ch)){
      localStorage.removeItem(AUTH_STORAGE_KEY); return null;
    }
    return s;
  }catch(e){ return null; }
}
function saveSession(u, name, via, extra){
  extra = extra || {};
  const obj = { u, name, via:via||'account', ts:Date.now(), exp:extra.exp || (Date.now()+AUTH_TTL) };
  if(extra.role) obj.role = extra.role;
  if(extra.ch) obj.ch = extra.ch;
  try{ localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(obj)); }catch(e){}
}
function isAdmin(){
  const s = getSession();
  return !!(s && (s.role === 'admin' || s.u === 'admin'));
}
function renderUserChip(){
  const box = $('#userWrap'); if(!box) return;
  const ses = getSession();
  const adminShortcut = isAdmin() ? '' : `<button class="u-chip u-chip-adm" onclick="goAdmin()" title="进入授权码管理后台（站长专用）">${icon('lock',14)}<span class="u-txt">管理后台</span></button>`;
  if(ses){
    box.innerHTML = adminShortcut + `<button class="u-chip authed" onclick="toggleUserMenu(event)" title="当前已登录：${esc(ses.name||ses.u)}">${icon('user',15)}<span class="u-txt">${esc(ses.name||ses.u)}</span></button>
      <div class="u-menu" id="uMenu">
        <div class="u-menu-h"><b>${esc(ses.name||ses.u)}</b><span>✓ 已解锁全站内容${isAdmin() ? ' · 管理员' : ''}</span></div>
        <button onclick="goAdmin()" style="color:#D94A00;font-weight:700;background:#FFF5EC">${icon('lock',14)} 授权码管理后台</button>
        <button onclick="goModule('新手养号')">${icon('book',14)} 去学习新手养号模块</button>
        <button onclick="logoutAuth()">${icon('arrowR',14)} 退出登录（切换为访客）</button>
      </div>`;
  }else{
    box.innerHTML = adminShortcut + `<button class="u-chip guest" onclick="openLoginModal()" title="登录或开通会员权限">${icon('lock',14)}<span class="u-txt">访客 · 登录</span></button>`;
  }
}
function switchLoginTab(t){
  loginTab = (t === 'code' || t === 'admin') ? t : 'pwd';
  $('#ltabPwd').classList.toggle('on', loginTab==='pwd');
  $('#ltabCode').classList.toggle('on', loginTab==='code');
  const la = $('#ltabAdmin'); if(la) la.classList.toggle('on', loginTab==='admin');
  $('#lpanePwd').style.display = loginTab==='pwd' ? '' : 'none';
  $('#lpaneCode').style.display = loginTab==='code' ? '' : 'none';
  const pa = $('#lpaneAdmin'); if(pa) pa.style.display = loginTab==='admin' ? '' : 'none';
  $('#loginErr').style.display = 'none';
  $('#loginSubmitBtn').textContent = loginTab==='code' ? '验证授权码并开通' : (loginTab==='admin' ? '登录并进入授权码后台' : '登录并解锁');
}
function submitLogin(){
  if(loginTab==='admin') doAdminLogin();
  else if(loginTab==='code') doCodeLogin();
  else doLogin();
}
function doAdminLogin(){
  const p = ($('#inAdminPwd') && $('#inAdminPwd').value) || '';
  if(!p){ showLoginErr('请输入管理员密码'); return; }
  const adminUser = AUTH_USERS.find(x=> x.role === 'admin' || x.u === 'admin');
  const h = sha256(p);
  const ok = adminUser && ((adminUser.hash && adminUser.hash === h) || (adminUser.p && sha256(adminUser.p) === h));
  if(!ok){ showLoginErr('管理员密码不正确，请核对后重试'); return; }
  onLoginSuccess(adminUser.u || 'admin', adminUser.name || '站长管理员', 'account', { role:'admin' });
  S.view = 'admin'; S.module = null; S.section = null; S.item = null; S.q = '';
  $('#q').value = ''; $('#searchBox').classList.remove('hasq');
  syncAll(true);
}
function onLoginSuccess(u, name, via, extra){
  saveSession(u, name, via, extra);
  closeLoginModal();
  renderUserChip();
  toast(extra && extra.role === 'admin' ? '管理员登录成功，可在右上角菜单进入授权码后台' : '登录成功，已解锁全站全部内容');
  syncAll(false);
}
function doLogin(){
  const u = ($('#inUser').value || '').trim();
  const p = $('#inPwd').value || '';
  if(!u || !p){ showLoginErr('请输入账号和密码'); return; }
  const h = sha256(p);
  const found = AUTH_USERS.find(x=> x.u === u && ((x.hash && x.hash === h) || (x.p && sha256(x.p) === h)));
  if(!found){ showLoginErr('账号或密码不正确，请核对后重试'); return; }
  const role = found.role || (found.u === 'admin' ? 'admin' : '');
  onLoginSuccess(found.u, found.name || found.u, 'account', role ? {role} : undefined);
}
async function doCodeLogin(){
  const now = Date.now();
  if(AA_FAIL.until > now){ showLoginErr('尝试次数过多，请 ' + Math.ceil((AA_FAIL.until - now)/1000) + ' 秒后再试'); return; }
  const raw = ($('#inCode').value || '').trim();
  if(!raw){ showLoginErr('请输入会员授权码'); return; }
  if(aaNormCode(raw).length < 4){ showLoginErr('授权码格式不正确，请核对后重试'); return; }
  const btn = $('#loginSubmitBtn');
  const oldTxt = btn.textContent;
  btn.disabled = true; btn.textContent = '正在核验授权码…';
  try{
    await Promise.race([
      ensureRemoteAuthCodes(true),
      new Promise(r=>setTimeout(r, 3500))
    ]);
  }finally{
    btn.disabled = false; btn.textContent = oldTxt;
  }
  const h = aaHashCode(raw);
  const hr = sha256(raw);
  const remoteRevoked = AA_REMOTE && (AA_REMOTE.revoked.indexOf(h) >= 0 || AA_REMOTE.revoked.indexOf(hr) >= 0);
  const remoteIt = AA_REMOTE ? AA_REMOTE.items.find(x=>x.h === h || x.h === hr) : null;
  if(remoteRevoked || (remoteIt && remoteIt.a === false)){
    showLoginErr('该授权码已被管理员作废，如有疑问请联系微信 ' + WX_CONTACT); return;
  }

  const ledger = aaLoadLedger();
  const localIt = ledger.codes.find(x=>x.hash === h || x.hash === hr);
  if(localIt && localIt.active === false){
    showLoginErr('该授权码已被管理员作废，如有疑问请联系微信 ' + WX_CONTACT); return;
  }

  // 统一有效期/次数规则：本机台账优先，其次线上码库
  const rule = localIt ? { m:localIt.maxUses, d:localIt.validDays||0, u:localIt.fixedUntil||null, name:localIt.name }
    : (remoteIt ? { m:Number(remoteIt.m)||0, d:Number(remoteIt.d)||0, u:remoteIt.u||null, name:remoteIt.n } : null);

  if(rule){
    if(rule.u && rule.u < Date.now()){
      showLoginErr('该授权码已于 ' + aaFmtDate(rule.u) + ' 到期，请联系管理员续期或更换'); return;
    }
    const prevSes = getSession();
    const alreadyActive = prevSes && prevSes.via === 'code' && prevSes.ch === h && prevSes.exp > Date.now();
    const usesMap = aaLoadUses();
    const used = Number(usesMap[h] || 0);
    if(!alreadyActive && rule.m > 0 && used >= rule.m){
      AA_FAIL.n++;
      if(AA_FAIL.n >= 6) AA_FAIL.until = Date.now() + 30000;
      showLoginErr('该授权码的使用次数已达上限（限 ' + rule.m + ' 次）。如需更换设备或增购次数，请联系管理员微信 ' + WX_CONTACT); return;
    }
    let exp;
    if(rule.u) exp = rule.u;
    else if(rule.d > 0) exp = alreadyActive ? prevSes.exp : Date.now() + rule.d * 86400000;
    else exp = Date.now() + 100 * 365 * 86400000;

    if(!alreadyActive){
      usesMap[h] = used + 1;
      aaSaveUses(usesMap);
      if(localIt){
        localIt.uses = localIt.uses || [];
        localIt.uses.push({ at:Date.now(), exp, label:'本机激活' });
        localIt.lastUsedAt = Date.now();
        aaSaveLedger(ledger);
      }
    }
    AA_FAIL = { n:0, until:0 };
    saveSession('code_' + h.slice(0,12), rule.name || '授权会员', 'code', { ch:h, exp });
    closeLoginModal();
    renderUserChip();
    toast('授权成功！有效期至 ' + (rule.u || rule.d > 0 ? aaFmtDate(exp) : '长期'));
    syncAll(false);
    return;
  }

  // 旧版内置授权码（AUTH_CODES）
  const legacy = AUTH_CODES.find(x=> (x.hash && (x.hash === hr || x.hash === h)) || (x.code && aaNormCode(x.code) === aaNormCode(raw)));
  if(legacy){
    if(!aaLegacyEnabled()){
      showLoginErr('旧版通用授权码已停用，请联系管理员获取新授权码（微信 ' + WX_CONTACT + '）'); return;
    }
    const lch = legacy.hash || sha256(aaNormCode(legacy.code || raw));
    onLoginSuccess('code_legacy_' + lch.slice(0,10), legacy.name || '授权会员', 'code', { ch:lch });
    return;
  }

  AA_FAIL.n++;
  if(AA_FAIL.n >= 6){ AA_FAIL.until = Date.now() + 30000; AA_FAIL.n = 0; }
  showLoginErr('授权码无效，请核对字母数字（不区分大小写、短横线可省略）；如刚购买请联系微信 ' + WX_CONTACT);
}

/* ---- 线上码库（auth_codes.json）拉取：客户刷新即可拿到最新生成/作废结果 ---- */
function initRemoteAuthCodes(){
  ensureRemoteAuthCodes(false);
}
function ensureRemoteAuthCodes(force){
  if(AA_FETCH.loading) return AA_FETCH.promise || Promise.resolve();
  if(!force && AA_FETCH.ok && (Date.now() - AA_FETCH.at) < 5*60*1000) return Promise.resolve();
  if(location.protocol === 'file:'){ AA_FETCH.err = '本地文件模式使用内置码库'; return Promise.resolve(); }
  AA_FETCH.loading = true;
  const prevAuth = isAuthed();
  AA_FETCH.promise = (async ()=>{
    try{
      const u = new URL('auth_codes.json', location.href);
      u.searchParams.set('t', String(Date.now()));
      const ctrl = new AbortController();
      const timer = setTimeout(()=>ctrl.abort(), 12000);
      const resp = await fetch(u.href, { cache:'no-store', signal:ctrl.signal });
      clearTimeout(timer);
      if(!resp.ok) throw new Error('HTTP ' + resp.status);
      const j = await resp.json();
      AA_REMOTE = aaNormPack(j);
      AA_FETCH = { loading:false, ok:true, at:Date.now(), err:'' };
      try{ localStorage.setItem(AA_REMOTE_CACHE_KEY, JSON.stringify({at:Date.now(), data:AA_REMOTE})); }catch(e){}
      if(prevAuth && !isAuthed()){
        toast('当前授权已被管理员作废，已切换为访客模式');
        renderUserChip();
        if(S.view !== 'home'){ S.view='home'; S.item=null; S.module=null; S.q=''; $('#q').value=''; }
        syncAll(false);
      }else{
        renderUserChip();
        if(S.view === 'admin' && isAdmin()) renderMain(false);
      }
    }catch(e){
      AA_FETCH.loading = false; AA_FETCH.ok = false; AA_FETCH.err = String(e && e.message || e || '网络异常');
      // 离线兜底：7 天内的缓存规则
      if(!AA_REMOTE.items.length && !AA_REMOTE.revoked.length){
        try{
          const c = JSON.parse(localStorage.getItem(AA_REMOTE_CACHE_KEY) || 'null');
          if(c && c.data && (Date.now() - c.at) < 7*86400000){ AA_REMOTE = aaNormPack(c.data); }
        }catch(_e){}
      }
      if(!AA_FETCH._retried){
        AA_FETCH._retried = true;
        setTimeout(()=>{
          AA_FETCH._retried = false;
          AA_FETCH.loading = false; AA_FETCH.at = 0;
          ensureRemoteAuthCodes(true);
        }, 5000);
      }
    }finally{
      AA_FETCH.loading = false;
    }
  })();
  return AA_FETCH.promise;
}

/* ---- 后台入口与访问门禁 ---- */
function goAdmin(){
  const um = $('#uMenu'); if(um) um.classList.remove('on');
  S.view = 'admin'; S.module = null; S.section = null; S.item = null; S.q = '';
  $('#q').value = ''; $('#searchBox').classList.remove('hasq');
  syncAll(true);
  if(!isAdmin()) openAdminLogin();
}
function openAdminLogin(){
  const wasOpen = $('#loginMask').classList.contains('on');
  openLoginModal('admin');
  const p0 = $('#inAdminPwd'); if(p0 && !wasOpen) p0.value = '';
  setTimeout(()=>{ const p = $('#inAdminPwd'); if(p) p.focus(); }, 100);
}
function logoutThenAdminLogin(){
  try{ localStorage.removeItem(AUTH_STORAGE_KEY); }catch(e){}
  renderUserChip();
  S.view = 'admin'; syncAll(false);
  openAdminLogin();
}
function renderAdminGate(){
  const ses = getSession();
  return `<div class="aa-gate">
    <div class="m-ico">${icon('lock',30)}</div>
    <h2>授权码管理后台</h2>
    <p>${ses ? '当前登录的是「' + esc(ses.name||ses.u) + '」会员账号，只有站长管理员账号才能进入后台。' : '本页面仅对站长管理员开放。请使用管理员账号登录（不是客户授权码），登录后即可在线生成、作废与管理授权码。'}</p>
    <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
      <button class="aa-btn pri" style="padding:10px 20px;font-size:14px" onclick="${ses ? 'logoutThenAdminLogin()' : 'openAdminLogin()'}">${icon('user',15)} ${ses ? '切换为管理员账号登录' : '管理员账号登录'}</button>
      <button class="aa-btn" style="padding:10px 18px;font-size:14px" onclick="goHome()">返回成长首页</button>
    </div>
  </div>`;
}

/* ---- 台账与线上规则合并视图 ---- */
function aaEffectiveActive(c){
  const r = AA_REMOTE ? AA_REMOTE.items.find(x=>x.h === c.hash) : null;
  const rRev = AA_REMOTE && AA_REMOTE.revoked.indexOf(c.hash) >= 0;
  return c.active !== false && !(r && r.a === false) && !rRev;
}
function aaAllRows(){
  const l = aaLoadLedger();
  const rows = l.codes.map(c=>({
    hash:c.hash, code:c.code, note:c.note||'', name:c.name||'会员授权',
    maxUses:Number(c.maxUses)||0, localUsed:(c.uses||[]).length,
    validDays:Number(c.validDays)||0, fixedUntil:c.fixedUntil||null,
    active:aaEffectiveActive(c), localActive:c.active!==false, createdAt:c.createdAt||0,
    isLocal:true, lastUsedAt:c.lastUsedAt||0
  }));
  const localHashes = new Set(rows.map(r=>r.hash));
  (AA_REMOTE ? AA_REMOTE.items : []).forEach(it=>{
    if(!localHashes.has(it.h)){
      const rRev = AA_REMOTE.revoked.indexOf(it.h) >= 0;
      rows.push({
        hash:it.h, code:'', note:'', name:it.n || '会员授权',
        maxUses:Number(it.m)||0, localUsed:0,
        validDays:Number(it.d)||0, fixedUntil:it.u||null,
        active:it.a!==false && !rRev, localActive:it.a!==false, createdAt:0,
        isLocal:false, lastUsedAt:0
      });
    }
  });
  rows.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  return rows;
}
function aaRowStatus(r){
  if(!r.active) return {cls:'off', txt:'已作废', key:'revoked'};
  if(r.fixedUntil && r.fixedUntil < Date.now()) return {cls:'exp', txt:'已过期', key:'usedup'};
  if(r.maxUses > 0 && r.localUsed >= r.maxUses) return {cls:'used', txt:'本机次数已满', key:'usedup'};
  return {cls:'ok', txt:'可用中', key:'active'};
}
function aaValidRuleText(r){
  if(r.fixedUntil) return '固定至 ' + aaFmtDate(r.fixedUntil);
  if(r.validDays > 0) return '激活后 ' + r.validDays + ' 天';
  return '长期有效';
}

/* ---- 后台主页面渲染 ---- */
function renderAdminPage(){
  const l = aaLoadLedger();
  const rows = aaAllRows();
  const st = { total:rows.length, active:0, off:0, used:0, uses:0 };
  rows.forEach(r=>{ const s = aaRowStatus(r).key; if(s==='active') st.active++; else if(s==='revoked') st.off++; else st.used++; st.uses += r.localUsed; });

  const f = AA_UI.form;
  const q = AA_UI.q.trim().toLowerCase();
  let filtered = rows.filter(r=>{
    if(AA_UI.status !== 'all' && aaRowStatus(r).key !== AA_UI.status) return false;
    if(q && !((r.code||'').toLowerCase().includes(q) || (r.note||'').toLowerCase().includes(q) || r.hash.toLowerCase().startsWith(q))) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / AA_UI.pageSize));
  if(AA_UI.page > totalPages) AA_UI.page = totalPages;
  const pageRows = filtered.slice((AA_UI.page-1)*AA_UI.pageSize, AA_UI.page*AA_UI.pageSize);

  const fetchStatus = AA_FETCH.loading ? '正在拉取线上码库…'
    : (AA_FETCH.ok ? '线上码库连接正常（' + aaFmtTime(AA_FETCH.at) + ' 拉取）'
    : (AA_FETCH.err ? '暂未连上线上码库：' + AA_FETCH.err + '（使用内置/缓存规则）' : '尚未拉取线上码库'));

  const trHtml = pageRows.length ? pageRows.map(r=>{
    const s = aaRowStatus(r);
    const codeCell = r.isLocal
      ? `<div class="aa-code" data-act="copy" data-h="${r.hash}" title="点击复制授权码">${esc(r.code)}</div>`
      : `<div class="aa-code" style="cursor:default;font-size:12px;font-weight:600;color:var(--ink3)" title="该码由其他设备生成，本机只保存哈希规则，不存明文">线上码 ${r.hash.slice(0,8).toUpperCase()}…</div>`;
    const noteCell = r.isLocal
      ? `<div style="max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.note||'点击编辑备注')}">${esc(r.note||'—')}</div>`
      : `<div style="color:var(--muted);font-size:12px">其他设备生成</div>`;
    const ops = [];
    if(r.isLocal) ops.push(`<button class="aa-btn sm" data-act="copy" data-h="${r.hash}">复制</button>`);
    ops.push(`<button class="aa-btn sm ${r.active?'danger':''}" data-act="${r.active?'revoke':'restore'}" data-h="${r.hash}">${r.active?'作废':'恢复'}</button>`);
    ops.push(`<button class="aa-btn sm" data-act="extend" data-h="${r.hash}" title="在现有有效期基础上延长 30 天">+30天</button>`);
    if(r.isLocal){
      ops.push(`<button class="aa-btn sm" data-act="note" data-h="${r.hash}">备注</button>`);
      ops.push(`<button class="aa-btn sm danger" data-act="del" data-h="${r.hash}" title="从后台与线上码库移除">删除</button>`);
    }
    return `<tr>
      <td>${codeCell}</td>
      <td>${noteCell}</td>
      <td>${r.localUsed} / ${r.maxUses>0 ? r.maxUses : '不限'}</td>
      <td style="white-space:nowrap">${aaValidRuleText(r)}</td>
      <td><span class="aa-tag ${s.cls}">${s.txt}</span></td>
      <td style="white-space:nowrap;font-size:12px;color:var(--ink3)">${r.createdAt ? aaFmtDate(r.createdAt) : '线上同步'}</td>
      <td><div class="aa-ops">${ops.join('')}</div></td>
    </tr>`;
  }).join('') : `<tr><td colspan="7" class="aa-empty">${rows.length ? '没有符合筛选条件的授权码' : '还没有生成授权码。在上方「生成授权码」卡片点一下即可批量生成。'}</td></tr>`;

  return `<div class="aa-wrap" id="aaRoot">
    <div class="aa-head">
      <div>
        <h1>${icon('lock',22)} 授权码管理后台 <span class="aa-badge">管理员专属</span> <span class="aa-badge blue">本机台账 + 线上码库同步</span></h1>
        <p class="aa-sub">在这里生成短授权码发给客户（格式如 SY-8K3M-9Q2X）。生成/作废后点「导出线上码库」把 auth_codes.json 上传到网站根目录，客户在任意手机或电脑联网即可使用或立即失效。</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="aa-btn pri" data-act="export-online">${icon('arrowR',14)} 导出线上码库</button>
        <button class="aa-btn" data-act="export-csv">导出 CSV 台账</button>
        <button class="aa-btn" data-act="backup">备份后台</button>
        <button class="aa-btn" data-act="restore">恢复备份</button>
        <input type="file" id="aaFileRestore" accept=".json,application/json" style="display:none">
      </div>
    </div>

    <div class="aa-stats">
      <div class="aa-stat"><div class="l">授权码总数</div><div class="v">${st.total}</div></div>
      <div class="aa-stat green"><div class="l">可用中</div><div class="v">${st.active}</div></div>
      <div class="aa-stat orange"><div class="l">本机次数已用完 / 过期</div><div class="v">${st.used}</div></div>
      <div class="aa-stat red"><div class="l">已作废</div><div class="v">${st.off}</div></div>
      <div class="aa-stat"><div class="l">本机记录激活次数</div><div class="v">${st.uses}</div></div>
    </div>

    <div class="aa-card" id="aaGenCard">
      <h2>① 生成新授权码</h2>
      <div class="aa-desc">默认格式 <b>SY-XXXX-XXXX</b>（已去除 0/O、1/I 等易混淆字符），不区分大小写、客户省略短横线也能识别。备注只保存在你的后台台账与备份里，<b>不会写进公开码库文件</b>。</div>
      <div class="aa-form-grid">
        <div class="aa-field">
          <label>生成数量（1–100 个，可手动输入或点选）</label>
          <input type="number" min="1" max="100" data-f="count" value="${esc(f.count)}" inputmode="numeric">
          <div class="aa-quick">${[1,5,10,20,50].map(n=>`<button type="button" class="aa-chip-q ${String(n)===String(f.count)?'on':''}" data-act="setcount" data-count-set="${n}">${n} 个</button>`).join('')}</div>
          <div class="aa-hint-inline" id="aaCountTip" style="display:${(f.customCode||'').trim()?'block':'none'}">提示：下方「自定义授权码」已填内容，点生成时会优先按自定义码生成 1 个；清空下方自定义码即恢复按上方数量批量生成。</div>
        </div>
        <div class="aa-field">
          <label>授权码前缀</label>
          <input type="text" maxlength="6" data-f="prefix" value="${esc(f.prefix)}" placeholder="SY">
        </div>
        <div class="aa-field">
          <label>客户备注（选填，如微信号/昵称）</label>
          <input type="text" data-f="note" value="${esc(f.note)}" placeholder="例如：客户小王的微信号">
        </div>
        <div class="aa-field">
          <label>可用次数（1 = 限用 1 次，0 = 不限次数）</label>
          <input type="number" min="0" max="9999" data-f="maxUses" value="${esc(f.maxUses)}" inputmode="numeric">
          <div class="aa-quick">${[['1','限 1 次'],['3','限 3 次'],['5','限 5 次'],['0','不限次数']].map(([v,l])=>`<button type="button" class="aa-chip-q ${String(v)===String(f.maxUses)?'on':''}" data-act="setmax" data-max-set="${v}">${l}</button>`).join('')}</div>
        </div>
        <div class="aa-field">
          <label>有效期方式</label>
          <select data-f="validType">
            <option value="days" ${f.validType==='days'?'selected':''}>激活后开始计算有效天数</option>
            <option value="date" ${f.validType==='date'?'selected':''}>固定日期统一到期</option>
            <option value="forever" ${f.validType==='forever'?'selected':''}>长期有效（不设到期日）</option>
          </select>
        </div>
        ${f.validType==='date' ? `<div class="aa-field"><label>统一到期日期</label><input type="date" data-f="fixedDate" value="${esc(f.fixedDate)}"></div>`
          : (f.validType==='days' ? `<div class="aa-field"><label>激活后有效天数（如 30 / 90 / 365）</label><input type="number" min="1" max="3650" data-f="validDays" value="${esc(f.validDays)}"></div>` : `<div class="aa-field"><label>有效期说明</label><input type="text" value="长期有效（客户换机需重新输入此码）" disabled style="background:#F8F9FB;color:var(--ink3)"></div>`)}
      </div>
      <div style="margin-top:12px" class="aa-field">
        <label>自定义指定授权码（选填；填写后只生成这一个，例如 VIP202688）</label>
        <input type="text" data-f="customCode" value="${esc(f.customCode)}" placeholder="留空则按上方数量随机生成" style="max-width:420px">
      </div>
      <div class="aa-gen-bar">
        <div class="aa-tip">提示：静态站模式下「次数上限」按客户各自浏览器记录；若需全局限次数/限设备实时计数，可随时再开启云端模式。</div>
        <button class="aa-btn pri" data-act="gen" style="padding:10px 22px;font-size:14px">＋ 立即生成授权码</button>
      </div>
      <div class="aa-newbox ${AA_UI.lastNew.length?'on':''}" id="aaNewBox">
        ${AA_UI.lastNew.length ? `<div class="aa-newhead"><span>✓ 本次已生成 ${AA_UI.lastNew.length} 个授权码（点击单个码即可复制）</span>
          <span style="display:flex;gap:8px"><button class="aa-btn sm" data-act="copy-new">一键复制全部</button><button class="aa-btn sm pri" data-act="export-online">导出并发布到线上</button></span></div>
          <div class="aa-chips">${AA_UI.lastNew.map(c=>`<span class="aa-chip-code">${esc(c.code)}<span class="aa-link" data-act="copy-str" data-code="${esc(c.code)}">复制</span></span>`).join('')}</div>` : ''}
      </div>
    </div>

    <div class="aa-card">
      <h2>② 发布到线上，让其他手机/电脑立即可用</h2>
      <div class="aa-desc" style="margin-bottom:10px">${esc(fetchStatus)} · 当前已内联/生效线上规则 <b>${AA_REMOTE.items.length}</b> 条，作废名单 <b>${AA_REMOTE.revoked.length}</b> 个。
        <button class="aa-link" data-act="refresh-remote" style="margin-left:8px">立即刷新线上状态</button></div>
      <div class="aa-pubbox">
        <div style="font-size:13.5px;font-weight:700;color:#B34100">最省事发布方法（无需装软件、手机或电脑浏览器都能操作，约 1 分钟生效）：</div>
        <div class="aa-steps">
          <div class="aa-step"><b>第 1 步：下载码库文件</b>点击本页右上角「导出线上码库」，浏览器会下载 <code>auth_codes.json</code>（只含哈希与规则，不含明文码和客户备注）。</div>
          <div class="aa-step"><b>第 2 步：上传到 GitHub</b>打开 <a href="https://github.com/daiguangjiu/shouyu-future-kb/upload/main" target="_blank" rel="noopener" style="color:#1668C9;font-weight:600">仓库上传页面（点击打开）</a>，把 <code>auth_codes.json</code> 拖进去，提示已存在同名文件属正常。</div>
          <div class="aa-step"><b>第 3 步：确认提交</b>拉到页面底部点绿色 <code>Commit changes</code>。等约 1 分钟 Pages 更新完成，客户刷新网站即可使用新码；作废的码也会立即被拒绝。</div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:8px">
          <label class="aa-check"><input type="checkbox" data-lk="legacy" ${l.settings.legacyEnabled!==false?'checked':''}> 启用旧版内置通用授权码（停用后需点「导出线上码库」并上传才对外生效）</label>
          <span class="aa-tip">懂命令行也可把下载的文件交给本地脚本 <code>publish_auth_codes.py</code> 一键推送。</span>
        </div>
      </div>
    </div>

    <div class="aa-card">
      <div class="aa-bar">
        <div class="aa-bar-l">
          <input class="aa-search" id="aaQ" placeholder="搜索授权码 / 客户备注" value="${esc(AA_UI.q)}">
          <select class="aa-filter" id="aaStatus">
            <option value="all" ${AA_UI.status==='all'?'selected':''}>全部状态</option>
            <option value="active" ${AA_UI.status==='active'?'selected':''}>可用中</option>
            <option value="usedup" ${AA_UI.status==='usedup'?'selected':''}>次数已满 / 已过期</option>
            <option value="revoked" ${AA_UI.status==='revoked'?'selected':''}>已作废</option>
          </select>
          <span style="font-size:12.5px;color:var(--ink3)">共 ${filtered.length} 条（含其他设备同步来的线上规则）</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="aa-btn" data-act="copy-all-local">复制本机全部明文码</button>
          <button class="aa-btn pri" data-act="export-online">导出线上码库</button>
        </div>
      </div>
      <div class="aa-tbl-wrap">
        <table class="aa-tbl">
          <thead><tr><th>授权码（点击复制）</th><th>客户备注</th><th>本机次数</th><th>有效期规则</th><th>状态</th><th>创建日期</th><th>操作</th></tr></thead>
          <tbody>${trHtml}</tbody>
        </table>
      </div>
      <div class="aa-pager">
        <span>第 ${AA_UI.page} / ${totalPages} 页（每页 ${AA_UI.pageSize} 条）</span>
        <div style="display:flex;gap:6px">
          <button class="aa-btn sm" data-act="prev-page" ${AA_UI.page<=1?'disabled':''}>上一页</button>
          <button class="aa-btn sm" data-act="next-page" ${AA_UI.page>=totalPages?'disabled':''}>下一页</button>
        </div>
      </div>
    </div>
  </div>`;
}

function bindAdminPage(){
  const root = $('#aaRoot');
  if(!root || root.dataset.bound === '1') return;
  root.dataset.bound = '1';
  root.addEventListener('click', e=>{
    const el = e.target.closest('[data-act]');
    if(!el || !root.contains(el) || el.disabled) return;
    const act = el.dataset.act;
    const h = el.dataset.h;
    if(el.dataset.countSet){
      const v = el.dataset.countSet;
      AA_UI.form.count = v;
      const ci = root.querySelector('[data-f="count"]'); if(ci){ ci.value = v; ci.disabled = false; }
      root.querySelectorAll('[data-count-set]').forEach(b=>b.classList.toggle('on', b === el));
      return;
    }
    if(el.dataset.maxSet){
      const v = el.dataset.maxSet;
      AA_UI.form.maxUses = v;
      const mi = root.querySelector('[data-f="maxUses"]'); if(mi) mi.value = v;
      root.querySelectorAll('[data-max-set]').forEach(b=>b.classList.toggle('on', b === el));
      return;
    }
    if(act === 'gen') aaDoGenerate();
    else if(act === 'copy' && h) aaDoCopyLocal(h);
    else if(act === 'copy-str') copy(el.dataset.code || '', '授权码已复制');
    else if(act === 'copy-new'){ copy(AA_UI.lastNew.map(x=>x.code).join('\n'), '已复制本次全部 ' + AA_UI.lastNew.length + ' 个授权码'); }
    else if(act === 'copy-all-local'){
      const all = aaLoadLedger().codes.map(c=>c.code);
      if(!all.length) return toast('本机还没有明文授权码');
      copy(all.join('\n'), '已复制本机全部 ' + all.length + ' 个明文授权码');
    }
    else if(act === 'revoke' && h) aaDoToggle(h, false);
    else if(act === 'restore' && h) aaDoToggle(h, true);
    else if(act === 'extend' && h) aaDoExtend(h);
    else if(act === 'note' && h) aaDoNote(h);
    else if(act === 'del' && h) aaDoDelete(h);
    else if(act === 'export-online') aaExportOnline();
    else if(act === 'export-csv') aaExportCsv();
    else if(act === 'backup') aaBackup();
    else if(act === 'restore'){ const fi = $('#aaFileRestore'); if(fi) fi.click(); }
    else if(act === 'refresh-remote'){ AA_FETCH.at = 0; ensureRemoteAuthCodes(true).then(()=>{ if(isAdmin()) renderMain(false); }); }
    else if(act === 'prev-page'){ AA_UI.page = Math.max(1, AA_UI.page-1); renderMain(false); }
    else if(act === 'next-page'){ AA_UI.page = AA_UI.page+1; renderMain(false); }
  });
  root.addEventListener('input', e=>{
    const t = e.target;
    if(t.dataset && t.dataset.f){
      AA_UI.form[t.dataset.f] = t.value;
      if(t.dataset.f === 'count'){
        const ci = root.querySelector('[data-f="count"]'); if(ci && ci.disabled) ci.disabled = false;
        root.querySelectorAll('[data-count-set]').forEach(b=>b.classList.toggle('on', b.dataset.countSet === String(t.value).trim()));
      }
      if(t.dataset.f === 'maxUses'){
        root.querySelectorAll('[data-max-set]').forEach(b=>b.classList.toggle('on', b.dataset.maxSet === String(t.value).trim()));
      }
      if(t.dataset.f === 'customCode'){
        const tip = $('#aaCountTip');
        if(tip) tip.style.display = t.value.trim() ? 'block' : 'none';
      }
    }
    if(t.id === 'aaQ'){
      AA_UI.q = t.value; AA_UI.page = 1;
      clearTimeout(window.__aaQTimer);
      const pos = t.selectionStart;
      window.__aaQTimer = setTimeout(()=>{ renderMain(false); const nq = $('#aaQ'); if(nq){ nq.focus(); try{nq.setSelectionRange(pos,pos);}catch(_e){} } }, 260);
    }
  });
  root.addEventListener('change', e=>{
    const t = e.target;
    if(t.dataset && t.dataset.f){
      AA_UI.form[t.dataset.f] = t.value;
      if(t.dataset.f === 'validType') renderMain(false);
    }
    if(t.dataset && t.dataset.lk === 'legacy'){
      const l = aaLoadLedger();
      l.settings.legacyEnabled = t.checked;
      aaSaveLedger(l);
      toast(t.checked ? '已在本机启用旧版通用码（导出并上传线上码库后对外生效）' : '已在本机停用旧版通用码（导出并上传线上码库后对外停用）');
    }
    if(t.id === 'aaStatus'){ AA_UI.status = t.value; AA_UI.page = 1; renderMain(false); }
    if(t.id === 'aaFileRestore' && t.files && t.files[0]) aaRestoreFile(t.files[0]);
  });
}

function aaDoGenerate(){
  const f = AA_UI.form;
  const l = aaLoadLedger();
  const created = [];
  const existingHashes = new Set(l.codes.map(c=>c.hash));
  const noteBase = (f.note || '').trim();

  if((f.customCode || '').trim()){
    const raw = (f.customCode || '').trim().toUpperCase();
    const h = aaHashCode(raw);
    if(aaNormCode(raw).length < 4) return toast('自定义授权码至少 4 位字母或数字');
    if(existingHashes.has(h)) return toast('该授权码已存在于你的台账中，请换一个');
    const rule = aaBuildRuleFromForm(f);
    if(!rule) return;
    const item = { id:'c'+Date.now(), code:raw, hash:h, note:noteBase, name:noteBase || '会员授权', maxUses:rule.maxUses, validDays:rule.validDays, fixedUntil:rule.fixedUntil, active:true, createdAt:Date.now(), uses:[] };
    l.codes.unshift(item); created.push(item);
  }else{
    let n = parseInt(f.count, 10); if(!n || n < 1) n = 1; if(n > 100) n = 100;
    const rule = aaBuildRuleFromForm(f);
    if(!rule) return;
    let guard = 0;
    while(created.length < n && guard < n*20 + 100){
      guard++;
      const code = aaGenCode(f.prefix);
      const h = aaHashCode(code);
      if(existingHashes.has(h)) continue;
      existingHashes.add(h);
      const note = noteBase ? (n > 1 ? noteBase + '-' + String(created.length+1).padStart(2,'0') : noteBase) : '';
      const item = { id:'c'+Date.now()+'_'+created.length, code, hash:h, note, name:note || '会员授权', maxUses:rule.maxUses, validDays:rule.validDays, fixedUntil:rule.fixedUntil, active:true, createdAt:Date.now(), uses:[] };
      l.codes.unshift(item); created.push(item);
    }
  }
  aaSaveLedger(l);
  AA_UI.lastNew = created.slice().reverse();
  AA_UI.status = 'all'; AA_UI.q = ''; AA_UI.page = 1;
  AA_UI.form.customCode = '';
  renderMain(false);
  toast('已生成 ' + created.length + ' 个授权码！点「导出线上码库」发布后即可全端使用');
}
function aaBuildRuleFromForm(f){
  const maxUses = Math.max(0, parseInt(f.maxUses, 10) || 0);
  if(f.validType === 'date'){
    if(!f.fixedDate) { toast('请选择统一到期日期'); return null; }
    const ts = new Date(f.fixedDate + 'T23:59:59').getTime();
    if(!ts || isNaN(ts)) { toast('到期日期格式不正确'); return null; }
    return { maxUses, validDays:0, fixedUntil:ts };
  }
  if(f.validType === 'days'){
    const d = Math.max(1, parseInt(f.validDays, 10) || 30);
    return { maxUses, validDays:d, fixedUntil:null };
  }
  return { maxUses, validDays:0, fixedUntil:null };
}
function aaDoCopyLocal(h){
  const c = aaLoadLedger().codes.find(x=>x.hash===h);
  if(c) copy(c.code, '授权码 ' + c.code + ' 已复制');
}
function aaDoToggle(h, makeActive){
  const l = aaLoadLedger();
  const local = l.codes.find(x=>x.hash===h);
  if(local) local.active = makeActive;
  // 同时同步到线上覆盖项（下次导出 JSON 时一并生效）
  if(!AA_REMOTE.items.some(x=>x.h===h)){
    const base = local || aaAllRows().find(r=>r.hash===h);
    if(base && !base.isLocal) AA_REMOTE.items.push({ h, n:base.name||'会员授权', m:base.maxUses, d:base.validDays, u:base.fixedUntil, a:makeActive });
  }else{
    AA_REMOTE.items.forEach(x=>{ if(x.h===h) x.a = makeActive; });
  }
  AA_REMOTE.revoked = AA_REMOTE.revoked.filter(x=>x!==h);
  if(!makeActive && AA_REMOTE.revoked.indexOf(h)<0) AA_REMOTE.revoked.push(h);
  aaSaveLedger(l);
  renderMain(false);
  toast(makeActive ? '已在本机恢复；点「导出线上码库」并上传后全端恢复' : '已作废；点「导出线上码库」并上传后，客户刷新即失效');
}
function aaDoExtend(h){
  const l = aaLoadLedger();
  const c = l.codes.find(x=>x.hash===h);
  if(!c) return toast('该码是其他设备生成的线上规则，请在原生成设备上续期');
  if(c.fixedUntil){ c.fixedUntil = Math.max(Date.now(), c.fixedUntil) + 30*86400000; }
  else if(c.validDays > 0){ c.validDays += 30; }
  else { return toast('该授权码为长期有效，无需续期'); }
  aaSaveLedger(l);
  renderMain(false);
  toast('已为该授权码延长 30 天有效期');
}
function aaDoNote(h){
  const l = aaLoadLedger();
  const c = l.codes.find(x=>x.hash===h);
  if(!c) return;
  const v = prompt('修改客户备注（仅保存在你的后台台账，不公开）：', c.note || '');
  if(v === null) return;
  c.note = v.trim();
  c.name = c.note || '会员授权';
  aaSaveLedger(l);
  renderMain(false);
}
function aaDoDelete(h){
  const l = aaLoadLedger();
  const c = l.codes.find(x=>x.hash===h);
  if(!c) return;
  if(!confirm('确定删除授权码 ' + c.code + ' 吗？\n删除后它会同时加入作废名单，下次导出并上传线上码库后，使用该码的已登录会话也会失效。')) return;
  l.codes = l.codes.filter(x=>x.hash!==h);
  if(l.deleted.indexOf(h)<0) l.deleted.push(h);
  aaSaveLedger(l);
  renderMain(false);
  toast('已删除并记入作废名单，导出并上传线上码库后全端生效');
}
function aaDownload(filename, content, mime){
  const blob = new Blob([content], { type:mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(()=>{ document.body.removeChild(a); URL.revokeObjectURL(url); }, 400);
}
function aaBuildOnlinePack(){
  const l = aaLoadLedger();
  const map = {};
  (AA_REMOTE.items || []).forEach(it=>{ map[it.h] = { h:it.h, n:String(it.n||'会员授权').slice(0,24), m:Number(it.m)||0, d:Number(it.d)||0, u:it.u||null, a:it.a!==false }; });
  const revokedSet = new Set(AA_REMOTE.revoked || []);
  l.codes.forEach(c=>{
    map[c.hash] = { h:c.hash, n:'会员授权', m:Number(c.maxUses)||0, d:Number(c.validDays)||0, u:c.fixedUntil||null, a:c.active!==false };
    if(c.active === false) revokedSet.add(c.hash);
    else revokedSet.delete(c.hash);
  });
  l.deleted.forEach(h=>{ delete map[h]; revokedSet.add(h); });
  return {
    version:1, updatedAt:Date.now(), legacyEnabled:l.settings.legacyEnabled !== false,
    items:Object.keys(map).map(k=>map[k]), revoked:Array.from(revokedSet)
  };
}
function aaExportOnline(){
  const pack = aaBuildOnlinePack();
  aaDownload('auth_codes.json', JSON.stringify(pack, null, 2), 'application/json');
  toast('已下载 auth_codes.json，请按下方第 2 步上传到 GitHub 根目录');
}
function aaExportCsv(){
  const rows = aaAllRows();
  const head = ['授权码','备注','最大使用次数','本机已记录次数','有效期规则','当前状态','来源'];
  const lines = [head.join(',')].concat(rows.map(r=>{
    const vals = [r.code || ('HASH:' + r.hash), r.note || r.name, r.maxUses || '不限', r.localUsed, aaValidRuleText(r), aaRowStatus(r).txt, r.isLocal ? '本机后台' : '线上同步'];
    return vals.map(v=>'"' + String(v).replace(/"/g,'""') + '"').join(',');
  }));
  aaDownload('授权码台账_' + aaFmtDate(Date.now()) + '.csv', '\ufeff' + lines.join('\r\n'), 'text/csv;charset=utf-8');
}
function aaBackup(){
  const l = aaLoadLedger();
  aaDownload('auth_codes_后台备份_' + aaFmtDate(Date.now()) + '.json', JSON.stringify(l, null, 2), 'application/json');
  toast('已下载后台完整备份（含明文码，请妥善保管不要外发）');
}
function aaRestoreFile(file){
  const reader = new FileReader();
  reader.onload = ()=>{
    try{
      const j = JSON.parse(String(reader.result || ''));
      if(!j || !Array.isArray(j.codes)) throw new Error('不是有效的后台备份文件');
      const l = aaLoadLedger();
      const map = {};
      l.codes.forEach(c=>{ map[c.hash] = c; });
      let added = 0;
      j.codes.forEach(c=>{
        if(c && c.code && c.hash){ if(!map[c.hash]) added++; map[c.hash] = c; }
      });
      l.codes = Object.keys(map).map(k=>map[k]).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
      if(j.settings) l.settings = Object.assign(l.settings, j.settings);
      if(Array.isArray(j.deleted)) l.deleted = Array.from(new Set(l.deleted.concat(j.deleted)));
      aaSaveLedger(l);
      renderMain(false);
      toast('备份恢复成功（合并新增 ' + added + ' 条，总计 ' + l.codes.length + ' 条）');
    }catch(e){ toast('恢复失败：' + (e.message || '文件格式不正确')); }
  };
  reader.readAsText(file, 'utf-8');
}
