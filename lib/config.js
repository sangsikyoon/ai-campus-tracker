'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./util');

// TRACKER_CONFIG: 공개 사이트 빌드(site/build.js)는 저장소에 올리는 site/config.json 을 씁니다
const FILE = process.env.TRACKER_CONFIG ? path.resolve(ROOT, process.env.TRACKER_CONFIG) : path.join(ROOT, 'config.json');
const MAX_COMPANIES = 12; // 식별색은 8개(--s1~--s8), 9번째부터는 회색(--s-other)

const DEFAULT_COMPANIES = [
  { id: 'goorm', name: '구름', brand: 'AI 캠퍼스 Prism', keywords: ['구름'], own: true },
  { id: 'sparta', name: '팀스파르타', brand: 'KANT', keywords: ['팀스파르타'], own: false },
  { id: 'elice', name: '엘리스', brand: '엘리스 AI 캠퍼스', keywords: ['엘리스'], own: false },
  { id: 'multicampus', name: '멀티캠퍼스', brand: '멀티캠퍼스 AI 캠퍼스', keywords: ['멀티캠퍼스'], own: false },
];

// 데이터 출처: auto = 인증키가 있으면 Open API, 없으면 공개 페이지 / web / api / demo
const SOURCES = ['auto', 'web', 'api', 'demo'];

const DEFAULTS = {
  source: 'auto',
  authKey: '',
  refreshHours: 6,
  monthsBack: 12,
  monthsForward: 6,
  crseTracseSe: 'C0104', // K-디지털 트레이닝. 빈 값이면 훈련유형 전체
  scheduleMinHours: 12, // 같은 회차의 훈련일정(310L03)을 다시 부르는 최소 간격
  companies: DEFAULT_COMPANIES,
};

function cleanList(v) {
  const arr = Array.isArray(v) ? v : String(v || '').split(',');
  return [...new Set(arr.map((s) => String(s).trim()).filter(Boolean))];
}

function clampInt(v, min, max, fallback) {
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeCompanies(list) {
  const used = new Set();
  const out = [];
  for (const raw of (Array.isArray(list) ? list : []).slice(0, MAX_COMPANIES)) {
    const name = String(raw.name || '').trim();
    if (!name) continue;
    let id = String(raw.id || '').trim() || 'c' + Math.random().toString(36).slice(2, 8);
    while (out.some((c) => c.id === id)) id += '_';
    out.push({
      id,
      name,
      brand: String(raw.brand || '').trim(),
      keywords: cleanList(raw.keywords).length ? cleanList(raw.keywords) : [name],
      own: !!raw.own,
      titleInclude: cleanList(raw.titleInclude),
      titleExclude: cleanList(raw.titleExclude),
      excludeOrgIds: cleanList(raw.excludeOrgIds),
      slot: Number.isInteger(raw.slot) && raw.slot >= 0 && raw.slot < MAX_COMPANIES ? raw.slot : null,
    });
  }
  // 색 슬롯은 기업에 고정: 이미 있는 슬롯은 유지하고, 없으면 비어 있는 가장 낮은 슬롯
  for (const c of out) {
    if (c.slot !== null && !used.has(c.slot)) used.add(c.slot);
    else c.slot = null;
  }
  for (const c of out) {
    if (c.slot === null) {
      let s = 0;
      while (used.has(s)) s++;
      c.slot = s;
      used.add(s);
    }
  }
  // 우리 회사는 하나만
  let ownSeen = false;
  for (const c of out) {
    if (c.own && !ownSeen) ownSeen = true;
    else c.own = false;
  }
  return out;
}

function normalize(raw) {
  const cfg = { ...DEFAULTS, ...raw };
  return {
    source: SOURCES.includes(cfg.source) ? cfg.source : 'auto',
    authKey: String(cfg.authKey || '').trim(),
    refreshHours: clampInt(cfg.refreshHours, 0, 168, DEFAULTS.refreshHours),
    monthsBack: clampInt(cfg.monthsBack, 0, 36, DEFAULTS.monthsBack),
    monthsForward: clampInt(cfg.monthsForward, 0, 18, DEFAULTS.monthsForward),
    crseTracseSe: String(cfg.crseTracseSe ?? '').trim(),
    scheduleMinHours: clampInt(cfg.scheduleMinHours, 0, 168, DEFAULTS.scheduleMinHours),
    companies: normalizeCompanies(cfg.companies && cfg.companies.length ? cfg.companies : DEFAULT_COMPANIES),
  };
}

function loadConfig() {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    raw = {};
  }
  const cfg = normalize(raw);
  if (process.env.WORK24_AUTH_KEY) cfg.authKey = process.env.WORK24_AUTH_KEY.trim();
  return cfg;
}

function saveConfig(patch) {
  let current = {};
  try {
    current = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    current = {};
  }
  const next = normalize({ ...normalize(current), ...patch });
  fs.writeFileSync(FILE, JSON.stringify(next, null, 2), 'utf8');
  return loadConfig();
}

/** 실제로 쓸 출처. API 를 골랐어도 인증키가 없으면 공개 페이지로 수집합니다. */
function effectiveSource(cfg) {
  if (cfg.source === 'demo') return 'demo';
  if (cfg.source === 'web') return 'web';
  return cfg.authKey ? 'api' : 'web';
}

function publicConfig(cfg) {
  const { authKey, ...rest } = cfg;
  return {
    ...rest,
    effectiveSource: effectiveSource(cfg),
    hasKey: !!authKey,
    keyHint: authKey ? '••••' + authKey.slice(-4) : '',
    keyFromEnv: !!process.env.WORK24_AUTH_KEY,
  };
}

module.exports = { loadConfig, saveConfig, publicConfig, effectiveSource, MAX_COMPANIES };
