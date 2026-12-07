'use strict';

/**
 * 데모 데이터 (가상 수치)
 * 인증키가 없을 때 화면 구성을 미리 보여주기 위한 것입니다. 실제 고용24 데이터가 아닙니다.
 * 같은 날에는 항상 같은 값이 나오도록 시드 고정 난수를 씁니다.
 */

const { ymd, addDays } = require('./util');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TITLES = [
  '생성형 AI 서비스 개발자',
  'AI 인프라 운영 엔지니어',
  'LLM 애플리케이션 개발',
  'AI 데이터 엔지니어링',
  'MLOps 엔지니어',
  'AI 보안 전문가',
  'Physical AI · 로보틱스',
  'AX 서비스 기획자',
  '클라우드 네이티브 AI 플랫폼',
  'AI 데이터 분석가',
  'Private LLM 인프라',
  'AI 에이전트 개발',
  '컴퓨터 비전 엔지니어',
  'AI 프로덕트 디자이너',
];

const BIAS = {
  goorm: [0.7, 1.25],
  sparta: [0.9, 1.55],
  elice: [0.6, 1.15],
  multicampus: [0.8, 1.35],
};

function daysBetween(a, b) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400e3);
}

function generate(config) {
  const today = ymd();
  const rand = mulberry32(20261206);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const between = (lo, hi) => lo + rand() * (hi - lo);

  const courses = {};
  const history = {};
  const internal = {};
  const orgs = {};
  const HISTORY_DAYS = 75;

  config.companies.forEach((company, ci) => {
    const [lo, hi] = BIAS[company.id] || [0.7, 1.3];
    const orgId = `DEMO-ORG-${ci}`;
    const orgName = `${company.name} (예시 기관)`;
    orgs[company.id] = { [orgId]: { name: orgName, keys: [], lastSeen: today } };
    const nCourses = 4 + Math.floor(rand() * 4);
    const titles = [...TITLES].sort(() => rand() - 0.5).slice(0, nCourses);

    titles.forEach((title, ti) => {
      const nDegr = rand() < 0.45 ? 2 : 1;
      const firstStart = Math.round(between(-330, 70));
      for (let dg = 1; dg <= nDegr; dg++) {
        const startOffset = firstStart + (dg - 1) * Math.round(between(110, 150));
        if (startOffset > 85) continue;
        const start = addDays(today, startOffset);
        const end = addDays(start, Math.round(between(130, 175)));
        const open = addDays(start, -60);
        const capacity = pick([20, 25, 30, 30, 30, 40]);
        const finalReg = Math.max(4, Math.round(capacity * between(lo, hi)));
        const enrollRate = between(0.78, 0.95);
        const finishRate = between(0.78, 0.93);
        const trprId = `DEMO${String(ci).padStart(2, '0')}${String(ti).padStart(2, '0')}`;
        const key = `${trprId}_${dg}`;

        const valuesAt = (d) => {
          const x = Math.min(1, Math.max(0, daysBetween(open, d) / 60));
          const reg = Math.round(finalReg * Math.pow(x, 1.35));
          const started = d >= start;
          const ended = d > end;
          const par = started ? Math.min(capacity, Math.round(finalReg * enrollRate)) : 0;
          const fin = ended ? Math.round(par * finishRate) : 0;
          return { reg, cap: capacity, par, trp: reg, fin };
        };

        const now = valuesAt(today);
        const done90 = addDays(end, 90) < today;
        const empl = done90 ? String(Math.round(between(42, 78))) : today >= start ? 'B' : 'A';

        courses[key] = {
          key,
          trprId,
          trprDegr: String(dg),
          orgId,
          orgName,
          title: `[예시] ${title} 과정`,
          companyId: company.id,
          start,
          end,
          capacity,
          applicants: now.reg,
          fee: 0,
          realFee: null,
          trainTarget: 'K-디지털 트레이닝',
          trainTargetCd: 'C0104',
          satisfaction: today > end ? Math.round(between(84, 97) * 10) / 10 : null,
          emplRate3: empl,
          emplRate6: empl,
          link: '',
          detail: { targetName: 'K-디지털 트레이닝 AI 캠퍼스 (예시)' },
          schedule: { capacity, enrolled: now.par, applied: now.trp, completed: now.fin, emplRate3: empl, fetchedAt: new Date().toISOString() },
          firstSeen: open,
          lastSeen: today,
          demo: true,
        };
        orgs[company.id][orgId].keys.push(key);

        const hist = [];
        for (let i = HISTORY_DAYS; i >= 0; i--) {
          const d = addDays(today, -i);
          if (d < open) continue;
          hist.push({ d, ...valuesAt(d) });
        }
        history[key] = hist;

        if (company.own && today <= end) {
          internal[key] = [
            {
              d: today,
              applicants: Math.round(now.reg * between(1.5, 2.2)) + 3,
              passed: Math.round(now.reg * between(0.9, 1.1)),
              confirmed: today >= start ? now.par : Math.min(capacity, Math.round(now.reg * between(0.6, 0.85))),
              memo: '',
              at: new Date().toISOString(),
            },
          ];
        }
      }
    });
  });

  return {
    courses,
    history,
    internal,
    orgs,
    meta: { lastRefresh: { at: new Date().toISOString(), ok: true, demo: true, calls: 0, courses: Object.keys(courses).length, errors: [] }, log: [] },
  };
}

module.exports = { generate };
