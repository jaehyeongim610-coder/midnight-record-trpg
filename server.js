'use strict';

/**
 * 자정기록 (MIDNIGHT RECORD)
 * 현대 오컬트 × 라이트 D&D · 실시간 멀티플레이 AI GM TRPG
 *
 * 서버: Express + Socket.io. 방 상태는 프로세스 메모리에만 존재한다.
 */

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const G = require('./src/game');
const { callGm, friendlyError } = require('./src/gemini');

const PORT = Number(process.env.PORT || 3000);
const SERVER_KEY = (process.env.GEMINI_API_KEY || '').trim() || null;
const SERVER_MODEL = (process.env.GEMINI_MODEL || '').trim() || null;
const MAX_PLAYERS = 8;
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000;
const AFK_MS = Math.max(500, Number(process.env.AFK_MS || 90000));

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));

const publicDir = path.join(__dirname, 'public');
// 배포 직후 HTML과 JS/CSS가 서로 다른 버전으로 섞이지 않도록,
// 정적 자산은 브라우저가 매번 ETag로 재검증하게 한다(바뀐 게 없으면 304).
app.use(express.static(publicDir, { maxAge: 0, etag: true, lastModified: true }));

const rooms = new Map();

app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    app: '자정기록',
    serverKey: Boolean(SERVER_KEY),
    model: SERVER_MODEL || G.MODEL_CHAIN[0],
    models: G.MODEL_CHAIN,
    rooms: rooms.size,
    maxPlayers: MAX_PLAYERS,
  });
});

app.get('/api/classes', (_req, res) => {
  res.json({ ok: true, classes: G.CLASSES, stats: G.STATS, themes: G.THEMES });
});

app.get('/room/:code', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

const server = http.createServer(app);
const io = new Server(server, {
  serveClient: true,
  cors: { origin: true, credentials: true },
  maxHttpBufferSize: 5e5,
});

// ────────────────────────────── 공용 헬퍼 ──────────────────────────────

function touch(room) {
  room.lastActive = Date.now();
}

function refreshAfk(room) {
  const now = Date.now();
  let changed = false;
  for (const p of room.players) {
    const idle = p.connected && now - (p.lastActive || now) > AFK_MS;
    if (p.afk !== idle) {
      p.afk = idle;
      changed = true;
    }
  }
  return changed;
}

function touchPlayer(player) {
  player.lastActive = Date.now();
  player.afk = false;
}

function emitToPlayer(room, playerId, event, payload) {
  for (const s of io.sockets.sockets.values()) {
    const sess = s.data.session;
    if (sess && sess.code === room.code && sess.playerId === playerId) s.emit(event, payload);
  }
}

function broadcast(room) {
  refreshAfk(room);
  io.to(room.code).emit('room:state', G.publicRoom(room, { serverKey: Boolean(SERVER_KEY) }));
}

function toast(room, text, kind = 'error') {
  io.to(room.code).emit('toast', { text, kind });
}

/** 채팅창(파티 잡담/OOC) 전용 메시지. 사건 기록·GM 전달 대기열과 완전히 분리된다. */
let chatSeq = 0;
function pushChat(room, player, text) {
  if (!Array.isArray(room.chat)) room.chat = [];
  chatSeq += 1;
  const msg = {
    id: `m${Date.now().toString(36)}${chatSeq}`,
    t: Date.now(),
    playerId: player.id,
    name: player.name,
    classId: player.classId,
    className: G.CLASS_MAP[player.classId].name,
    text: G.cleanMultiline(text, 240),
  };
  room.chat.push(msg);
  if (room.chat.length > 200) room.chat = room.chat.slice(-200);
  return msg;
}

function context(socket) {
  const session = socket.data.session;
  if (!session) return { error: '아직 방에 들어가지 않았습니다.' };
  const room = rooms.get(session.code);
  if (!room) return { error: '사건 파일이 닫혔습니다. 새로 입장해 주세요.' };
  const player = G.findPlayer(room, session.playerId);
  if (!player) return { error: '이 방의 참가자 정보를 찾을 수 없습니다.' };
  return { room, player };
}

function hostCheck(room, player) {
  if (room.hostId !== player.id) return '방장만 할 수 있습니다.';
  return null;
}

function effectiveKey(room) {
  if (SERVER_KEY) return { key: SERVER_KEY, source: 'server' };
  if (room.apiKey) return { key: room.apiKey, source: 'room' };
  return { key: null, source: 'none' };
}

function syncKeySource(room) {
  room.keySource = SERVER_KEY ? 'server' : room.apiKey ? 'room' : 'none';
}

async function runGm(room, mode) {
  const { key, source } = effectiveKey(room);
  if (!key) {
    room.gm.lastError = 'nokey';
    if (mode === 'opening') {
      // 키가 없어도 방은 굴러가야 한다: 내장 오프닝 + 안내.
      room.scene.title = room.scene.title || '오프닝';
      room.scene.summary = G.cleanText(room.hint || '사건의 시작', 160);
      room.log.push(G.entry('narration', { text: G.cannedOpening(room), sceneTitle: room.scene.title, model: 'local' }));
      room.log.push(
        G.systemEntry(
          'AI GM 열쇠가 없어 기본 오프닝만 열었습니다. 방장이 방 설정에서 Gemini API 키를 넣으면 이후 장면부터 AI가 진행합니다.',
          'keys'
        )
      );
      room.phase = 'playing';
      room.turn += 1;
      broadcast(room);
      return { ok: true, local: true };
    }
    const msg = friendlyError({ kind: 'nokey' });
    room.gm.lastError = 'nokey';
    toast(room, msg, 'error');
    broadcast(room);
    return { ok: false, error: msg };
  }
  room.gm.busy = true;
  room.gm.lastError = null;
  broadcast(room);

  try {
    const { system, user } = G.buildPrompt(room, mode);
    const out = await callGm({ apiKey: key, system, user, preferred: SERVER_MODEL });
    room.gm.lastModel = out.model;
    const normalized = G.normalizeGmPayload(out.json, room);
    const applied = G.applyGmResult(room, normalized);
    for (const w of applied.whispers || []) {
      emitToPlayer(room, w.playerId, 'whisper', { text: w.text, playerName: w.playerName });
    }
    room.gm.lastError = null;
    touch(room);
    io.to(room.code).emit('gm:done', { model: out.model, source });
    return { ok: true, model: out.model };
  } catch (err) {
    room.gm.lastError = err.kind || 'other';
    const msg = friendlyError(err);
    toast(room, msg, 'error');
    return { ok: false, error: msg };
  } finally {
    room.gm.busy = false;
    broadcast(room);
  }
}

// ────────────────────────────── 재시작 투표 ──────────────────────────────

function passRestartVote(room) {
  const count = room.vote ? room.vote.approvals.length : 0;
  G.resetSession(room);
  room.log.push(
    G.systemEntry(
      `재시작 투표 통과 (찬성 ${count}명) — 사건 파일을 초기화했다. 「사건 시작」으로 새 오프닝을 열 수 있다.`,
      'restart'
    )
  );
  broadcast(room);
  toast(room, '재시작 투표가 통과되어 사건이 초기화되었습니다.', 'ok');
}

function reconcileVote(room) {
  if (!room.vote) return;
  room.vote.approvals = room.vote.approvals.filter((id) => {
    const p = G.findPlayer(room, id);
    return Boolean(p && p.connected && !p.afk);
  });
  if (!G.activePlayers(room).length) {
    room.vote = null;
    return;
  }
  const initiator = G.findPlayer(room, room.vote.initiatorId);
  if (!initiator || !initiator.connected || initiator.afk) {
    room.vote = null;
    return;
  }
  if (room.vote.approvals.length >= G.voteNeeded(room)) passRestartVote(room);
}

// ────────────────────────────── 소켓 ──────────────────────────────

io.on('connection', (socket) => {
  socket.on('lobby:create', (payload = {}, ack) => {
    try {
      if (rooms.size >= 500) {
        if (typeof ack === 'function') ack({ ok: false, error: '서버에 방이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.' });
        return;
      }
      const room = G.createRoom({
        name: payload.roomName,
        theme: payload.theme,
        hint: payload.hint,
      });
      room.code = G.randomRoomCode((c) => rooms.has(c));
      const character = G.buildCharacter({
        name: payload.playerName,
        classId: payload.classId,
        stats: payload.stats,
        specialty: payload.specialty,
      });
      const player = G.addPlayer(room, character);
      touchPlayer(player);
      syncKeySource(room);

      const keyInput = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : '';
      if (keyInput && !SERVER_KEY && keyInput.length >= 20) {
        room.apiKey = keyInput;
        syncKeySource(room);
      }

      room.log.push(
        G.systemEntry(
          `${player.name} 님이 「${room.name}」 사건 파일을 열었다. 참가 코드 ${room.code}.`,
          'open'
        )
      );

      rooms.set(room.code, room);
      socket.join(room.code);
      socket.data.session = { code: room.code, playerId: player.id };

      if (typeof ack === 'function') {
        ack({
          ok: true,
          code: room.code,
          playerId: player.id,
          token: player.token,
          state: G.publicRoom(room, { serverKey: Boolean(SERVER_KEY) }),
        });
      }
      broadcast(room);
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: '방을 만들지 못했습니다.' });
    }
  });

  socket.on('room:join', (payload = {}, ack) => {
    try {
      const code = String(payload.code || '').replace(/\D/g, '').slice(0, 6);
      const room = rooms.get(code);
      if (!room) {
        if (typeof ack === 'function') ack({ ok: false, error: '그 코드의 사건 파일이 없습니다. 코드를 확인해 주세요.' });
        return;
      }
      if (room.players.length >= MAX_PLAYERS) {
        if (typeof ack === 'function') ack({ ok: false, error: `이 방은 정원(${MAX_PLAYERS}명)이 찼습니다.` });
        return;
      }
      const character = G.buildCharacter({
        name: payload.playerName,
        classId: payload.classId,
        stats: payload.stats,
        specialty: payload.specialty,
      });
      const player = G.addPlayer(room, character);
      touchPlayer(player);
      touch(room);

      const inProgress = room.phase === 'playing' || room.turn > 0;
      let bonus = null;
      if (inProgress && room.players.length > 1) {
        bonus = G.applyJoinBonus(room, player);
      }

      if (bonus) {
        room.log.push(
          G.systemEntry(
            `후발 조사원 ${player.name} 이(가) 사건 현장에 합류했습니다 (합류 보정 적용: HP ${bonus.hp}/${player.hp.max} · SAN ${bonus.san}/${player.san.max} · ${bonus.item} · 다음 판정 +2)`,
            'join'
          )
        );
        toast(room, `후발 조사원 ${player.name} 합류 — 합류 보정이 적용되었습니다.`, 'ok');
      } else {
        room.log.push(G.systemEntry(`${player.name} 님이 조사자로 합류했다. (${G.CLASS_MAP[player.classId].name})`, 'join'));
      }

      socket.join(room.code);
      socket.data.session = { code: room.code, playerId: player.id };

      if (typeof ack === 'function') {
        ack({
          ok: true,
          code: room.code,
          playerId: player.id,
          token: player.token,
          state: G.publicRoom(room, { serverKey: Boolean(SERVER_KEY) }),
        });
      }
      broadcast(room);
    } catch (err) {
      if (typeof ack === 'function') ack({ ok: false, error: '입장하지 못했습니다.' });
    }
  });

  socket.on('room:reconnect', (payload = {}, ack) => {
    try {
      const room = rooms.get(String(payload.code || '').slice(0, 6));
      const player = room && G.findPlayer(room, String(payload.playerId || ''));
      if (!room || !player || player.token !== String(payload.token || '')) {
        if (typeof ack === 'function') ack({ ok: false, error: '이전 세션을 찾지 못했습니다.' });
        return;
      }
      player.connected = true;
      touchPlayer(player);
      touch(room);
      socket.join(room.code);
      socket.data.session = { code: room.code, playerId: player.id };
      if (typeof ack === 'function') {
        ack({ ok: true, code: room.code, playerId: player.id, token: player.token, state: G.publicRoom(room, { serverKey: Boolean(SERVER_KEY) }) });
      }
      broadcast(room);
    } catch {
      if (typeof ack === 'function') ack({ ok: false, error: '다시 연결하지 못했습니다.' });
    }
  });

  socket.on('char:update', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    const name = G.cleanText(payload.name, 14);
    if (name) player.name = name;
    if (payload.stats && typeof payload.stats === 'object') {
      for (const id of G.STAT_IDS) {
        if (payload.stats[id] != null) player.stats[id] = G.clampInt(payload.stats[id], 3, 20, player.stats[id]);
      }
      const newMax = G.maxHpFor(player.classId, player.stats.CON);
      const diff = newMax - player.hp.max;
      player.hp.max = newMax;
      player.hp.cur = Math.max(1, Math.min(newMax, player.hp.cur + Math.max(0, diff)));
    }
    const specialty = G.cleanText(payload.specialty, 90);
    if (specialty) player.specialty = specialty;
    touchPlayer(player);
    touch(room);
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('zone:move', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    const zone = room.zones.find((z) => z.id === String(payload.zoneId || ''));
    if (!zone) return typeof ack === 'function' && ack({ ok: false, error: '없는 구역입니다.' });
    if (!zone.discovered) return typeof ack === 'function' && ack({ ok: false, error: '아직 확인되지 않은 구역입니다. 조사로 길을 열어야 합니다.' });
    if (player.zone === zone.id) return typeof ack === 'function' && ack({ ok: true });

    touchPlayer(player);
    player.zone = zone.id;
    room.log.push(G.systemEntry(`${player.name} 이(가) ${zone.name} (으)로 이동했다.`, 'move'));
    touch(room);
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('chat:say', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    const text = G.cleanMultiline(payload.text, 240);
    if (!text) return typeof ack === 'function' && ack({ ok: false, error: '빈 메시지입니다.' });

    const now = Date.now();
    if (player._lastChat && now - player._lastChat < 400) {
      return typeof ack === 'function' && ack({ ok: false, error: '너무 빠릅니다.' });
    }
    player._lastChat = now;

    touchPlayer(player);
    pushChat(room, player, text);
    touch(room);
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('log:action', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    const text = G.cleanMultiline(payload.text, 400);
    if (!text) return typeof ack === 'function' && ack({ ok: false, error: '빈 기록입니다.' });

    const now = Date.now();
    if (player._lastSay && now - player._lastSay < 700) {
      return typeof ack === 'function' && ack({ ok: false, error: '너무 빠릅니다.' });
    }
    player._lastSay = now;

    const kind = payload.kind === 'say' ? 'say' : 'action';
    touchPlayer(player);

    // 과거 클라이언트 호환: kind='say' 는 사건 기록이 아니라 채팅창으로 보낸다.
    if (kind === 'say') {
      pushChat(room, player, text);
      touch(room);
      broadcast(room);
      return typeof ack === 'function' && ack({ ok: true, chat: true });
    }

    player.metrics = player.metrics || { rolls: 0, crits: 0, actions: 0 };
    player.metrics.actions += 1;
    const e = G.entry('action', {
      playerId: player.id,
      playerName: player.name,
      className: G.CLASS_MAP[player.classId].name,
      classIcon: G.CLASS_MAP[player.classId].icon,
      text,
      kind,
    });
    room.log.push(e);
    room.pending.push(e);
    touch(room);
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('dice:roll', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;

    const sides = [4, 6, 8, 10, 12, 20].includes(Number(payload.sides)) ? Number(payload.sides) : 20;
    const stat = G.STAT_IDS.includes(String(payload.stat || '').toUpperCase())
      ? String(payload.stat).toUpperCase()
      : null;
    const dc = Number.isFinite(Number(payload.dc)) && payload.dc !== null && payload.dc !== ''
      ? G.clampInt(payload.dc, 2, 30, 0)
      : null;
    const label = G.cleanText(payload.label, 70);

    const value = G.rollDie(sides);
    let boonBonus = 0;
    if (stat && player.boon > 0) {
      boonBonus = 2;
      player.boon = 0;
      room.log.push(G.systemEntry(`${player.name} 의 합류 보정 +2 를 이번 판정에 적용했다.`, 'boon'));
    }
    const mod = (stat ? G.modifier(player.stats[stat]) : 0) + boonBonus;
    const total = value + mod;
    const crit = sides === 20 && value === 20;
    const fumble = sides === 20 && value === 1;
    const success = dc != null ? crit || (!fumble && total >= dc) : null;

    touchPlayer(player);
    player.metrics = player.metrics || { rolls: 0, crits: 0, actions: 0 };
    player.metrics.rolls += 1;
    if (crit) player.metrics.crits += 1;
    const e = G.entry('dice', {
      playerId: player.id,
      playerName: player.name,
      classIcon: G.CLASS_MAP[player.classId].icon,
      sides,
      value,
      mod,
      stat,
      statKo: stat ? G.STATS.find((s) => s.id === stat).ko : null,
      total,
      dc,
      success,
      crit,
      fumble,
      label,
    });
    room.log.push(e);
    touch(room);
    io.to(room.code).emit('dice:event', e);
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('check:roll', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    const check = room.checks.find((c) => c.id === String(payload.checkId || ''));
    if (!check) return typeof ack === 'function' && ack({ ok: false, error: '이미 지난 판정입니다.' });
    if (check.resolved) return typeof ack === 'function' && ack({ ok: false, error: '이미 굴린 판정입니다.' });

    touchPlayer(player);
    player.metrics = player.metrics || { rolls: 0, crits: 0, actions: 0 };
    player.metrics.rolls += 1;
    const value = G.rollDie(20);
    let boonBonus = 0;
    if (player.boon > 0) {
      boonBonus = 2;
      player.boon = 0;
    }
    const mod = G.modifier(player.stats[check.stat]) + boonBonus;
    const total = value + mod;
    const crit = value === 20;
    const fumble = value === 1;
    if (crit) player.metrics.crits += 1;
    const success = crit || (!fumble && total >= check.dc);

    check.resolved = {
      playerId: player.id,
      playerName: player.name,
      value,
      mod,
      total,
      success,
      crit,
      fumble,
      at: Date.now(),
    };

    const e = G.entry('dice', {
      playerId: player.id,
      playerName: player.name,
      classIcon: G.CLASS_MAP[player.classId].icon,
      sides: 20,
      value,
      mod,
      stat: check.stat,
      statKo: G.STATS.find((s) => s.id === check.stat).ko,
      total,
      dc: check.dc,
      success,
      crit,
      fumble,
      label: check.label,
      checkId: check.id,
    });
    room.log.push(e);
    room.log.push(
      G.systemEntry(
        `판정 — ${player.name} ${check.stat} DC ${check.dc} → ${total} ${success ? '성공' : '실패'}${crit ? ' (크리티컬)' : fumble ? ' (대실패)' : ''}${boonBonus ? ' · 합류 보정 +2' : ''}`,
        success ? 'success' : 'fail'
      )
    );
    touch(room);
    io.to(room.code).emit('dice:event', e);
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('gm:start', async (_payload, ack) => {
    try {
      const ctx = context(socket);
      if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
      const { room, player } = ctx;
      if (room.gm.busy) return typeof ack === 'function' && ack({ ok: false, error: 'AI GM이 이미 장면을 쓰고 있습니다.' });
      if (room.phase === 'ended') return typeof ack === 'function' && ack({ ok: false, error: '사건이 종결되었습니다. 재시작 투표로 새 사건을 여세요.' });
      touchPlayer(player);
      if (room.phase === 'playing' && room.log.some((e) => e.type === 'narration')) {
        return typeof ack === 'function' && ack({ ok: false, error: '이미 시작되었습니다. "AI GM 진행"을 눌러 주세요.' });
      }
      const res = await runGm(room, 'opening');
      if (typeof ack === 'function') ack(res);
    } catch (err) {
      console.error('[gm:start]', err);
      if (typeof ack === 'function') ack({ ok: false, error: 'AI GM을 시작하지 못했습니다.' });
    }
  });

  socket.on('gm:run', async (_payload, ack) => {
    try {
      const ctx = context(socket);
      if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
      const { room, player } = ctx;
      if (room.gm.busy) return typeof ack === 'function' && ack({ ok: false, error: 'AI GM이 이미 장면을 쓰고 있습니다.' });
      if (room.phase === 'ended') return typeof ack === 'function' && ack({ ok: false, error: '사건이 종결되었습니다. 재시작 투표로 새 사건을 여세요.' });
      touchPlayer(player);
      const now = Date.now();
      if (now - room.gm.lastRunAt < 2500) {
        return typeof ack === 'function' && ack({ ok: false, error: '조금만 기다렸다 다시 눌러 주세요.' });
      }
      room.gm.lastRunAt = now;
      const mode = room.phase === 'lobby' ? 'opening' : 'turn';
      const res = await runGm(room, mode);
      if (typeof ack === 'function') ack(res);
    } catch (err) {
      console.error('[gm:run]', err);
      if (typeof ack === 'function') ack({ ok: false, error: 'AI GM을 진행하지 못했습니다.' });
    }
  });

  socket.on('key:set', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    const denied = hostCheck(room, player);
    if (denied) return typeof ack === 'function' && ack({ ok: false, error: denied });
    if (SERVER_KEY) {
      return typeof ack === 'function' && ack({ ok: false, error: '서버 공용 키를 쓰고 있어 따로 넣을 필요가 없습니다.' });
    }
    const key = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : '';
    if (payload.clear) {
      room.apiKey = null;
      syncKeySource(room);
      room.log.push(G.systemEntry('AI GM 열쇠를 방에서 지웠다.', 'keys'));
      broadcast(room);
      return typeof ack === 'function' && ack({ ok: true, cleared: true });
    }
    if (key.length < 20) {
      return typeof ack === 'function' && ack({ ok: false, error: '키가 너무 짧습니다. Google AI Studio에서 발급한 키 전체를 붙여 넣어 주세요.' });
    }
    room.apiKey = key;
    syncKeySource(room);
    room.gm.lastError = null;
    room.log.push(G.systemEntry('AI GM 열쇠가 이 방에 연결되었다. (키 값은 참가자에게 전송되지 않는다)', 'keys'));
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('vote:start', (_payload, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    if (room.vote) return typeof ack === 'function' && ack({ ok: false, error: '이미 재시작 투표가 진행 중입니다.' });
    if (room.gm.busy) return typeof ack === 'function' && ack({ ok: false, error: 'GM이 장면을 쓰는 중에는 열 수 없습니다.' });

    touchPlayer(player);
    room.vote = { initiatorId: player.id, approvals: [player.id], startedAt: Date.now() };
    const needed = G.voteNeeded(room);
    room.log.push(G.systemEntry(`${player.name} 님이 게임 재시작 투표를 열었다. (찬성 ${needed}명 필요)`, 'vote'));
    if (room.vote.approvals.length >= needed) {
      passRestartVote(room);
    } else {
      broadcast(room);
    }
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('vote:cast', (payload = {}, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    if (!room.vote) return typeof ack === 'function' && ack({ ok: false, error: '진행 중인 투표가 없습니다.' });

    touchPlayer(player);
    const set = new Set(room.vote.approvals);
    if (payload.approve === false) set.delete(player.id);
    else set.add(player.id);
    room.vote.approvals = Array.from(set);

    const needed = G.voteNeeded(room);
    if (room.vote.approvals.length >= needed) {
      passRestartVote(room);
    } else {
      broadcast(room);
    }
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('vote:cancel', (_payload, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    if (!room.vote) return typeof ack === 'function' && ack({ ok: false, error: '진행 중인 투표가 없습니다.' });
    if (room.vote.initiatorId !== player.id && room.hostId !== player.id) {
      return typeof ack === 'function' && ack({ ok: false, error: '투표를 연 사람이나 방장만 취소할 수 있습니다.' });
    }
    room.vote = null;
    room.log.push(G.systemEntry('재시작 투표가 취소되었다.', 'vote'));
    broadcast(room);
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('room:leave', (_payload, ack) => {
    const ctx = context(socket);
    if (ctx.error) return typeof ack === 'function' && ack({ ok: false, error: ctx.error });
    const { room, player } = ctx;
    room.players = room.players.filter((p) => p.id !== player.id);
    room.log.push(G.systemEntry(`${player.name} 님이 자리를 떴다.`, 'leave'));
    if (room.hostId === player.id) {
      room.hostId = room.players[0] ? room.players[0].id : null;
      if (room.hostId) room.log.push(G.systemEntry(`${G.findPlayer(room, room.hostId).name} 님이 방장이 되었다.`, 'host'));
    }
    socket.leave(room.code);
    socket.data.session = null;
    if (room.players.length === 0) {
      rooms.delete(room.code);
    } else {
      if (room.vote) reconcileVote(room);
      broadcast(room);
    }
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('disconnect', () => {
    const session = socket.data.session;
    if (!session) return;
    const room = rooms.get(session.code);
    if (!room) return;
    const player = G.findPlayer(room, session.playerId);
    if (!player) return;
    player.connected = false;
    touch(room);
    reconcileVote(room);
    broadcast(room);
  });
});

// ────────────────────────────── 청소 ──────────────────────────────

setInterval(() => {
  let changed = false;
  for (const room of rooms.values()) {
    const flipped = refreshAfk(room);
    if (flipped) {
      reconcileVote(room);
      changed = true;
      broadcast(room);
    }
  }
  if (changed) io.emit('afk:tick', { at: Date.now() });
}, 15000).unref();

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const anyone = room.players.some((p) => p.connected);
    if (!anyone && now - room.lastActive > ROOM_IDLE_MS) rooms.delete(code);
  }
}, 10 * 60 * 1000).unref();

process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
});

server.listen(PORT, () => {
  const addr = server.address();
  console.log(`[자정기록] listening on :${typeof addr === 'object' && addr ? addr.port : PORT}`);
  console.log(`[자정기록] server Gemini key: ${SERVER_KEY ? 'yes' : 'no (방장 키 사용 가능)'}`);
});

module.exports = { app, server, rooms };
