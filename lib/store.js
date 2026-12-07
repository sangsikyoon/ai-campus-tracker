'use strict';

/**
 * 로컬 JSON 저장소 (data/store.json)
 *  courses  : { [trprId_trprDegr]: 과정 회차 최신값 }
 *  history  : { [key]: [{ d, reg, cap, par, trp, fin }] }  하루 한 건, 같은 날은 덮어씀
 *  internal : { [key]: [{ d, applicants, passed, confirmed, memo, at }] }  우리 회사 내부 입력값
 *  excluded : { [key]: true }  사용자가 추적에서 뺀 회차
 *  orgs     : { [companyId]: { [orgId]: { name, courses, lastSeen } } }  검색어로 찾은 훈련기관
 *  market   : { at, total, window, orgs: [{ orgId, name, courses, cohorts }] }  공개 페이지 모드의 전국 AI캠퍼스 기관 목록
 */

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, ymd } = require('./util');

// TRACKER_DATA_DIR: 공개 사이트 빌드(site/build.js)는 로컬 앱과 다른 폴더(site/data)를 씁니다
const DIR = process.env.TRACKER_DATA_DIR ? path.resolve(ROOT, process.env.TRACKER_DATA_DIR) : path.join(ROOT, 'data');
const FILE = path.join(DIR, 'store.json');

let db = null;

function empty() {
  return { version: 1, courses: {}, history: {}, internal: {}, excluded: {}, orgs: {}, market: null, meta: { lastRefresh: null, log: [] } };
}

function load() {
  if (db) return db;
  try {
    db = { ...empty(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) };
  } catch {
    db = empty();
  }
  return db;
}

function save() {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db), 'utf8');
  fs.renameSync(tmp, FILE);
}

function pushDaily(list, rec) {
  const last = list[list.length - 1];
  if (last && last.d === rec.d) list[list.length - 1] = { ...last, ...rec };
  else list.push(rec);
  list.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
}

function setInternal(key, values) {
  const s = load();
  const list = (s.internal[key] = s.internal[key] || []);
  const last = list[list.length - 1] || {};
  const num = (v, prev) => {
    if (v === undefined) return prev ?? null;
    if (v === null || v === '') return null;
    const n = Number.parseInt(v, 10);
    return Number.isNaN(n) || n < 0 ? null : n;
  };
  const rec = {
    d: values.d || ymd(),
    applicants: num(values.applicants, last.applicants),
    passed: num(values.passed, last.passed),
    confirmed: num(values.confirmed, last.confirmed),
    memo: values.memo !== undefined ? String(values.memo).slice(0, 500) : last.memo ?? '',
    at: new Date().toISOString(),
  };
  pushDaily(list, rec);
  save();
  return list;
}

function setExcluded(key, excluded) {
  const s = load();
  if (excluded) s.excluded[key] = true;
  else delete s.excluded[key];
  save();
}

module.exports = { load, save, pushDaily, setInternal, setExcluded };
