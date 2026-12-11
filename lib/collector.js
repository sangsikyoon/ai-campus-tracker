'use strict';

/**
 * 수집 파이프라인. 출처에 따라 둘 중 하나로 갑니다.
 *
 * Open API (인증키 있음)
 *  1) 기업별 기관명 검색어로 310L01 목록 수집 (훈련 시작일 기준 기간)
 *  2) 새로 본 회차는 310L02 로 과정 구분명 한 번 수집
 *  3) 진행 중·예정 회차는 310L03 로 수강인원/수료인원 갱신
 *
 * 공개 페이지 (인증키 없음)
 *  1) 켜 둔 사업(기본 AI캠퍼스)마다 K-디지털 훈련 검색에 훈련유형 필터를 걸어 전국 과정 목록 수집
 *  2) 회차를 모두 펼침. 수집 범위가 all 이면 모든 기관, tracked 면 기업 검색어와 기관명이 맞는 과정만
 *  3) 회차 상세 페이지에서 수강확정 / 수강신청 / 모집인원을 순차로 수집 (요청 사이 간격)
 *
 * 공통: 오늘 날짜 스냅샷 저장 → 추이 차트의 원천
 */

const work24 = require('./work24');
const publicweb = require('./publicweb');
const store = require('./store');
const { loadConfig, effectiveSource, programList } = require('./config');
const { ymd, compact, addMonths, addDays, normDate, toInt, toFloat, sleep } = require('./util');

let status = { running: false };

function norm(s) {
  return String(s || '').replace(/\s+/g, '').toLowerCase();
}

function trackOrg(db, companyId, c, today) {
  const orgs = (db.orgs[companyId] = db.orgs[companyId] || {});
  const o = (orgs[c.orgId] = orgs[c.orgId] || { name: c.orgName, keys: [] });
  o.name = c.orgName;
  o.lastSeen = today;
  if (!o.keys.includes(c.key)) o.keys.push(c.key);
}

/* ───────────────────────── Open API ───────────────────────── */

function rowToCourse(row, companyId) {
  return {
    key: `${row.trprId}_${row.trprDegr ?? ''}`,
    trprId: String(row.trprId),
    trprDegr: String(row.trprDegr ?? ''),
    orgId: String(row.trainstCstId ?? ''),
    orgName: String(row.subTitle || ''),
    title: String(row.title || ''),
    companyId,
    start: normDate(row.traStartDate),
    end: normDate(row.traEndDate),
    capacity: toInt(row.yardMan),
    applicants: toInt(row.regCourseMan),
    fee: toInt(row.courseMan),
    realFee: toInt(row.realMan),
    trainTarget: String(row.trainTarget || ''),
    trainTargetCd: String(row.trainTargetCd || ''),
    ncsCd: String(row.ncsCd || ''),
    address: String(row.address || ''),
    grade: String(row.grade || ''),
    satisfaction: toFloat(row.stdgScor),
    emplRate3: row.eiEmplRate3 != null ? String(row.eiEmplRate3) : '',
    emplRate6: row.eiEmplRate6 != null ? String(row.eiEmplRate6) : '',
    link: String(row.titleLink || ''),
    source: 'api',
  };
}

function needsSchedule(course, today, minHours) {
  const s = course.schedule;
  if (!s || !s.fetchedAt) return true;
  const ageH = (Date.now() - Date.parse(s.fetchedAt)) / 3600e3;
  if (ageH < minHours) return false;
  // 종료 후 60일이 지났고 그 뒤에 한 번 받아뒀으면 더 바뀌지 않는 것으로 봄
  if (course.end && addDays(course.end, 60) < today && s.fetchedAt.slice(0, 10) > addDays(course.end, 30)) return false;
  return true;
}

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

async function refreshApi({ cfg, db, today, from, to, force, seen }) {
  status = { ...status, phase: '과정 목록 수집', done: 0, total: cfg.companies.length };

  // 1) 목록
  for (const company of cfg.companies) {
    for (const kw of company.keywords) {
      let page = 1;
      let got = 0;
      let total = Infinity;
      while (got < total && page <= 20) {
        const r = await work24.listCourses({
          authKey: cfg.authKey,
          start: from,
          end: to,
          orgName: kw,
          crseTracseSe: cfg.crseTracseSe || undefined,
          pageNum: page,
          pageSize: 100,
        });
        total = r.total ?? r.rows.length;
        got += r.rows.length;
        for (const row of r.rows) {
          const c = rowToCourse(row, company.id);
          if (!norm(c.orgName).includes(norm(kw))) continue; // 기관명 부분일치 확인
          if (seen.has(c.key)) continue; // 다른 기업 검색어에 이미 잡힌 회차
          seen.add(c.key);
          const prev = db.courses[c.key] || {};
          db.courses[c.key] = { ...prev, ...c, firstSeen: prev.firstSeen || today, lastSeen: today };
          trackOrg(db, company.id, c, today);
        }
        if (r.rows.length === 0) break;
        page++;
        await sleep(120);
      }
    }
    status.done++;
  }

  const targets = [...seen].map((k) => db.courses[k]);

  // 2) 과정 구분명(310L02): 회차당 한 번
  const needDetail = targets.filter((c) => !c.detail || c.detail.fromWeb);
  status = { ...status, phase: '과정 정보 수집', done: 0, total: needDetail.length };
  await pool(needDetail, 3, async (c) => {
    try {
      c.detail = { ...(await work24.courseDetail({ authKey: cfg.authKey, trprId: c.trprId, trprDegr: c.trprDegr, torgId: c.orgId })), fetchedAt: new Date().toISOString() };
    } catch (e) {
      status.errors.push(`${c.title} ${c.trprDegr}회차 과정정보: ${e.message}`);
    }
    status.done++;
    await sleep(120);
  });

  // 3) 훈련일정(310L03): 수강인원 · 수료인원
  const minH = force ? 0 : cfg.scheduleMinHours;
  const needSched = targets.filter((c) => needsSchedule(c, today, minH));
  status = { ...status, phase: '수강·수료 인원 수집', done: 0, total: needSched.length };
  await pool(needSched, 3, async (c) => {
    try {
      const r = await work24.courseSchedule({ authKey: cfg.authKey, trprId: c.trprId, trprDegr: c.trprDegr, torgId: c.orgId });
      const row = r.rows.find((x) => String(x.trprDegr) === c.trprDegr) || (r.rows.length === 1 ? r.rows[0] : null);
      if (row) {
        c.schedule = {
          capacity: toInt(row.totFxnum),
          enrolled: toInt(row.totParMks),
          applied: toInt(row.totTrpCnt),
          completed: toInt(row.finiCnt),
          totalCost: toInt(row.totTrco),
          emplRate3: row.eiEmplRate3 != null ? String(row.eiEmplRate3) : '',
          emplRate6: row.eiEmplRate6 != null ? String(row.eiEmplRate6) : '',
          emplCnt3: toInt(row.eiEmplCnt3),
          emplCnt6: toInt(row.eiEmplCnt6),
          fetchedAt: new Date().toISOString(),
          source: 'api',
        };
      } else {
        c.schedule = { ...(c.schedule || {}), fetchedAt: new Date().toISOString() };
      }
    } catch (e) {
      status.errors.push(`${c.title} ${c.trprDegr}회차 훈련일정: ${e.message}`);
    }
    status.done++;
    await sleep(120);
  });

  return targets;
}

/* ───────────────────────── 공개 페이지 ───────────────────────── */

const isClosed = (s) => /마감|종료/.test(s || '');

/**
 * 상세 페이지를 다시 볼지. 트래픽을 줄이려고 모집이 끝난 회차는 드물게만 봅니다.
 *  - 처음 보는 회차, 또는 API 로만 받아둔 회차: 봄
 *  - 모집 중이거나 개강 전후 2주 안: 3시간마다 (직접 새로고침이면 15분)
 *  - 모집 마감 후: 7일마다, 종료 60일 뒤 한 번 받아뒀으면 더 안 봄
 */
function needsWebDetail(c, today, force) {
  const s = c.schedule;
  if (!s || s.source !== 'web' || !s.fetchedAt) return true;
  const ageH = (Date.now() - Date.parse(s.fetchedAt)) / 3600e3;
  if (c.end && addDays(c.end, 60) < today && s.fetchedAt.slice(0, 10) > c.end) return false;
  const active = !isClosed(c.webStatus) || (c.start && c.start >= addDays(today, -14));
  if (active) return ageH >= (force ? 0.25 : 3);
  return ageH >= 24 * 7;
}

function matchCompany(companies, orgName) {
  const o = norm(orgName);
  return companies.find((co) => co.keywords.some((k) => o.includes(norm(k)))) || null;
}

async function refreshWeb({ cfg, db, today, from, to, force, seen }) {
  // 1) 사업마다 전국 과정 목록 → 회차 펼치기 (대표 회차 + 같은 과정의 다른 회차)
  const cohorts = [];
  const programStats = [];
  let courseCount = 0;
  let totalCount = 0;
  for (const p of programList(cfg)) {
    status = { ...status, phase: `전국 ${p.name} 과정 목록`, done: 0, total: null };
    const { total, items } = await publicweb.listCourses({
      start: from,
      end: to,
      filter: p.filter,
      onPage: (page, got, tot) => {
        status.done = got;
        status.total = tot;
      },
    });
    if (!items.length && total !== 0) {
      throw new Error(`고용24 목록에서 ${p.name} 과정을 읽지 못했습니다. 페이지 구조가 바뀌었을 수 있습니다.`);
    }
    let n = 0;
    for (const it of items) {
      const base = { ...it, others: undefined, program: p.id, programName: p.name };
      cohorts.push(base);
      n++;
      for (const o of it.others) {
        cohorts.push({ ...base, ...o, status: null });
        n++;
      }
    }
    programStats.push({ id: p.id, name: p.name, courses: items.length, cohorts: n });
    courseCount += items.length;
    totalCount += total || 0;
    await sleep(publicweb.GAP_MS);
  }

  // 전국 기관 목록 (기업 추가할 때 참고)
  const market = new Map();
  for (const x of cohorts) {
    const m = market.get(x.orgId) || { orgId: x.orgId, name: x.orgName, courses: new Set(), cohorts: new Set() };
    m.courses.add(x.tracseId);
    m.cohorts.add(`${x.tracseId}_${x.degr}`);
    market.set(x.orgId, m);
  }
  db.market = {
    at: new Date().toISOString(),
    total: totalCount,
    window: [from, to],
    courses: courseCount,
    programs: programStats,
    orgs: [...market.values()]
      .map((m) => ({ orgId: m.orgId, name: m.name, courses: m.courses.size, cohorts: m.cohorts.size }))
      .sort((a, b) => b.cohorts - a.cohorts || a.name.localeCompare(b.name, 'ko')),
  };

  // 2) 회차 저장: 수집 범위가 all 이면 모든 기관(추적 기관이 아니면 companyId 없음), tracked 면 추적 기관만
  const all = cfg.marketScope === 'all';
  for (const x of cohorts) {
    const company = matchCompany(cfg.companies, x.orgName);
    if ((!company && !all) || !x.degr) continue;
    const key = `${x.tracseId}_${x.degr}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const prev = db.courses[key] || {};
    const c = {
      ...prev,
      key,
      trprId: x.tracseId,
      trprDegr: String(x.degr),
      orgId: x.orgId,
      orgName: x.orgName,
      title: x.title,
      companyId: company ? company.id : null,
      program: x.program,
      start: x.start || prev.start || null,
      end: x.end || prev.end || null,
      trainTargetCd: x.crseTracseSe || prev.trainTargetCd || '',
      link: publicweb.detailUrl({ tracseId: x.tracseId, degr: x.degr, crseTracseSe: x.crseTracseSe, orgId: x.orgId }),
      webStatus: x.status || prev.webStatus || null,
      detail: prev.detail && !prev.detail.fromWeb ? prev.detail : { targetName: x.tag || x.programName, fromWeb: true },
      source: 'web',
      firstSeen: prev.firstSeen || today,
      lastSeen: today,
    };
    db.courses[key] = c;
    if (company) trackOrg(db, company.id, c, today);
  }

  const targets = [...seen].map((k) => db.courses[k]);

  // 3) 회차 상세: 순차로, 요청 사이 간격
  const need = targets.filter((c) => needsWebDetail(c, today, force));
  status = { ...status, phase: '회차별 인원 수집', done: 0, total: need.length };
  let parseFails = 0;
  let netFailsInRow = 0;
  for (const c of need) {
    try {
      const d = await publicweb.cohortDetail({ tracseId: c.trprId, degr: c.trprDegr, crseTracseSe: c.trainTargetCd, orgId: c.orgId });
      netFailsInRow = 0;
      if (!d) {
        parseFails++;
        status.errors.push(`${c.title} ${c.trprDegr}회차: 상세 페이지에서 인원을 읽지 못했습니다`);
      } else {
        c.capacity = d.capacity;
        c.applicants = d.applied;
        if (d.status) c.webStatus = d.status;
        if (d.emplRateCourse) c.emplRateCourse = d.emplRateCourse;
        if (d.address) c.address = d.address;
        c.schedule = {
          ...(c.schedule && c.schedule.source === 'api' ? {} : c.schedule || {}),
          capacity: d.capacity,
          enrolled: d.confirmed,
          applied: d.applied,
          fetchedAt: new Date().toISOString(),
          source: 'web',
        };
      }
    } catch (e) {
      netFailsInRow++;
      status.errors.push(`${c.title} ${c.trprDegr}회차: ${e.message}`);
      if (netFailsInRow >= 3) throw new Error(`고용24 상세 페이지 요청이 연달아 실패해 멈췄습니다 (${e.message})`);
    }
    status.done++;
    await sleep(publicweb.GAP_MS);
  }
  if (need.length >= 3 && parseFails === need.length) {
    throw new Error('고용24 상세 페이지에서 인원을 읽지 못했습니다. 페이지 구조가 바뀌었을 수 있습니다.');
  }

  return targets;
}

/* ───────────────────────── 공통 ───────────────────────── */

async function refresh({ force = false } = {}) {
  if (status.running) return status;
  const cfg = loadConfig();
  const source = effectiveSource(cfg);
  if (source === 'demo') throw new Error('데모 모드에서는 수집하지 않습니다. 설정에서 데이터 출처를 바꾸세요.');

  const startedAt = new Date();
  const callsBefore = work24.getCallCount();
  const reqBefore = publicweb.getRequestCount();
  status = { running: true, source, phase: '준비', done: 0, total: null, startedAt: startedAt.toISOString(), errors: [] };

  const db = store.load();
  const today = ymd();
  const ctx = {
    cfg,
    db,
    today,
    from: compact(addMonths(today, -cfg.monthsBack)),
    to: compact(addMonths(today, cfg.monthsForward)),
    force,
    seen: new Set(),
  };
  let fatal = null;

  try {
    const targets = source === 'api' ? await refreshApi(ctx) : await refreshWeb(ctx);

    // 오늘 스냅샷
    status = { ...status, phase: '저장', done: 0, total: 1 };
    for (const c of targets) {
      const s = c.schedule || {};
      const list = (db.history[c.key] = db.history[c.key] || []);
      store.pushDaily(list, {
        d: today,
        reg: c.applicants ?? null,
        cap: c.capacity ?? null,
        par: s.enrolled ?? null,
        trp: s.applied ?? null,
        fin: s.completed ?? null,
      });
    }
  } catch (e) {
    fatal = e.message || String(e);
  }

  const result = {
    at: new Date().toISOString(),
    ok: !fatal,
    error: fatal,
    source,
    calls: work24.getCallCount() - callsBefore + (publicweb.getRequestCount() - reqBefore),
    courses: ctx.seen.size,
    errors: status.errors.slice(0, 30),
    errorCount: status.errors.length,
    durationMs: Date.now() - startedAt.getTime(),
  };
  db.meta.lastRefresh = result;
  db.meta.log = [result, ...(db.meta.log || [])].slice(0, 30);
  store.save();
  status = { running: false, last: result };
  return status;
}

function getStatus() {
  return status;
}

/** 인증키 확인용: 첫 기업 검색어로 1건만 조회 */
async function testKey(authKey) {
  const cfg = loadConfig();
  const today = ymd();
  const kw = (cfg.companies[0] && cfg.companies[0].keywords[0]) || '';
  const r = await work24.listCourses({
    authKey,
    start: compact(addMonths(today, -cfg.monthsBack)),
    end: compact(addMonths(today, cfg.monthsForward)),
    orgName: kw,
    crseTracseSe: cfg.crseTracseSe || undefined,
    pageNum: 1,
    pageSize: 1,
  });
  return { total: r.total ?? r.rows.length, keyword: kw };
}

module.exports = { refresh, getStatus, testKey };
