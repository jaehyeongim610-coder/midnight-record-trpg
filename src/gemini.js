'use strict';

/**
 * Gemini generateContent 호출 + 모델 폴백.
 * Node18+ 내장 fetch만 사용한다. 키는 헤더(x-goog-api-key)로만 보내고
 * URL·로그·클라이언트 어디에도 남기지 않는다.
 */

const { MODEL_CHAIN, parseJsonLoose } = require('./game');

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 32000;

function modelCandidates(preferred) {
  const list = [];
  if (preferred) list.push(preferred);
  for (const m of MODEL_CHAIN) list.push(m);
  return [...new Set(list.filter(Boolean))];
}

function classify(status, message, finishReason) {
  const msg = String(message || '');
  if (status === 400 && /api key not valid|api_key_invalid/i.test(msg)) return 'auth';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'model';
  if (status === 429) return 'quota';
  if (status === 400 && /not found|not supported|unsupported|does not support/i.test(msg)) return 'model';
  if (finishReason === 'SAFETY' || finishReason === 'PROHIBITED_CONTENT') return 'blocked';
  if (finishReason === 'MAX_TOKENS') return 'truncated';
  return 'other';
}

async function callOnce(apiKey, model, system, user) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.95,
          topP: 0.95,
          maxOutputTokens: 2048,
          responseMimeType: 'application/json',
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    const e = new Error(aborted ? 'Gemini 응답이 시간 안에 오지 않았습니다.' : 'Gemini 서버에 연결하지 못했습니다.');
    e.kind = aborted ? 'timeout' : 'network';
    throw e;
  } finally {
    clearTimeout(timer);
  }

  let body = null;
  const raw = await res.text();
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    body = null;
  }

  if (!res.ok) {
    const message = (body && body.error && body.error.message) || raw.slice(0, 300) || `HTTP ${res.status}`;
    const e = new Error(message);
    e.kind = classify(res.status, message);
    e.status = res.status;
    throw e;
  }

  const candidate = body && body.candidates && body.candidates[0];
  if (!candidate) {
    const block = body && body.promptFeedback && body.promptFeedback.blockReason;
    const e = new Error(block ? `요청이 안전 정책으로 차단되었습니다 (${block}).` : 'Gemini 응답에 후보가 없습니다.');
    e.kind = block ? 'blocked' : 'empty';
    throw e;
  }

  const text = (candidate.content && candidate.content.parts ? candidate.content.parts : [])
    .map((p) => (typeof p.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  if (!text) {
    const reason = candidate.finishReason || 'EMPTY';
    const e = new Error(`Gemini가 빈 응답을 보냈습니다 (${reason}).`);
    e.kind = classify(res.status, '', reason);
    throw e;
  }

  const json = parseJsonLoose(text);
  return { text, json, model, finishReason: candidate.finishReason || null };
}

/**
 * @returns {Promise<{json:object, text:string, model:string, attempts:Array}>}
 */
async function callGm({ apiKey, system, user, preferred }) {
  if (!apiKey) {
    const e = new Error('Gemini API 키가 없습니다.');
    e.kind = 'nokey';
    throw e;
  }
  const attempts = [];
  const models = modelCandidates(preferred);

  for (const model of models) {
    try {
      const out = await callOnce(apiKey, model, system, user);
      if (out.json) return { ...out, attempts };
      attempts.push({ model, kind: 'parse', message: 'JSON 형식이 아니어서 폐기' });
      // JSON이 아니면 같은 모델로 한 번 더 시도하지 않고 다음 모델로.
    } catch (err) {
      attempts.push({ model, kind: err.kind || 'other', message: err.message });
      if (err.kind === 'auth' || err.kind === 'blocked') break;
      // model/notfound/quota/network/timeout/empty → 다음 모델
    }
  }

  const last = attempts[attempts.length - 1] || { kind: 'other', message: '알 수 없는 오류' };
  const e = new Error(last.message);
  e.kind = last.kind;
  e.attempts = attempts;
  throw e;
}

function friendlyError(err) {
  const kind = err && err.kind;
  if (kind === 'nokey') return 'AI GM 열쇠(Gemini API 키)가 없습니다. 방장이 방 설정에서 키를 넣어 주세요.';
  if (kind === 'auth') return 'Gemini API 키가 유효하지 않습니다. 방장이 키를 다시 확인해 주세요.';
  if (kind === 'quota') return 'Gemini 무료 사용량이 잠시 소진되었습니다. 1분쯤 뒤 다시 시도해 주세요.';
  if (kind === 'blocked') return '이 장면의 표현이 Gemini 안전 정책에 걸렸습니다. 행동을 조금 바꿔 다시 진행해 주세요.';
  if (kind === 'timeout') return 'Gemini 응답이 늦습니다. 잠시 뒤 다시 시도해 주세요.';
  if (kind === 'network') return 'Gemini 서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.';
  if (kind === 'truncated') return 'GM 응답이 잘렸습니다. 다시 진행해 주세요.';
  if (kind === 'model') return '사용 가능한 Gemini 모델을 찾지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
  return `AI GM 호출 실패: ${err && err.message ? err.message : '알 수 없는 오류'}`;
}

module.exports = { callGm, friendlyError, modelCandidates };
