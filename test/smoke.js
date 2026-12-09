'use strict';

/**
 * 자정기록 스모크 테스트
 * 실제 서버를 띄워 방 생성 / 입장 / 주사위 / 중간 합류 / 맵 이동 / 투표 재시작 / 키 비노출 / HTML 서빙을 검증하고,
 * 게임 로직(중간 합류 보정, GM JSON 반영, 안개 해금, 세계상·분위기)은 단위 검증한다.
 * 실행: npm test  (끝나면 서버 프로세스를 반드시 종료한다)
 */

const path = require('path');
const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const G = require('../src/game');

const PORT = Number(process.env.TEST_PORT || 4781);
const BASE = `http://127.0.0.1:${PORT}`;
const KEY_SENTINEL = 'AIzaSySMOKETEST_key_should_never_leave_server_0001';

let passed = 0;
let failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function once(socket, event, predicate = () => true, ms = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timeout: ${event}`));
    }, ms);
    function handler(payload) {
      let ok = true;
      try {
        ok = predicate(payload);
      } catch {
        ok = false;
      }
      if (!ok) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

function ack(socket, event, payload) {
  return new Promise((resolve) => {
    socket.timeout(9000).emit(event, payload, (err, res) => {
      if (err) resolve({ ok: false, error: 'ack timeout' });
      else resolve(res || { ok: false, error: 'no ack payload' });
    });
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const s = io(BASE, { transports: ['websocket'], forceNew: true, reconnection: false });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 8000);
    s.on('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.on('connect_error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

async function waitForServer(child) {
  const started = Date.now();
  while (Date.now() - started < 20000) {
    if (child.exitCode !== null) throw new Error(`server exited early (code ${child.exitCode})`);
    try {
      const res = await fetch(`${BASE}/api/status`);
      if (res.ok) return res.json();
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start in time');
}

async function afkSuite() {
  const PORT2 = Number(process.env.TEST_PORT_AFK || 4782);
  const BASE2 = `http://127.0.0.1:${PORT2}`;
  const env = { ...process.env, PORT: String(PORT2), NODE_ENV: 'test', AFK_MS: '800' };
  delete env.GEMINI_API_KEY;
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d.toString(); });
  child.stderr.on('data', (d) => { log += d.toString(); });

  const sockets = [];
  const joinOn = (s, payload) => new Promise((resolve) => {
    s.timeout(9000).emit('room:join', payload, (err, res) => resolve(err ? { ok: false } : res));
  });

  try {
    const started = Date.now();
    while (Date.now() - started < 20000) {
      if (child.exitCode !== null) throw new Error(`afk server exited (${child.exitCode})`);
      try {
        const r = await fetch(`${BASE2}/api/status`);
        if (r.ok) break;
      } catch {
        /* wait */
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    const a = io(BASE2, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(a);
    await new Promise((r) => a.on('connect', r));
    const created = await ack(a, 'lobby:create', { roomName: 'AFK 테스트', theme: 'occult', playerName: '에이', classId: 'detective' });
    const code = created.code;
    check('AFK 테스트 방 생성', created.ok === true);

    const b = io(BASE2, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(b);
    await new Promise((r) => b.on('connect', r));
    const jb = await joinOn(b, { code, playerName: '비', classId: 'guard' });

    const c = io(BASE2, { transports: ['websocket'], forceNew: true, reconnection: false });
    sockets.push(c);
    await new Promise((r) => c.on('connect', r));
    const jc = await joinOn(c, { code, playerName: '씨', classId: 'hacker' });
    check('3인 입장', jb.ok && jc.ok);

    // 모두 잠수 상태로 만든 뒤 A,B만 활동
    await new Promise((r) => setTimeout(r, 1000));
    await ack(a, 'dice:roll', { sides: 20 });
    await ack(b, 'dice:roll', { sides: 6 });
    const st1 = await ack(a, 'room:reconnect', { code, playerId: created.playerId, token: created.token });
    check('활동 없는 C는 AFK', st1.state.players.find((p) => p.name === '씨').afk === true);
    check('AFK 제외 활성 인원 2명', st1.state.activeCount === 2, String(st1.state.activeCount));
    check('AFK 인원 수 표시', st1.state.afkCount === 1, String(st1.state.afkCount));

    // C 활동 → 즉시 복귀
    await ack(c, 'dice:roll', { sides: 4 });
    const st2 = await ack(a, 'room:reconnect', { code, playerId: created.playerId, token: created.token });
    check('AFK 멤버 활동 시 즉시 복귀', st2.state.players.find((p) => p.name === '씨').afk === false);

    // 다시 C만 잠수
    await new Promise((r) => setTimeout(r, 1000));
    await ack(a, 'dice:roll', { sides: 20 });
    await ack(b, 'dice:roll', { sides: 8 });
    const st3 = await ack(a, 'room:reconnect', { code, playerId: created.playerId, token: created.token });
    check('재차 AFK 전환', st3.state.players.find((p) => p.name === '씨').afk === true);

    const vote = await ack(a, 'vote:start', {});
    check('AFK 제외 과반수로 투표 시작', vote.ok === true);
    const st4 = await ack(a, 'room:reconnect', { code, playerId: created.playerId, token: created.token });
    check('투표 분모에서 AFK 제외 (2명 중 2)', st4.state.vote && st4.state.vote.needed === 2 && st4.state.vote.activeCount === 2,
      JSON.stringify(st4.state.vote));
    const approve = await ack(b, 'vote:cast', { approve: true });
    check('2인 찬성으로 재시작 통과', approve.ok === true);
    const st5 = await ack(a, 'room:reconnect', { code, playerId: created.playerId, token: created.token });
    check('AFK 투표 후 초기화', st5.state.vote === null && st5.state.turn === 0);

    check('AFK 서버 오류 없음', !/Unhandled|Error:/.test(log), log.slice(0, 300));
  } catch (err) {
    failed += 1;
    failures.push('AFK: ' + err.message);
    console.log(`  ✗ AFK 예외 — ${err.message}`);
    if (log) console.log(log.slice(-800));
  } finally {
    for (const s of sockets) {
      try { s.close(); } catch { /* ignore */ }
    }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      child.once('exit', finish);
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        finish();
      }, 3000);
    });
  }
}

async function main() {
  console.log('\n[0] 모델 폴백 설정');
  check('기본 모델 gemini-3.8-flash', G.MODEL_CHAIN[0] === 'gemini-3.8-flash', G.MODEL_CHAIN.join(' → '));
  check('gemini-flash-latest 별칭 포함', G.MODEL_CHAIN.includes('gemini-flash-latest'), G.MODEL_CHAIN.join(' → '));
  check('gemini-3.5-flash-lite 폴백', G.MODEL_CHAIN.includes('gemini-3.5-flash-lite'));
  check('gemini-2.5-flash 폴백', G.MODEL_CHAIN.includes('gemini-2.5-flash'));

  const env = { ...process.env, PORT: String(PORT), NODE_ENV: 'test' };
  delete env.GEMINI_API_KEY;
  delete env.GEMINI_MODEL;

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d.toString(); });
  child.stderr.on('data', (d) => { serverLog += d.toString(); });

  const sockets = [];
  try {
    const status = await waitForServer(child);
    console.log('\n[1] 서버 기동 · 정적 자원');
    check('GET /api/status', status.ok === true, JSON.stringify(status));
    check('서버 키 없음(방장 키 모드)', status.serverKey === false);
    check('상태 API에 모델 체인', Array.isArray(status.models) && status.models.includes('gemini-flash-latest'));

    const home = await fetch(`${BASE}/`);
    const homeHtml = await home.text();
    check('GET / → 200', home.status === 200, `status ${home.status}`);
    check('index.html 본문 서빙', homeHtml.includes('자정기록') && homeHtml.includes('id="view-room"'));
    check('socket.io 클라이언트 스크립트 포함', homeHtml.includes('/socket.io/socket.io.js'));
    check('미니맵·판정 바 요소 포함', homeHtml.includes('id="map-grid"') && homeHtml.includes('id="action-checks"'));
    check('사건창·행동창·채팅창 마크업',
      homeHtml.includes('id="case-stream"') && homeHtml.includes('id="action-stream"') && homeHtml.includes('id="chat-stream"'));
    check('채팅 전용 입력창 · 말하기', homeHtml.includes('id="chat-input"') && homeHtml.includes('id="btn-chat-say"'));
    check('모바일 3창 탭',
      homeHtml.includes('data-tab="case"') && homeHtml.includes('data-tab="action"') && homeHtml.includes('data-tab="chat"') && homeHtml.includes('data-tab="party"'));

    const css = await fetch(`${BASE}/style.css`);
    check('style.css 서빙', css.status === 200 && (await css.text()).length > 8000);

    const appJs = await fetch(`${BASE}/app.js`);
    check('app.js 서빙', appJs.status === 200 && (await appJs.text()).includes('dice:event'));

    const roomPage = await fetch(`${BASE}/room/123456`);
    const roomHtml = await roomPage.text();
    check('GET /room/CODE → SPA 서빙', roomPage.status === 200 && roomHtml.includes('자정기록'));

    const apiClasses = await (await fetch(`${BASE}/api/classes`)).json();
    check('직업 프리셋 5종', apiClasses.classes && apiClasses.classes.length === 5,
      apiClasses.classes ? apiClasses.classes.map((c) => c.name).join(',') : 'none');
    check('6대 능력치', apiClasses.stats && apiClasses.stats.map((s) => s.id).join(',') === 'STR,DEX,CON,INT,WIS,CHA');

    console.log('\n[2] 방 생성 · 입장');
    const a = await connect();
    sockets.push(a);
    const created = await ack(a, 'lobby:create', {
      roomName: '스모크 사건 파일',
      theme: 'occult',
      hint: '폐병원 3층에서 새벽마다 같은 번호로 전화가 걸려 온다',
      playerName: '테스터A',
      classId: 'detective',
    });
    check('방 생성 ack', created.ok === true, JSON.stringify(created).slice(0, 200));
    check('6자리 방 코드', /^\d{6}$/.test(String(created.code || '')), String(created.code));
    const code = created.code;

    const b = await connect();
    sockets.push(b);
    const stateEventsOnB = [];
    b.on('room:state', (s) => stateEventsOnB.push(s));

    const joined = await ack(b, 'room:join', { code, playerName: '테스터B', classId: 'guard' });
    check('코드로 입장 ack', joined.ok === true, JSON.stringify(joined).slice(0, 200));
    check('두 번째 참가자 id 부여', joined.playerId && joined.playerId !== created.playerId);
    check('입장 상태에 파티 2명', joined.state.players.length === 2, `players=${joined.state.players && joined.state.players.length}`);

    check('초기 이성(SAN) 부여', joined.state.players.every((p) => p.san && p.san.max >= 4 && p.san.cur === p.san.max));
    check('초기 파멸도 0', joined.state.doom === 0);
    check('초기 단서 없음', Array.isArray(joined.state.clues) && joined.state.clues.length === 0);
    check('초기 세계상 normal', joined.state.worldPhase === 'normal');
    check('초기 mood calm', joined.state.mood === 'calm');
    check('초기 구역 6개 중 3개만 밝혀짐',
      joined.state.zones.length === 6 && joined.state.zones.filter((z) => z.discovered).length === 3,
      joined.state.zones.map((z) => `${z.name}:${z.discovered}`).join(','));

    const wrong = await ack(b, 'room:join', { code: '000000', playerName: '유령', classId: 'hacker' });
    check('없는 코드는 거부', wrong.ok === false);

    const aState = await ack(a, 'room:reconnect', {
      code,
      playerId: created.playerId,
      token: created.token,
    });
    check('토큰 재접속', aState.ok === true);
    check('비밀 토큰은 상태에 없음', !JSON.stringify(aState.state).includes(created.token));

    console.log('\n[3] 주사위 · 브로드캐스트');
    const diceOnA = once(a, 'dice:event', (e) => e.playerName === '테스터B');
    const diceOnB = once(b, 'dice:event');
    const rollRes = await ack(b, 'dice:roll', { sides: 20, stat: 'DEX', dc: 13, label: '젖은 계단을 뛰어 내려간다' });
    check('d20 굴림 ack', rollRes.ok === true, JSON.stringify(rollRes));
    const evA = await diceOnA;
    const evB = await diceOnB;
    check('굴린 사람 이벤트 수신', evB.value >= 1 && evB.value <= 20, `value=${evB.value}`);
    check('능력치 보정 합산', evB.total === evB.value + evB.mod, `${evB.value}+${evB.mod}=${evB.total}`);
    check('모든 참가자에게 브로드캐스트', evA.value === evB.value && evA.sides === 20);
    check('DC 판정 결과 계산', typeof evB.success === 'boolean');

    const allDice = [4, 6, 8, 10, 12];
    for (const sides of allDice) {
      const wait = once(a, 'dice:event', (e) => e.sides === sides);
      const r = await ack(a, 'dice:roll', { sides });
      const e = await wait;
      check(`d${sides} 굴림`, r.ok === true && e.value >= 1 && e.value <= sides, `value=${e.value}`);
    }

    console.log('\n[4] 행동 기록 · 키 없는 오프닝');
    const pend = once(a, 'room:state', (s) => s.pendingCount >= 1);
    const said = await ack(b, 'log:action', { text: '계단 아래에서 휴대폰 손전등을 켠다', kind: 'action' });
    check('행동 기록 ack', said.ok === true, JSON.stringify(said));
    const pendState = await pend;
    check('GM 전달 대기 카운트', pendState.pendingCount === 1, `pending=${pendState.pendingCount}`);
    check('기록에 행동 반영', pendState.log.some((e) => e.type === 'action' && e.text.includes('손전등')));

    const localOpen = await ack(a, 'gm:start', {});
    check('키 없이 사건 시작 → 기본 오프닝', localOpen.ok === true && localOpen.local === true, JSON.stringify(localOpen));
    const opened = await ack(a, 'room:reconnect', { code, playerId: created.playerId, token: created.token });
    check('오프닝 서사 기록', opened.state.log.some((e) => e.type === 'narration' && e.model === 'local'));
    check('시작 후 phase=playing', opened.state.phase === 'playing', opened.state.phase);

    const noKeyRun = await ack(a, 'gm:run', {});
    check('키 없으면 GM 진행 거부 + 안내', noKeyRun.ok === false, JSON.stringify(noKeyRun));

    console.log('\n[4b] 채팅창 분리 · 사건/행동과 격리');
    const chatStateOnB = once(b, 'room:state', (s) => (s.chat || []).some((m) => m.text.includes('몇 시에 모임')));
    const chatRes = await ack(b, 'chat:say', { text: '오늘 다들 몇 시에 모임?' });
    check('chat:say ack', chatRes.ok === true, JSON.stringify(chatRes));
    const chatState = await chatStateOnB;
    const chatMsg = (chatState.chat || []).find((m) => m.text.includes('몇 시에 모임'));
    check('채팅 메시지 본문 · 발신자', Boolean(chatMsg) && chatMsg.name === '테스터B', JSON.stringify(chatMsg));
    check('채팅은 GM 전달 대기열에 들어가지 않음', chatState.pendingCount === opened.state.pendingCount,
      `${opened.state.pendingCount} → ${chatState.pendingCount}`);
    check('채팅은 사건 기록(log)에 섞이지 않음', !chatState.log.some((e) => e.text && String(e.text).includes('몇 시에 모임')));

    await new Promise((r) => setTimeout(r, 800));
    const sayRes = await ack(b, 'log:action', { text: '이건 채팅으로 가야 하는 대사', kind: 'say' });
    check('말하기(kind=say)는 채팅으로 라우팅', sayRes.ok === true && sayRes.chat === true, JSON.stringify(sayRes));
    const afterSay = await ack(a, 'room:reconnect', { code, playerId: created.playerId, token: created.token });
    check('말하기는 행동 대기열을 늘리지 않음', afterSay.state.pendingCount === chatState.pendingCount,
      `${chatState.pendingCount} → ${afterSay.state.pendingCount}`);
    check('말하기는 action 기록을 만들지 않음',
      !afterSay.state.log.some((e) => e.type === 'action' && String(e.text).includes('이건 채팅으로')));

    const blankChat = await ack(b, 'chat:say', { text: '   ' });
    check('빈 채팅 거부', blankChat.ok === false, JSON.stringify(blankChat));

    console.log('\n[5] 중간 합류 보정');
    const c = await connect();
    sockets.push(c);
    const joinedC = await ack(c, 'room:join', { code, playerName: '테스터C', classId: 'medium' });
    check('진행 중 방에 후발 합류', joinedC.ok === true && joinedC.state.phase === 'playing');
    const meC = joinedC.state.players.find((p) => p.id === joinedC.playerId);
    check('후발 합류자 보급품 지급', meC.items.includes('응급처치 키트'), JSON.stringify(meC.items));
    check('후발 합류자 판정 보정 +1회', meC.boon === 1);
    check('후발 합류 턴 기록', meC.joinedAtTurn > 0, `turn=${meC.joinedAtTurn}`);
    check('합류 보정 로그', joinedC.state.log.some((e) => e.type === 'system' && e.text.includes('합류 보정')));

    console.log('\n[6] 미니맵 이동 · 안개');
    const zonesC = joinedC.state.zones;
    const z2 = zonesC.find((z) => z.discovered && z.id !== meC.zone);
    const fog = zonesC.find((z) => !z.discovered);
    const moved = await ack(c, 'zone:move', { zoneId: z2.id });
    check('밝혀진 구역으로 이동', moved.ok === true, JSON.stringify(moved));
    const afterMove = await ack(c, 'room:reconnect', { code, playerId: joinedC.playerId, token: joinedC.token });
    check('이동 후 위치 반영', afterMove.state.players.find((p) => p.id === joinedC.playerId).zone === z2.id);
    const blocked = await ack(c, 'zone:move', { zoneId: fog.id });
    check('안개 구역 이동 차단', blocked.ok === false, JSON.stringify(blocked));

    console.log('\n[7] API 키 비노출');
    const keyStateOnB = once(b, 'room:state', (s) => s.key && s.key.room === true);
    const setKey = await ack(a, 'key:set', { apiKey: KEY_SENTINEL });
    check('방장 키 등록', setKey.ok === true, JSON.stringify(setKey));
    const afterKey = await keyStateOnB;
    check('키 보유 상태 표시', afterKey.key.room === true && afterKey.key.available === true);
    check('다른 참가자 상태에 키 문자열 없음', !JSON.stringify(afterKey).includes(KEY_SENTINEL));
    check('모든 상태 이벤트에 키 문자열 없음', stateEventsOnB.every((s) => !JSON.stringify(s).includes(KEY_SENTINEL)));
    check('키 원문 필드 없음', !('apiKey' in afterKey) && !('apiKey' in (afterKey.key || {})));

    const nonHostSet = await ack(b, 'key:set', { apiKey: KEY_SENTINEL + 'b' });
    check('방장이 아니면 키 변경 거부', nonHostSet.ok === false, JSON.stringify(nonHostSet));

    console.log('\n[8] 과반수 재시작 투표');
    await ack(b, 'chat:say', { text: '재시작 전 마지막 잡담' });
    const voteStateOnC = once(c, 'room:state', (s) => !s.vote && s.turn === 0 && s.log.some((e) => e.kind === 'restart'));
    const voteStart = await ack(b, 'vote:start', {});
    check('투표 시작', voteStart.ok === true, JSON.stringify(voteStart));
    const voting = await ack(c, 'room:reconnect', { code, playerId: joinedC.playerId, token: joinedC.token });
    check('참여 인원 기준 과반수 계산', voting.state.vote.needed === 2 && voting.state.vote.activeCount === 3,
      JSON.stringify(voting.state.vote));
    const cancelByNonHost = await ack(c, 'vote:cancel', {});
    check('일반 참가자는 투표 취소 불가', cancelByNonHost.ok === false);
    const approve = await ack(a, 'vote:cast', { approve: true });
    check('찬성 투표', approve.ok === true);
    const passedState = await voteStateOnC;
    check('과반수 도달 시 세션 초기화', passedState.vote === null && passedState.turn === 0 && passedState.phase === 'lobby',
      JSON.stringify({ vote: passedState.vote, turn: passedState.turn, phase: passedState.phase }));
    check('재시작 시 로그 초기화', !passedState.log.some((e) => e.type === 'narration'));
    check('재시작 시 파멸도·단서 초기화', passedState.doom === 0 && passedState.clues.length === 0);
    check('재시작 시 HP/SAN 회복', passedState.players.every((p) => p.hp.cur === p.hp.max && p.san.cur === p.san.max));
    check('재시작 시 보급품 정리', passedState.players.every((p) => p.items.length === 0 && p.boon === 0));
    check('재시작 후에도 채팅은 유지', (passedState.chat || []).some((m) => m.text.includes('재시작 전 마지막 잡담')));

    console.log('\n[9] 단위: 중간 합류 70% 하한');
    const room2 = G.createRoom({ name: '단위 테스트', theme: 'occult' });
    room2.code = '111111';
    const p1 = G.addPlayer(room2, G.buildCharacter({ name: 'A', classId: 'guard' }));
    const p2 = G.addPlayer(room2, G.buildCharacter({ name: 'B', classId: 'hacker' }));
    p1.hp.cur = Math.round(p1.hp.max * 0.3);
    p1.san.cur = Math.round(p1.san.max * 0.3);
    p2.hp.cur = Math.round(p2.hp.max * 0.3);
    p2.san.cur = Math.round(p2.san.max * 0.3);
    room2.phase = 'playing';
    room2.turn = 2;
    const p3 = G.addPlayer(room2, G.buildCharacter({ name: 'C', classId: 'exorcist' }));
    const bonus = G.applyJoinBonus(room2, p3);
    check('HP 70% 하한 적용', p3.hp.cur === Math.round(p3.hp.max * 0.7), `${p3.hp.cur}/${p3.hp.max}`);
    check('SAN 70% 하한 적용', p3.san.cur === Math.round(p3.san.max * 0.7), `${p3.san.cur}/${p3.san.max}`);
    check('보급품·보정 지급', p3.items.includes('응급처치 키트') && p3.boon === 1);
    check('합류 턴 기록', p3.joinedAtTurn === 2, String(p3.joinedAtTurn));
    check('보정 결과 반환', bonus && bonus.item === '응급처치 키트');

    console.log('\n[10] 단위: GM JSON 반영 (SAN·DOOM·단서·안개·세계상·mood)');
    const room3 = G.createRoom({ name: 'GM 단위', theme: 'occult' });
    room3.code = '222222';
    const g1 = G.addPlayer(room3, G.buildCharacter({ name: '린', classId: 'hacker' }));
    const g2 = G.addPlayer(room3, G.buildCharacter({ name: '무진', classId: 'exorcist' }));
    room3.phase = 'playing';
    room3.turn = 1;
    room3.scene = { title: '첫 장면', summary: '...', location: '거실' };
    room3.pending = [G.entry('action', { playerName: '린', text: '벽을 두드린다' })];

    const raw = JSON.stringify({
      narration: '벽 안쪽에서 같은 리듬으로 두드림이 돌아온다. 린의 손끝이 얼어붙는다.',
      sceneTitle: '벽의 응답',
      checks: [{ stat: 'WIS', dc: 14, label: '벽 안쪽의 소리를 듣는다', targetPlayerId: g1.id }],
      effects: [{ playerId: g1.id, hp: -1, san: -3, status_add: ['공포'], note: '벽에서 손이 나왔다' }],
      clues: ['벽지 아래에서 피 묻은 손도장이 발견되었다'],
      doom: 6,
      location: '지하실',
      zoneStates: [{ name: '거실', state: 'danger', note: '벽이 부풀어 있다' }],
      worldPhase: 'otherworld',
      mood: 'horror',
      unlockLocations: ['다락'],
      addNodes: [{ name: '우물', state: 'corrupted' }],
      suggestions: ['도망친다', '손도장을 본다'],
    });
    const normalized = G.normalizeGmPayload(raw, room3);
    check('체크 1개 해석', normalized.checks.length === 1 && normalized.checks[0].stat === 'WIS' && normalized.checks[0].dc === 14);
    check('SAN 효과 해석', normalized.effects[0].san === -3 && normalized.effects[0].hp === -1);
    check('mood 해석', normalized.mood === 'horror');
    check('세계상 해석', normalized.worldPhase === 'otherworld');
    const sanBefore = g1.san.cur;
    G.applyGmResult(room3, normalized);
    check('SAN 감소 반영', g1.san.cur === sanBefore - 3, `${sanBefore} → ${g1.san.cur}`);
    check('상태이상 반영', g1.status.includes('공포'));
    check('파멸도 상승', room3.doom === 6, String(room3.doom));
    check('단서 저장', room3.clues.length === 1 && room3.clues[0].text.includes('손도장'));
    check('mood 저장', room3.mood === 'horror');
    check('세계상 전환', room3.worldPhase === 'otherworld');
    check('장면 이동', room3.scene.location === '지하실' && room3.players.every((p) => p.zone === 'z4'));
    check('거실 위험 표시', room3.zones.find((z) => z.name === '거실').state === 'danger');
    check('잠긴 구역 해금(다락)', room3.zones.find((z) => z.name === '다락').discovered === true);
    check('새 구역 추가(우물)', room3.zones.some((z) => z.name === '우물' && z.state === 'corrupted' && z.discovered));
    check('판정 요구 저장', room3.checks.length === 1);
    check('행동 대기 초기화', room3.pending.length === 0);
    check('턴 증가', room3.turn === 2, String(room3.turn));

    const prompt = G.buildPrompt(room3, 'turn');
    check('프롬프트에 활성 인원 포함', prompt.user.includes('활성 인원 2명'));
    check('프롬프트에 구역 목록 포함', prompt.user.includes('[조사 구역]'));
    check('프롬프트에 세계상 포함', prompt.user.includes('otherworld'));
    check('프롬프트에 SAN 표기', prompt.user.includes('SAN'));

    console.log('\n[11] 단위: 파멸도에 따른 세계상 자동 전환');
    const room4 = G.createRoom({ name: '파멸', theme: 'occult' });
    room4.code = '333333';
    const h1 = G.addPlayer(room4, G.buildCharacter({ name: 'D', classId: 'guard' }));
    room4.phase = 'playing';
    const doomPayload = G.normalizeGmPayload(
      JSON.stringify({ narration: '복도가 길어진다.', doom: 30, effects: [{ playerId: h1.id, hp: 0 }] }),
      room4
    );
    G.applyGmResult(room4, doomPayload);
    G.applyGmResult(room4, { ...doomPayload, narration: '또 한 번.', doom: 30, effects: [] });
    check('파멸도 55 이상 → eerie 자동 전환', room4.worldPhase === 'eerie', room4.worldPhase);
    G.applyGmResult(room4, { ...doomPayload, narration: '문이 사라진다.', doom: 30, effects: [] });
    check('파멸도 85 이상 → otherworld 자동 전환', room4.worldPhase === 'otherworld', `${room4.doom}% ${room4.worldPhase}`);

    console.log('\n[12] 단위: 귓속말 · 종결 보고서');
    const room5 = G.createRoom({ name: '종결 단위', theme: 'occult' });
    room5.code = '444444';
    const w1 = G.addPlayer(room5, G.buildCharacter({ name: '유진', classId: 'hacker' }));
    const w2 = G.addPlayer(room5, G.buildCharacter({ name: '태오', classId: 'guard' }));
    room5.phase = 'playing';
    w1.metrics = { rolls: 3, crits: 1, actions: 2 };
    w2.metrics = { rolls: 1, crits: 0, actions: 1 };
    const whisperPayload = G.normalizeGmPayload(
      JSON.stringify({
        narration: '복도 끝에서 누군가 이름을 부른다.',
        whisper: { targetPlayerName: '유진', text: '너만 들린다. 벽 안쪽에서 숨소리가 들린다.' },
        effects: [{ playerId: w1.id, san: -2, status_add: ['환청'] }],
      }),
      room5
    );
    check('귓속말 대상 해석', whisperPayload.whispers.length === 1 && whisperPayload.whispers[0].playerId === w1.id);
    check('귓속말 텍스트 보존', whisperPayload.whispers[0].text.includes('숨소리'));

    const victoryPayload = G.normalizeGmPayload(
      JSON.stringify({
        narration: '마지막 인장이 타들어가고, 문이 닫힌다.',
        ending: 'victory',
        endingTitle: '닫힌 문',
        endingText: '사건은 해결되었다. 그러나 복도는 여전히 길다.',
        doom: 5,
      }),
      room5
    );
    const appliedV = G.applyGmResult(room5, victoryPayload);
    check('승리 엔딩 반영', room5.ending && room5.ending.type === 'victory');
    check('엔딩 후 phase=ended', room5.phase === 'ended', room5.phase);
    check('엔딩 제목 저장', room5.ending.title === '닫힌 문');
    check('엔딩 보고서 반환', appliedV.ending && appliedV.ending.id === room5.ending.id);
    check('생존자/희생자 구분', room5.ending.survivors.length === 2 && room5.ending.deceased.length === 0);
    check('MVP 기록', room5.ending.mvp && room5.ending.mvp.name);

    const room6 = G.createRoom({ name: '파멸 엔딩', theme: 'occult' });
    room6.code = '555555';
    G.addPlayer(room6, G.buildCharacter({ name: '서하', classId: 'medium' }));
    room6.phase = 'playing';
    room6.doom = 96;
    const doomPayload2 = G.normalizeGmPayload(JSON.stringify({ narration: '천장이 뒤집힌다.', doom: 6 }), room6);
    G.applyGmResult(room6, doomPayload2);
    check('파멸도 100 → doom 엔딩', room6.ending && room6.ending.type === 'doom' && room6.doom === 100,
      JSON.stringify({ ending: room6.ending && room6.ending.type, doom: room6.doom }));

    console.log('\n[13] 자리비움(AFK) · 투표 분모 제외');
    await afkSuite();

    console.log('\n[14] 정리');
    const left = await ack(b, 'room:leave', {});
    check('나가기 ack', left.ok === true);
    check('서버 오류 로그 없음', !/Unhandled|Error:/.test(serverLog), serverLog.slice(0, 400));
  } catch (err) {
    failed += 1;
    failures.push('예외: ' + err.message);
    console.log(`\n  ✗ 예외 발생 — ${err.message}`);
    if (serverLog) console.log('--- server log ---\n' + serverLog.slice(-2000));
  } finally {
    for (const s of sockets) {
      try { s.close(); } catch { /* ignore */ }
    }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      child.once('exit', finish);
      child.kill('SIGTERM');
      setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
        finish();
      }, 3000);
    });
  }

  console.log(`\n결과: ${passed} 통과 · ${failed} 실패`);
  if (failed) {
    console.log('실패 항목: ' + failures.join(' / '));
    process.exitCode = 1;
  } else {
    console.log('모든 검증 통과 — 테스트 서버 종료됨');
  }
}

main().catch((err) => {
  console.error('테스트 실행 실패:', err);
  process.exitCode = 1;
});
