'use strict';

/**
 * 자정기록(MIDNIGHT RECORD) — 게임 규칙·룸 상태·AI GM 프롬프트
 * 외부 의존성 없는 순수 로직 모음.
 */

const crypto = require('crypto');

const MODEL_CHAIN = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-flash-latest'];

const STATS = [
  { id: 'STR', ko: '근력', hint: '때리고 버티고 밀어낸다' },
  { id: 'DEX', ko: '민첩', hint: '피하고 뛰고 조용히 움직인다' },
  { id: 'CON', ko: '건강', hint: '버틴다, 독·추위·공포' },
  { id: 'INT', ko: '지능', hint: '분석하고 추리한다' },
  { id: 'WIS', ko: '지혜', hint: '감지하고 직감한다' },
  { id: 'CHA', ko: '매력', hint: '설득하고 위협하고 속인다' },
];
const STAT_IDS = STATS.map((s) => s.id);

const THEMES = [
  { id: 'occult', label: '현대 오컬트' },
  { id: 'fantasy', label: '다크 판타지' },
  { id: 'free', label: '자유' },
];

const CLASSES = [
  {
    id: 'detective',
    name: '오컬트 탐정',
    icon: '🕵️',
    tagline: '기록은 거짓말을 하지 않는다',
    stats: { STR: 10, DEX: 13, CON: 12, INT: 15, WIS: 14, CHA: 8 },
    specialty: '현장 감식 — 한 장면에 한 번, 단서 하나를 반드시 찾아낸다',
    hpBonus: 3,
  },
  {
    id: 'exorcist',
    name: '퇴마사',
    icon: '🕯️',
    tagline: '문을 닫는 사람',
    stats: { STR: 14, DEX: 12, CON: 13, INT: 10, WIS: 15, CHA: 8 },
    specialty: '정화 의식 — 악령·저주에 대한 저항 판정에 +2',
    hpBonus: 4,
  },
  {
    id: 'hacker',
    name: '해커',
    icon: '💻',
    tagline: '전원이 꺼진 것도 기록된다',
    stats: { STR: 8, DEX: 13, CON: 10, INT: 16, WIS: 12, CHA: 13 },
    specialty: '백도어 — 전자기기·CCTV·출입기록을 손에 넣는다 (하루 한 번)',
    hpBonus: 1,
  },
  {
    id: 'guard',
    name: '경호원',
    icon: '🛡️',
    tagline: '내 등 뒤에 서라',
    stats: { STR: 16, DEX: 12, CON: 15, INT: 8, WIS: 13, CHA: 10 },
    specialty: '방패 — 한 장면에 한 번, 같은 장소 아군의 피해를 대신 받는다',
    hpBonus: 6,
  },
  {
    id: 'medium',
    name: '심령술사',
    icon: '🔮',
    tagline: '남은 목소리를 듣는다',
    stats: { STR: 8, DEX: 12, CON: 10, INT: 13, WIS: 16, CHA: 15 },
    specialty: '교감 — 죽은 자의 잔향을 읽어 사건의 한 조각을 캐낸다 (하루 한 번)',
    hpBonus: 2,
  },
];

const CLASS_MAP = Object.fromEntries(CLASSES.map((c) => [c.id, c]));

const ZONE_NAMES = {
  occult: ['현관', '거실', '주방', '지하실', '다락', '뒷골목'],
  fantasy: ['성문', '회랑', '예배당', '지하 묘역', '종탑', '안뜰'],
  free: ['입구', '중앙 홀', '조사실', '지하', '비밀 통로', '외곽'],
};

function defaultZones(theme) {
  const names = ZONE_NAMES[theme] || ZONE_NAMES.occult;
  return names.map((name, i) => ({
    id: `z${i + 1}`,
    name,
    col: i % 3,
    row: Math.floor(i / 3),
    state: 'safe', // safe | clue | danger | corrupted
    discovered: i < 3, // 시작 시 3개 구역만 밝혀져 있다 (나머지는 안개)
    note: '',
  }));
}

// ────────────────────────────── 기본 유틸 ──────────────────────────────

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanMultiline(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, max);
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function modifier(score) {
  return Math.floor((Number(score) - 10) / 2);
}

function fmtMod(m) {
  return m >= 0 ? `+${m}` : `${m}`;
}

function titleCaseId() {
  return crypto.randomBytes(4).toString('hex');
}

// ────────────────────────────── 캐릭터 ──────────────────────────────

function defaultStats(classId) {
  const cls = CLASS_MAP[classId] || CLASSES[0];
  return { ...cls.stats };
}

function maxHpFor(classId, conScore) {
  const cls = CLASS_MAP[classId] || CLASSES[0];
  return Math.max(4, 8 + cls.hpBonus + modifier(conScore) * 2);
}

function maxSanFor(wisScore) {
  return Math.max(4, 10 + modifier(wisScore) * 2);
}

function buildCharacter(input = {}) {
  const classId = CLASS_MAP[input.classId] ? input.classId : CLASSES[0].id;
  const cls = CLASS_MAP[classId];
  const name = cleanText(input.name, 14) || '이름 없는 조사자';
  const stats = {};
  for (const id of STAT_IDS) {
    stats[id] = clampInt(input.stats && input.stats[id], 3, 20, cls.stats[id]);
  }
  const specialty = cleanText(input.specialty, 90) || cls.specialty;
  const hpMax = maxHpFor(classId, stats.CON);
  const sanMax = maxSanFor(stats.WIS);
  return {
    name,
    classId,
    specialty,
    stats,
    hp: { cur: hpMax, max: hpMax },
    san: { cur: sanMax, max: sanMax },
    status: [],
  };
}

// ────────────────────────────── 방 · 참가자 ──────────────────────────────

function randomRoomCode(exists) {
  for (let i = 0; i < 60; i += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!exists(code)) return code;
  }
  return String(crypto.randomInt(100000, 1000000));
}

function createRoom({ name, theme, hint }) {
  const themeId = THEMES.some((t) => t.id === theme) ? theme : 'occult';
  return {
    code: null,
    name: cleanText(name, 30) || '이름 없는 사건 파일',
    theme: themeId,
    hint: cleanText(hint, 240),
    hostId: null,
    createdAt: Date.now(),
    lastActive: Date.now(),
    phase: 'lobby', // lobby | playing
    turn: 0,
    apiKey: null,
    keySource: 'none', // none | server | room
    scene: { title: '', summary: '', location: '' },
    zones: defaultZones(themeId),
    worldPhase: 'normal', // normal | eerie | otherworld
    mood: 'calm', // calm | mystery | tense | horror | otherworld
    ending: null,
    players: [],
    log: [],
    chat: [],
    pending: [],
    checks: [],
    suggestions: [],
    clues: [],
    doom: 0,
    vote: null,
    gm: { busy: false, lastError: null, lastModel: null, lastRunAt: 0 },
  };
}

function newPlayerId(room) {
  for (let i = 1; i <= 99; i += 1) {
    const id = `p${i}`;
    if (!room.players.some((p) => p.id === id)) return id;
  }
  return `p${titleCaseId()}`;
}

function addPlayer(room, character) {
  const player = {
    id: newPlayerId(room),
    token: crypto.randomBytes(16).toString('hex'),
    name: character.name,
    classId: character.classId,
    specialty: character.specialty,
    stats: character.stats,
    hp: character.hp,
    san: character.san,
    status: [],
    zone: room.zones[0] ? room.zones[0].id : 'z1',
    items: [],
    boon: 0,
    joinedAtTurn: 0,
    lastActive: Date.now(),
    afk: false,
    metrics: { rolls: 0, crits: 0, actions: 0 },
    connected: true,
    joinedAt: Date.now(),
  };
  room.players.push(player);
  if (!room.hostId) room.hostId = player.id;
  return player;
}

function findPlayer(room, id) {
  return room.players.find((p) => p.id === id) || null;
}

// ────────────────────────────── 주사위 ──────────────────────────────

function rollDie(sides) {
  return 1 + crypto.randomInt(0, sides);
}

// ────────────────────────────── 로그 항목 ──────────────────────────────

let entrySeq = 0;
function entry(type, fields = {}) {
  entrySeq += 1;
  return {
    id: `e${Date.now().toString(36)}${entrySeq}`,
    t: Date.now(),
    type,
    ...fields,
  };
}

function systemEntry(text, kind = 'info') {
  return entry('system', { text: cleanText(text, 300), kind });
}

// ────────────────────────────── 공개 상태(비밀 제거) ──────────────────────────────

function publicRoom(room, opts = {}) {
  const serverKey = Boolean(opts.serverKey);
  const theme = THEMES.find((t) => t.id === room.theme) || THEMES[0];
  return {
    code: room.code,
    name: room.name,
    theme: room.theme,
    themeLabel: theme.label,
    hint: room.hint,
    phase: room.phase,
    turn: room.turn,
    scene: room.scene,
    zones: room.zones,
    worldPhase: room.worldPhase || 'normal',
    mood: room.mood || 'calm',
    ending: room.ending || null,
    hostId: room.hostId,
    players: room.players.map((p) => {
      const cls = CLASS_MAP[p.classId] || CLASSES[0];
      return {
        id: p.id,
        name: p.name,
        classId: p.classId,
        className: cls.name,
        classIcon: cls.icon,
        specialty: p.specialty,
        stats: p.stats,
        mods: Object.fromEntries(STAT_IDS.map((id) => [id, modifier(p.stats[id])])),
        hp: p.hp,
        san: p.san,
        items: p.items || [],
        boon: p.boon || 0,
        joinedAtTurn: p.joinedAtTurn || 0,
        zone: p.zone || (room.zones[0] ? room.zones[0].id : 'z1'),
        afk: Boolean(p.afk),
        status: p.status,
        connected: p.connected,
        isHost: p.id === room.hostId,
      };
    }),
    log: room.log.slice(-300),
    chat: (room.chat || []).slice(-200),
    pendingCount: room.pending.length,
    checks: room.checks,
    suggestions: room.suggestions,
    clues: room.clues,
    doom: room.doom,
    activeCount: activePlayers(room).length,
    afkCount: room.players.filter((p) => p.afk).length,
    vote: room.vote
      ? {
          initiatorId: room.vote.initiatorId,
          initiatorName: (room.players.find((p) => p.id === room.vote.initiatorId) || {}).name || '?',
          approvals: room.vote.approvals.map((id) => ({
            id,
            name: (room.players.find((p) => p.id === id) || {}).name || '?',
          })),
          needed: voteNeeded(room),
          activeCount: activePlayers(room).length,
          startedAt: room.vote.startedAt,
        }
      : null,
    gm: {
      busy: room.gm.busy,
      lastError: room.gm.lastError,
      lastModel: room.gm.lastModel,
    },
    key: {
      server: serverKey,
      room: room.keySource === 'room',
      available: serverKey || room.keySource === 'room',
    },
    modelChain: MODEL_CHAIN,
    maxPlayers: 8,
  };
}

// ────────────────────────────── AI GM 프롬프트 ──────────────────────────────

function themeBrief(room) {
  if (room.theme === 'fantasy') {
    return '다크 판타지. 무대: 폐허가 된 변경의 도시, 젖은 성벽 아래 지하 묘역, 안개 낀 항구. 마법은 대가를 요구하고 신들은 침묵한다.';
  }
  if (room.theme === 'free') {
    return `자유 테마. 진행자가 제시한 사건 힌트의 세계관과 분위기를 그대로 따른다.${room.hint ? ` 힌트: ${room.hint}` : ''}`;
  }
  return '현대 도시 오컬트. 무대: 2020년대 서울과 그 주변 — 비 내리는 골목, 폐업한 상가, 지하 주차장, 막차가 끊긴 지하철, 오래된 빌라의 복도. 초자연은 소리·냄새·온도로 먼저 도착한다.';
}

function buildSystemPrompt(room) {
  return [
    '너는 한국어 TRPG 「자정기록(MIDNIGHT RECORD)」의 게임마스터(GM)다.',
    `장르: ${themeBrief(room)}`, '이 게임의 감성은 1990년대식 사건 파일·오래된 터미널 기록·1비트 크립티드 판화, 그리고 이토 준지와 WORLD OF HORROR가 만드는 “일상이 한 칸 어긋난” 기이한 미스터리 공포다.',
    '톤: 건조한 수사 보고체. 공포를 설명하지 말고 감각(소리·냄새·온도·질감·반복)과 규칙의 위반으로 보여준다. 괴물의 전모를 다 보여주지 않고, 이름을 붙이면 그 힘이 약해진다는 태도로 쓴다.',
    '무대는 2020년대 한국 — 비 내리는 골목, 폐병원, 재개발 빌라, 막차 지하철, 낡은 PC방, 지하 상가. 초자연은 늘 사소한 생활 사물에 붙어 온다.',
    '플레이어의 행동과 대사를 대신 결정하지 않는다. 세계와 NPC의 반응만 서술한다. 이미 선언한 행동을 다시 시키지 말고 그 결과를 서술한다.',
    '선택에는 대가가 있다. 조사는 시간을 쓰고, 시간은 파멸(DOOM)을 부른다. 한 장면에 한 번은 “지금 물러설 수 있는 선택지”를 남겨 둔다.',
    '불확실한 행동에만 판정을 요구한다. 한 장면에 최대 2개. 능력치는 STR/DEX/CON/INT/WIS/CHA 중 하나, DC는 8~20.',
    '수치 규칙: HP는 -1~-5(회복 +1~+4). 이성(SAN)은 공포·목격·금기 접촉에 -1~-6(안정을 되찾으면 +1~+3). DOOM은 의식 진행·시간 경과·금기를 건드릴 때 +1~+8, 봉쇄·퇴마·후퇴로 -1~-5.',
    '상태이상은 “출혈, 공포, 중독, 저주, 탈진, 정신붕괴” 같은 짧은 한국어 명사, 최대 3개.',
    '플레이어가 단서를 실제로 확보했을 때만 clues에 짧은 문장으로 넣는다(추측·복선은 넣지 않는다). 같은 단서를 반복하지 않는다.',
    '인원 스케일링: 활성 인원이 많을수록 위협과 DOOM 상승폭을 키우고(권장 DOOM +1~+6), 1~2명뿐이면 DOOM 상승을 낮추고 회복·후퇴 기회를 늘린다. 피해를 한 명에게 몰아주지 않는다.',
    '후발 합류자가 있으면, 그들이 현재 장면의 단서·상황에 자연스럽게 들어오는 묘사를 1~2문장 포함한다(과거 장면을 반복 설명하지 않는다).',
    'mood는 이번 장면의 정서다: calm(일상) / mystery(수사·의문) / tense(추격·긴장) / horror(공포·목격) / otherworld(이면). 장면마다 하나 고른다.',
    '자해·자살·성적 묘사는 다루지 않는다. 신체 공포는 암시와 소리로.',
    '출력은 반드시 아래 형식의 JSON 객체 하나만. 코드블록·설명·인사말 금지.',
    '{',
    '  "narration": "장면 서술 3~6문장",',
    '  "sceneTitle": "12자 이내 장면 제목",',
    '  "checks": [{"stat":"DEX","dc":13,"label":"무엇을 하는 판정인지","targetPlayerId":null,"reason":"왜 판정이 필요한지 한 줄"}],',
    '  "effects": [{"playerId":"p1","hp":-2,"san":-3,"status_add":["공포"],"status_remove":[],"note":"복도 끝에서 무언가를 보았다"}],',
    '  "clues": ["확보한 단서 한 문장"],',
    '  "doom": 3,',
    '  "location": "다음 장면이 벌어지는 구역 이름",',
    '  "zoneStates": [{"name":"지하실","state":"danger","note":"피 냄새"}],',
    '  "worldPhase": "normal | eerie | otherworld",',
    '  "mood": "calm | mystery | tense | horror | otherworld",',
    '  "unlockLocations": ["잠겨 있던 구역 이름"],',
    '  "addNodes": [{"name":"우물","state":"corrupted"}],',
    '  "suggestions": ["플레이어가 이어서 시도할 만한 행동", "또 하나"]',
    '}',
    'checks/effects/clues/suggestions가 없으면 빈 배열, doom 변화가 없으면 0으로 둔다. playerId는 파티 목록의 id를 그대로 쓴다.',
  ].join('\n');
}

function condenseLog(entries) {
  return entries
    .map((e) => {
      if (e.type === 'action') return `[행동] ${e.playerName}: ${e.text}`;
      if (e.type === 'dice') {
        const modTxt = e.stat ? ` ${fmtMod(e.mod)}` : '';
        const dcTxt = e.dc != null ? ` vs DC ${e.dc} → ${e.success ? '성공' : '실패'}` : '';
        return `[주사위] ${e.playerName}: d${e.sides}=${e.value}${modTxt}=${e.total}${dcTxt}${e.label ? ` (${e.label})` : ''}`;
      }
      if (e.type === 'narration') return `[GM] ${e.text}`;
      if (e.type === 'system') return `[기록] ${e.text}`;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function rosterText(room) {
  if (!room.players.length) return '(없음)';
  return room.players
    .map((p) => {
      const cls = CLASS_MAP[p.classId] || CLASSES[0];
      const status = p.status.length ? p.status.join(', ') : '없음';
      const items = p.items && p.items.length ? ` · 소지: ${p.items.join(', ')}` : '';
      const boon = p.boon ? ` · 합류 보정 +${p.boon} 대기` : '';
      const late = p.joinedAtTurn > 0 ? ` · ${p.joinedAtTurn}번째 장면에서 후발 합류` : '';
      const afk = p.afk ? ' · 자리비움(AFK)' : '';
      return `${p.id} · ${p.name} (${cls.name}) HP ${p.hp.cur}/${p.hp.max} · SAN ${p.san.cur}/${p.san.max} · 상태: ${status}${items}${boon}${late}${afk}`;
    })
    .join('\n');
}

function buildPrompt(room, mode = 'turn') {
  const recent = room.log.filter((e) => ['narration', 'action', 'dice', 'system'].includes(e.type)).slice(-26);
  const active = activePlayers(room);
  const late = room.players.filter((p) => p.joinedAtTurn > 0);
  const parts = [
    `[사건 파일] ${room.name}`,
    `[테마] ${(THEMES.find((t) => t.id === room.theme) || THEMES[0]).label}`,
    room.hint ? `[시작 힌트] ${room.hint}` : '',
    room.scene.title ? `[현재 장면] ${room.scene.title} — ${room.scene.summary}` : '[현재 장면] 아직 시작 전',
    room.scene.location ? `[현재 위치] ${room.scene.location}` : '',
    `[현재 세계상] ${room.worldPhase || 'normal'} (normal=현실, eerie=기이, otherworld=이면세계)`,
    `[조사 구역] ${room.zones.map((z) => `${z.name}${z.discovered === false ? '(미확인/안개)' : ''}${z.state !== 'safe' ? `[${z.state}]` : ''}`).join(' · ')}`,
    `[진행] ${room.turn}번째 장면 · 활성 인원 ${active.length}명`,
    room.doom ? `[파멸도] ${room.doom}%` : '',
    '',
    '[파티]',
    rosterText(room),
    '',
  ];

  if (room.clues.length) {
    parts.push('[지금까지 확보한 단서]', ...room.clues.map((c) => `- ${c.text}`), '');
  }

  const afkList = room.players.filter((p) => p.afk && p.connected);
  if (afkList.length) {
    parts.push(
      '[자리비움(AFK)] ' + afkList.map((p) => `${p.name}(${(CLASS_MAP[p.classId] || CLASSES[0]).name})`).join(', '),
      '이번 장면에서 이 캐릭터들은 대사 없이 소극적으로 자동 행동한다. 직업에 맞게: 경호원=후방 경계·아군 엄호, 해커=장비·신호 감시, 퇴마사=뒤에서 의식 준비, 오컬트 탐정=기록 정리·주변 관찰, 심령술사=조용히 감지. 새 피해를 입히지 말고 장면에서 사라지게 하지도 않는다.',
      ''
    );
  }

  if (late.length) {
    parts.push(
      '[후발 합류] ' + late.map((p) => `${p.name} (${p.joinedAtTurn}번째 장면 합류)`).join(', '),
      '이번 장면에서는 위 인원이 현재 단서·상황에 자연스럽게 합류하는 모습을 1~2문장 넣어라.',
      ''
    );
  }

  parts.push('[최근 기록]', condenseLog(recent) || '(없음)', '');

  if (mode === 'opening') {
    parts.push(
      '[지시] 사건의 오프닝 장면을 연출하라. 파티가 사건에 발을 들이는 순간을 감각적으로 보여주고, 각 조사자가 지금 어디서 무엇을 하고 있는지 한 줄씩 자연스럽게 배치하라. 아직 판정은 요구하지 않아도 된다. 마지막 문장은 플레이어들이 바로 행동할 수 있는 여지를 남긴다.',
      `[인원] 활성 ${active.length}명. 그 수에 맞춰 위협의 규모와 DOOM 초기 압박을 조절하라.`,
      '[맵] "location"에 오프닝이 벌어지는 구역 이름을 넣어라(구역 목록 중 하나, 또는 새 구역 이름). 처음에는 일부 구역만 밝혀져 있으니, 조사가 나아가며 "unlockLocations"로 잠긴 구역을 열어라.',
      '[세계상] 기이한 사건이 커지면 "worldPhase"를 eerie, 의식이나 이면이 드러나면 otherworld로 바꾸고, 구역 상태는 safe/clue/danger/corrupted 중 하나로 표시하라.'
    );
  } else {
    const pending = room.pending.map((e) => `- ${e.playerName}: ${e.text}`).join('\n');
    parts.push('[이번 턴 플레이어 행동]', pending || '(선언 없음 — 장면을 압박하거나 새로운 사건의 조짐을 제시하라)', '');
    parts.push(
      `[지시] 위 행동들의 결과를 서술하며 이야기를 전진시켜라. 필요할 때만 판정을 요구하라. 활성 인원 ${active.length}명에 맞춰 DOOM 상승폭과 위협 난이도를 조절하라.`,
      '[맵] 장면이 다른 구역으로 옮겨가면 "location"에 그 구역 이름을 넣고, 위험이나 단서가 생긴 구역은 "zoneStates"로 표시하라. 새 장소를 열면 "unlockLocations"(기존 구역 해금) 또는 "addNodes"(새 구역 추가)를 써서 지도를 넓혀라.',
      '[세계상] 사건의 결이 바뀌면 "worldPhase"를 normal/eerie/otherworld 중에서 고르고, 오염된 구역은 상태 corrupted로 표시하라.'
    );
  }

  return { system: buildSystemPrompt(room), user: parts.filter(Boolean).join('\n') };
}

// ────────────────────────────── GM 응답 파싱 ──────────────────────────────

function parseJsonLoose(text) {
  if (typeof text !== 'string') return null;
  let body = text.trim();
  const fence = body.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) body = fence[1].trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  const slice = body.slice(start, end + 1);
  try {
    return JSON.parse(slice);
  } catch {
    // 흔한 마무리 쉼표 제거 후 재시도
    try {
      return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}

function normalizeGmPayload(raw, room) {
  const obj = typeof raw === 'string' ? parseJsonLoose(raw) : raw;
  if (!obj || typeof obj !== 'object') throw new Error('GM 응답 형식을 해석하지 못했습니다.');

  const narration = cleanMultiline(String(obj.narration || obj.text || ''), 2200);
  if (!narration) throw new Error('GM 응답에 서사가 비어 있습니다.');

  const sceneTitle = cleanText(String(obj.sceneTitle || obj.scene || ''), 24);

  const checks = [];
  if (Array.isArray(obj.checks)) {
    for (const c of obj.checks.slice(0, 2)) {
      if (!c || typeof c !== 'object') continue;
      const stat = String(c.stat || '').toUpperCase();
      if (!STAT_IDS.includes(stat)) continue;
      checks.push({
        id: `c${checks.length + 1}`,
        stat,
        dc: clampInt(c.dc, 5, 25, 12),
        label: cleanText(String(c.label || c.reason || '판정'), 70),
        reason: cleanText(String(c.reason || ''), 90),
        targetPlayerId: findPlayer(room, String(c.targetPlayerId || '')) ? String(c.targetPlayerId) : null,
        resolved: null,
      });
    }
  }

  const effects = [];
  if (Array.isArray(obj.effects)) {
    for (const e of obj.effects.slice(0, 8)) {
      if (!e || typeof e !== 'object') continue;
      let target = null;
      if (e.playerId) target = findPlayer(room, String(e.playerId));
      if (!target && e.playerName) {
        const nm = cleanText(String(e.playerName), 20);
        target = room.players.find((p) => p.name === nm) || null;
      }
      if (!target) continue;
      const statusAdd = Array.isArray(e.status_add)
        ? e.status_add.map((s) => cleanText(String(s), 10)).filter(Boolean).slice(0, 3)
        : [];
      const statusRemove = Array.isArray(e.status_remove)
        ? e.status_remove.map((s) => cleanText(String(s), 10)).filter(Boolean).slice(0, 3)
        : [];
      const hp = Number.isFinite(Number(e.hp)) ? clampInt(e.hp, -20, 20, 0) : 0;
      const san = Number.isFinite(Number(e.san)) ? clampInt(e.san, -20, 20, 0) : 0;
      if (!hp && !san && !statusAdd.length && !statusRemove.length) continue;
      effects.push({ target, hp, san, statusAdd, statusRemove, note: cleanText(String(e.note || ''), 90) });
    }
  }

  const clues = Array.isArray(obj.clues)
    ? obj.clues
        .map((c) => (typeof c === 'string' ? c : c && c.text ? c.text : ''))
        .map((c) => cleanText(String(c), 120))
        .filter(Boolean)
        .slice(0, 3)
    : [];

  const doom = Number.isFinite(Number(obj.doom)) ? clampInt(obj.doom, -30, 30, 0) : 0;

  const location = cleanText(String(obj.location || ''), 16);

  const VALID_ZONE_STATES = ['safe', 'clear', 'clue', 'danger', 'corrupted'];
  const zoneStates = Array.isArray(obj.zoneStates)
    ? obj.zoneStates
        .slice(0, 5)
        .map((z) => {
          if (!z || typeof z !== 'object') return null;
          const name = cleanText(String(z.name || ''), 16);
          let state = VALID_ZONE_STATES.includes(z.state) ? z.state : null;
          if (state === 'clear') state = 'safe';
          if (!name || !state) return null;
          return { name, state, note: cleanText(String(z.note || ''), 60) };
        })
        .filter(Boolean)
    : [];

  const worldPhase = ['normal', 'eerie', 'otherworld'].includes(obj.worldPhase) ? obj.worldPhase : null;
  const mood = ['calm', 'mystery', 'tense', 'horror', 'otherworld'].includes(obj.mood) ? obj.mood : null;

  const whispers = [];
  const rawWhispers = Array.isArray(obj.whisper) ? obj.whisper : obj.whisper ? [obj.whisper] : [];
  for (const w of rawWhispers.slice(0, 2)) {
    if (!w || typeof w !== 'object') continue;
    const nm = cleanText(String(w.targetPlayerName || w.target || ''), 20);
    const p = room.players.find((x) => x.name === nm);
    const text = cleanMultiline(String(w.text || '')) || cleanText(String(w.text || ''), 160);
    if (!p || !text) continue;
    whispers.push({ playerId: p.id, playerName: p.name, text: cleanText(text, 160) });
  }

  const ending = ['victory', 'doom'].includes(obj.ending) ? obj.ending : null;
  const endingTitle = cleanText(String(obj.endingTitle || ''), 40);
  const endingText = cleanMultiline(String(obj.endingText || ''), 500);

  const unlockLocations = Array.isArray(obj.unlockLocations)
    ? obj.unlockLocations.map((n) => cleanText(String(n), 16)).filter(Boolean).slice(0, 4)
    : [];

  const addNodes = Array.isArray(obj.addNodes)
    ? obj.addNodes
        .slice(0, 3)
        .map((n) => {
          if (typeof n === 'string') return { name: cleanText(n, 16), state: 'safe' };
          if (!n || typeof n !== 'object') return null;
          const name = cleanText(String(n.name || ''), 16);
          if (!name) return null;
          const raw = VALID_ZONE_STATES.includes(n.state) ? n.state : 'safe';
          return { name, state: raw === 'clear' ? 'safe' : raw };
        })
        .filter(Boolean)
    : [];

  const suggestions = Array.isArray(obj.suggestions)
    ? obj.suggestions.map((s) => cleanText(String(s), 70)).filter(Boolean).slice(0, 3)
    : [];

  return { narration, sceneTitle, checks, effects, clues, doom, location, zoneStates, worldPhase, mood, unlockLocations, addNodes, whispers, ending, endingTitle, endingText, suggestions };
}

// ────────────────────────────── 인원 · 투표 · 세션 ──────────────────────────────

function activePlayers(room) {
  return room.players.filter((p) => p.connected && !p.afk);
}

function voteNeeded(room) {
  return Math.floor(activePlayers(room).length / 2) + 1;
}

/** 후발 합류 보정: 기존 파티의 평균 HP/SAN 비율(최소 70%) + 보급품 */
function applyJoinBonus(room, player) {
  const others = room.players.filter((p) => p.id !== player.id);
  if (!others.length) return null;

  const avg = (list, pick) => list.reduce((sum, p) => sum + pick(p), 0) / list.length;
  const hpRatio = Math.min(1, Math.max(0.7, avg(others, (p) => p.hp.cur / Math.max(1, p.hp.max))));
  const sanRatio = Math.min(1, Math.max(0.7, avg(others, (p) => p.san.cur / Math.max(1, p.san.max))));

  player.hp.cur = Math.max(1, Math.round(player.hp.max * hpRatio));
  player.san.cur = Math.max(1, Math.round(player.san.max * sanRatio));
  player.items = player.items && player.items.length ? player.items : ['응급처치 키트'];
  player.boon = 1;
  player.joinedAtTurn = Math.max(1, room.turn);

  return {
    hpRatio,
    sanRatio,
    hp: player.hp.cur,
    san: player.san.cur,
    item: player.items[0],
  };
}

/** 이름으로 구역을 찾고, 없으면 새 구역을 만든다. */
function ensureZone(room, name) {
  const n = cleanText(name, 16);
  if (!n) return null;
  let zone = room.zones.find((z) => z.name === n);
  if (!zone) zone = room.zones.find((z) => z.name.includes(n) || n.includes(z.name));
  if (zone) return zone;
  if (room.zones.length >= 8) return null;
  const i = room.zones.length;
  zone = { id: `z${i + 1}`, name: n, col: i % 3, row: Math.floor(i / 3) % 2, state: 'safe', discovered: true, note: '' };
  room.zones.push(zone);
  return zone;
}

/** 사건 종결 보고서 데이터 */
function buildEnding(room, type, payload = {}) {
  const survivors = room.players.filter((p) => p.hp.cur > 0).map((p) => p.name);
  const deceased = room.players.filter((p) => p.hp.cur <= 0).map((p) => p.name);
  const mvp = room.players
    .map((p) => {
      const m = p.metrics || {};
      const score = (m.crits || 0) * 3 + (m.actions || 0) + (m.rolls || 0) * 0.5;
      return { name: p.name, score };
    })
    .sort((x, y) => y.score - x.score)[0];

  return {
    id: `end${Date.now().toString(36)}`,
    type, // victory | doom
    title: cleanText(payload.title || room.scene.title || room.name, 40) || room.name,
    summary: cleanMultiline(payload.text || room.scene.summary || '', 600),
    survivors,
    deceased,
    clues: room.clues.map((c) => c.text).slice(0, 12),
    mvp: mvp && mvp.score > 0 ? { name: mvp.name, score: Math.round(mvp.score) } : null,
    turns: room.turn,
    doom: room.doom,
    at: Date.now(),
  };
}

/** GM 결과를 방 상태에 반영한다. */
function applyGmResult(room, result) {
  const systemLines = [];
  if (result.sceneTitle) room.scene.title = result.sceneTitle;
  room.scene.summary = cleanText(result.narration, 160);

  if (result.location) {
    const zone = ensureZone(room, result.location);
    if (zone) {
      zone.discovered = true;
      room.scene.location = zone.name;
      for (const p of room.players) p.zone = zone.id;
      const line = `장면 이동 — ${zone.name}`;
      systemLines.push(line);
      room.log.push(systemEntry(line, 'move'));
    }
  }

  for (const zs of result.zoneStates || []) {
    const zone = ensureZone(room, zs.name);
    if (!zone) continue;
    zone.discovered = true;
    zone.state = zs.state;
    zone.note = zs.note || zone.note;
    const label = { safe: '정상', clue: '단서 발견', danger: '위험', corrupted: '오염' }[zs.state] || '정상';
    room.log.push(systemEntry(`${zone.name} — ${label}${zs.note ? ` (${zs.note})` : ''}`, zs.state === 'safe' ? 'zone' : zs.state));
  }

  // 맵 확장: 새 구역 해금 · 추가
  for (const name of result.unlockLocations || []) {
    const existed = room.zones.some((z) => z.name === name);
    const zone = ensureZone(room, name);
    if (!zone) continue;
    if (!zone.discovered) {
      zone.discovered = true;
      room.log.push(systemEntry(`새 구역 해금 — ${zone.name}`, 'zone'));
    } else if (!existed) {
      room.log.push(systemEntry(`지도에 새 구역이 기록되었다 — ${zone.name}`, 'zone'));
    }
  }
  for (const node of result.addNodes || []) {
    const existed = room.zones.some((z) => z.name === node.name);
    const zone = ensureZone(room, node.name);
    if (!zone) continue;
    zone.discovered = true;
    if (node.state) zone.state = node.state;
    if (!existed) room.log.push(systemEntry(`지도에 새 구역이 나타났다 — ${zone.name}`, 'zone'));
  }

  if (result.mood) room.mood = result.mood;

  if (result.worldPhase) {
    if (room.worldPhase !== result.worldPhase) {
      const label = { normal: '현실', eerie: '기이', otherworld: '이면세계' }[result.worldPhase];
      room.worldPhase = result.worldPhase;
      const line = `세계의 결이 바뀐다 — ${label}`;
      systemLines.push(line);
      room.log.push(systemEntry(line, result.worldPhase === 'otherworld' ? 'doom' : 'zone'));
    }
  }

  room.log.push(
    entry('narration', {
      text: result.narration,
      sceneTitle: result.sceneTitle || room.scene.title,
      model: room.gm.lastModel || null,
    })
  );

  for (const eff of result.effects) {
    const target = eff.target;
    const hpBefore = target.hp.cur;
    const sanBefore = target.san.cur;
    target.hp.cur = Math.max(0, Math.min(target.hp.max, target.hp.cur + eff.hp));
    target.san.cur = Math.max(0, Math.min(target.san.max, target.san.cur + (eff.san || 0)));

    for (const s of eff.statusRemove) target.status = target.status.filter((x) => x !== s);
    for (const s of eff.statusAdd) {
      if (!target.status.includes(s) && target.status.length < 3) target.status.push(s);
    }

    const bits = [];
    if (eff.hp) bits.push(`HP ${hpBefore} → ${target.hp.cur}`);
    if (eff.san) bits.push(`SAN ${sanBefore} → ${target.san.cur}`);
    if (eff.statusAdd.length) bits.push(`상태 +${eff.statusAdd.join(', ')}`);
    if (eff.statusRemove.length) bits.push(`상태 -${eff.statusRemove.join(', ')}`);
    if (eff.note) bits.push(eff.note);
    if (bits.length) {
      const line = `${target.name}: ${bits.join(' · ')}`;
      systemLines.push(line);
      room.log.push(systemEntry(line, eff.hp < 0 || eff.san < 0 ? 'damage' : eff.hp > 0 || eff.san > 0 ? 'heal' : 'status'));
    }

    if (eff.hp < 0 && target.zone) {
      const zone = room.zones.find((z) => z.id === target.zone);
      if (zone && zone.state !== 'danger') zone.state = 'danger';
    }

    if (target.hp.cur === 0 && hpBefore > 0) {
      const down = `${target.name} 이(가) 쓰러졌다. (HP 0)`;
      systemLines.push(down);
      room.log.push(systemEntry(down, 'down'));
    }
    if (target.san.cur === 0 && sanBefore > 0) {
      if (!target.status.includes('정신붕괴')) target.status.push('정신붕괴');
      const broken = `${target.name} 의 이성이 무너졌다. (SAN 0) — 파멸도가 오른다.`;
      room.doom = Math.min(100, room.doom + 10);
      systemLines.push(broken);
      room.log.push(systemEntry(broken, 'down'));
    }
  }

  if (result.doom) {
    const before = room.doom;
    room.doom = Math.max(0, Math.min(100, room.doom + result.doom));
    if (room.doom !== before) {
      const line = `파멸도 ${before}% → ${room.doom}%`;
      systemLines.push(line);
      room.log.push(systemEntry(line, result.doom > 0 ? 'doom' : 'heal'));
    }
  }

  if (Array.isArray(result.clues)) {
    for (const text of result.clues) {
      if (!text) continue;
      if (room.clues.some((c) => c.text === text)) continue;
      if (room.clues.length >= 40) break;
      const clue = { id: `cl${room.clues.length + 1}`, text, at: Date.now(), turn: room.turn + 1 };
      room.clues.push(clue);
      if (room.scene.location) {
        const zone = room.zones.find((z) => z.name === room.scene.location);
        if (zone && zone.state === 'safe') zone.state = 'clue';
      }
      room.log.push(systemEntry(`단서 확보 — ${text}`, 'clue'));
      systemLines.push(`단서: ${text}`);
    }
  }

  if (!result.worldPhase) {
    if (room.doom >= 85) room.worldPhase = 'otherworld';
    else if (room.doom >= 55 && room.worldPhase === 'normal') room.worldPhase = 'eerie';
  }
  if (!result.mood) {
    if (room.worldPhase === 'otherworld') room.mood = 'otherworld';
    else if (room.doom >= 75) room.mood = 'horror';
  }

  room.checks = result.checks.map((c) => ({ ...c }));
  room.suggestions = result.suggestions;
  room.pending = [];
  room.turn += 1;
  if (room.phase === 'lobby') room.phase = 'playing';

  if (!room.ending) {
    const endType = result.ending === 'victory' ? 'victory' : room.doom >= 100 ? 'doom' : null;
    if (endType) {
      room.ending = buildEnding(room, endType, { title: result.endingTitle, text: result.endingText });
      room.phase = 'ended';
      room.log.push(systemEntry(`사건 종결 — ${room.ending.title}`, 'restart'));
    }
  }

  return { lines: systemLines, whispers: result.whispers || [], ending: room.ending };
}

/** 재시작 투표 통과 시 세션 초기화 (파티 잡담 room.chat 은 방에 그대로 남긴다) */
function resetSession(room) {
  room.log = [];
  room.pending = [];
  room.checks = [];
  room.suggestions = [];
  room.clues = [];
  room.doom = 0;
  room.turn = 0;
  room.scene = { title: '', summary: '', location: '' };
  room.zones = defaultZones(room.theme);
  room.phase = 'lobby';
  room.worldPhase = 'normal';
  room.mood = 'calm';
  room.ending = null;
  room.vote = null;
  room.gm = { busy: false, lastError: null, lastModel: null, lastRunAt: 0 };
  for (const p of room.players) {
    p.hp.cur = p.hp.max;
    p.san.cur = p.san.max;
    p.status = [];
    p.items = [];
    p.boon = 0;
    p.joinedAtTurn = 0;
    p.zone = room.zones[0] ? room.zones[0].id : 'z1';
    p.afk = false;
    p.lastActive = Date.now();
    p.metrics = { rolls: 0, crits: 0, actions: 0 };
  }
}

// ────────────────────────────── 키 없이 시작할 때의 오프닝 ──────────────────────────────

function cannedOpening(room) {
  const hint = room.hint || '이름 없는 사건 하나가 접수되었다';
  if (room.theme === 'fantasy') {
    return `비가 성벽을 때린다. 변경의 마지막 등불이 꺼지고, 당신들은 낡은 성문 앞에 모였다.\n\n${hint}. 안쪽에서 젖은 짚 냄새와 식은 재 냄새가 흘러나온다. 문지기는 이미 없다.\n\n지금 이 순간, 당신들의 손에는 각자의 무기와 오래된 약속이 쥐여 있다.`;
  }
  if (room.theme === 'free') {
    return `장면이 열린다.\n\n${hint}. 공기는 차갑고, 무언가 이미 시작된 뒤의 정적이 남아 있다.\n\n당신들은 저마다 다른 이유로 이 자리에 서 있다. 무엇을 먼저 확인하겠는가.`;
  }
  return `새벽 1시 47분, 서울. 비는 아직 그치지 않는다.\n\n${hint}. 사건은 늘 그렇듯 사소한 신고 하나로 시작되었다 — "이상한 소리가 나요". 그러나 파출소 기록에는 그 집의 도면이 존재하지 않는다.\n\n당신들은 저마다 다른 이유로 그 앞에 서 있다. 우산 끝에서 물이 떨어진다. 문 손잡이는 생각보다 따뜻하다.`;
}

module.exports = {
  MODEL_CHAIN,
  STATS,
  STAT_IDS,
  THEMES,
  CLASSES,
  CLASS_MAP,
  cleanText,
  cleanMultiline,
  clampInt,
  modifier,
  fmtMod,
  defaultStats,
  maxHpFor,
  maxSanFor,
  buildCharacter,
  randomRoomCode,
  createRoom,
  addPlayer,
  findPlayer,
  rollDie,
  entry,
  systemEntry,
  publicRoom,
  buildPrompt,
  normalizeGmPayload,
  parseJsonLoose,
  cannedOpening,
  activePlayers,
  voteNeeded,
  applyJoinBonus,
  applyGmResult,
  resetSession,
  ensureZone,
  defaultZones,
  ZONE_NAMES,
  buildEnding,
};
