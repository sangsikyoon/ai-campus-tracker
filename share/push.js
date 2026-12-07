'use strict';

/**
 * 공유 페이지(claude.ai 아티팩트)로 보낼 데이터 만들기
 *
 *   node share/push.js                     고용24 수집 → share/out/push.json 생성
 *   node share/push.js --no-collect        수집 없이 지금 데이터로 push.json 만 생성
 *   node share/push.js --ack <pushId> <호출이름...>   db_write 가 성공한 호출을 기록
 *
 * push.json 의 calls 를 순서대로 db_write 의 ops 로 그대로 보내면 됩니다.
 * 모든 쓰기는 늘 새 문서 경로라서(ifVersion 불필요) 몇 번을 다시 보내도 안전합니다.
 * 페이지는 같은 회차·날짜 문서가 여러 개면 가장 최근 pushId 를 씁니다.
 *
 * 로컬 서버(node server.js)가 켜져 있으면 수집은 서버에 맡깁니다 (data/store.json 동시 쓰기 방지).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const OUT = path.join(__dirname, 'out');
const STATE_FILE = path.join(OUT, 'state.json');
const PUSH_FILE = path.join(OUT, 'push.json');
const SERVER = 'http://127.0.0.1:4300';
const CHUNK = 40;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');

function localStamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 1), 'utf8');
}

/* ───────── 수집 ───────── */

async function serverAlive() {
  try {
    const r = await fetch(`${SERVER}/api/status`, { signal: AbortSignal.timeout(2000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

async function collectViaServer(st) {
  if (!st.running) {
    const r = await fetch(`${SERVER}/api/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!r.ok) throw new Error(`로컬 서버가 수집을 거절했습니다: ${(await r.json().catch(() => ({}))).error || r.status}`);
  }
  for (let i = 0; i < 300; i++) {
    await sleep(2000);
    const s = await fetch(`${SERVER}/api/status`).then((r) => r.json());
    if (!s.running) return s.last;
  }
  throw new Error('로컬 서버의 수집이 10분 안에 끝나지 않았습니다.');
}

async function getState(collect) {
  const st = await serverAlive();
  if (st) {
    const last = collect ? await collectViaServer(st) : null;
    const state = await fetch(`${SERVER}/api/state`).then((r) => r.json());
    return { state, last, via: '로컬 서버' };
  }
  const collector = require('../lib/collector');
  const { buildState } = require('../lib/state');
  let last = null;
  if (collect) last = (await collector.refresh({ force: false })).last;
  return { state: buildState(), last, via: '직접 실행' };
}

/* ───────── 내보내기 ───────── */

const trimNulls = (arr) => {
  let n = arr.length;
  while (n && (arr[n - 1] === null || arr[n - 1] === undefined || arr[n - 1] === '')) n--;
  return arr.slice(0, n).map((x) => (x === undefined || x === '' ? null : x));
};

function staticOf(c) {
  return {
    k: c.key,
    id: c.trprId,
    co: c.companyId,
    oi: c.orgId,
    o: c.orgName,
    t: c.title,
    n: c.trprDegr,
    s: c.start || null,
    e: c.end || null,
    tc: c.trainTargetCd || null,
    cat: (c.detail && c.detail.targetName) || c.trainTarget || null,
    ad: c.address || null,
    f: c.firstSeen || null,
  };
}

const hashOf = (obj) => crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 12);

function valuesOf(c) {
  const s = c.schedule || {};
  return trimNulls([
    c.capacity ?? null,
    c.applicants ?? null,
    s.enrolled ?? null,
    c.webStatus || null,
    c.emplRateCourse || s.emplRate3 || c.emplRate3 || null,
    c.hidden || null,
    s.completed ?? null,
    c.satisfaction ?? null,
  ]);
}

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function buildPush(state, mem) {
  const pushId = 'p' + localStamp();
  const today = state.today;
  const cohortOps = [];
  const cohortKeys = [];
  for (const c of state.courses) {
    const st = staticOf(c);
    const h = hashOf(st);
    if (mem.cohorts[c.key] === h) continue;
    cohortOps.push({ op: 'set', path: `cohorts/${c.key}--${pushId}`, data: { ...st, p: pushId } });
    cohortKeys.push([c.key, h]);
  }

  // 지난 날짜(오늘 제외)의 하루 마지막 값
  const byDay = {};
  for (const c of state.courses) {
    for (const r of c.history || []) {
      if (r.d >= today || mem.days[r.d]) continue;
      (byDay[r.d] = byDay[r.d] || {})[c.key] = trimNulls([r.cap ?? null, r.reg ?? null, r.par ?? null, r.fin ?? null]);
    }
  }
  const dayOps = Object.keys(byDay)
    .sort()
    .map((d) => ({ op: 'set', path: `days/${d}--${pushId}`, data: { d, p: pushId, v: byDay[d] } }));

  const mk = state.market;
  const meta = state.meta || {};
  const run = meta.lastRefresh || null;
  const latest = {
    p: pushId,
    at: new Date().toISOString(),
    d: today,
    src: state.source,
    run: run && { at: run.at, ok: run.ok, error: run.error || null, calls: run.calls, courses: run.courses, errorCount: run.errorCount || 0, durationMs: run.durationMs, source: run.source || state.source },
    co: state.config.companies.map((c) => ({ id: c.id, name: c.name, brand: c.brand || '', own: !!c.own, slot: c.slot })),
    v: Object.fromEntries(state.courses.map((c) => [c.key, valuesOf(c)])),
    mk: mk && { at: mk.at, total: mk.total, window: mk.window, courses: mk.courses, orgs: mk.orgs.map((o) => [o.name, o.courses, o.cohorts, o.companyId || null]) },
  };

  const calls = [{ name: 'latest', required: true, ops: [{ op: 'set', path: `latest/${pushId}`, data: latest }] }];
  chunks(cohortOps, CHUNK).forEach((ops, i) => calls.push({ name: `cohorts-${i + 1}`, ops }));
  chunks(dayOps, CHUNK).forEach((ops, i) => calls.push({ name: `days-${i + 1}`, ops }));

  // 오래된 latest 문서 하나 정리 (한 번 쓰고 안 바꾼 문서라 version 1). 실패해도 무시
  const keep = 3;
  if (mem.latest.length > keep) {
    const old = mem.latest.shift();
    calls.push({ name: 'cleanup', optional: true, ops: [{ op: 'delete', path: `latest/${old}`, ifVersion: 1 }] });
  }

  return {
    pushId,
    calls,
    track: {
      cohorts: Object.fromEntries(
        chunks(cohortKeys, CHUNK).map((list, i) => [`cohorts-${i + 1}`, list]),
      ),
      days: Object.fromEntries(chunks(Object.keys(byDay).sort(), CHUNK).map((list, i) => [`days-${i + 1}`, list])),
    },
  };
}

function loadMem() {
  const m = readJson(STATE_FILE, {});
  return { cohorts: m.cohorts || {}, days: m.days || {}, latest: m.latest || [] };
}

/* ───────── 실행 ───────── */

async function main() {
  const args = process.argv.slice(2);

  if (args[0] === '--ack') {
    const [, pushId, ...names] = args;
    const push = readJson(PUSH_FILE, null);
    if (!push || push.pushId !== pushId) throw new Error(`push.json 의 pushId(${push && push.pushId})가 ${pushId} 와 다릅니다.`);
    const mem = loadMem();
    for (const name of names) {
      if (name === 'latest' && !mem.latest.includes(pushId)) mem.latest.push(pushId);
      for (const [k, h] of push.track.cohorts[name] || []) mem.cohorts[k] = h;
      for (const d of push.track.days[name] || []) mem.days[d] = true;
    }
    writeJson(STATE_FILE, mem);
    console.log(`기록함: ${names.join(', ') || '(없음)'}`);
    return;
  }

  const collect = !args.includes('--no-collect');
  const { state, last, via } = await getState(collect);
  if (state.demo) throw new Error('데이터 출처가 데모라서 공유 페이지로 보내지 않습니다. 설정에서 출처를 바꾸세요.');
  if (!state.courses.length) throw new Error('보낼 회차가 없습니다. 수집 기록을 확인하세요.');

  const mem = loadMem();
  const push = buildPush(state, mem);
  writeJson(STATE_FILE, mem); // cleanup 대상은 내보낸 순간 목록에서 뺌
  writeJson(PUSH_FILE, push);

  const size = Buffer.byteLength(JSON.stringify(push.calls));
  const summary = {
    pushId: push.pushId,
    file: path.relative(process.cwd(), PUSH_FILE),
    collected: collect ? (last ? { ok: last.ok, error: last.error || null, requests: last.calls, cohorts: last.courses, errors: last.errorCount || 0 } : null) : '건너뜀',
    via,
    cohorts: state.courses.length,
    calls: push.calls.map((c) => `${c.name}: 문서 ${c.ops.length}개, ${Math.round(Buffer.byteLength(JSON.stringify(c.ops)) / 1024)}KB${c.optional ? ', 실패해도 됨' : ''}`),
    bytes: size,
  };
  console.log(JSON.stringify(summary, null, 1));
  if (collect && last && !last.ok) process.exitCode = 2;
}

main().catch((e) => {
  console.error(`오류: ${e.message}`);
  process.exit(1);
});
