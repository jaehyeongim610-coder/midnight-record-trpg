/* 자정기록 · MIDNIGHT RECORD — client */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtMod = (m) => (m >= 0 ? `+${m}` : `${m}`);
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = (t) => {
    const d = new Date(t);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  // ───────────────────────── 8비트 효과음 (Web Audio) ─────────────────────────

  const Sound = (() => {
    let ctx = null;
    let muted = false;
    try {
      muted = localStorage.getItem('midnight.muted') === '1';
    } catch {
      /* ignore */
    }

    function ensure() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }

    function tone({ freq = 440, to = null, dur = 0.12, type = 'square', vol = 0.05, delay = 0 }) {
      const c = ensure();
      if (!c || muted) return;
      const t0 = c.currentTime + delay;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    }

    function noise({ dur = 0.4, vol = 0.04, filter = 900, delay = 0 }) {
      const c = ensure();
      if (!c || muted) return;
      const t0 = c.currentTime + delay;
      const len = Math.floor(c.sampleRate * dur);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = c.createBufferSource();
      src.buffer = buf;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = filter;
      const gain = c.createGain();
      gain.gain.value = vol;
      src.connect(lp).connect(gain).connect(c.destination);
      src.start(t0);
    }

    return {
      get muted() {
        return muted;
      },
      toggle() {
        muted = !muted;
        try {
          localStorage.setItem('midnight.muted', muted ? '1' : '0');
        } catch {
          /* ignore */
        }
        if (!muted) tone({ freq: 660, dur: 0.08, vol: 0.035 });
        return muted;
      },
      tick() {
        tone({ freq: 170 + Math.random() * 140, dur: 0.03, vol: 0.022 });
      },
      crit() {
        [523, 659, 784, 1046].forEach((f, i) => tone({ freq: f, dur: 0.16, vol: 0.05, delay: i * 0.1 }));
        noise({ dur: 0.3, vol: 0.025, filter: 3200, delay: 0.05 });
      },
      fumble() {
        tone({ freq: 160, to: 44, dur: 0.9, type: 'sawtooth', vol: 0.055 });
        noise({ dur: 0.5, vol: 0.035, filter: 320, delay: 0.1 });
      },
      success() {
        tone({ freq: 740, dur: 0.09, vol: 0.032 });
        tone({ freq: 988, dur: 0.12, vol: 0.026, delay: 0.08 });
      },
      fail() {
        tone({ freq: 300, to: 170, dur: 0.22, type: 'triangle', vol: 0.035 });
      },
      otherworld() {
        noise({ dur: 1.2, vol: 0.05, filter: 1400 });
        tone({ freq: 72, to: 38, dur: 1.5, type: 'sawtooth', vol: 0.03 });
      },
      eerie() {
        noise({ dur: 0.6, vol: 0.028, filter: 700 });
      },
      whisper() {
        noise({ dur: 0.9, vol: 0.032, filter: 2400 });
        tone({ freq: 1250, to: 280, dur: 0.7, type: 'sine', vol: 0.018 });
      },
    };
  })();

  const SESSION_KEY = 'midnight.session.v1';

  // 다면체 주사위 SVG (1-bit 판화 느낌)
  const DIE_SHAPES = {
    20: `<polygon class="f" points="50,3 91,26 91,74 50,97 9,74 9,26"/>
         <path class="e" d="M50 3 L50 38 M91 26 L50 38 M91 74 L50 38 M50 97 L50 38 M9 74 L50 38 M9 26 L50 38"/>
         <polygon class="f2" points="50,20 75,34 75,66 50,80 25,66 25,34"/>
         <circle class="dot" cx="50" cy="38" r="2.4"/>`,
    12: `<polygon class="f" points="50,4 93,36 77,92 23,92 7,36"/>
         <path class="e" d="M50 4 L50 40 M93 36 L50 40 M77 92 L50 40 M23 92 L50 40 M7 36 L50 40"/>
         <polygon class="f2" points="50,24 67,38 61,60 39,60 33,38"/>
         <circle class="dot" cx="50" cy="40" r="2.4"/>`,
    10: `<polygon class="f" points="50,4 86,40 50,96 14,40"/>
         <path class="e" d="M14 40 L86 40 M50 4 L50 96 M14 40 L50 4 M86 40 L50 4"/>
         <circle class="dot" cx="50" cy="40" r="2.4"/>`,
    8: `<polygon class="f" points="50,5 88,50 50,95 12,50"/>
        <path class="e" d="M50 5 L50 95 M12 50 L88 50"/>
        <circle class="dot" cx="50" cy="50" r="2.4"/>`,
    6: `<polygon class="f" points="50,6 89,28 89,72 50,94 11,72 11,28"/>
        <path class="e" d="M50 6 L50 50 M89 28 L50 50 M89 72 L50 50 M50 94 L50 50 M11 72 L50 50 M11 28 L50 50"/>
        <circle class="dot" cx="50" cy="50" r="2.4"/>`,
    4: `<polygon class="f" points="50,7 93,90 7,90"/>
        <path class="e" d="M50 7 L50 90 M50 60 L93 90 M50 60 L7 90"/>
        <circle class="dot" cx="50" cy="58" r="2.4"/>`,
  };

  // 도트 캐릭터 스프라이트 (12x14)
  const SPRITE_PALETTE = {
    o: '#050505', s: '#c9b48c', b: '#ded6bf', g: '#6f6a5c',
    d: '#26241e', r: '#b3261e', y: '#d8c07a', w: '#9fb3a8',
  };
  const SPRITES = {
    detective: [
      '............', '...dddddd...', '..dddddddd..', '..oooooooo..',
      '...osssso...', '...osssso...', '....oooo....', '..oggggggo..',
      '.oggggggggo.', '.oggrrggggo.', '.oggggggggo.', '..oggggggo..',
      '..og....go..', '..oo....oo..',
    ],
    exorcist: [
      '....oooo....', '...obbbbo...', '..obssssbo..', '..obssssbo..',
      '...osssso...', '...osssso...', '....oooo....', '..obbbbbbo..',
      '.obbbbbbbbo.', '.obbrrbbbbo.', '.obbbbbbbbo.', '..obbbbbbo..',
      '..ob....bo..', '..oo....oo..',
    ],
    hacker: [
      '....oooo....', '...oddddo...', '..oddddddo..', '..odwwwwdo..',
      '...osssso...', '...osssso...', '....oooo....', '..oddddddo..',
      '.oddddddddo.', '.oddwwwwddo.', '.oddddddddo.', '..oddddddo..',
      '..od....do..', '..oo....oo..',
    ],
    guard: [
      '...oooooo...', '..obbbbbbo..', '..obbbbbbo..', '..oooooooo..',
      '...osssso...', '...osssso...', '....oooo....', '.oggggggggo.',
      'oggggggggggo', 'oggrrggggggo', 'oggggggggggo', '.oggggggggo.',
      '..og....go..', '..oo....oo..',
    ],
    medium: [
      '...oooooo...', '..oddddddo..', '.oddddddddo.', '.odssssssdo.',
      '.odssssssdo.', '.odssssssdo.', '..odssssdo..', '..obbbbbbo..',
      '.obbbbbbbbo.', '.obbbbbbbbo.', '.obbbbbbbby.', '..obbbbbbo..',
      '..ob....bo..', '..oo....oo..',
    ],
  };
  const spriteCache = new Map();

  function spriteSvg(classId) {
    const key = SPRITES[classId] ? classId : 'detective';
    if (spriteCache.has(key)) return spriteCache.get(key);
    let rects = '';
    SPRITES[key].forEach((row, y) => {
      const line = (row + '............').slice(0, 12);
      for (let x = 0; x < 12; x += 1) {
        const color = SPRITE_PALETTE[line[x]];
        if (color) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`;
      }
    });
    const svg = `<svg class="sprite" viewBox="0 0 12 14" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
    spriteCache.set(key, svg);
    return svg;
  }

  function dieSvg(sides) {
    return `<svg class="die-svg" viewBox="0 0 100 100" aria-hidden="true">${DIE_SHAPES[sides] || DIE_SHAPES[20]}</svg>`;
  }

  const state = {
    classes: [],
    stats: [],
    themes: [],
    selectedClass: 'detective',
    createStats: null,
    serverKey: false,
    view: 'home',
    room: null,
    me: { code: null, playerId: null, token: null },
    tab: 'case',
    diceQueue: [],
    diceBusy: false,
    lastLogId: null,
    lastCaseId: null,
    lastActionId: null,
    lastChatId: null,
    chatSeen: 0,
    lastWorld: null,
    shownEnding: null,
    socketReady: false,
  };

  let socket = null;

  // ───────────────────────── 소켓 ─────────────────────────

  function connectSocket() {
    socket = io({ transports: ['websocket', 'polling'], reconnectionDelayMax: 5000 });

    socket.on('connect', () => {
      state.socketReady = true;
      updateConnectionNote();
      if (state.me.code && state.me.token && state.view === 'room') {
        emitAck('room:reconnect', { code: state.me.code, playerId: state.me.playerId, token: state.me.token }).then((res) => {
          if (!res || !res.ok) {
            toast('연결이 끊겨 방에서 나왔습니다. 다시 입장해 주세요.', 'error');
            goHome();
          }
        });
      }
    });

    socket.on('disconnect', () => {
      state.socketReady = false;
      updateConnectionNote();
    });

    socket.on('room:state', (payload) => {
      state.room = payload;
      renderRoom();
    });

    socket.on('dice:event', (e) => enqueueDice(e));

    socket.on('toast', (t) => toast(t.text, t.kind === 'error' ? 'error' : 'ok'));

    socket.on('whisper', (w) => showWhisper(w));

    socket.on('gm:done', () => {
      requestAnimationFrame(() => {
        scrollPanelToBottom('#case-stream', true);
        scrollPanelToBottom('#action-stream', true);
      });
    });
  }

  function emitAck(event, payload) {
    return new Promise((resolve) => {
      if (!socket) return resolve({ ok: false, error: '연결이 없습니다.' });
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve({ ok: false, error: '서버 응답이 없습니다. 연결을 확인해 주세요.' });
        }
      }, 9000);
      socket.emit(event, payload, (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(res || { ok: false, error: '응답이 없습니다.' });
      });
    });
  }

  function updateConnectionNote() {
    const note = $('#gm-status');
    if (!note) return;
    if (state.view === 'room' && !state.socketReady) {
      note.textContent = '연결이 끊겼습니다 — 다시 연결 중…';
      note.classList.add('busy');
    }
  }

  // ───────────────────────── 부트스트랩 ─────────────────────────

  let booted = false;
  async function boot() {
    if (booted) return;
    booted = true;
    let meta = null;
    try {
      const [cRes, sRes] = await Promise.all([fetch('/api/classes'), fetch('/api/status')]);
      meta = await cRes.json();
      const status = await sRes.json();
      state.serverKey = Boolean(status.serverKey);
    } catch {
      showFormError('create', '서버에 연결하지 못했습니다. 잠시 뒤 새로고침해 주세요.');
      return;
    }

    state.classes = meta.classes;
    state.stats = meta.stats;
    state.themes = meta.themes;
    state.selectedClass = state.classes[0].id;
    state.createStats = { ...state.classes[0].stats };

    renderClasses();
    renderStatsEditor();
    renderJoinClassSelect();
    renderDiceStatSelect();
    renderDiceTray();
    renderKeyAvailability();
    renderServerNote();
    renderResumePill();

    connectSocket();
    wireHome();
    wireRoom();
    wireModal();
    wireSound();

    const pathCode = (location.pathname.match(/\/room\/(\d{6})/) || [])[1] || null;
    const saved = readSession();

    if (pathCode) {
      $('#join-code').value = pathCode;
      if (saved && saved.code === pathCode) {
        const res = await emitAck('room:reconnect', {
          code: saved.code,
          playerId: saved.playerId,
          token: saved.token,
        });
        if (res && res.ok) {
          state.me = { code: res.code, playerId: res.playerId, token: res.token };
          enterRoom(res.state);
          return;
        }
      }
      switchLobbyPane('join');
      if (!$('#join-char-name').value) $('#join-char-name').focus();
    }
  }

  function renderServerNote() {
    const el = $('#server-note');
    if (!el) return;
    el.hidden = false;
    el.textContent = state.serverKey
      ? '✓ 서버 공용 Gemini 열쇠 연결됨 — 키 입력 없이 바로 시작'
      : '서버 열쇠 없음 — 방장이 Gemini API 키를 넣으면 AI GM이 작동합니다';
    el.style.color = state.serverKey ? '' : 'var(--ink-faint)';
    el.style.background = state.serverKey ? '' : 'rgba(236,230,217,0.03)';
    el.style.borderColor = state.serverKey ? '' : 'var(--line)';
  }

  function renderKeyAvailability() {
    const stateEl = $('#key-state');
    const helpEl = $('#key-help');
    const box = $('#key-box');
    if (state.serverKey) {
      stateEl.textContent = '서버 키 사용 중';
      stateEl.classList.add('ok');
      $('#create-key').closest('.key-body').hidden = true;
      box.open = false;
    } else {
      stateEl.textContent = '직접 입력 가능 (선택)';
      if (helpEl) helpEl.style.display = '';
    }
  }

  function renderResumePill() {
    const saved = readSession();
    if (!saved || !saved.code || !saved.name) return;
    const hero = $('.hero');
    const pill = document.createElement('button');
    pill.className = 'chip resume-pill';
    pill.innerHTML = `이전 사건 이어하기 · <b>${esc(saved.name)}</b> <span>${saved.code}</span>`;
    pill.addEventListener('click', async () => {
      const res = await emitAck('room:reconnect', { code: saved.code, playerId: saved.playerId, token: saved.token });
      if (res && res.ok) {
        state.me = { code: res.code, playerId: res.playerId, token: res.token };
        enterRoom(res.state);
      } else {
        toast('이전 사건은 이미 닫혔습니다.', 'error');
        pill.remove();
      }
    });
    hero.appendChild(pill);
  }

  // ───────────────────────── 로비 렌더 ─────────────────────────

  function renderClasses() {
    const grid = $('#class-grid');
    grid.innerHTML = state.classes
      .map((c) => {
        const statLine = state.stats.map((s) => `${s.id} ${c.stats[s.id]}`).join(' · ');
        return `
          <button type="button" class="class-card${c.id === state.selectedClass ? ' is-active' : ''}" data-class="${c.id}" role="radio" aria-checked="${c.id === state.selectedClass}">
            <span class="cc-icon">${c.icon}</span>
            <span class="cc-name">${esc(c.name)}</span>
            <span class="cc-tag">${esc(c.tagline)}</span>
            <span class="cc-stats">${esc(statLine)}</span>
          </button>`;
      })
      .join('');

    $$('.class-card', grid).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedClass = btn.dataset.class;
        const cls = state.classes.find((c) => c.id === state.selectedClass);
        state.createStats = { ...cls.stats };
        $('#create-specialty').value = cls.specialty;
        renderClasses();
        renderStatsEditor();
      });
    });
  }

  function renderStatsEditor() {
    const editor = $('#stats-editor');
    if (!editor || !state.createStats) return;
    editor.innerHTML = state.stats
      .map((s) => {
        const v = state.createStats[s.id];
        const mod = Math.floor((v - 10) / 2);
        return `
          <div class="stat-row" data-stat="${s.id}">
            <span class="stat-abbr">${s.id}</span>
            <span class="stat-name">${s.ko}</span>
            <span class="stat-stepper">
              <button type="button" data-step="-1" aria-label="${s.ko} 감소">−</button>
              <span class="stat-val">${v}</span>
              <button type="button" data-step="1" aria-label="${s.ko} 증가">+</button>
            </span>
            <span class="stat-mod">${fmtMod(mod)}</span>
          </div>`;
      })
      .join('');

    $$('.stat-row', editor).forEach((row) => {
      const id = row.dataset.stat;
      $$('button', row).forEach((btn) => {
        btn.addEventListener('click', () => {
          const delta = Number(btn.dataset.step);
          const next = Math.max(3, Math.min(20, state.createStats[id] + delta));
          const total = Object.values({ ...state.createStats, [id]: next }).reduce((a, b) => a + b, 0);
          if (delta > 0 && total > 75) {
            toast('능력치 합계는 75를 넘을 수 없습니다.', 'error');
            return;
          }
          state.createStats[id] = next;
          renderStatsEditor();
        });
      });
    });

    const total = Object.values(state.createStats).reduce((a, b) => a + b, 0);
    const totalEl = $('#stat-total');
    totalEl.textContent = `합계 ${total}`;
    totalEl.classList.toggle('over', total > 75);
  }

  function renderJoinClassSelect() {
    const sel = $('#join-class');
    sel.innerHTML = state.classes.map((c) => `<option value="${c.id}">${c.icon} ${esc(c.name)}</option>`).join('');
  }

  function renderDiceTray() {
    const tray = $('#dice-tray');
    if (!tray) return;
    tray.innerHTML = [20, 12, 10, 8, 6, 4]
      .map(
        (s) =>
          `<button class="die-btn" data-sides="${s}" aria-label="d${s} 굴리기"><span class="die-shape">${dieSvg(s)}</span><em>d${s}</em></button>`
      )
      .join('');
  }

  function renderDiceStatSelect() {    const sel = $('#dice-stat');
    if (!sel) return;
    const prev = sel.value;
    const room = state.room;
    let mods = null;
    if (room) {
      const me = room.players.find((p) => p.id === state.me.playerId);
      if (me) mods = me.mods;
    }
    sel.innerHTML =
      '<option value="">보정 없음</option>' +
      state.stats
        .map((s) => {
          const m = mods ? ` (${fmtMod(mods[s.id])})` : '';
          return `<option value="${s.id}">${s.id} ${s.ko}${m}</option>`;
        })
        .join('');
    if (prev && $$('option', sel).some((o) => o.value === prev)) sel.value = prev;
  }

  function switchLobbyPane(pane) {
    $$('.lobby-tab').forEach((t) => {
      const on = t.dataset.pane === pane;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', String(on));
    });
    $$('.lobby-pane').forEach((p) => p.classList.toggle('is-active', p.id === `form-${pane}`));
  }

  function showFormError(which, msg) {
    const el = $(`#${which}-error`);
    if (el) el.textContent = msg || '';
  }

  function wireHome() {
    $$('.lobby-tab').forEach((tab) => {
      tab.addEventListener('click', () => switchLobbyPane(tab.dataset.pane));
    });

    $$('#create-theme .seg').forEach((seg) => {
      seg.addEventListener('click', () => {
        $$('#create-theme .seg').forEach((s) => {
          s.classList.remove('is-active');
          s.setAttribute('aria-checked', 'false');
        });
        seg.classList.add('is-active');
        seg.setAttribute('aria-checked', 'true');
      });
    });

    $$('#hint-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const hint = $('#create-hint');
        hint.value = chip.dataset.hint;
        hint.focus();
      });
    });

    $('#join-code').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    });

    $('#form-create').addEventListener('submit', async (e) => {
      e.preventDefault();
      showFormError('create', '');
      const playerName = $('#create-char-name').value.trim();
      if (!playerName) return showFormError('create', '조사자 이름을 적어 주세요.');
      const btn = $('#btn-create');
      btn.disabled = true;
      btn.textContent = '사건 파일 만드는 중…';
      const themeBtn = $('#create-theme .seg.is-active');
      const res = await emitAck('lobby:create', {
        roomName: $('#create-room-name').value.trim(),
        theme: themeBtn ? themeBtn.dataset.theme : 'occult',
        hint: $('#create-hint').value.trim(),
        playerName,
        classId: state.selectedClass,
        stats: state.createStats,
        specialty: $('#create-specialty').value.trim(),
        apiKey: $('#create-key').value.trim(),
      });
      btn.disabled = false;
      btn.textContent = '사건 파일 열기';
      if (!res || !res.ok) return showFormError('create', (res && res.error) || '방을 만들지 못했습니다.');
      state.me = { code: res.code, playerId: res.playerId, token: res.token };
      writeSession(res.code, playerName);
      enterRoom(res.state);
    });

    $('#form-join').addEventListener('submit', async (e) => {
      e.preventDefault();
      showFormError('join', '');
      const code = $('#join-code').value.trim();
      const playerName = $('#join-char-name').value.trim();
      if (code.length !== 6) return showFormError('join', '6자리 참가 코드를 확인해 주세요.');
      if (!playerName) return showFormError('join', '이름을 적어 주세요.');
      const btn = $('#btn-join');
      btn.disabled = true;
      btn.textContent = '합류하는 중…';
      const res = await emitAck('room:join', { code, playerName, classId: $('#join-class').value });
      btn.disabled = false;
      btn.textContent = '합류하기';
      if (!res || !res.ok) return showFormError('join', (res && res.error) || '입장하지 못했습니다.');
      state.me = { code: res.code, playerId: res.playerId, token: res.token };
      writeSession(res.code, playerName);
      enterRoom(res.state);
    });
  }

  function readSession() {
    try {
      return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    } catch {
      return null;
    }
  }
  function writeSession(code, name) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ ...state.me, name, at: Date.now() }));
    } catch {
      /* ignore */
    }
  }

  // ───────────────────────── 방 입장/이탈 ─────────────────────────

  function enterRoom(roomState) {
    if (!roomState) return;
    state.room = roomState;
    state.view = 'room';
    state.tab = 'case';
    state.lastLogId = null;
    state.lastCaseId = null;
    state.lastActionId = null;
    state.lastChatId = null;
    state.chatSeen = (roomState.chat || []).length;
    document.body.dataset.view = 'room';
    $('#view-home').hidden = true;
    $('#view-room').hidden = false;
    history.replaceState({ code: roomState.code }, '', `/room/${roomState.code}`);
    applyTab();
    renderRoom();
    scrollPanelToBottom('#case-stream', false);
    scrollPanelToBottom('#action-stream', false);
    scrollPanelToBottom('#chat-stream', false);
    if (!('ontouchstart' in window)) setTimeout(() => $('#composer-input').focus(), 150);
  }

  function goHome() {
    state.room = null;
    state.me = { code: null, playerId: null, token: null };
    state.view = 'home';
    document.body.dataset.view = 'home';
    document.body.dataset.world = 'normal';
    document.body.dataset.mood = 'calm';
    $('#view-room').hidden = true;
    $('#view-home').hidden = false;
    history.replaceState({}, '', '/');
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      /* ignore */
    }
  }

  async function leaveRoom() {
    if (!state.me.code) return;
    const ok = window.confirm('이 사건에서 나갈까요? 자리는 사라지고, 방장이면 다음 사람에게 넘어갑니다.');
    if (!ok) return;
    await emitAck('room:leave', {});
    goHome();
  }

  // ───────────────────────── 방 렌더 ─────────────────────────

  function renderRoom() {
    const room = state.room;
    if (!room || state.view !== 'room') return;

    $('#room-name').textContent = room.name;
    $('#room-theme').textContent = room.themeLabel;
    $('#room-code').textContent = room.code;
    $('#room-phase').textContent = room.phase === 'playing' ? `장면 ${room.turn}` : '대기 중';
    $('#party-count').textContent = `${room.players.length}/${room.maxPlayers}`;
    const caseCount = $('#case-count');
    if (caseCount) caseCount.textContent = `SCENE ${room.turn}`;

    const startBtn = $('#btn-start');
    startBtn.hidden = room.phase === 'playing';

    const scene = $('#scene-banner');
    if (room.scene && room.scene.title) {
      scene.hidden = false;
      $('#scene-title').textContent = room.scene.title;
      $('#scene-summary').textContent = room.scene.summary || '';
      const loc = $('#scene-loc');
      if (loc) {
        loc.textContent = room.scene.location || '';
        loc.hidden = !room.scene.location;
      }
    } else {
      scene.hidden = true;
    }

    renderParty(room);
    renderDoom(room);
    renderClues(room);
    renderVote(room);
    renderMap(room);
    maybeShowEnding(room);
    renderCase(room);
    renderAction(room);
    renderChat(room);
    renderChecks(room);
    renderActionChecks(room);
    renderSuggestions(room);
    renderKeyLine(room);
    renderDiceStatSelect();
    renderComposerState(room);
    updateTabBadges(room);
  }

  function renderParty(room) {
    const list = $('#party-list');
    list.innerHTML = room.players
      .map((p) => {
        const hpPct = Math.max(0, Math.min(100, Math.round((p.hp.cur / Math.max(1, p.hp.max)) * 100)));
        const sanPct = Math.max(0, Math.min(100, Math.round((p.san.cur / Math.max(1, p.san.max)) * 100)));
        const hpClass = hpPct <= 30 ? 'low' : hpPct >= 90 ? 'high' : '';
        const tags = [];
        for (const it of p.items || []) tags.push(`<span class="item-tag">${esc(it)}</span>`);
        if (p.boon > 0) tags.push(`<span class="boon-tag">합류 보정 +${p.boon}</span>`);
        return `
          <div class="party-card${p.id === state.me.playerId ? ' is-me' : ''}${p.connected ? '' : ' offline'}${p.hp.cur === 0 ? ' down' : ''}">
            <div class="pc-head">
              <span class="pc-icon">${spriteSvg(p.classId)}</span>
              <div style="min-width:0;flex:1">
                <div class="pc-name">${esc(p.name)}${p.isHost ? '<span class="crown" title="방장">◆</span>' : ''}${p.connected ? '' : '<span class="pc-cls">OFF</span>'}${p.afk ? '<span class="afk-tag">💤 AFK</span>' : ''}</div>
                <div class="pc-sub">${esc(p.className)}</div>
              </div>
            </div>
            <div class="bar-row">
              <span class="bar-tag">HP</span>
              <span class="bar"><i class="hp-fill ${hpClass}" style="width:${hpPct}%"></i></span>
              <span class="bar-num">${p.hp.cur}/${p.hp.max}</span>
            </div>
            <div class="bar-row">
              <span class="bar-tag">SAN</span>
              <span class="bar"><i class="san-fill ${sanPct <= 30 ? 'low' : ''}" style="width:${sanPct}%"></i></span>
              <span class="bar-num">${p.san.cur}/${p.san.max}</span>
            </div>
            <div class="pc-stats">
              ${state.stats.map((s) => `<div class="pc-stat">${s.id}<b>${fmtMod(p.mods[s.id])}</b></div>`).join('')}
            </div>
            ${p.status.length ? `<div class="pc-status">${p.status.map((s) => `<span class="st">${esc(s)}</span>`).join('')}</div>` : ''}
            ${tags.length ? `<div class="pc-tags">${tags.join('')}</div>` : ''}
          </div>`;
      })
      .join('');

    if (!room.players.length) list.innerHTML = '<p class="check-empty">아직 조사자가 없다.</p>';
  }

  function doomLabel(doom) {
    if (doom >= 90) return '파멸 직전 — 세계가 당신을 알아본다';
    if (doom >= 75) return '임박 — 규칙이 무너지고 있다';
    if (doom >= 50) return '침식 — 대가가 몸에 새겨진다';
    if (doom >= 25) return '균열 — 일상이 벌어지기 시작했다';
    return '안정 — 아직 규칙이 통한다';
  }

  function renderDoom(room) {
    const doom = Math.max(0, Math.min(100, Number(room.doom) || 0));
    $('#doom-val').textContent = `${doom}%`;
    const fill = $('#doom-fill');
    fill.style.width = `${doom}%`;
    fill.className = `doom-fill${doom >= 75 ? ' danger' : doom >= 40 ? ' warn' : ''}`;
    const st = $('#doom-state');
    st.textContent = doomLabel(doom);
    st.className = `doom-state${doom >= 75 ? ' danger' : doom >= 40 ? ' warn' : ''}`;
  }

  function renderClues(room) {
    const clues = room.clues || [];
    $('#clue-count').textContent = String(clues.length);
    const list = $('#clue-list');
    if (!clues.length) {
      list.innerHTML = '<p class="clue-empty">아직 확보한 단서가 없다. 조사가 진행되면 여기에 쌓인다.</p>';
      return;
    }
    list.innerHTML = clues
      .map((c) => `<div class="clue-item"><b>CLUE ${String(c.id || '').replace('cl', '#')} · ${c.turn != null ? `${c.turn}장면` : ''}</b>${esc(c.text)}</div>`)
      .join('');
  }

  function renderVote(room) {
    const bar = $('#vote-bar');
    const v = room.vote;
    const headerBtn = $('#btn-vote');
    if (!v) {
      bar.hidden = true;
      if (headerBtn) {
        headerBtn.textContent = '재시작';
        headerBtn.disabled = false;
      }
      return;
    }
    bar.hidden = false;
    if (headerBtn) {
      headerBtn.textContent = '재시작 투표중';
      headerBtn.disabled = true;
    }
    const mine = v.approvals.some((a) => a.id === state.me.playerId);
    $('#vote-text').textContent = `재시작 투표 · 찬성 ${v.approvals.length} / ${v.activeCount}명 (과반수 ${v.needed} 필요)`;
    $('#vote-sub').textContent = `${v.initiatorName} 님이 열음${v.approvals.length ? ` · ${v.approvals.map((a) => a.name).join(', ')}` : ''}`;
    const yes = $('#vote-yes');
    const no = $('#vote-no');
    const cancel = $('#vote-cancel');
    yes.hidden = false;
    yes.disabled = mine;
    yes.textContent = mine ? '찬성함' : '찬성';
    no.hidden = !mine;
    const isHost = room.hostId === state.me.playerId;
    cancel.hidden = !(v.initiatorId === state.me.playerId || isHost);
  }

  function statKo(id) {
    const s = state.stats.find((x) => x.id === id);
    return s ? s.ko : id;
  }

  function renderActionChecks(room) {
    const box = $('#action-checks');
    const open = (room.checks || []).filter((c) => !c.resolved);
    if (!open.length) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML =
      '<span class="ac-label">판정 대기</span>' +
      open
        .map(
          (c) =>
            `<button class="ac-btn" data-check="${c.id}" type="button">🎲 [${esc(statKo(c.stat))}(${esc(c.stat)}) 판정 · DC ${c.dc}] 굴리기</button>`
        )
        .join('');
    $$('.ac-btn', box).forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const res = await emitAck('check:roll', { checkId: btn.dataset.check });
        if (!res || !res.ok) {
          btn.disabled = false;
          toast((res && res.error) || '판정을 굴리지 못했습니다.', 'error');
        }
      });
    });
  }

  function renderMap(room) {
    const grid = $('#map-grid');
    if (!grid) return;
    const myZone = (room.players.find((p) => p.id === state.me.playerId) || {}).zone;
    const loc = $('#map-loc');
    if (loc) loc.textContent = room.scene.location || '—';
    const phaseEl = $('#map-phase');
    const phase = room.worldPhase || 'normal';
    if (phaseEl) {
      phaseEl.textContent = phase === 'otherworld' ? 'OTHERWORLD' : phase === 'eerie' ? 'EERIE' : 'NORMAL';
      phaseEl.className = `map-phase ${phase}`;
    }
    document.body.dataset.world = phase;
    const mood = room.mood || 'calm';
    document.body.dataset.mood = mood;
    if (state.lastWorld !== phase) {
      if (state.lastWorld) {
        if (phase === 'otherworld') Sound.otherworld();
        else if (phase === 'eerie') Sound.eerie();
      }
      state.lastWorld = phase;
    }
    const moodEl = $('#mood-chip');
    if (moodEl) {
      const label = { calm: 'CALM', mystery: 'MYSTERY', tense: 'TENSE', horror: 'HORROR', otherworld: 'OTHERWORLD' }[mood] || 'CALM';
      moodEl.textContent = label;
      moodEl.className = `mood-chip ${mood}`;
    }

    grid.innerHTML = room.zones
      .map((z) => {
        if (!z.discovered) {
          return `<button class="map-cell fog" type="button" disabled aria-label="미확인 구역"><span class="mc-name">???</span><span class="mc-mark">?</span></button>`;
        }
        const here = room.players.filter((p) => p.zone === z.id);
        const mark = z.state === 'danger' ? '!' : z.state === 'clue' ? '◆' : z.state === 'corrupted' ? '✕' : '';
        return `<button class="map-cell ${esc(z.state)}${z.id === myZone ? ' current' : ''}" type="button" data-zone="${z.id}" title="${esc(z.name)}${z.note ? ` — ${esc(z.note)}` : ''}">
          <span class="mc-name">${esc(z.name)}</span>
          <span class="mc-mark">${mark}</span>
          <span class="map-tokens">${here
            .map((p) => `<span class="map-token${p.id === state.me.playerId ? ' me' : ''}" title="${esc(p.name)}">${spriteSvg(p.classId)}</span>`)
            .join('')}</span>
        </button>`;
      })
      .join('');

    $$('.map-cell[data-zone]', grid).forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!state.room || state.room.gm.busy) return;
        const res = await emitAck('zone:move', { zoneId: btn.dataset.zone });
        if (!res || !res.ok) toast((res && res.error) || '이동하지 못했습니다.', 'error');
      });
    });
  }

  function entryHtml(e) {
    if (e.type === 'narration') {
      return `<div class="entry narration">
        <span class="n-kicker">${esc(e.sceneTitle || 'GM')}</span>
        <span class="n-text">${esc(e.text)}</span>
        ${e.model ? `<span class="n-model">${esc(e.model === 'local' ? '기본 오프닝 · AI 열쇠 대기 중' : `GM · ${e.model}`)}</span>` : ''}
      </div>`;
    }
    if (e.type === 'action') {
      return `<div class="entry action ${e.kind === 'say' ? 'say' : ''}">
        <span class="a-icon">${e.classIcon || '•'}</span>
        <div class="a-body">
          <div class="a-name">${esc(e.playerName)} <span class="a-cls">${esc(e.className || '')}</span></div>
          <div class="a-text">${esc(e.text)}</div>
        </div>
      </div>`;
    }
    if (e.type === 'dice') {
      const cls = e.crit ? 'crit' : e.fumble ? 'fumble' : '';
      const verdict = e.dc != null
        ? `<span class="verdict ${e.success ? 'win' : 'lose'}">${e.crit ? 'CRITICAL' : e.fumble ? 'FUMBLE' : e.success ? '성공' : '실패'}</span>`
        : e.crit
          ? '<span class="verdict win">CRITICAL</span>'
          : e.fumble
            ? '<span class="verdict lose">FUMBLE</span>'
            : '';
      const mod = e.mod ? `<span class="mod"> ${fmtMod(e.mod)}</span>` : '';
      const total = e.mod ? ` = ${e.total}` : '';
      return `<div class="entry dice">
        <div class="dice-line ${cls}">
          <span class="who">${esc(e.playerName)}</span>
          <span class="die-tag">d${e.sides}</span>
          <span class="roll">${e.value}${mod}${total}</span>
          ${verdict}
          ${e.dc != null ? `<span class="lbl">DC ${e.dc}${e.label ? ` · ${esc(e.label)}` : ''}</span>` : e.label ? `<span class="lbl">${esc(e.label)}</span>` : ''}
        </div>
      </div>`;
    }
    if (e.type === 'system') {
      return `<div class="entry system ${esc(e.kind || '')}"><span class="s-text">${esc(e.text)}</span></div>`;
    }
    return '';
  }

  // ──────────────────── 세 창 분리: 사건 / 행동 / 채팅 ────────────────────

  // 사건창에 남는 시스템 기록(장면·단서·상태·이면세계). 메타 알림은 채팅창으로 보낸다.
  const CHAT_SYSTEM_KINDS = new Set(['open', 'join', 'leave', 'host', 'keys', 'vote', 'restart', 'boon', 'info']);

  function isCaseEntry(e) {
    if (!e) return false;
    if (e.type === 'narration') return true;
    if (e.type === 'system') return !CHAT_SYSTEM_KINDS.has(e.kind || 'info');
    return false;
  }

  function isActionEntry(e) {
    if (!e) return false;
    if (e.type === 'dice') return true;
    if (e.type === 'action') return e.kind !== 'say';
    if (e.type === 'system') return e.kind === 'success' || e.kind === 'fail';
    return false;
  }

  function lastNarrationIndex(log) {
    for (let i = log.length - 1; i >= 0; i -= 1) {
      if (log[i].type === 'narration') return i;
    }
    return -1;
  }

  // ① 사건창 — AI GM 서사와 사건의 상태 변화만
  function renderCase(room) {
    const stream = $('#case-stream');
    if (!stream) return;
    const nearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 90;
    const prevScroll = stream.scrollTop;

    const items = room.log.filter(isCaseEntry);

    if (!items.length) {
      stream.innerHTML = `<div class="log-empty">
        <b>아직 사건 기록이 없다.</b>
        방장이 「사건 시작」을 누르면 AI GM이 오프닝을 연다.<br>
        GM의 서사와 단서·이면세계 변화만 이 창에 쌓인다.
      </div>`;
      state.lastCaseId = null;
      return;
    }

    stream.innerHTML = items.map((e) => entryHtml(e)).join('');

    const last = items[items.length - 1];
    if (nearBottom || state.lastCaseId === null) scrollPanelToBottom('#case-stream', false);
    else stream.scrollTop = prevScroll;
    state.lastCaseId = last.id;
  }

  // ② 행동창 — 이번 턴에 제출된 행동 선언과 주사위 판정 결과
  function renderAction(room) {
    const stream = $('#action-stream');
    if (!stream) return;
    const nearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 70;
    const prevScroll = stream.scrollTop;

    const boundary = lastNarrationIndex(room.log);
    const past = [];
    const current = [];
    room.log.forEach((e, i) => {
      if (!isActionEntry(e)) return;
      if (i > boundary) current.push(e);
      else past.push(e);
    });

    let html = '';
    if (!past.length && !current.length) {
      html = `<div class="log-empty small">
        <b>아직 행동이 없다.</b>
        이번 턴에 할 행동을 아래에 적고 「행동 제출」을 누르면 GM에게 전달된다.
      </div>`;
    } else {
      html = past.map((e) => entryHtml(e)).join('');
      html += `<div class="turn-divider"><span>이번 턴${current.length ? ` · ${current.length}건` : ''}</span></div>`;
      html += current.length
        ? current.map((e) => entryHtml(e)).join('')
        : '<p class="stream-empty">아직 이번 턴에 제출된 행동이 없다.</p>';
    }
    stream.innerHTML = html;

    const last = current.length ? current[current.length - 1] : null;
    const marker = last ? last.id : `turn${room.turn}`;
    if (nearBottom || state.lastActionId !== marker) scrollPanelToBottom('#action-stream', false);
    else stream.scrollTop = prevScroll;
    state.lastActionId = marker;

    renderTurnBar(room, room.log.slice(boundary + 1));
  }

  function renderTurnBar(room, turnLog) {
    const bar = $('#turn-bar');
    if (!bar) return;
    const submitted = new Set(
      (turnLog || []).filter((e) => e.type === 'action' && e.kind !== 'say').map((e) => e.playerId)
    );
    const count = $('#action-count');

    if (room.phase === 'ended') {
      if (count) count.textContent = '';
      bar.innerHTML = '<span class="tb-hint">사건이 종결되었다. 「재시작」 투표로 새 사건을 열 수 있다.</span>';
      return;
    }

    const active = room.players.filter((p) => p.connected && !p.afk);
    if (room.phase === 'lobby') {
      if (count) count.textContent = '';
      bar.innerHTML = `<span class="tb-hint">「사건 시작」을 누르면 AI GM이 오프닝을 연다. 오프닝 전에도 행동을 적어 둘 수 있다.</span>`;
      return;
    }
    if (!active.length) {
      if (count) count.textContent = '';
      bar.innerHTML = '<span class="tb-hint">지금 활동 중인 조사자가 없다.</span>';
      return;
    }
    const doneCount = active.filter((p) => submitted.has(p.id)).length;
    if (count) count.textContent = doneCount ? `${doneCount}명 제출` : '';
    bar.innerHTML =
      `<span class="tb-label">제출 ${doneCount}/${active.length}</span>` +
      active
        .map(
          (p) =>
            `<span class="turn-chip${submitted.has(p.id) ? ' done' : ''}">${submitted.has(p.id) ? '✓' : '○'} ${esc(p.name)}</span>`
        )
        .join('');
  }

  function chatMsgHtml(m) {
    const mine = m.playerId === state.me.playerId;
    return `<div class="chat-msg${mine ? ' is-me' : ''}">
      <div class="cm-top"><span class="cm-name">${esc(m.name)}</span><span class="cm-time">${hhmm(m.t)}</span></div>
      <div class="cm-text">${esc(m.text)}</div>
    </div>`;
  }

  // ③ 채팅창 — 파티 잡담/OOC + 초대·입장 같은 메타 알림
  function renderChat(room) {
    const stream = $('#chat-stream');
    if (!stream) return;
    const nearBottom = stream.scrollHeight - stream.scrollTop - stream.clientHeight < 70;
    const prevScroll = stream.scrollTop;

    const meta = room.log
      .filter((e) => e.type === 'system' && CHAT_SYSTEM_KINDS.has(e.kind || 'info'))
      .map((e) => ({ t: e.t, html: `<div class="chat-sys">${esc(e.text)}</div>` }));
    const msgs = (room.chat || []).map((m) => ({ t: m.t, html: chatMsgHtml(m) }));
    const items = meta.concat(msgs).sort((a, b) => (a.t || 0) - (b.t || 0)).slice(-200);

    $('#chat-count').textContent = String((room.chat || []).length);

    if (!items.length) {
      stream.innerHTML = `<div class="log-empty small">
        <b>아직 잡담이 없다.</b>
        사건과 상관없는 이야기·작전 회의는 여기서 나누면 사건창이 깔끔하게 유지된다.
      </div>`;
      state.lastChatId = null;
      return;
    }

    stream.innerHTML = items.map((i) => i.html).join('');
    const last = items[items.length - 1];
    const marker = `${last.t}|${last.html.length}`;
    if (nearBottom || state.lastChatId !== marker) scrollPanelToBottom('#chat-stream', false);
    else stream.scrollTop = prevScroll;
    state.lastChatId = marker;
  }

  function scrollPanelToBottom(sel, smooth) {
    const el = $(sel);
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    });
  }

  function renderChecks(room) {
    const box = $('#check-list');
    if (!room.checks || !room.checks.length) {
      box.innerHTML = '<p class="check-empty">아직 판정 요구가 없다. GM이 요구하면 여기서 바로 굴릴 수 있다.</p>';
      return;
    }
    box.innerHTML = room.checks
      .map((c) => {
        const target = c.targetPlayerId ? room.players.find((p) => p.id === c.targetPlayerId) : null;
        const done = c.resolved;
        return `<div class="check-card${done ? ' done' : ''}">
          <div class="check-top">
            <span class="check-stat">${c.stat}</span>
            <span class="check-dc">DC ${c.dc}</span>
            ${target ? `<span class="check-target">대상 ${esc(target.name)}</span>` : ''}
          </div>
          <div class="check-label">${esc(c.label)}</div>
          ${c.reason ? `<div class="check-reason">${esc(c.reason)}</div>` : ''}
          ${
            done
              ? `<div class="check-result ${done.success ? 'win' : 'lose'}">${esc(done.playerName)} · ${done.value}${done.mod ? fmtMod(done.mod) : ''} = ${done.total} ${done.crit ? '· CRITICAL' : done.fumble ? '· FUMBLE' : ''}</div>`
              : `<button class="btn btn-ghost btn-sm check-btn" data-check="${c.id}">d20 + ${c.stat} 굴리기</button>`
          }
        </div>`;
      })
      .join('');

    $$('.check-btn', box).forEach((btn) => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const res = await emitAck('check:roll', { checkId: btn.dataset.check });
        if (!res || !res.ok) {
          btn.disabled = false;
          toast((res && res.error) || '판정을 굴리지 못했습니다.', 'error');
        }
      });
    });
  }

  function renderSuggestions(room) {
    const box = $('#suggestions');
    if (!room.suggestions || !room.suggestions.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = room.suggestions
      .map((s) => `<button type="button" class="sug">${esc(s)}</button>`)
      .join('');
    $$('.sug', box).forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $('#composer-input');
        input.value = btn.textContent;
        input.focus();
      });
    });
  }

  function renderKeyLine(room) {
    const el = $('#key-line');
    const link = $('.key-sub .mini-link');
    if (link) link.hidden = Boolean(room.key.server);
    if (room.key.server) {
      el.className = 'key-line ok';
      el.textContent = '서버 공용 키 사용 중 — 따로 넣을 필요 없음';
    } else if (room.key.room) {
      el.className = 'key-line ok';
      el.textContent = '이 방 전용 키 연결됨 (서버 메모리에만 보관)';
    } else {
      el.className = 'key-line warn';
      el.textContent = '열쇠 없음 — 주사위·기록은 되지만 AI GM은 방장 키가 필요하다.';
    }
  }

  function renderComposerState(room) {
    const gm = $('#gm-status');
    const btn = $('#btn-gm');
    if (room.gm.busy) {
      gm.className = 'gm-status busy';
      gm.textContent = 'AI GM이 장면을 쓰고 있다…';
      btn.disabled = true;
      btn.textContent = '장면 쓰는 중…';
    } else {
      gm.className = 'gm-status';
      gm.textContent = room.key.available
        ? 'AI GM 준비됨 · 행동을 쌓고 「AI GM 진행」'
        : 'AI GM 열쇠 없음 · 주사위와 기록은 그대로 쓸 수 있다';
      btn.disabled = false;
      btn.textContent = 'AI GM 진행';
    }

    const afkBtn = $('#btn-gm-afk');
    if (afkBtn) {
      const afkCount = room.players.filter((p) => p.afk && p.connected).length;
      afkBtn.hidden = afkCount === 0;
      afkBtn.textContent = `⏭️ 자리비움 ${afkCount}명 제외`;
      afkBtn.disabled = room.gm.busy || room.phase === 'ended';
    }

    const pending = $('#pending-badge');
    if (room.pendingCount > 0) {
      pending.hidden = false;
      pending.textContent = `전달 대기 ${room.pendingCount}`;
    } else {
      pending.hidden = true;
    }
  }

  // ───────────────────────── 방 이벤트 ─────────────────────────

  function wireRoom() {
    $('#btn-leave').addEventListener('click', leaveRoom);
    $('#btn-copy-code').addEventListener('click', copyInvite);
    $('#btn-settings').addEventListener('click', openSettings);
    $('#btn-export').addEventListener('click', exportLog);
    $('#btn-edit-char').addEventListener('click', openCharEditor);
    $('#btn-start').addEventListener('click', async () => {
      const res = await emitAck('gm:start', {});
      if (!res || !res.ok) toast((res && res.error) || '시작하지 못했습니다.', 'error');
    });

    $$('.die-btn').forEach((btn) => {
      btn.addEventListener('click', () => rollDice(Number(btn.dataset.sides)));
    });

    $('#btn-stat-roll').addEventListener('click', () => {
      const stat = $('#dice-stat').value || null;
      if (!stat) {
        toast('능력치를 먼저 고르면 보정이 붙습니다.', 'error');
        return;
      }
      rollDice(20, stat);
    });

    $('#dice-dc').addEventListener('input', (e) => {
      e.target.value = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
    });

    $('#btn-act').addEventListener('click', () => sendAction('action'));
    $('#btn-chat-say').addEventListener('click', sendChat);

    const runGm = async (btn) => {
      if (btn) btn.disabled = true;
      const res = await emitAck('gm:run', {});
      if (!res || !res.ok) {
        if (btn) btn.disabled = false;
        toast((res && res.error) || 'GM을 진행하지 못했습니다.', 'error');
      }
    };

    $('#btn-gm').addEventListener('click', (e) => runGm(e.currentTarget));
    $('#btn-gm-afk').addEventListener('click', (e) => runGm(e.currentTarget));

    $('#btn-vote').addEventListener('click', async () => {
      const res = await emitAck('vote:start', {});
      if (!res || !res.ok) toast((res && res.error) || '투표를 열지 못했습니다.', 'error');
      else toast('재시작 투표를 열었습니다. 과반수 찬성이 필요합니다.', 'ok');
    });

    $('#vote-yes').addEventListener('click', async () => {
      const res = await emitAck('vote:cast', { approve: true });
      if (!res || !res.ok) toast((res && res.error) || '투표하지 못했습니다.', 'error');
    });
    $('#vote-no').addEventListener('click', async () => {
      const res = await emitAck('vote:cast', { approve: false });
      if (!res || !res.ok) toast((res && res.error) || '투표하지 못했습니다.', 'error');
    });
    $('#vote-cancel').addEventListener('click', async () => {
      const res = await emitAck('vote:cancel', {});
      if (!res || !res.ok) toast((res && res.error) || '취소하지 못했습니다.', 'error');
    });

    const input = $('#composer-input');
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendAction('action');
      }
    });
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(120, input.scrollHeight)}px`;
    });

    const chatInput = $('#chat-input');
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendChat();
      }
    });
    chatInput.addEventListener('input', () => {
      chatInput.style.height = 'auto';
      chatInput.style.height = `${Math.min(90, chatInput.scrollHeight)}px`;
    });

    $$('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.tab = btn.dataset.tab;
        applyTab();
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('#modal-backdrop').hidden) closeModal();
    });
  }

  function applyTab() {
    $$('.tab-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)));
    $$('.panel').forEach((p) => p.classList.toggle('is-active', p.dataset.panel === state.tab));
    if (state.room) {
      if (state.tab === 'chat') state.chatSeen = (state.room.chat || []).length;
      updateTabBadges(state.room);
    }
  }

  function updateTabBadges(room) {
    if (!room) return;
    const actionBadge = $('#tab-action-badge');
    if (actionBadge) actionBadge.hidden = !(room.pendingCount > 0 && state.tab !== 'action');
    const chatBadge = $('#tab-chat-badge');
    const unseen = (room.chat || []).length - (state.chatSeen || 0);
    if (chatBadge) chatBadge.hidden = !(unseen > 0 && state.tab !== 'chat');
  }

  async function rollDice(sides, stat) {
    if (!state.room) return;
    if (state.room.gm.busy) {
      /* 주사위는 GM 작업 중에도 굴릴 수 있다 */
    }
    const dcRaw = $('#dice-dc').value;
    const dc = dcRaw ? Number(dcRaw) : null;
    const res = await emitAck('dice:roll', { sides, stat: stat || null, dc });
    if (!res || !res.ok) toast((res && res.error) || '주사위를 굴리지 못했습니다.', 'error');
  }

  async function sendAction(kind) {
    const input = $('#composer-input');
    const text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }
    const res = await emitAck('log:action', { text, kind });
    if (!res || !res.ok) {
      toast((res && res.error) || '기록하지 못했습니다.', 'error');
      return;
    }
    input.value = '';
    input.style.height = 'auto';
  }

  async function sendChat() {
    const input = $('#chat-input');
    const text = input.value.trim();
    if (!text) {
      input.focus();
      return;
    }
    const res = await emitAck('chat:say', { text });
    if (!res || !res.ok) {
      toast((res && res.error) || '채팅을 보내지 못했습니다.', 'error');
      return;
    }
    input.value = '';
    input.style.height = 'auto';
  }

  async function copyInvite() {
    if (!state.room) return;
    const url = `${location.origin}/room/${state.room.code}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('초대 링크를 복사했습니다.', 'ok');
    } catch {
      window.prompt('아래 링크를 복사해 주세요', url);
    }
  }

  function exportLog() {
    const room = state.room;
    if (!room) return;
    const lines = [];
    lines.push(`# 자정기록 — ${room.name}`);
    lines.push('');
    lines.push(`- 테마: ${room.themeLabel}`);
    lines.push(`- 참가 코드: ${room.code}`);
    lines.push(`- 장면: ${room.turn}${room.scene.title ? ` · ${room.scene.title}` : ''}`);
    lines.push('');
    lines.push('## 파티');
    for (const p of room.players) {
      lines.push(`- ${p.name} (${p.className}) HP ${p.hp.cur}/${p.hp.max}${p.status.length ? ` · ${p.status.join(', ')}` : ''}`);
    }
    lines.push('');
    lines.push('## 기록');
    for (const e of room.log) {
      const time = hhmm(e.t);
      if (e.type === 'narration') lines.push(`\n**[${time}] GM** — ${e.sceneTitle || ''}\n\n${e.text}\n`);
      else if (e.type === 'action') lines.push(`- [${time}] **${e.playerName}**: ${e.kind === 'say' ? `"${e.text}"` : e.text}`);
      else if (e.type === 'dice') {
        const mod = e.mod ? `${fmtMod(e.mod)}` : '';
        lines.push(`- [${time}] 🎲 ${e.playerName} d${e.sides} ${e.value}${mod}${e.mod ? ` = ${e.total}` : ''}${e.dc != null ? ` vs DC ${e.dc} ${e.success ? '성공' : '실패'}` : ''}${e.crit ? ' (크리티컬)' : e.fumble ? ' (대실패)' : ''}`);
      } else if (e.type === 'system') lines.push(`  - _${e.text}_`);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${room.name.replace(/[\\/:*?"<>|]/g, '_')}-기록.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ───────────────────────── 모달 ─────────────────────────

  function openModal(title, html) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = html;
    $('#modal-backdrop').hidden = false;
    const first = $('#modal-body input, #modal-body select, #modal-body button');
    if (first) setTimeout(() => first.focus(), 60);
  }

  function closeModal() {
    $('#modal-backdrop').hidden = true;
    $('#modal-body').innerHTML = '';
  }

  function wireModal() {
    $('#modal-close').addEventListener('click', closeModal);
    $('#modal-backdrop').addEventListener('click', (e) => {
      if (e.target === $('#modal-backdrop')) closeModal();
    });
  }

  function openSettings() {
    const room = state.room;
    if (!room) return;
    const isHost = room.hostId === state.me.playerId;
    const invite = `${location.origin}/room/${room.code}`;
    const keySection = room.key.server
      ? `<p class="modal-note">서버 공용 Gemini 키를 쓰고 있습니다. 이 방에서는 따로 키를 넣을 필요가 없습니다.</p>`
      : isHost
        ? `<label class="field">
             <span class="field-label">Gemini API 키 ${room.key.room ? '(연결됨 — 새 값으로 교체 가능)' : ''}</span>
             <input id="set-key" type="password" placeholder="AIza..." autocomplete="off" spellcheck="false" />
           </label>
           <p class="modal-note">키는 <b>이 방의 서버 메모리에만</b> 저장되고 참가자 화면·기록에는 전혀 표시되지 않습니다. 방이 닫히면 함께 사라집니다. 무료 발급: <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a></p>
           <div class="modal-actions">
             ${room.key.room ? '<button class="btn btn-ghost btn-sm" id="clear-key">키 지우기</button>' : ''}
             <button class="btn btn-primary btn-sm" id="save-key">키 저장</button>
           </div>`
        : `<p class="modal-note">방장이 Gemini 키를 넣으면 AI GM이 작동합니다. 키 값은 방장만 입력할 수 있습니다.</p>`;

    openModal('방 설정', `
      <label class="field">
        <span class="field-label">초대 링크</span>
        <div style="display:flex;gap:6px">
          <input id="invite-link" type="text" readonly value="${esc(invite)}" />
          <button class="btn btn-ghost btn-sm" id="copy-invite">복사</button>
        </div>
      </label>
      <label class="field">
        <span class="field-label">참가 코드</span>
        <input type="text" readonly value="${room.code}" style="font-family:var(--mono);letter-spacing:0.3em" />
      </label>
      ${keySection}
      <p class="modal-note">모델 폴백 순서: ${room.modelChain.map((m) => esc(m)).join(' → ')}. 앞 모델이 지원되지 않으면 자동으로 다음 모델을 씁니다.</p>
      <p class="modal-note">이 방의 상태(기록·HP·키)는 서버 메모리에만 있고, 마지막 접속 후 6시간이 지나면 사라집니다.</p>
      <div class="modal-actions">
        <button class="btn btn-ghost" id="modal-done">닫기</button>
      </div>
    `);

    const copyBtn = $('#copy-invite');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(invite);
          toast('초대 링크를 복사했습니다.', 'ok');
        } catch {
          $('#invite-link').select();
        }
      });
    }
    const save = $('#save-key');
    if (save) {
      save.addEventListener('click', async () => {
        const key = $('#set-key').value.trim();
        if (key.length < 20) {
          toast('키가 너무 짧습니다. 발급받은 키 전체를 붙여 넣어 주세요.', 'error');
          return;
        }
        const res = await emitAck('key:set', { apiKey: key });
        if (!res || !res.ok) return toast((res && res.error) || '키를 저장하지 못했습니다.', 'error');
        $('#set-key').value = '';
        toast('AI GM 열쇠를 이 방에 연결했습니다.', 'ok');
        closeModal();
      });
    }
    const clear = $('#clear-key');
    if (clear) {
      clear.addEventListener('click', async () => {
        const res = await emitAck('key:set', { clear: true });
        if (!res || !res.ok) return toast((res && res.error) || '키를 지우지 못했습니다.', 'error');
        toast('키를 지웠습니다.', 'ok');
        closeModal();
      });
    }
    const done = $('#modal-done');
    if (done) done.addEventListener('click', closeModal);
  }

  function openCharEditor() {
    const room = state.room;
    if (!room) return;
    const me = room.players.find((p) => p.id === state.me.playerId);
    if (!me) return;
    const draft = { ...me.stats };
    openModal('내 조사자', `
      <label class="field">
        <span class="field-label">이름</span>
        <input id="edit-name" type="text" maxlength="14" value="${esc(me.name)}" />
      </label>
      <div class="field">
        <div class="field-label-row">
          <span class="field-label">능력치 <em>합계 75 이하</em></span>
          <span class="stat-total" id="edit-total">합계 ${Object.values(draft).reduce((a, b) => a + b, 0)}</span>
        </div>
        <div class="stats-editor" id="edit-stats"></div>
      </div>
      <label class="field">
        <span class="field-label">고유 특기</span>
        <input id="edit-specialty" type="text" maxlength="90" value="${esc(me.specialty)}" />
      </label>
      <p class="modal-note">HP 최대치는 건강(CON) 수정치로 자동 계산됩니다. 직업·클래스는 바꿀 수 없습니다(${esc(me.className)}).</p>
      <div class="modal-actions">
        <button class="btn btn-primary" id="save-char">저장</button>
      </div>
    `);

    const draw = () => {
      const box = $('#edit-stats');
      box.innerHTML = state.stats
        .map((s) => {
          const v = draft[s.id];
          return `<div class="stat-row" data-stat="${s.id}">
            <span class="stat-abbr">${s.id}</span>
            <span class="stat-name">${s.ko}</span>
            <span class="stat-stepper">
              <button type="button" data-step="-1">−</button>
              <span class="stat-val">${v}</span>
              <button type="button" data-step="1">+</button>
            </span>
            <span class="stat-mod">${fmtMod(Math.floor((v - 10) / 2))}</span>
          </div>`;
        })
        .join('');
      $$('.stat-row', box).forEach((row) => {
        const id = row.dataset.stat;
        $$('button', row).forEach((b) => {
          b.addEventListener('click', () => {
            const d = Number(b.dataset.step);
            const next = Math.max(3, Math.min(20, draft[id] + d));
            const total = Object.values({ ...draft, [id]: next }).reduce((a, b2) => a + b2, 0);
            if (d > 0 && total > 75) return toast('능력치 합계는 75를 넘을 수 없습니다.', 'error');
            draft[id] = next;
            draw();
          });
        });
      });
      const total = Object.values(draft).reduce((a, b) => a + b, 0);
      $('#edit-total').textContent = `합계 ${total}`;
    };
    draw();

    $('#save-char').addEventListener('click', async () => {
      const res = await emitAck('char:update', {
        name: $('#edit-name').value.trim(),
        stats: draft,
        specialty: $('#edit-specialty').value.trim(),
      });
      if (!res || !res.ok) return toast((res && res.error) || '저장하지 못했습니다.', 'error');
      toast('조사자 정보를 저장했습니다.', 'ok');
      closeModal();
    });
  }

  // ───────────────────────── 주사위 연출 ─────────────────────────

  function enqueueDice(e) {
    state.diceQueue.push(e);
    if (!state.diceBusy) runDiceQueue();
  }

  async function runDiceQueue() {
    state.diceBusy = true;
    while (state.diceQueue.length) {
      const next = state.diceQueue.shift();
      await playDice(next);
    }
    state.diceBusy = false;
  }

  function playDice(e) {
    return new Promise((resolve) => {
      const layer = $('#dice-layer');
      const pop = document.createElement('div');
      pop.className = `dice-pop${e.crit ? ' crit' : ''}${e.fumble ? ' fumble' : ''}`;
      const sides = Number(e.sides) || 20;
      const statLabel = e.stat ? ` · ${esc(e.stat)}${e.statKo ? ` ${esc(e.statKo)}` : ''}` : '';

      pop.innerHTML = `
        <div class="dp-rays"></div>
        <div class="dp-who"><b>${esc(e.playerName)}</b> · d${sides}${statLabel}</div>
        <div class="dp-die">${dieSvg(sides)}<span class="dp-num">?</span></div>
        <div class="dp-total"></div>
        <div class="dp-verdict"></div>
        <div class="dp-label">${esc(e.label || '')}</div>
        <div class="dp-stamp"></div>`;
      layer.appendChild(pop);

      const dieEl = $('.dp-die', pop);
      const numEl = $('.dp-num', pop);
      const totalEl = $('.dp-total', pop);
      const verdictEl = $('.dp-verdict', pop);
      const stampEl = $('.dp-stamp', pop);

      dieEl.classList.add('rolling');
      let ticks = 0;
      const iv = setInterval(() => {
        numEl.textContent = String(1 + Math.floor(Math.random() * sides));
        ticks += 1;
        if (ticks % 3 === 0) Sound.tick();
        if (ticks > 16) {
          clearInterval(iv);
          settle();
        }
      }, 55);

      function settle() {
        dieEl.classList.remove('rolling');
        numEl.textContent = String(e.value);
        if (e.mod) {
          totalEl.innerHTML = `${e.value} <span class="mod">${fmtMod(e.mod)}</span> = <b>${e.total}</b>`;
        } else {
          totalEl.innerHTML = `d${sides} · <b>${e.total}</b>`;
        }

        let stamp = '';
        if (e.crit) {
          verdictEl.textContent = 'CRITICAL';
          verdictEl.className = 'dp-verdict win';
          stamp = 'CRITICAL';
        } else if (e.fumble) {
          verdictEl.textContent = 'FUMBLE';
          verdictEl.className = 'dp-verdict lose';
          stamp = 'FUMBLE';
        } else if (e.dc != null) {
          verdictEl.textContent = e.success ? 'SUCCESS' : 'FAIL';
          verdictEl.className = `dp-verdict ${e.success ? 'win' : 'lose'}`;
          stamp = e.success ? 'SUCCESS' : 'FAIL';
        } else {
          verdictEl.textContent = '';
          verdictEl.className = 'dp-verdict';
        }

        if (e.crit) Sound.crit();
        else if (e.fumble) Sound.fumble();
        else if (e.dc != null) e.success ? Sound.success() : Sound.fail();

        if (stamp) {
          stampEl.textContent = stamp;
          stampEl.className = `dp-stamp shown${e.fumble ? ' bad' : e.crit ? ' gold' : e.dc != null && !e.success ? ' bad' : ''}`;
        }

        const hold = e.crit || e.fumble ? 1900 : 1250;
        setTimeout(() => {
          pop.classList.add('out');
          setTimeout(() => {
            pop.remove();
            resolve();
          }, 420);
        }, hold);
      }
    });
  }

  // ───────────────────────── 효과음 토글 ─────────────────────────

  function wireSound() {
    const btn = $('#btn-sound');
    if (!btn) return;
    const paint = () => {
      btn.textContent = Sound.muted ? '🔇' : '🔊';
      btn.setAttribute('aria-pressed', String(!Sound.muted));
      btn.title = Sound.muted ? '효과음 켜기' : '효과음 끄기';
    };
    paint();
    btn.addEventListener('click', () => {
      Sound.toggle();
      paint();
    });
  }

  // ───────────────────────── 귓속말(개인 환각) ─────────────────────────

  function showWhisper(w) {
    if (!w || !w.text) return;
    Sound.whisper();
    const layer = $('#whisper-layer');
    const el = document.createElement('div');
    el.className = 'whisper';
    el.innerHTML = `<span class="wh-label">WHISPER · ${esc(w.playerName || '')}</span><p>${esc(w.text)}</p>`;
    layer.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 700);
    }, 7000);
  }

  // ───────────────────────── 사건 종결 보고서 ─────────────────────────

  function buildEndingText(e) {
    const lines = [];
    lines.push(`■ 자정기록 사건 종결 보고서 — ${e.title}`);
    lines.push(`판정: ${e.type === 'victory' ? '해결(VICTORY)' : '파멸(DOOM)'} · 장면 ${e.turns} · 파멸도 ${e.doom}%`);
    lines.push('');
    if (e.summary) lines.push(e.summary, '');
    lines.push(`생존자: ${e.survivors.length ? e.survivors.join(', ') : '없음'}`);
    lines.push(`희생자: ${e.deceased.length ? e.deceased.join(', ') : '없음'}`);
    if (e.clues.length) {
      lines.push('', '수집 단서:');
      e.clues.forEach((c, i) => lines.push(` ${i + 1}. ${c}`));
    }
    if (e.mvp) lines.push('', `MVP: ${e.mvp.name} (${e.mvp.score}점)`);
    return lines.join('\n');
  }

  function openEnding(e) {
    const survivors = e.survivors.length ? e.survivors.map(esc).join(' · ') : '없음';
    const deceased = e.deceased.length ? e.deceased.map(esc).join(' · ') : '없음';
    const clues = e.clues.length
      ? `<ul class="end-clues">${e.clues.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`
      : '<p class="end-empty">확보한 단서가 없다.</p>';

    openModal('사건 종결 보고서', `
      <div class="ending-card ${e.type}">
        <div class="end-head">
          <span class="end-stamp">${e.type === 'victory' ? 'CASE CLOSED' : 'DOOM'}</span>
          <span class="end-id">${esc(String(e.id || '').toUpperCase())}</span>
        </div>
        <h4 class="end-title">${esc(e.title)}</h4>
        <p class="end-summary">${esc(e.summary || '기록이 남지 않았다.')}</p>
        <div class="end-stats">
          <div><span>장면</span><b>${e.turns}</b></div>
          <div><span>파멸도</span><b>${e.doom}%</b></div>
          <div><span>생존</span><b>${e.survivors.length}</b></div>
          <div><span>희생</span><b>${e.deceased.length}</b></div>
        </div>
        <div class="end-sec"><h5>생존자</h5><p>${survivors}</p></div>
        <div class="end-sec"><h5>희생자</h5><p>${deceased}</p></div>
        <div class="end-sec"><h5>수집 단서 (${e.clues.length})</h5>${clues}</div>
        <div class="end-sec"><h5>MVP</h5><p>${e.mvp ? `${esc(e.mvp.name)} · ${e.mvp.score}점` : '기록 없음'}</p></div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="end-copy">요약 복사</button>
          <button class="btn btn-primary" id="end-new">새 게임 시작</button>
        </div>
      </div>
    `);

    const copy = $('#end-copy');
    if (copy) {
      copy.addEventListener('click', async () => {
        const text = buildEndingText(e);
        try {
          await navigator.clipboard.writeText(text);
          toast('종결 보고서를 복사했습니다.', 'ok');
        } catch {
          window.prompt('아래 내용을 복사해 주세요', text);
        }
      });
    }
    const fresh = $('#end-new');
    if (fresh) {
      fresh.addEventListener('click', async () => {
        const res = await emitAck('vote:start', {});
        if (!res || !res.ok) toast((res && res.error) || '새 게임을 시작하지 못했습니다.', 'error');
        else {
          closeModal();
          toast('재시작 투표를 열었습니다. 과반수 찬성이 필요합니다.', 'ok');
        }
      });
    }
  }

  function maybeShowEnding(room) {
    if (!room || !room.ending) return;
    if (state.shownEnding === room.ending.id) return;
    state.shownEnding = room.ending.id;
    Sound.otherworld();
    setTimeout(() => openEnding(room.ending), 400);
  }

  // ───────────────────────── 토스트 ─────────────────────────

  function toast(text, kind = 'ok') {
    if (!text) return;
    const box = $('#toasts');
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    box.appendChild(el);
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 320);
    }, kind === 'error' ? 4600 : 2800);
  }

  // ───────────────────────── 시작 ─────────────────────────

  window.addEventListener('DOMContentLoaded', boot);
  if (document.readyState === 'interactive' || document.readyState === 'complete') boot();
})();
