'use strict';

/**
 * 공유 페이지용 데이터 로더. 페이지 데이터베이스(db)의 문서를 로컬 앱의 /api/state 모양으로 바꿉니다.
 *   latest/<pushId>          최신 회차 값 · 기업 · 전국 기관 목록 (수집할 때마다 새 문서)
 *   cohorts/<key>--<pushId>  회차 기본 정보 (바뀔 때만 새 문서)
 *   days/<date>--<pushId>    지난 날짜의 하루 마지막 값 (추이 차트)
 * 같은 회차·날짜 문서가 여럿이면 pushId(p 필드)가 가장 큰 것을 씁니다.
 */
window.SHARE_MODE = true;

(function () {
  const pad = (n) => String(n).padStart(2, '0');
  const localYmd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const str = (v) => (v == null ? '' : String(v));
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  function withTimeout(promise, ms, msg) {
    let t;
    return Promise.race([promise, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(msg)), ms)))]).finally(() => clearTimeout(t));
  }

  function newest(docs, keyField) {
    const m = new Map();
    for (const doc of docs) {
      const x = doc.data();
      if (!x || x[keyField] == null) continue;
      const k = String(x[keyField]);
      const prev = m.get(k);
      if (!prev || String(x.p || '') > String(prev.p || '')) m.set(k, x);
    }
    return m;
  }

  window.loadShareState = async function () {
    for (let i = 0; i < 50 && !(window.claude && typeof window.claude.use === 'function'); i++) await new Promise((r) => setTimeout(r, 100));
    if (!window.claude || typeof window.claude.use !== 'function') throw new Error('claude.ai 에서 열어야 데이터를 볼 수 있습니다.');
    const db = await withTimeout(window.claude.use('db'), 12000, '데이터 저장소에 연결하지 못했습니다.');
    if (!db) throw new Error('데이터 저장소를 쓸 수 없습니다. claude.ai 에 로그인했는지 확인하세요.');

    const [latestSnap, cohortSnap, daySnap] = await withTimeout(
      Promise.all([
        db.collection('latest').orderBy('p', 'desc').limit(1).get(),
        db.collection('cohorts').limit(1000).get(),
        db.collection('days').limit(1000).get(),
      ]),
      15000,
      '데이터를 불러오는 데 너무 오래 걸립니다. 잠시 뒤 다시 열어 주세요.',
    );

    const today = localYmd();
    const L = latestSnap.docs[0] && latestSnap.docs[0].data();
    const companies = ((L && L.co) || []).map((c) => ({
      id: str(c.id),
      name: str(c.name),
      brand: str(c.brand),
      own: !!c.own,
      slot: Number.isInteger(c.slot) ? c.slot : 0,
      keywords: [],
      titleInclude: [],
      titleExclude: [],
      excludeOrgIds: [],
    }));
    const source = (L && L.src) || 'web';
    const run = L && L.run;

    const statics = newest(cohortSnap.docs, 'k');
    const days = [...newest(daySnap.docs, 'd').values()].sort((a, b) => (a.d < b.d ? -1 : 1));
    const values = (L && L.v) || {};

    const courses = [];
    for (const [key, s] of statics) {
      const v = values[key];
      if (!v) continue; // 최신 수집에 없는 회차(검색어에서 빠진 기관 등)는 숨김
      const history = [];
      for (const day of days) {
        const r = day.v && day.v[key];
        if (r) history.push({ d: str(day.d), cap: num(r[0]), reg: num(r[1]), par: num(r[2]), fin: num(r[3]) });
      }
      const at = (L && L.d) || today;
      const lastH = history[history.length - 1];
      const cur = { d: at, cap: num(v[0]), reg: num(v[1]), par: num(v[2]), fin: num(v[6]) };
      if (lastH && lastH.d === at) history[history.length - 1] = cur;
      else history.push(cur);
      courses.push({
        key: str(key),
        trprId: str(s.id),
        trprDegr: str(s.n),
        orgId: str(s.oi),
        orgName: str(s.o),
        title: str(s.t),
        companyId: str(s.co),
        start: s.s ? str(s.s) : null,
        end: s.e ? str(s.e) : null,
        trainTargetCd: str(s.tc),
        detail: { targetName: str(s.cat) },
        address: str(s.ad),
        firstSeen: str(s.f),
        lastSeen: run ? localYmd(new Date(run.at)) : '',
        capacity: num(v[0]),
        applicants: num(v[1]),
        webStatus: v[3] ? str(v[3]) : null,
        emplRateCourse: source === 'web' && v[4] ? str(v[4]) : '',
        emplRate3: source !== 'web' && v[4] ? str(v[4]) : '',
        hidden: v[5] ? str(v[5]) : null,
        satisfaction: num(v[7]),
        source,
        schedule: { capacity: num(v[0]), enrolled: num(v[2]), applied: num(v[1]), completed: num(v[6]), fetchedAt: run ? run.at : null, source },
        history,
        internal: [],
      });
    }

    const mk = L && L.mk;
    const market = mk
      ? {
          at: mk.at,
          total: mk.total,
          window: mk.window,
          courses: mk.courses,
          orgs: (mk.orgs || []).map((o) => ({ name: str(o[0]), courses: num(o[1]), cohorts: num(o[2]), companyId: o[3] ? str(o[3]) : null })),
        }
      : null;

    return {
      demo: false,
      source,
      today,
      config: { companies, crseTracseSe: 'C0104', effectiveSource: source },
      meta: { lastRefresh: run || null, log: run ? [run] : [] },
      status: { running: false },
      courses,
      orgs: {},
      market,
    };
  };
})();
