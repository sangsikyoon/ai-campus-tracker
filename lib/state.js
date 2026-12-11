'use strict';

/**
 * 대시보드가 받는 상태 한 덩어리. 로컬 서버(/api/state)와 공유 페이지 내보내기(share/push.js)가 같이 씁니다.
 */

const { ymd } = require('./util');
const { loadConfig, publicConfig, effectiveSource } = require('./config');
const store = require('./store');
const demo = require('./demo');

function norm(s) {
  return String(s || '').replace(/\s+/g, '').toLowerCase();
}

function hiddenReason(c, company, excluded) {
  if (excluded[c.key]) return 'manual';
  if (!company) return null; // 추적 기관이 아닌 회차(순위·인기 과정용)는 기관별 설정을 적용하지 않음
  if (company.excludeOrgIds.includes(c.orgId)) return 'org';
  const t = norm(c.title);
  if (company.titleInclude.length && !company.titleInclude.some((k) => t.includes(norm(k)))) return 'title';
  if (company.titleExclude.some((k) => t.includes(norm(k)))) return 'title';
  return null;
}

function companyForOrg(companies, orgName) {
  const o = norm(orgName);
  return companies.find((co) => co.keywords.some((k) => o.includes(norm(k)))) || null;
}

let demoCache = { day: null, sig: null, data: null };

function demoData(cfg) {
  const sig = JSON.stringify(cfg.companies.map((c) => [c.id, c.name, c.own]));
  const day = ymd();
  if (demoCache.day !== day || demoCache.sig !== sig) demoCache = { day, sig, data: demo.generate(cfg) };
  return demoCache.data;
}

function buildState(status = { running: false }) {
  const cfg = loadConfig();
  const source = effectiveSource(cfg);
  const isDemo = source === 'demo';
  const db = store.load();
  const data = isDemo ? demoData(cfg) : db;
  const byId = Object.fromEntries(cfg.companies.map((c) => [c.id, c]));

  const programs = new Set(cfg.programs);
  const courses = [];
  for (const c of Object.values(data.courses)) {
    // 출처가 섞이지 않게: 공개 페이지 모드는 공개 페이지로 받은 과정만, API 모드는 API 로 받은 과정만
    if (source === 'web' && c.source !== 'web') continue;
    if (source === 'api' && c.source === 'web') continue;
    let company;
    let program = c.program;
    if (source === 'web') {
      // 공개 페이지 모드는 기관명으로 그때그때 추적 기관을 다시 맞춤 (검색어를 바꾸면 바로 반영)
      program = program || 'aicampus'; // 사업 구분을 넣기 전에 받은 회차는 모두 AI캠퍼스
      if (!programs.has(program)) continue;
      company = companyForOrg(cfg.companies, c.orgName);
      if (!company && cfg.marketScope !== 'all') continue;
    } else {
      company = byId[c.companyId];
      if (!company) continue;
      // 검색어를 바꿔서 더 이상 해당 기업에 속하지 않는 기관의 과정은 뺌
      if (!isDemo && !company.keywords.some((k) => norm(c.orgName).includes(norm(k)))) continue;
    }
    courses.push({
      ...c,
      companyId: company ? company.id : null,
      program: program || null,
      hidden: hiddenReason(c, company, db.excluded || {}),
      history: data.history[c.key] || [],
      internal: db.internal[c.key] || (data.internal && data.internal[c.key]) || [],
    });
  }

  const orgs = {};
  for (const company of cfg.companies) {
    const found = (data.orgs && data.orgs[company.id]) || {};
    orgs[company.id] = Object.entries(found).map(([id, o]) => ({
      id,
      name: o.name,
      courses: (o.keys || []).length,
      lastSeen: o.lastSeen,
      excluded: company.excludeOrgIds.includes(id),
    }));
  }

  // 공개 페이지 모드: 전국 AI캠퍼스 기관 목록 (어느 기업으로 추적 중인지 표시)
  let market = null;
  if (source === 'web' && db.market) {
    market = {
      ...db.market,
      orgs: db.market.orgs.map((o) => {
        const co = companyForOrg(cfg.companies, o.name);
        return { ...o, companyId: co ? co.id : null };
      }),
    };
  }

  return {
    demo: isDemo,
    source,
    today: ymd(),
    config: publicConfig(cfg),
    meta: data.meta,
    status,
    courses,
    orgs,
    market,
  };
}

module.exports = { buildState };
