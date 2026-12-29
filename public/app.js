// 随机分组 · 前端单页应用（原生 JS，无构建依赖）
const app = document.getElementById('app');
const toastEl = document.getElementById('toast');

const MAX_NAME = 12;
const POLL_MS = 4000;

const state = {
  route: parseRoute(),
  roomId: null,
  token: null,
  serverInfo: null,
  view: null, // state payload
  viewer: null, // me info
  joined: false,
  justJoined: false,
  qr: { inviteUrl: '', svg: '', forUrl: '' },
  expired: false,
  notFound: false,
  error: '',
  loading: false,
  pollTimer: null,
  lastVersion: -1,
};

// ---------- 工具 ----------
function $(selector, root = document) {
  return root.querySelector(selector);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function parseRoute() {
  const path = location.pathname.replace(/\/+$/, '');
  const match = path.match(/^\/g\/([a-z0-9]+)$/);
  return match ? { name: 'room', roomId: match[1] } : { name: 'home' };
}

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toastEl.classList.remove('show'), 2400);
}

function formatTimeLeft(ms) {
  if (ms <= 0) return '已结束';
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours > 0) return `${hours} 小时 ${mins} 分后结束`;
  if (minutes > 0) return `${minutes} 分后结束`;
  return '即将结束';
}

function formatPillTime(ms) {
  if (ms <= 0) return '已结束';
  const hours = Math.floor(ms / 3600000);
  if (hours >= 1) return `剩余 ${hours} 小时`;
  const minutes = Math.max(1, Math.floor(ms / 60000));
  return `剩余 ${minutes} 分钟`;
}

function capacity(room) {
  return room?.capacity ?? 7;
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
    credentials: 'same-origin',
    ...options,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message ?? `请求失败（${res.status}）`);
    err.status = res.status;
    err.code = data?.error?.code ?? 'UNKNOWN';
    throw err;
  }
  return data;
}

function creatorStoreKey(roomId) {
  return `random-group:creator:${roomId}`;
}

function saveCreatorToken(roomId, token) {
  try {
    localStorage.setItem(creatorStoreKey(roomId), token);
  } catch {
    /* 隐私模式下可能失败，忽略 */
  }
}

function loadCreatorToken(roomId) {
  try {
    return localStorage.getItem(creatorStoreKey(roomId));
  } catch {
    return null;
  }
}

// ---------- 图标 ----------
const icons = {
  dice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon"><path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  crown: '<svg viewBox="0 0 24 24" fill="currentColor" class="icon crown"><path d="M3 7l4 4 5-7 5 7 4-4-2 12H5L3 7z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon"><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="icon"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="icon"><path d="M4.5 12.5l5 5 10-11"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon"><path d="M12 3l9.5 17H2.5L12 3z"/><path d="M12 9v5"/><circle cx="12" cy="17.4" r="0.6" fill="currentColor" stroke="none"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon"><path d="M10 13a5 5 0 0 0 7.07 0l1.42-1.42a5 5 0 0 0-7.07-7.07L10 5.93"/><path d="M14 11a5 5 0 0 0-7.07 0L5.5 12.42a5 5 0 0 0 7.07 7.07L14 18.07"/></svg>',
  qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="icon"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 18v3"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24" fill="currentColor" class="icon"><path d="M12 2l2.1 6.4L20.5 10l-6.4 2.1L12 18.5l-2.1-6.4L3.5 10l6.4-2.1L12 2z"/></svg>',
};

// ---------- 顶部公共片段 ----------
function brandBlock() {
  return `
    <div class="brand">
      <div class="brand-mark">${icons.dice}</div>
      <div>
        <div class="brand-name">随机分组</div>
        <div class="brand-sub">扫码即入组 · 公平随机</div>
      </div>
    </div>`;
}

function roomHeader(view, { pillText, pillClass = '' } = {}) {
  return `
    <header class="room-head">
      <div class="room-title">随机分组</div>
      <div class="pill ${pillClass}"><span class="dot"></span>${escapeHtml(pillText)}</div>
    </header>`;
}

// ---------- 首页 ----------
function renderHome() {
  app.innerHTML = `
    <div class="hero">
      ${brandBlock()}
      <div>
        <h1 class="hero-title">扫个码，<br/>把大家<em>随机分成三组</em></h1>
        <p class="hero-lead" style="margin-top:12px">
          发起人选好每组人数，把二维码给大家扫。<br/>
          每个人填上名字，就会被随机分进三个区块，所有人实时看到分组结果。
        </p>
      </div>
      <div class="hero-actions">
        <button class="btn btn-primary" id="btn-start" type="button">${icons.sparkle} 发起随机分组</button>
      </div>
      <div class="how">
        <div class="how-item"><div class="step-no">1</div><div><div class="how-title">选人数，开分组</div><div class="how-desc">7 人或 8 人一组，共三个区块</div></div></div>
        <div class="how-item"><div class="step-no">2</div><div><div class="how-title">大家扫码填名字</div><div class="how-desc">微信「扫一扫」，姓名确认即入组</div></div></div>
        <div class="how-item"><div class="step-no">3</div><div><div class="how-title">实时看分组</div><div class="how-desc">填满即止，满一天后自动清空</div></div></div>
      </div>
      <div id="server-hint"></div>
    </div>`;

  $('#btn-start', app).addEventListener('click', () => openCreateSheet());

  loadServerInfo()
    .then((info) => {
      const box = $('#server-hint', app);
      if (!box) return;
      const lan = (info.lanUrls ?? []).slice(0, 3);
      if (info.isLoopback && lan.length > 0) {
        box.innerHTML = `
          <div class="server-hint">
            <span>${icons.alert}</span>
            <div>
              当前是本机地址，手机需要改用局域网地址打开：<br/>
              ${lan.map((url) => `<strong>${escapeHtml(url)}</strong>`).join(' 或 ')}<br/>
              <span class="tiny">手机与电脑需连同一个 WiFi / 热点；用局域网地址打开后再生成二维码，手机才扫得开。</span>
            </div>
          </div>`;
      } else if (lan.length === 0) {
        box.innerHTML = `
          <div class="server-hint">
            <span>${icons.alert}</span>
            <div>没有检测到局域网地址。请先打开电脑热点或连接 WiFi，再启动服务。</div>
          </div>`;
      }
    })
    .catch(() => {});
}

function loadServerInfo() {
  if (state.serverInfo) return Promise.resolve(state.serverInfo);
  return api('/api/server').then((info) => {
    state.serverInfo = info;
    return info;
  });
}

// ---------- 弹层 ----------
let activeSheet = null;

function openSheet(html, { onMount } = {}) {
  closeSheet();
  const mask = document.createElement('div');
  mask.className = 'sheet-mask';
  mask.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(mask);
  activeSheet = mask;

  const close = () => closeSheet();
  mask.addEventListener('click', (event) => {
    if (event.target === mask) close();
  });
  const onKey = (event) => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  mask._onKey = onKey;
  mask._close = close;

  mask.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  onMount?.(mask);
  return mask;
}

function closeSheet() {
  if (!activeSheet) return;
  document.removeEventListener('keydown', activeSheet._onKey);
  activeSheet.remove();
  activeSheet = null;
}

// ---------- 发起分组 ----------
function openCreateSheet() {
  let chosen = 7;
  openSheet(
    `
    <div class="sheet-head">
      <div>
        <div class="sheet-title">发起随机分组</div>
        <div class="sheet-desc">选好每块人数，生成二维码让大家扫码加入</div>
      </div>
      <button class="close-btn" type="button" data-close aria-label="关闭">${icons.close}</button>
    </div>

    <div class="field">
      <div class="field-label">每个区块坐几人</div>
      <div class="seg" role="group" aria-label="每个区块人数">
        <button class="seg-btn" type="button" data-capacity="7" aria-pressed="true">
          <span class="seg-tick">✓</span>
          <div class="seg-num">7 人</div>
          <div class="seg-label">3 块 · 共 21 人</div>
        </button>
        <button class="seg-btn" type="button" data-capacity="8" aria-pressed="false">
          <span class="seg-tick">✓</span>
          <div class="seg-num">8 人</div>
          <div class="seg-label">3 块 · 共 24 人</div>
        </button>
      </div>
    </div>

    <div class="field">
      <label class="field-label" for="creator-name">你的姓名 <span class="opt">（发起人，会显示在区块 1）</span></label>
      <div class="input-wrap">
        <input class="input" id="creator-name" maxlength="${MAX_NAME}" placeholder="例如：小明" autocomplete="name" enterkeyhint="done" />
        <span class="input-count" id="creator-count">0/${MAX_NAME}</span>
      </div>
    </div>

    <div class="form-error" id="create-error"></div>
    <div class="sheet-actions">
      <button class="btn btn-primary" id="btn-create" type="button">生成二维码</button>
      <div class="tiny muted center">二维码生成后，把屏幕给大家扫，或用微信分享链接</div>
    </div>
    `,
    {
      onMount(root) {
        const nameInput = $('#creator-name', root);
        const countEl = $('#creator-count', root);
        const errorEl = $('#create-error', root);
        const createBtn = $('#btn-create', root);
        setTimeout(() => nameInput.focus({ preventScroll: true }), 120);

        root.querySelectorAll('[data-capacity]').forEach((btn) => {
          btn.addEventListener('click', () => {
            chosen = Number(btn.dataset.capacity);
            root.querySelectorAll('[data-capacity]').forEach((other) => {
              other.setAttribute('aria-pressed', String(other === btn));
            });
          });
        });

        nameInput.addEventListener('input', () => {
          countEl.textContent = `${nameInput.value.length}/${MAX_NAME}`;
          errorEl.textContent = '';
        });
        nameInput.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') createBtn.click();
        });

        createBtn.addEventListener('click', async () => {
          const name = nameInput.value.trim();
          if (!name) {
            errorEl.textContent = '请填写你的姓名';
            nameInput.focus();
            return;
          }
          createBtn.disabled = true;
          createBtn.textContent = '正在创建…';
          errorEl.textContent = '';
          try {
            const data = await api('/api/rooms', {
              method: 'POST',
              body: JSON.stringify({ capacity: chosen, creatorName: name }),
            });
            saveCreatorToken(data.roomId, data.creatorToken);
            closeSheet();
            location.assign(`/g/${data.roomId}`);
          } catch (err) {
            errorEl.textContent = err.message;
            createBtn.disabled = false;
            createBtn.textContent = '生成二维码';
          }
        });
      },
    },
  );
}

// ---------- 房间页 ----------
async function bootRoom() {
  const roomId = state.route.roomId;
  state.roomId = roomId;
  state.token = loadCreatorToken(roomId);
  state.view = null;
  state.expired = false;
  state.notFound = false;

  try {
    const data = await api(`/api/rooms/${roomId}`);
    state.view = data.state;
    state.viewer = data.state.me ?? null;
    state.joined = Boolean(state.viewer);
    renderRoom();
    startPolling();
  } catch (err) {
    if (err.status === 410) {
      state.expired = true;
      renderExpired(roomId);
    } else if (err.status === 404) {
      state.notFound = true;
      renderNotFound();
    } else {
      renderError(err.message);
    }
  }
}

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(async () => {
    if (document.hidden) return;
    const roomId = state.roomId;
    if (!roomId) return;
    try {
      const data = await api(`/api/rooms/${roomId}`);
      applyState(data.state, { fromPoll: true });
    } catch (err) {
      if (err.status === 410) {
        state.expired = true;
        stopPolling();
        renderExpired(roomId);
      }
    }
  }, POLL_MS);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function applyState(view, { fromPoll = false } = {}) {
  const prev = state.view;
  state.view = view;
  state.viewer = view.me ?? null;
  const changed = !prev || prev.version !== view.version;

  // 只渲染必要部分，避免打断输入与动画
  if (changed) {
    if (state.viewer && !state.joined) state.joined = true;
    renderRoom();
  }
}

function isCreator() {
  return Boolean(state.token) && Boolean(state.viewer?.isCreator);
}

function renderRoom() {
  const view = state.view;
  if (!view) return;

  if (!state.viewer) {
    renderJoin();
    return;
  }

  if (state.joined && state.justJoined) {
    renderMemberView({ celebrate: true });
    state.justJoined = false;
    return;
  }

  if (isCreator()) renderCreatorView();
  else renderMemberView();
}

// ---------- 未加入：填姓名 ----------
function renderJoin() {
  const view = state.view;
  const cap = capacity(view);
  const full = view.isFull;

  app.innerHTML = `
    ${roomHeader(view, { pillText: full ? '已满员' : '等你加入', pillClass: full ? 'done' : '' })}
    <div class="card join-card">
      <div class="join-kicker">${icons.users} 邀请你加入分组</div>
      <div>
        <div class="join-title">${full ? '三块都满啦' : '填个名字，随机入组'}</div>
        <p class="muted small" style="margin-top:8px">
          ${full ? '本次分组已全部填满，看看大家的组成吧。' : `共 3 个区块，每块 ${cap} 人。系统会随机把你分到其中一个区块。`}
        </p>
      </div>
      <div class="join-meta">
        <span class="meta-chip">已加入 ${view.totalMembers}/${view.totalSlots} 人</span>
        <span class="meta-chip">${view.slotsLeft > 0 ? `还剩 ${view.slotsLeft} 个位置` : '没有空位了'}</span>
        <span class="meta-chip">${formatTimeLeft(view.timeLeftMs)}</span>
      </div>
      ${
        full
          ? ''
          : `<div class="field" style="margin:0">
              <label class="field-label" for="join-name">你的姓名</label>
              <div class="input-wrap">
                <input class="input" id="join-name" maxlength="${MAX_NAME}" placeholder="例如：小红" autocomplete="name" enterkeyhint="done" />
                <span class="input-count" id="join-count">0/${MAX_NAME}</span>
              </div>
            </div>
            <div class="form-error" id="join-error"></div>
            <button class="btn btn-primary" id="btn-join" type="button">确定，随机入组</button>`
      }
    </div>
    <div class="wait-note">${icons.clock} 同一浏览器再次进入会自动回到原区块，不用担心退出</div>
  `;

  if (full) return;

  const input = $('#join-name', app);
  const countEl = $('#join-count', app);
  const errorEl = $('#join-error', app);
  const joinBtn = $('#btn-join', app);

  input.addEventListener('input', () => {
    countEl.textContent = `${input.value.length}/${MAX_NAME}`;
    errorEl.textContent = '';
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') joinBtn.click();
  });
  setTimeout(() => input.focus({ preventScroll: true }), 120);

  joinBtn.addEventListener('click', async () => {
    const name = input.value.trim();
    if (!name) {
      errorEl.textContent = '请填写你的姓名';
      input.focus();
      return;
    }
    joinBtn.disabled = true;
    joinBtn.textContent = '正在入组…';
    errorEl.textContent = '';
    try {
      const data = await api(`/api/rooms/${state.roomId}/join`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      state.view = data.state;
      state.viewer = data.state.me;
      state.joined = true;
      state.justJoined = Boolean(data.created);
      renderRoom();
      if (state.view.isFull) toast('本次分组已满员');
    } catch (err) {
      errorEl.textContent = err.message;
      joinBtn.disabled = false;
      joinBtn.textContent = '确定，随机入组';
    }
  });
}

// ---------- 成员视图 ----------
function renderMemberView({ celebrate = false } = {}) {
  const view = state.view;
  const me = state.viewer;
  const cap = capacity(view);
  const myBlock = view.blocks[me.block];

  app.innerHTML = `
    ${roomHeader(view, {
      pillText: view.isFull ? '分组已满' : formatPillTime(view.timeLeftMs),
      pillClass: view.isFull ? 'done' : '',
    })}
    <div class="assigned">
      <div class="kicker">你已被随机分到</div>
      <div class="big">区块 ${me.block + 1}${me.isCreator ? ' · 发起人' : ''}</div>
      <div class="sub">本区块 ${myBlock.count}/${cap} 人${celebrate ? ' · 欢迎加入！' : ''}</div>
    </div>
    ${renderBlocks(view, { celebrate })}
    <div class="wait-note">${icons.clock} ${view.isFull ? '三个区块都已填满，本次分组完成' : '分组实时更新，等着其他人加入吧'} · ${formatTimeLeft(view.timeLeftMs)}</div>
  `;
}

// ---------- 发起人视图 ----------
function renderCreatorView() {
  const view = state.view;
  const cap = capacity(view);
  const token = state.token;

  app.innerHTML = `
    ${roomHeader(view, {
      pillText: view.isFull ? '已满员' : formatPillTime(view.timeLeftMs),
      pillClass: view.isFull ? 'done' : '',
    })}
    <div class="card creator-card">
      <div class="creator-top">
        <div>
          <div class="join-kicker">${icons.qr} 让大家扫码加入</div>
          <p class="muted small" style="margin-top:6px">每块 ${cap} 人 · 已加入 ${view.totalMembers}/${view.totalSlots}</p>
        </div>
        <button class="btn btn-ghost" id="btn-refresh-qr" type="button" style="min-height:40px;padding:0 14px;font-size:14px">刷新</button>
      </div>
      <div class="qr-wrap">
        <button class="qr-frame" id="qr-frame" type="button" aria-label="放大二维码">
          <div class="boot-spinner"></div>
        </button>
        <div class="qr-tip">用微信「扫一扫」<strong>扫描上方二维码</strong><br/>填写姓名后即随机入组</div>
        <div class="tiny muted">点二维码可全屏放大，方便对方扫</div>
      </div>
      <div class="url-box">
        <span class="url-text" id="invite-url">…</span>
        <button class="copy-btn" id="btn-copy" type="button">复制链接</button>
      </div>
      <button class="btn btn-primary" id="btn-share" type="button" style="width:100%">分享链接给好友</button>
      <div id="qr-warn"></div>
    </div>
    ${renderBlocks(view, { celebrate: false })}
    <div class="wait-note">${icons.clock} ${view.isFull ? '三个区块都已填满，本次分组完成' : '等待大家扫码加入'} · 满 24 小时后自动清空</div>
  `;

  $('#btn-refresh-qr', app).addEventListener('click', () => {
    state.qr.forUrl = '';
    loadQr();
    toast('已刷新');
  });
  $('#btn-copy', app).addEventListener('click', () => copyInviteLink());
  $('#btn-share', app).addEventListener('click', () => shareInviteLink());
  $('#qr-frame', app).addEventListener('click', () => openQrFullscreen());

  loadQr();
}

function currentInviteUrl() {
  return state.qr.inviteUrl || `${location.origin}/g/${state.roomId}`;
}

async function copyInviteLink() {
  const url = currentInviteUrl();
  try {
    await navigator.clipboard.writeText(url);
    toast('链接已复制，发给好友即可');
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = url;
    tmp.style.position = 'fixed';
    tmp.style.opacity = '0';
    document.body.appendChild(tmp);
    tmp.select();
    try {
      document.execCommand('copy');
      toast('链接已复制，发给好友即可');
    } catch {
      toast('复制失败，请长按链接复制');
    }
    tmp.remove();
  }
}

async function shareInviteLink() {
  const url = currentInviteUrl();
  if (navigator.share) {
    try {
      await navigator.share({ title: '随机分组', text: '点开链接，填个名字就能随机分组', url });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  await copyInviteLink();
}

function openQrFullscreen() {
  if (!state.qr.svg) {
    toast('二维码还在加载，请稍候');
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'qr-overlay';
  overlay.innerHTML = `
    <div class="qr-overlay-card">
      <div class="qr-overlay-head">
        <span>让大家用微信扫一扫</span>
        <button class="close-btn" type="button" data-overlay-close aria-label="关闭">${icons.close}</button>
      </div>
      <div class="qr-overlay-frame">${state.qr.svg}</div>
      <div class="qr-overlay-url">${escapeHtml(state.qr.inviteUrl)}</div>
      <div class="qr-overlay-actions">
        <button class="btn btn-ghost" type="button" data-overlay-copy>复制链接</button>
        <button class="btn btn-primary" type="button" data-overlay-share>分享</button>
      </div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) overlay.remove();
  });
  overlay.querySelector('[data-overlay-close]').addEventListener('click', () => overlay.remove());
  overlay.querySelector('[data-overlay-copy]').addEventListener('click', () => copyInviteLink());
  overlay.querySelector('[data-overlay-share]').addEventListener('click', () => shareInviteLink());
}

async function loadQr() {
  const frame = $('#qr-frame');
  if (!frame) return;
  try {
    const data = await api(`/api/rooms/${state.roomId}/qr?token=${encodeURIComponent(state.token)}`);
    if (state.qr.forUrl === data.inviteUrl) return;
    state.qr.forUrl = data.inviteUrl;
    state.qr.inviteUrl = data.inviteUrl;
    state.qr.svg = data.svg;
    frame.innerHTML = data.svg;
    const urlEl = $('#invite-url');
    if (urlEl) urlEl.textContent = data.inviteUrl;
    const warn = $('#qr-warn');
    if (warn) {
      const host = new URL(data.inviteUrl).hostname;
      if (['localhost', '127.0.0.1'].includes(host)) {
        warn.innerHTML = `<div class="warn-line" style="margin-top:12px">${icons.alert}<div>二维码里是本机地址，手机扫不开。请让手机连上这台电脑的热点/同一 WiFi，并用局域网地址打开本页后再展示二维码。</div></div>`;
      } else {
        warn.innerHTML = '';
      }
    }
  } catch (err) {
    frame.innerHTML = `<div class="empty">二维码加载失败</div>`;
    if (err.status === 403) {
      state.token = null;
      renderRoom();
      toast('发起人身份失效，请重新发起');
    }
  }
}

// ---------- 区块渲染 ----------
function renderBlocks(view, { celebrate = false } = {}) {
  const me = state.viewer;
  const cards = view.blocks
    .map((block) => {
      const isMine = me && me.block === block.index;
      const classes = [
        'block-card',
        block.isCreatorBlock ? 'is-creator-block' : '',
        isMine ? 'is-mine' : '',
        block.isFull ? 'is-full' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const members = block.members.length
        ? block.members
            .map(
              (member) => `
          <div class="member ${member.isCreator ? 'is-creator' : ''} ${me && member.name === me.name ? 'me' : ''}">
            <span class="idx">${member.order}</span>
            <span class="name">${escapeHtml(member.name)}</span>
            ${member.isCreator ? '<span class="tag gold">发起人</span>' : ''}
            ${me && member.name === me.name && !member.isCreator ? '<span class="tag">我</span>' : ''}
          </div>`,
            )
            .join('')
        : `<div class="empty">还没有人，等你来占位</div>`;

      return `
        <section class="${classes}" ${isMine ? 'aria-current="true"' : ''}>
          <div class="block-head">
            <div class="block-name">${block.isCreatorBlock ? `<span class="crown" aria-hidden="true">${icons.crown}</span>` : ''}区块 ${block.index + 1}</div>
            <span class="count ${block.isFull ? 'full' : ''}">${block.count}/${block.capacity}</span>
          </div>
          <div class="progress"><span style="width:${Math.round((block.count / block.capacity) * 100)}%"></span></div>
          <div class="members">${members}</div>
        </section>`;
    })
    .join('');

  return `
    <div class="blocks-head">
      <h2>三个区块</h2>
      <span class="tiny muted">${view.totalMembers}/${view.totalSlots} 人已入组</span>
    </div>
    <div class="blocks-grid">${cards}</div>
    ${celebrate ? '<div class="sr-only">恭喜，你已成功加入</div>' : ''}
  `;
}

// ---------- 结束 / 错误 ----------
function renderExpired(roomId) {
  stopPolling();
  app.innerHTML = `
    ${brandBlock()}
    <div class="state">
      <div class="state-icon warn">${icons.clock}</div>
      <div class="state-title">本次分组已结束</div>
      <p class="state-desc">分组结果已满 24 小时自动清空。想再分一次，让发起人重新生成二维码吧。</p>
      <div class="state-actions">
        <a class="btn btn-primary" href="/">我也发起一个</a>
      </div>
    </div>`;
}

function renderNotFound() {
  stopPolling();
  app.innerHTML = `
    ${brandBlock()}
    <div class="state">
      <div class="state-icon warn">${icons.alert}</div>
      <div class="state-title">链接无效或分组已清空</div>
      <p class="state-desc">可能是链接输错了，或这次分组已经满 24 小时被清空。可以让发起人重新生成一个二维码。</p>
      <div class="state-actions">
        <a class="btn btn-primary" href="/">发起随机分组</a>
      </div>
    </div>`;
}

function renderError(message) {
  stopPolling();
  app.innerHTML = `
    ${brandBlock()}
    <div class="state">
      <div class="state-icon warn">${icons.alert}</div>
      <div class="state-title">加载失败</div>
      <p class="state-desc">${escapeHtml(message || '网络不太稳定，请稍后再试')}</p>
      <div class="state-actions">
        <button class="btn btn-primary" type="button" onclick="location.reload()">重新加载</button>
      </div>
    </div>`;
}

// ---------- 启动 ----------
function boot() {
  registerServiceWorker();
  if (state.route.name === 'home') {
    renderHome();
    return;
  }
  bootRoom();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* 离线能力不可用时不影响主流程 */
    });
  });
}

boot();
