'use strict';

/* ═════════ 공통 ═════════ */
// 공유 페이지(claude.ai)에서는 읽기 전용: 데이터는 share.js 가 주고, 수집·설정·내부 집계 입력은 없음
const READONLY = !!window.SHARE_MODE;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (n) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString('ko-KR'));
const pct = (r) => (r == null || !Number.isFinite(r) ? '–' : `${Math.round(r * 100)}%`);
const signed = (n) => (n == null ? '–' : n > 0 ? `+${fmt(n)}` : n === 0 ? '0' : fmt(n));

function addDays(d, n) {
  const [y, m, dd] = d.split('-').map(Number);
  const t = new Date(y, m - 1, dd + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

const PERIODS = [
  ['all', '전체 기간'],
  ['year', '올해 개강'],
  ['recent', '최근 90일 이후 개강'],
  ['upcoming', '개강 전'],
];
const PHASES = [
  ['all', '전체'],
  ['recruiting', '개강 전'],
  ['training', '훈련중'],
  ['done', '종료'],
];
const METRICS = [
  ['reg', '신청 인원'],
  ['fill', '개강 전 충원율'],
  ['par', '수강 확정 인원'],
];
// 개강까지 남은 기간 필터 (개강 전 회차에만 적용)
const WITHIN = [
  [0, '전체'],
  [30, '1개월 이내'],
  [90, '3개월 이내'],
  [180, '6개월 이내'],
];
// 순위 · 인기 탭
const RANK_SCOPES = [
  ['upcoming', '개강 전'],
  ['past', '개강한 회차'],
  ['all', '전체'],
];
const RANK_AT = [
  [0, '현재'],
  [30, 'D-30'],
  [90, 'D-90'],
  [180, 'D-180'],
];
const RANK_METRICS = [
  ['fill', '충원율'],
  ['reg', '신청 인원'],
  ['conf', '확정률'],
  ['delta7', '최근 7일 증가'],
];
const TABS = ['overview', 'rank', 'courses', 'own', 'settings'];
const TRAIN_TYPES = [
  ['C0104', 'K-디지털 트레이닝 (C0104)'],
  ['', '훈련유형 전체'],
  ['C0105', 'K-디지털 기초역량훈련 (C0105)'],
  ['C0061', '국민내일배움카드 일반 (C0061)'],
  ['C0054', '국가기간전략산업직종 (C0054)'],
  ['C0102', '산업구조변화대응 (C0102)'],
];
const EMPL = { A: '개설예정', B: '진행중', C: '미실시', D: '수료자 없음' };
const emplText = (v) => (!v ? '–' : EMPL[v] || (/^\d+(\.\d+)?$/.test(v) ? `${v}%` : v));

const SOURCE_NAME = { web: '고용24 공개 페이지', api: '고용24 Open API', demo: '데모 데이터' };
const SOURCE_OPTS = [
  ['auto', '자동 (추천)', '인증키가 있으면 Open API, 없으면 공개 페이지로 수집합니다.'],
  ['web', '공개 페이지', '인증키 없이 고용24 공개 검색·상세 페이지에서 AI캠퍼스 과정의 수강확정·수강신청·모집인원을 읽습니다.'],
  ['api', 'Open API', '고용24 인증키로 K-디지털 트레이닝 전체 과정과 수료인원·취업률·만족도까지 받습니다. 키가 없으면 공개 페이지로 대신 수집합니다.'],
  ['demo', '데모', '가상 데이터로 화면만 봅니다. 고용24에 요청하지 않습니다.'],
];
const isWeb = () => !!(S.data && S.data.source === 'web');
const isClosed = (s) => /마감|종료/.test(s || '');
/** 개강 전 API 수강인원은 보통 0이라 숨기지만, 공개 페이지의 수강확정인원은 개강 전에도 의미가 있음 */
const showEnrolled = (c) => c.enrolled != null && (isWeb() || c.phase !== 'recruiting' || c.enrolled > 0);

const S = {
  data: null,
  tab: 'overview',
  filters: { off: new Set(), period: 'all', q: '', category: '', program: 'all', within: 0 },
  rank: { scope: 'upcoming', at: 0, metric: 'fill', group: 'cohort', limit: 30, orgLimit: 20 },
  sort: { key: 'start', dir: -1 },
  phase: 'all',
  metric: 'reg',
  ownScope: 'recruiting',
  showHidden: false,
  polling: false,
  draft: null,
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `요청 실패 (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3800);
}

/* ═════════ 데이터 준비 ═════════ */
async function load() {
  $('#view').classList.add('loading');
  try {
    S.data = READONLY ? await window.loadShareState() : await api('/api/state');
  } catch (e) {
    $('#view').classList.remove('loading');
    $('#view').innerHTML = `<div class="card empty">${READONLY ? '데이터를 불러오지 못했습니다.' : '서버에 연결하지 못했습니다.'} <br><span class="small">${esc(e.message)}</span></div>`;
    return;
  }
  prepare();
  renderAll();
  $('#view').classList.remove('loading');
  if (!READONLY && S.data.status && S.data.status.running) poll();
}

/* 기업 식별색: 검증된 8색을 슬롯 순서로. 9번째 기관부터는 새 색을 만들지 않고 회색(기타)으로 묶습니다 */
const MAX_CO = 12;
const HUES = 8;
const isOther = (co) => !co || co.slot == null || co.slot >= HUES;
const slotColor = (slot) => (slot != null && slot < HUES ? `var(--s${slot + 1})` : 'var(--s-other)');

function prepare() {
  const d = S.data;
  S.today = d.today;
  S.companies = d.config.companies.map((c) => ({ ...c, color: slotColor(c.slot) }));
  S.byId = Object.fromEntries(S.companies.map((c) => [c.id, c]));
  S.own = S.companies.find((c) => c.own) || null;
  for (const id of [...S.filters.off]) if (!S.byId[id]) S.filters.off.delete(id);
  // 사업: 설정에 켜 둔 것 + 데이터에 실제로 있는 것
  const list = (d.config.programList && d.config.programList.length ? d.config.programList : [{ id: 'aicampus', name: 'AI캠퍼스' }]).slice();
  for (const c of d.courses) if (c.program && !list.some((p) => p.id === c.program)) list.push({ id: c.program, name: c.program });
  S.programs = list.filter((p) => d.courses.some((c) => (c.program || 'aicampus') === p.id) || list.length === 1);
  if (!S.programs.length) S.programs = list.slice(0, 1);
  S.programName = Object.fromEntries(list.map((p) => [p.id, p.name]));
  if (S.filters.program !== 'all' && !S.programs.some((p) => p.id === S.filters.program)) S.filters.program = 'all';
  d.courses.forEach(derive);
  // 추이 기록이 시작된 날 (D-30 같은 과거 시점 값이 있는지 안내할 때 씀)
  S.historyStart = d.courses.reduce((m, c) => (c.history && c.history[0] && (!m || c.history[0].d < m) ? c.history[0].d : m), null);
}

function deltaSince(c, days) {
  const h = c.history || [];
  if (h.length < 2) return null;
  const target = addDays(S.today, -days);
  let base = h[0];
  for (const r of h) {
    if (r.d <= target) base = r;
    else break;
  }
  const last = h[h.length - 1];
  if (base === last || last.reg == null || base.reg == null) return null;
  return last.reg - base.reg;
}

function riskOf(c) {
  if (c.fill == null) return null;
  if (c.fill >= 1) return { level: 'good', label: '정원 충족', icon: '✓' };
  if (c.dday <= 14 && c.fill < 0.6) return { level: 'critical', label: '충원 위험', icon: '!' };
  if (c.dday <= 30 && c.fill < 0.8) return { level: 'warning', label: '충원 주의', icon: '!' };
  return null;
}

function derive(c) {
  c.dday = c.start ? dayDiff(S.today, c.start) : null;
  c.phase = c.dday == null ? 'unknown' : c.dday > 0 ? 'recruiting' : c.end && c.end < S.today ? 'done' : 'training';
  c.fill = c.capacity ? (c.applicants ?? 0) / c.capacity : null;
  const s = c.schedule || {};
  c.enrolled = s.enrolled ?? null;
  c.completed = s.completed ?? null;
  // 공개 페이지 모드는 회차별 3개월 취업률이 없고 과정 단위 취업률(훈련과정별 취업률)만 있음
  c.empl = s.emplRate3 || c.emplRate3 || (c.emplRateCourse ? String(c.emplRateCourse).replace(/%$/, '') : '');
  c.emplNum = /^\d+(\.\d+)?$/.test(c.empl) ? Number(c.empl) : null;
  c.delta7 = deltaSince(c, 7);
  c.category = (c.detail && c.detail.targetName) || c.trainTarget || '';
  c.risk = c.phase === 'recruiting' ? riskOf(c) : null;
  const int = c.internal || [];
  c.int = int[int.length - 1] || null;
}

function inPeriod(c) {
  const p = S.filters.period;
  if (p === 'all' || !c.start) return true;
  if (p === 'year') return c.start.slice(0, 4) === S.today.slice(0, 4);
  if (p === 'recent') return c.start >= addDays(S.today, -90);
  if (p === 'upcoming') return c.phase === 'recruiting' && inWithin(c);
  return true;
}

/** 개강까지 남은 기간 필터: 0 이면 제한 없음 */
const inWithin = (c) => !S.filters.within || (c.dday != null && c.dday <= S.filters.within);

/**
 * 화면에 보일 회차.
 *  기본: 추적 기관 회차만 (기관 칩으로 끈 기관 제외)
 *  market: 사업 안의 모든 기관 (순위 · 인기 탭)
 */
function visible({ companyId = null, market = false } = {}) {
  const f = S.filters;
  const q = f.q.trim().toLowerCase();
  return S.data.courses.filter((c) => {
    if (c.hidden && !S.showHidden) return false;
    if (companyId) {
      if (c.companyId !== companyId) return false;
    } else if (!market && (!c.companyId || f.off.has(c.companyId))) return false;
    if (f.program !== 'all' && (c.program || 'aicampus') !== f.program) return false;
    if (!market && f.category && c.category !== f.category) return false;
    if (q && !`${c.title} ${c.orgName}`.toLowerCase().includes(q)) return false;
    return inPeriod(c);
  });
}

function aggregate(courses) {
  const m = new Map(
    S.companies.map((co) => [
      co.id,
      { company: co, n: 0, recN: 0, recCap: 0, recReg: 0, delta7: 0, hasDelta: false, enrolled: 0, enrolledN: 0, completed: 0, emplSum: 0, emplN: 0, risk: 0, emplSeen: new Set() },
    ]),
  );
  const web = isWeb();
  for (const c of courses) {
    const a = m.get(c.companyId);
    if (!a) continue;
    a.n++;
    if (c.phase === 'recruiting') {
      a.recN++;
      a.recCap += c.capacity || 0;
      a.recReg += c.applicants || 0;
      if (c.risk && c.risk.level === 'critical') a.risk++;
    }
    if (c.delta7 != null) {
      a.delta7 += c.delta7;
      a.hasDelta = true;
    }
    if (showEnrolled(c)) {
      a.enrolled += c.enrolled;
      a.enrolledN++;
    }
    if (c.completed != null) a.completed += c.completed;
    // 공개 페이지의 취업률은 과정 단위라 과정마다 한 번만 셈
    if (c.emplNum != null && !(web && a.emplSeen.has(c.trprId))) {
      a.emplSeen.add(c.trprId);
      a.emplSum += c.emplNum;
      a.emplN++;
    }
  }
  for (const a of m.values()) {
    a.recFill = a.recCap ? a.recReg / a.recCap : null;
    a.empl = a.emplN ? a.emplSum / a.emplN : null;
  }
  return [...m.values()];
}

function valueAt(c, d) {
  const h = c.history;
  if (!h || !h.length || h[0].d > d) return null;
  let lo = 0;
  let hi = h.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (h[mid].d <= d) lo = mid;
    else hi = mid - 1;
  }
  return h[lo];
}

function trendSeries(courses, metric) {
  const dates = [...new Set(courses.flatMap((c) => (c.history || []).map((h) => h.d)))].sort();
  const on = S.companies.filter((co) => !S.filters.off.has(co.id));
  const others = on.filter(isOther);
  const groups = on.filter((co) => !isOther(co)).map((co) => ({ id: co.id, name: co.name, color: co.color, ids: [co.id] }));
  if (others.length) groups.push({ id: 'other', name: others.length === 1 ? others[0].name : `기타 ${others.length}곳 합산`, color: 'var(--s-other)', ids: others.map((co) => co.id) });
  return groups
    .map((co) => {
      const cs = courses.filter((c) => co.ids.includes(c.companyId));
      const points = dates.map((d) => {
        let num = 0;
        let den = 0;
        let any = false;
        for (const c of cs) {
          const r = valueAt(c, d);
          if (!r) continue;
          if (metric === 'reg' && r.reg != null) {
            num += r.reg;
            any = true;
          } else if (metric === 'par' && r.par != null) {
            num += r.par;
            any = true;
          } else if (metric === 'fill' && c.start > d && r.cap) {
            num += r.reg || 0;
            den += r.cap;
            any = true;
          }
        }
        if (!any) return { x: d, y: null };
        return { x: d, y: metric === 'fill' ? Math.round((num / den) * 1000) / 10 : num };
      });
      return { id: co.id, name: co.name, color: co.color, points };
    })
    .filter((s) => s.points.some((p) => p.y != null));
}

/* ═════════ 공통 렌더 조각 ═════════ */
const dot = (co) => `<span class="dot" style="background:${co ? co.color : 'var(--ink-3)'}"></span>`;

function phaseCell(c) {
  if (c.phase === 'recruiting') {
    const chip = c.risk ? ` <span class="status ${c.risk.level}"><i aria-hidden="true">${c.risk.icon}</i>${c.risk.label}</span>` : '';
    const closed = isClosed(c.webStatus) ? ' <span class="status neutral">모집마감</span>' : '';
    return `<span class="phase"><b>D-${c.dday}</b> 개강 전</span>${closed}${chip}`;
  }
  if (c.phase === 'training') return '<span class="phase">훈련중</span>';
  if (c.phase === 'done') return '<span class="phase">종료</span>';
  return '<span class="phase">–</span>';
}

function meter(c, co) {
  if (c.fill == null) return '–';
  return `<span class="meter" style="--c:${co.color}" aria-hidden="true"><i style="width:${Math.min(100, c.fill * 100)}%"></i></span> ${pct(c.fill)}`;
}

function bullet(reg, cap, scale, color) {
  if (!scale) return '';
  const capW = (cap / scale) * 100;
  const regW = (reg / scale) * 100;
  return `<div class="bullet" style="--c:${color}" role="img" aria-label="신청 ${reg}명, 정원 ${cap}명">
    <span class="track" style="width:${capW}%"></span>
    <span class="fill" style="width:${regW}%"></span>
    ${reg > cap ? `<span class="cap" style="left:calc(${capW}% - 1px)"></span>` : ''}
  </div>`;
}

function work24Link(c) {
  if (c.demo) return '';
  if (/^https?:\/\//.test(c.link)) return c.link;
  const se = c.trainTargetCd || S.data.config.crseTracseSe || '';
  return `https://www.work24.go.kr/hr/a/a/3100/selectTracseDetl.do?tracseId=${encodeURIComponent(c.trprId)}&tracseTme=${encodeURIComponent(c.trprDegr)}&crseTracseSe=${encodeURIComponent(se)}&trainstCstmrId=${encodeURIComponent(c.orgId)}`;
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* ═════════ 상단 · 배너 · 탭 · 필터 ═════════ */
function renderAll() {
  renderHeader();
  renderBanner();
  renderTabs();
  renderFilters();
  renderView();
}

function renderHeader() {
  const d = S.data;
  const chip = $('#modeChip');
  chip.textContent = SOURCE_NAME[d.source] || (d.demo ? '데모 데이터' : '고용24');
  chip.className = `mode-chip ${d.demo ? 'demo' : 'live'}`;
  const onlyAi = S.programs.length === 1 && S.programs[0].id === 'aicampus';
  $('#brandSub').textContent =
    d.source !== 'web' ? '고용24 훈련과정 데이터 · K-디지털 트레이닝' : onlyAi ? '고용24 훈련과정 데이터 · K-디지털트레이닝(AI캠퍼스) 과정' : `고용24 훈련과정 데이터 · ${S.programs.map((p) => p.name).join(' · ')}`;
  const last = d.meta && d.meta.lastRefresh;
  $('#lastUpdated').textContent = !d.demo && last ? `${fmtTime(last.at)} 수집${READONLY ? ' · 6시간마다 자동 갱신' : ''}` : '';
  if (READONLY) $('#refreshBtn').hidden = true;
}

function renderBanner() {
  const d = S.data;
  const el = $('#banner');
  const last = d.meta && d.meta.lastRefresh;
  const running = d.status && d.status.running;
  if (READONLY) {
    const stale = last && Date.now() - Date.parse(last.at) > 30 * 3600e3;
    if (!d.courses.length) el.innerHTML = '<div class="banner"><span class="icon" aria-hidden="true">i</span><span class="grow">아직 올라온 데이터가 없습니다. 첫 자동 수집이 끝나면 여기에 나옵니다.</span></div>';
    else if (last && !last.ok) el.innerHTML = `<div class="banner error"><span class="icon" aria-hidden="true">!</span><span class="grow"><b>마지막 수집 실패</b> (${esc(fmtTime(last.at))}) · ${esc(last.error || '')} · 화면은 그 전에 받은 값입니다.</span></div>`;
    else if (stale) el.innerHTML = `<div class="banner"><span class="icon" aria-hidden="true">!</span><span class="grow"><b>${esc(fmtTime(last.at))} 이후 갱신되지 않았습니다.</b> ${esc(window.SHARE_STALE_HINT || '수집하는 PC가 꺼져 있거나 Claude 앱이 닫혀 있을 수 있습니다.')}</span></div>`;
    else el.innerHTML = '';
    return;
  }
  if (d.demo) {
    el.innerHTML = `<div class="banner"><span class="icon" aria-hidden="true">!</span>
      <span class="grow"><b>데모 데이터입니다.</b> 모든 과정과 수치는 화면 구성을 보여주기 위한 가상 값입니다. 설정에서 데이터 출처를 <b>자동</b>이나 <b>공개 페이지</b>로 바꾸면 고용24 실제 데이터로 바뀝니다.</span>
      <button class="btn btn-sm" type="button" data-goto="settings">데이터 출처 바꾸기</button></div>`;
  } else if (!last && running) {
    el.innerHTML = `<div class="banner"><span class="icon" aria-hidden="true">i</span><span class="grow">${esc(SOURCE_NAME[d.source])}에서 처음 수집하는 중입니다.${d.source === 'web' ? ' 요청 사이에 간격을 두고 차례로 받아서 1~2분쯤 걸립니다.' : ''}</span></div>`;
  } else if (last && !last.ok) {
    const keyHint = d.source === 'api' && /존재하지 않|인증|authKey|등록되지/i.test(last.error || '')
      ? '<br><span class="small">인증키가 정확한지, 고용24에서 "국민내일배움카드 훈련과정" API 활용신청이 승인됐는지 확인하세요.</span>'
      : '';
    el.innerHTML = `<div class="banner error"><span class="icon" aria-hidden="true">!</span>
      <span class="grow"><b>마지막 수집 실패</b> (${esc(fmtTime(last.at))}) · ${esc(last.error || '')}${keyHint}</span>
      <button class="btn btn-sm" type="button" data-goto="settings">수집 기록 보기</button></div>`;
  } else if (!last && !running) {
    el.innerHTML = `<div class="banner"><span class="icon" aria-hidden="true">i</span><span class="grow">아직 수집한 데이터가 없습니다. 오른쪽 위 <b>새로고침</b>으로 첫 수집을 시작하세요.</span></div>`;
  } else el.innerHTML = '';
}

function renderTabs() {
  $('#ownTab').textContent = S.own ? `${S.own.name} (우리)` : '우리 회사';
  $$('.tabs [role="tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
}

function renderFilters() {
  const el = $('#filters');
  if (S.tab === 'settings') {
    el.innerHTML = '';
    return;
  }
  const f = S.filters;
  const rank = S.tab === 'rank';
  const chips =
    S.tab === 'own' || rank
      ? ''
      : S.companies
          .map(
            (c) =>
              `<button type="button" class="chip-toggle" data-company="${esc(c.id)}" aria-pressed="${!f.off.has(c.id)}">${dot(c)}${esc(c.name)}${c.own ? '<span class="own-tag">우리</span>' : ''}</button>`,
          )
          .join('');
  const cats = [...new Set(S.data.courses.filter((c) => !c.hidden).map((c) => c.category).filter(Boolean))].sort();
  if (f.category && !cats.includes(f.category)) f.category = '';
  const catSel =
    cats.length > 1
      ? `<select id="fCategory" aria-label="과정 구분"><option value="">과정 구분 전체</option>${cats
          .map((c) => `<option value="${esc(c)}" ${f.category === c ? 'selected' : ''}>${esc(c)}</option>`)
          .join('')}</select>`
      : '';
  // 사업이 둘 이상일 때만 사업 선택이 나옵니다
  const progSeg =
    S.programs.length > 1
      ? `<div class="seg" role="group" aria-label="사업">${[['all', '사업 전체'], ...S.programs.map((p) => [p.id, p.name])]
          .map(([v, l]) => `<button type="button" data-program="${esc(v)}" aria-pressed="${f.program === v}">${esc(l)}</button>`)
          .join('')}</div>`
      : '';
  // 순위 탭은 자체 조건(대상 · 기준 시점)을 쓰므로 기간 필터를 숨깁니다
  const periodSeg = rank
    ? ''
    : `<div class="seg" role="group" aria-label="개강일 기간">${PERIODS.map(([v, l]) => `<button type="button" data-period="${v}" aria-pressed="${f.period === v}">${l}</button>`).join('')}</div>`;
  el.innerHTML = `${progSeg}${chips}${periodSeg}${!rank && f.period === 'upcoming' ? withinSeg() : ''}
    ${rank ? '' : catSel}<span class="spacer"></span>
    <input type="search" id="fSearch" placeholder="과정명 · 기관명 검색" value="${esc(f.q)}" aria-label="검색">`;
}

function withinSeg() {
  return `<div class="seg-wrap"><span class="seg-label">개강까지</span><div class="seg" role="group" aria-label="개강까지 남은 기간">${WITHIN.map(
    ([v, l]) => `<button type="button" data-within="${v}" aria-pressed="${S.filters.within === v}">${l}</button>`,
  ).join('')}</div></div>`;
}

function renderView() {
  Charts.hideTip();
  const v = $('#view');
  if (S.tab === 'overview') renderOverview(v);
  else if (S.tab === 'rank') renderRank(v);
  else if (S.tab === 'courses') renderCourses(v);
  else if (S.tab === 'own') renderOwn(v);
  else renderSettings(v);
}

function setTab(t) {
  if (READONLY && t === 'settings') t = 'overview';
  S.tab = t;
  if (location.hash !== `#${t}`) history.replaceState(null, '', `#${t}`);
  if (t === 'settings') S.draft = null;
  renderTabs();
  renderFilters();
  renderView();
  window.scrollTo({ top: 0 });
}

/* ═════════ 개요 ═════════ */
function renderOverview(v) {
  const web = isWeb();
  const courses = visible();
  const agg = aggregate(courses);
  const active = agg.filter((a) => !S.filters.off.has(a.company.id));
  if (!active.length) {
    v.innerHTML = '<div class="card empty">위에서 기관을 하나 이상 선택하세요.</div>';
    return;
  }
  const ownA = S.own && !S.filters.off.has(S.own.id) ? active.find((a) => a.company.id === S.own.id) : null;
  const others = active.filter((a) => a !== ownA);
  const sum = (arr, k) => arr.reduce((s, a) => s + (a[k] || 0), 0);
  const focus = ownA || {
    company: null,
    recN: sum(active, 'recN'),
    recCap: sum(active, 'recCap'),
    recReg: sum(active, 'recReg'),
    delta7: sum(active, 'delta7'),
    hasDelta: active.some((a) => a.hasDelta),
    enrolled: sum(active, 'enrolled'),
    enrolledN: sum(active, 'enrolledN'),
    completed: sum(active, 'completed'),
    risk: sum(active, 'risk'),
  };
  if (!ownA) focus.recFill = focus.recCap ? focus.recReg / focus.recCap : null;

  // 히어로
  const heroScale = Math.max(focus.recCap, focus.recReg);
  const hero = `<div class="card hero">
    <div class="eyebrow">${ownA ? `${dot(ownA.company)}${esc(ownA.company.name)}${ownA.company.brand ? ` · ${esc(ownA.company.brand)}` : ''}` : '선택한 기관 전체'}</div>
    <div class="hero-label">개강 전 회차 충원율 (신청 ÷ 정원)</div>
    <div class="hero-value">${pct(focus.recFill)}</div>
    <div class="hero-sub">${focus.recN ? `개강 전 ${focus.recN}개 회차 · 신청 ${fmt(focus.recReg)}명 / 정원 ${fmt(focus.recCap)}명` : '기간 안에 개강 전 회차가 없습니다'}</div>
    ${focus.recN ? bullet(focus.recReg, focus.recCap, heroScale, ownA ? ownA.company.color : 'var(--s1)') : ''}
  </div>`;

  // 타일
  const othersDelta = others.filter((a) => a.hasDelta);
  const avgOther = othersDelta.length ? Math.round(sum(othersDelta, 'delta7') / othersDelta.length) : null;
  const ranked = active.filter((a) => a.recFill != null).sort((a, b) => b.recFill - a.recFill);
  const rank = ownA ? ranked.indexOf(ownA) + 1 : 0;
  const tiles = `<div class="tiles">
    <div class="card tile">
      <div class="tile-label">최근 7일 신청 증가</div>
      <div class="tile-value ${focus.hasDelta && focus.delta7 > 0 ? '' : ''}">${focus.hasDelta ? signed(focus.delta7) : '–'}<small>명</small></div>
      <div class="tile-foot">${ownA ? (avgOther != null ? `경쟁 기관 평균 ${signed(avgOther)}명` : '경쟁 기관 비교값 없음') : '선택한 기관 합계'}</div>
    </div>
    <div class="card tile">
      <div class="tile-label">수강 확정 인원 (고용24 ${web ? '수강확정인원' : '수강인원'})</div>
      <div class="tile-value">${fmt(focus.enrolled)}<small>명</small></div>
      <div class="tile-foot">${focus.enrolledN}개 회차${web ? ' · 개강 전 회차 포함' : ` · 수료 ${fmt(focus.completed)}명`}</div>
    </div>
    <div class="card tile">
      <div class="tile-label">${ownA ? '충원율 순위 (개강 전 회차)' : '개강 전 회차'}</div>
      <div class="tile-value">${ownA ? (rank ? `${rank}위<small>/ ${ranked.length}개 기관</small>` : '–') : `${focus.recN}<small>개</small>`}</div>
      <div class="tile-foot">${ranked[0] ? `1위 ${esc(ranked[0].company.name)} ${pct(ranked[0].recFill)}` : '비교할 개강 전 회차 없음'}</div>
    </div>
    <div class="card tile">
      <div class="tile-label">충원 위험 회차</div>
      <div class="tile-value">${focus.risk}<small>개</small> ${focus.risk ? '<span class="status critical"><i aria-hidden="true">!</i>확인 필요</span>' : ''}</div>
      <div class="tile-foot">개강 14일 이내 · 충원율 60% 미만</div>
    </div>
  </div>`;

  // 기관별 비교
  const scale = Math.max(1, ...active.map((a) => Math.max(a.recCap, a.recReg)));
  const rows = active
    .map((a) => {
      const co = a.company;
      return `<tr class="${co.own ? 'is-own' : ''}">
        <td><div class="cell-company">${dot(co)}<span>${esc(co.name)}${co.own ? '<span class="own-tag">우리</span>' : ''}<div class="small muted" style="font-weight:400">${esc(co.brand || '')}</div></span></div></td>
        <td class="bullet-cell"><div class="bullet-label"><b>${fmt(a.recReg)}</b> / ${fmt(a.recCap)}명</div>${a.recN ? bullet(a.recReg, a.recCap, scale, co.color) : '<span class="small muted">개강 전 회차 없음</span>'}</td>
        <td class="num"><b>${pct(a.recFill)}</b></td>
        <td class="num">${a.hasDelta ? signed(a.delta7) : '–'}</td>
        <td class="num">${a.recN}</td>
        <td class="num">${fmt(a.enrolled)}</td>
        ${web ? '' : `<td class="num">${fmt(a.completed)}</td>`}
        <td class="num">${a.empl != null ? `${a.empl.toFixed(1)}%` : '–'}</td>
      </tr>`;
    })
    .join('');
  const mk = S.data.market;
  const note = web
    ? `정원 = 고용24 모집인원 · 신청 = 수강신청인원 · 수강 확정 = 수강확정인원 (모두 회차 상세 페이지 기준) · 과정 취업률 = 고용24 "훈련과정별 취업률"을 과정마다 한 번씩 평균 · 이 표는 추적 기관만, 전체 기관 비교는 "순위 · 인기" 탭${mk ? ` · 전국 AI캠퍼스 ${fmt(mk.orgs.length)}개 기관 · ${fmt(mk.courses)}개 과정 (${esc(fmtTime(mk.at))} 기준)` : ''}`
    : '신청 = 고용24 수강신청 인원(regCourseMan) · 수강 확정 = 고용24 훈련일정의 수강인원(totParMks) · 수료 = 수료인원(finiCnt) · 취업률은 수료 후 3개월 고용보험 기준이 나온 회차만 평균';
  const compare = `<div class="card row-gap">
    <div class="card-head"><div><h2 class="card-title">기관별 모집 현황</h2><div class="card-sub">${web ? '개강 전 회차의 신청·정원, 전체 회차의 수강 확정 인원 (기간 필터 적용)' : '개강 전 회차의 신청·정원, 개강한 회차의 수강 확정·수료 인원 (기간 필터 적용)'}</div></div></div>
    <div class="table-scroll"><table class="data">
      <thead><tr><th>기관</th><th>개강 전 신청 / 정원</th><th class="num">충원율</th><th class="num">최근 7일</th><th class="num">개강 전 회차</th><th class="num">수강 확정</th>${web ? '' : '<th class="num">수료</th>'}<th class="num">${web ? '평균 과정 취업률' : '평균 취업률(3개월)'}</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="footnote">${note}</div>
  </div>`;

  // 추이 + 다가오는 개강
  const metricLabel = METRICS.find((m) => m[0] === S.metric)[1];
  const trend = `<div class="card">
    <div class="card-head">
      <div><h2 class="card-title">${metricLabel} 추이</h2><div class="card-sub">${S.metric === 'fill' ? '그날 기준 개강 전이던 회차의 신청 합 ÷ 정원 합' : '수집 시점마다 남긴 스냅샷의 기관별 합계'}</div></div>
      <div class="seg" role="group" aria-label="지표">${METRICS.map(([k, l]) => `<button type="button" data-metric="${k}" aria-pressed="${S.metric === k}">${l}</button>`).join('')}</div>
    </div>
    <div id="trendChart"></div>
  </div>`;

  const upcoming = courses.filter((c) => c.phase === 'recruiting' && c.dday <= 45).sort((a, b) => a.dday - b.dday);
  const upList = upcoming.length
    ? upcoming
        .slice(0, 10)
        .map((c) => {
          const co = S.byId[c.companyId];
          return `<div class="up-item" data-key="${esc(c.key)}" tabindex="0" role="button">
            <div class="dday">D-${c.dday}</div>
            <div style="min-width:0"><div class="up-title">${esc(c.title)}</div><div class="up-meta">${dot(co)}${esc(co.name)} · ${esc(c.trprDegr)}회차 · ${esc(c.start)}</div></div>
            <div class="up-right"><span class="nums"><b>${fmt(c.applicants)}</b> / ${fmt(c.capacity)}명</span>${c.risk ? `<span class="status ${c.risk.level}"><i aria-hidden="true">${c.risk.icon}</i>${c.risk.label}</span>` : meter(c, co)}</div>
          </div>`;
        })
        .join('')
    : '<div class="empty small">45일 안에 개강하는 회차가 없습니다.</div>';
  const up = `<div class="card">
    <div class="card-head"><div><h2 class="card-title">다가오는 개강</h2><div class="card-sub">45일 이내 · ${upcoming.length}개 회차</div></div>
    ${upcoming.length > 10 ? '<button class="btn btn-sm" type="button" data-goto="courses" data-phase="recruiting">전체 보기</button>' : ''}</div>
    <div class="up-list">${upList}</div>
  </div>`;

  v.innerHTML = `<div class="grid grid-hero">${hero}${tiles}</div>${compare}<div class="grid grid-main row-gap">${trend}${up}</div>`;

  const series = trendSeries(courses, S.metric);
  Charts.line($('#trendChart'), {
    series,
    title: `${metricLabel} 추이`,
    format: S.metric === 'fill' ? (x) => `${Math.round(x)}%` : (x) => Number(x).toLocaleString('ko-KR'),
    refLines: S.metric === 'fill' ? [{ y: 100, label: '정원 100%' }] : [],
    emptyText: S.data.demo ? '표시할 데이터가 없습니다.' : '추이는 수집한 날이 2일 이상 쌓이면 표시됩니다. 자동 새로고침을 켜두면 매일 기록됩니다.',
  });
}

/* ═════════ 순위 · 인기 ═════════ */

/**
 * 회차의 "개강 n일 전" 값. n = 0 이면 지금 값.
 * 그 시점이 아직 안 왔거나, 그때는 아직 수집하기 전이라 기록이 없으면 null.
 */
function snapAt(c, n) {
  if (!n) return { reg: c.applicants ?? null, cap: c.capacity ?? null, par: showEnrolled(c) ? c.enrolled : null };
  if (!c.start) return null;
  const d = addDays(c.start, -n);
  if (d > S.today) return null;
  const r = valueAt(c, d);
  if (!r || r.reg == null) return null;
  return { reg: r.reg, cap: r.cap ?? c.capacity ?? null, par: r.par ?? null, d: r.d };
}

function snapText(c, n) {
  if (!c.start) return '–';
  if (addDays(c.start, -n) > S.today) return '<span class="muted">아직</span>';
  const s = snapAt(c, n);
  if (!s) return '<span class="muted">기록 없음</span>';
  return `<b>${fmt(s.reg)}</b> / ${fmt(s.cap)}명${s.cap ? ` · ${pct(s.reg / s.cap)}` : ''}`;
}

function rankScopeOk(c) {
  const sc = S.rank.scope;
  if (sc === 'upcoming') return c.phase === 'recruiting' && inWithin(c);
  if (sc === 'past') return c.phase === 'training' || c.phase === 'done';
  return true;
}

/** 회차 묶음 하나의 합계 (기준 시점 값이 있는 회차만) */
function rankStats(list, at) {
  let n = 0;
  let reg = 0;
  let cap = 0;
  let par = 0;
  let parCap = 0;
  let parN = 0;
  let d7 = 0;
  let d7N = 0;
  for (const c of list) {
    const s = snapAt(c, at);
    if (!s || s.reg == null) continue;
    n++;
    reg += s.reg;
    cap += s.cap || 0;
    if (s.par != null) {
      par += s.par;
      parCap += s.cap || 0;
      parN++;
    }
    if (!at && c.delta7 != null) {
      d7 += c.delta7;
      d7N++;
    }
  }
  return {
    n,
    reg: n ? reg : null,
    cap: n ? cap : null,
    par: parN ? par : null,
    fill: n && cap ? reg / cap : null,
    conf: parN && parCap ? par / parCap : null,
    delta7: d7N ? d7 : null,
  };
}

/** 회차별 또는 과정별(같은 과정의 회차를 합침) 단위 */
function rankUnits(courses) {
  if (S.rank.group === 'cohort') return courses.map((c) => ({ id: c.key, list: [c], c }));
  const m = new Map();
  for (const c of courses) {
    const id = `${c.orgId}_${c.trprId}`;
    const u = m.get(id) || { id, list: [] };
    u.list.push(c);
    m.set(id, u);
  }
  for (const u of m.values()) {
    // 대표 회차: 가장 가까운 개강 전 회차, 없으면 가장 최근에 개강한 회차
    const up = u.list.filter((c) => c.phase === 'recruiting').sort((a, b) => a.dday - b.dday);
    u.c = up[0] || [...u.list].sort((a, b) => (b.start || '').localeCompare(a.start || ''))[0];
  }
  return [...m.values()];
}

function sortByMetric(rows, metric) {
  return rows.sort((a, b) => {
    const va = a.r[metric];
    const vb = b.r[metric];
    if (va == null && vb == null) return (b.r.reg ?? -1) - (a.r.reg ?? -1);
    if (va == null) return 1;
    if (vb == null) return -1;
    return vb - va || (b.r.reg ?? 0) - (a.r.reg ?? 0);
  });
}

const coColor = (co) => (co && !isOther(co) ? co.color : 'var(--ink-3)');
const meterOf = (r, color) =>
  r == null ? '–' : `<span class="meter" style="--c:${color}" aria-hidden="true"><i style="width:${Math.min(100, r * 100)}%"></i></span> ${pct(r)}`;

/** 기관 표시: 추적 기관이면 색 점 + 기관 이름, 아니면 훈련기관명만 */
function orgLabel(c) {
  const co = S.byId[c.companyId];
  return co ? `${dot(co)}<b>${esc(co.name)}</b>` : `<span>${esc(c.orgName)}</span>`;
}
// 추적 기관 이름과 훈련기관 공식명이 다를 때만 공식명을 덧붙임
const orgExtra = (co, orgName) => (co && String(orgName).replace(/\s+/g, '') !== co.name.replace(/\s+/g, '') ? ` <span class="muted small">${esc(orgName)}</span>` : '');
const programTag = (c) => (S.programs.length > 1 && S.filters.program === 'all' ? ` · ${esc(S.programName[c.program || 'aicampus'] || '')}` : '');

function topItem(c, i, main, sub) {
  return `<div class="up-item rank-item" data-key="${esc(c.key)}" tabindex="0" role="button">
    <div class="rank-no">${i + 1}</div>
    <div style="min-width:0"><div class="up-title">${esc(c.title)}</div><div class="up-meta">${orgLabel(c)} · ${sub}${programTag(c)}</div></div>
    <div class="up-right"><span class="nums rank-val">${main}</span></div>
  </div>`;
}

function topCard(title, sub, items, empty) {
  return `<div class="card">
    <div class="card-head"><div><h2 class="card-title">${title}</h2><div class="card-sub">${sub}</div></div></div>
    <div class="up-list">${items.length ? items.join('') : `<div class="empty small">${empty}</div>`}</div>
  </div>`;
}

function renderRank(v) {
  const R = S.rank;
  if (R.at && R.metric === 'delta7') R.metric = 'fill';
  const all = visible({ market: true });
  const by = (f) => (a, b) => f(b) - f(a);

  // 한눈에: 인기 과정 · 관심 급상승 · 지난 인기 과정
  const upcoming = all.filter((c) => c.phase === 'recruiting' && (R.scope !== 'upcoming' || inWithin(c)) && c.capacity);
  const hot = upcoming
    .filter((c) => c.applicants != null)
    .sort((a, b) => b.fill - a.fill || b.applicants - a.applicants)
    .slice(0, 5)
    .map((c, i) => topItem(c, i, `<b>${pct(c.fill)}</b>`, `D-${c.dday} · 신청 ${fmt(c.applicants)}/${fmt(c.capacity)}명`));
  const rising = all
    .filter((c) => c.delta7 > 0)
    .sort(by((c) => c.delta7))
    .slice(0, 5)
    .map((c, i) => topItem(c, i, `<b>+${fmt(c.delta7)}</b>명`, `${c.phase === 'recruiting' ? `D-${c.dday} · ` : ''}신청 ${fmt(c.applicants)}/${fmt(c.capacity)}명`));
  const pastConf = (c) => (showEnrolled(c) && c.capacity ? c.enrolled / c.capacity : -1);
  const past = all
    .filter((c) => (c.phase === 'training' || c.phase === 'done') && pastConf(c) >= 0)
    .sort((a, b) => pastConf(b) - pastConf(a) || b.enrolled - a.enrolled)
    .slice(0, 5)
    .map((c, i) => topItem(c, i, `<b>${pct(pastConf(c))}</b>`, `${esc(c.start || '')} 개강 · 확정 ${fmt(c.enrolled)}/${fmt(c.capacity)}명`));
  const withinNote = R.scope === 'upcoming' && S.filters.within ? ` · 개강 ${S.filters.within / 30}개월 이내` : '';
  const tops = `<div class="grid grid-3">
    ${topCard('인기 과정', `개강 전 회차 · 충원율(신청 ÷ 정원) 높은 순${withinNote}`, hot, '개강 전 회차가 없습니다.')}
    ${topCard('관심 급상승', '최근 7일 신청 인원이 많이 늘어난 회차', rising, S.historyStart && dayDiff(S.historyStart, S.today) >= 7 ? '최근 7일 동안 신청이 늘어난 회차가 없습니다.' : '수집 기록이 7일 넘게 쌓이면 나옵니다.')}
    ${topCard('지난 인기 과정', '이미 개강한 회차 · 수강 확정률 높은 순', past, '개강한 회차가 없습니다.')}
  </div>`;

  // 조건
  const seg = (label, items, attr, cur) =>
    `<div class="seg-wrap">${label ? `<span class="seg-label">${label}</span>` : ''}<div class="seg" role="group" aria-label="${label || attr}">${items
      .map(([k, l]) => `<button type="button" data-${attr}="${k}" aria-pressed="${String(cur) === String(k)}">${l}</button>`)
      .join('')}</div></div>`;
  const metrics = RANK_METRICS.filter(([k]) => !(R.at && k === 'delta7'));
  const bar = `<div class="rank-bar">
    ${seg('대상', RANK_SCOPES, 'rank-scope', R.scope)}
    ${R.scope === 'upcoming' ? withinSeg() : ''}
    ${seg('기준 시점', RANK_AT, 'rank-at', R.at)}
    ${seg('순위 기준', metrics, 'rank-metric', R.metric)}
    ${seg('', [['cohort', '회차별'], ['course', '과정별']], 'rank-group', R.group)}
  </div>`;

  const scoped = all.filter(rankScopeOk);
  const atL = R.at ? `D-${R.at} ` : '';
  const atNote = R.at
    ? ` · <b>D-${R.at} 값</b>은 개강 ${R.at}일 전에 수집해 둔 기록입니다. 개강 시기가 달라도 같은 시점끼리 비교할 수 있습니다.`
    : '';

  // 사업별 비교 (사업이 둘 이상일 때)
  let programCard = '';
  if (S.programs.length > 1 && S.filters.program === 'all') {
    const rows = sortByMetric(
      S.programs.map((p) => {
        const list = scoped.filter((c) => (c.program || 'aicampus') === p.id);
        return { p, list, r: rankStats(list, R.at), orgs: new Set(list.map((c) => c.orgId)).size };
      }),
      R.metric,
    );
    programCard = `<div class="card row-gap">
      <div class="card-head"><div><h2 class="card-title">사업별 비교</h2><div class="card-sub">${esc(RANK_SCOPES.find((s) => s[0] === R.scope)[1])} 회차 · ${esc(RANK_METRICS.find((m) => m[0] === R.metric)[1])} 순</div></div></div>
      <div class="table-scroll"><table class="data">
        <thead><tr><th class="num">#</th><th>사업</th><th class="num">기관</th><th class="num">회차</th><th class="num">정원</th><th class="num">${atL}신청</th><th class="num">${atL}충원율</th><th class="num">확정률</th>${R.at ? '' : '<th class="num">최근 7일</th>'}</tr></thead>
        <tbody>${rows
          .map(
            (x, i) => `<tr><td class="num">${i + 1}</td><td><b>${esc(x.p.name)}</b></td><td class="num">${fmt(x.orgs)}</td><td class="num">${fmt(x.list.length)}</td>
          <td class="num">${fmt(x.r.cap)}</td><td class="num"><b>${fmt(x.r.reg)}</b></td><td class="num">${meterOf(x.r.fill, 'var(--ink-3)')}</td><td class="num">${pct(x.r.conf)}</td>${R.at ? '' : `<td class="num">${x.r.delta7 == null ? '–' : signed(x.r.delta7)}</td>`}</tr>`,
          )
          .join('')}</tbody>
      </table></div>
    </div>`;
  }

  // 과정 순위
  const allUnits = rankUnits(scoped).map((u) => ({ ...u, r: rankStats(u.list, R.at) }));
  // 과거 시점(D-n)은 그때 기록이 있는 것만 순위에 올립니다
  const units = sortByMetric(R.at ? allUnits.filter((u) => u.r.n) : allUnits, R.metric);
  const noVal = allUnits.length - units.length;
  const firstStart = S.historyStart ? addDays(S.historyStart, R.at) : null;
  const atEmpty = R.at
    ? `아직 D-${R.at} 시점 기록이 있는 회차가 없습니다.<br><span class="small">수집을 시작한 ${esc(S.historyStart || '–')}부터 기록하므로, ${esc(firstStart || '–')} 이후 개강하는 회차가 개강 ${R.at}일 전이 되면 값이 생깁니다.</span>`
    : '조건에 맞는 회차가 없습니다.';
  const rankNo = (r, i) => (r[R.metric] != null ? i + 1 : '–');
  const courseRows = units
    .slice(0, R.limit)
    .map((u, i) => {
      const c = u.c;
      const co = S.byId[c.companyId];
      const sub = R.group === 'course' && u.list.length > 1 ? `${u.list.length}개 회차 · 대표 ${esc(c.trprDegr)}회차` : `${esc(c.trprDegr)}회차`;
      return `<tr data-key="${esc(c.key)}" tabindex="0" class="${co && co.own ? 'is-own' : ''}">
        <td class="num rank-cell">${rankNo(u.r, i)}</td>
        <td class="cell-title"><div class="t">${esc(c.title)}</div><div class="s org-line">${orgLabel(c)}${orgExtra(co, c.orgName)} · ${sub}${programTag(c)}</div></td>
        <td class="num">${esc(c.start || '–')}<div class="small">${phaseCell(c)}</div></td>
        <td class="num">${fmt(u.r.cap)}</td>
        <td class="num"><b>${fmt(u.r.reg)}</b></td>
        <td class="num">${meterOf(u.r.fill, coColor(co))}</td>
        <td class="num">${fmt(u.r.par)}</td>
        <td class="num">${pct(u.r.conf)}</td>
        ${R.at ? '' : `<td class="num">${u.r.delta7 == null ? '–' : signed(u.r.delta7)}</td>`}
      </tr>`;
    })
    .join('');
  const courseCard = `<div class="card row-gap">
    <div class="card-head"><div><h2 class="card-title">과정 순위</h2><div class="card-sub">${R.group === 'course' ? '과정' : '회차'} ${fmt(units.length)}개${R.at && noVal ? ` · D-${R.at} 기록이 없는 ${fmt(noVal)}개는 뺐습니다` : ''} · ${esc(RANK_METRICS.find((m) => m[0] === R.metric)[1])} 높은 순 · 행을 누르면 상세와 추이를 봅니다</div></div></div>
    ${units.length ? `<div class="table-scroll"><table class="data clickable">
      <thead><tr><th class="num">#</th><th>과정 · 기관</th><th class="num">개강</th><th class="num">정원</th><th class="num">${atL}신청</th><th class="num">${atL}충원율</th><th class="num">${atL}수강 확정</th><th class="num">${atL}확정률</th>${R.at ? '' : '<th class="num">최근 7일</th>'}</tr></thead>
      <tbody>${courseRows}</tbody></table></div>
      ${units.length > R.limit ? `<div class="more-row"><button class="btn btn-sm" type="button" data-rank-more="course">더 보기 (${fmt(units.length - R.limit)}개 남음)</button></div>` : ''}` : `<div class="empty">${atEmpty}</div>`}
    <div class="footnote">충원율 = 신청 ÷ 정원 · 확정률 = 수강 확정 ÷ 정원 · 최근 7일 = 수강신청 인원 증가 (고용24는 조회수·관심 등록 수를 공개하지 않아 신청 증가로 관심도를 봅니다)${R.group === 'course' ? ' · 과정별은 같은 과정의 회차 합계' : ''}${atNote}</div>
  </div>`;

  // 기관 순위
  const orgMap = new Map();
  for (const c of scoped) {
    const o = orgMap.get(c.orgId) || { c, list: [] };
    o.list.push(c);
    orgMap.set(c.orgId, o);
  }
  const orgs = sortByMetric(
    [...orgMap.values()].map((o) => ({ ...o, r: rankStats(o.list, R.at), courses: new Set(o.list.map((c) => c.trprId)).size })).filter((o) => !R.at || o.r.n),
    R.metric,
  );
  const ownIdx = S.own ? orgs.findIndex((o) => o.c.companyId === S.own.id && o.r[R.metric] != null) : -1;
  const ownRank = ownIdx >= 0 ? ownIdx + 1 : 0;
  const orgRows = orgs
    .slice(0, R.orgLimit)
    .map((o, i) => {
      const co = S.byId[o.c.companyId];
      return `<tr class="${co && co.own ? 'is-own' : ''}">
        <td class="num rank-cell">${rankNo(o.r, i)}</td>
        <td><div class="org-line">${co ? `${dot(co)}<b>${esc(co.name)}</b>${co.own ? '<span class="own-tag">우리</span>' : ''}${orgExtra(co, o.c.orgName)}` : esc(o.c.orgName)}</div></td>
        <td class="num">${fmt(o.courses)}</td>
        <td class="num">${fmt(o.list.length)}</td>
        <td class="num">${fmt(o.r.cap)}</td>
        <td class="num"><b>${fmt(o.r.reg)}</b></td>
        <td class="num">${meterOf(o.r.fill, coColor(co))}</td>
        <td class="num">${fmt(o.r.par)}</td>
        <td class="num">${pct(o.r.conf)}</td>
        ${R.at ? '' : `<td class="num">${o.r.delta7 == null ? '–' : signed(o.r.delta7)}</td>`}
      </tr>`;
    })
    .join('');
  const orgCard = `<div class="card row-gap">
    <div class="card-head"><div><h2 class="card-title">기관 순위</h2><div class="card-sub">${fmt(orgs.length)}개 기관 · 같은 조건의 회차 합계${ownRank ? ` · ${esc(S.own.name)} ${ownRank}위` : ''}</div></div></div>
    ${orgs.length ? `<div class="table-scroll"><table class="data">
      <thead><tr><th class="num">#</th><th>기관</th><th class="num">과정</th><th class="num">회차</th><th class="num">정원</th><th class="num">${atL}신청</th><th class="num">${atL}충원율</th><th class="num">${atL}수강 확정</th><th class="num">${atL}확정률</th>${R.at ? '' : '<th class="num">최근 7일</th>'}</tr></thead>
      <tbody>${orgRows}</tbody></table></div>
      ${orgs.length > R.orgLimit ? `<div class="more-row"><button class="btn btn-sm" type="button" data-rank-more="org">더 보기 (${fmt(orgs.length - R.orgLimit)}곳 남음)</button></div>` : ''}` : `<div class="empty">${atEmpty}</div>`}
    <div class="footnote">색 점이 있는 기관이 추적 기관입니다.${S.data.config.marketScope === 'tracked' ? ' 지금은 추적 기관만 수집하도록 설정돼 있어 다른 기관은 나오지 않습니다.' : ''}</div>
  </div>`;

  v.innerHTML = `${tops}${bar}${programCard}${courseCard}${orgCard}`;
}

/* ═════════ 과정 목록 ═════════ */
const COLS = [
  { key: 'company', label: '기관', get: (c) => (S.byId[c.companyId] || {}).name || '' },
  { key: 'title', label: '과정명', get: (c) => c.title },
  { key: 'start', label: '개강 ~ 종료', get: (c) => c.start || '' },
  { key: 'phase', label: '상태', get: (c) => ({ recruiting: 0, training: 1, done: 2 })[c.phase] ?? 3 },
  { key: 'capacity', label: '정원', num: true },
  { key: 'applicants', label: '신청', num: true },
  { key: 'fill', label: '충원율', num: true },
  { key: 'delta7', label: '최근 7일', num: true },
  { key: 'enrolled', label: '수강 확정', num: true },
  { key: 'completed', label: '수료', num: true, apiOnly: true },
  { key: 'emplNum', label: '취업률', webLabel: '과정 취업률', num: true },
  { key: 'satisfaction', label: '만족도', num: true, apiOnly: true },
];
// 공개 페이지에는 수료인원 · 만족도가 없음
const shownCols = () => COLS.filter((c) => !(c.apiOnly && isWeb()));

function sortRows(rows) {
  const col = COLS.find((c) => c.key === S.sort.key) || COLS[2];
  const get = col.get || ((c) => c[col.key]);
  const dir = S.sort.dir;
  return [...rows].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    return String(va).localeCompare(String(vb), 'ko') * dir;
  });
}

function renderCourses(v) {
  const all = visible();
  const count = (p) => (p === 'all' ? all.length : all.filter((c) => c.phase === p).length);
  const rows = sortRows(all.filter((c) => S.phase === 'all' || c.phase === S.phase));
  const hiddenCount = S.data.courses.filter((c) => c.hidden).length;

  const web = isWeb();
  const head = shownCols().map((c) => {
    const on = S.sort.key === c.key;
    const label = (web && c.webLabel) || c.label;
    return `<th class="sortable ${c.num ? 'num' : ''}" data-sort="${c.key}" aria-sort="${on ? (S.sort.dir > 0 ? 'ascending' : 'descending') : 'none'}">${label}${on ? `<span class="arrow">${S.sort.dir > 0 ? '▲' : '▼'}</span>` : ''}</th>`;
  }).join('');

  const body = rows
    .map((c) => {
      const co = S.byId[c.companyId];
      return `<tr data-key="${esc(c.key)}" tabindex="0">
        <td><div class="cell-company">${dot(co)}${esc(co.name)}</div></td>
        <td class="cell-title"><div class="t">${esc(c.title)}${c.hidden ? ' <span class="status neutral">숨김</span>' : ''}</div><div class="s">${esc(c.orgName)} · ${esc(c.trprDegr)}회차${c.category ? ` · ${esc(c.category)}` : ''}</div></td>
        <td class="num">${esc(c.start || '–')}<div class="small muted">~ ${esc(c.end || '–')}</div></td>
        <td>${phaseCell(c)}</td>
        <td class="num">${fmt(c.capacity)}</td>
        <td class="num"><b>${fmt(c.applicants)}</b></td>
        <td class="num">${meter(c, co)}</td>
        <td class="num">${c.delta7 == null ? '–' : signed(c.delta7)}</td>
        <td class="num">${showEnrolled(c) ? fmt(c.enrolled) : '–'}</td>
        ${web ? '' : `<td class="num">${c.completed ? fmt(c.completed) : '–'}</td>`}
        <td class="num">${esc(emplText(c.empl))}</td>
        ${web ? '' : `<td class="num">${c.satisfaction != null ? c.satisfaction : '–'}</td>`}
      </tr>`;
    })
    .join('');

  v.innerHTML = `<div class="card">
    <div class="card-head">
      <div><h2 class="card-title">과정 목록</h2><div class="card-sub">${rows.length}개 회차 · 행을 누르면 상세와 추이를 봅니다</div></div>
      <div class="toolbar">
        <div class="seg" role="group" aria-label="상태">${PHASES.map(([k, l]) => `<button type="button" data-phase="${k}" aria-pressed="${S.phase === k}">${l} ${count(k)}</button>`).join('')}</div>
        ${hiddenCount ? `<button class="btn btn-sm" type="button" id="toggleHidden">${S.showHidden ? '숨긴 회차 감추기' : `숨긴 회차 ${hiddenCount}개 보기`}</button>` : ''}
        <button class="btn btn-sm" type="button" id="exportCsv">${READONLY ? 'CSV 복사' : 'CSV 내보내기'}</button>
      </div>
    </div>
    ${rows.length ? `<div class="table-scroll"><table class="data clickable"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>` : '<div class="empty">조건에 맞는 회차가 없습니다.</div>'}
  </div>`;
}

/* ═════════ 우리 회사 ═════════ */
function ownCourses() {
  const order = { recruiting: 0, training: 1, done: 2, unknown: 3 };
  return visible({ companyId: S.own.id }).sort((a, b) => {
    if (order[a.phase] !== order[b.phase]) return order[a.phase] - order[b.phase];
    if (a.phase === 'recruiting') return a.dday - b.dday;
    return (b.start || '').localeCompare(a.start || '');
  });
}

function funnelHtml(list) {
  const scoped = list.filter((c) => S.ownScope === 'all' || c.phase === S.ownScope);
  const s = (f) => scoped.reduce((t, c) => t + (f(c) || 0), 0);
  const has = (f) => scoped.some((c) => f(c) != null);
  const cap = s((c) => c.capacity);
  const steps = [
    ['지원자', '내부 집계', (c) => c.int && c.int.applicants],
    ['수강신청', '고용24', (c) => c.applicants],
    ['합격', '내부 집계', (c) => c.int && c.int.passed],
    ['수강 확정', '내부 집계', (c) => c.int && c.int.confirmed],
    [isWeb() ? '수강확정인원' : '수강인원', '고용24', (c) => (showEnrolled(c) ? c.enrolled : null)],
  ].filter((st) => !READONLY || st[1] === '고용24');
  const vals = steps.map(([l, src, f]) => ({ l, src, v: has(f) ? s(f) : null }));
  const scale = Math.max(1, cap, ...vals.map((x) => x.v || 0));
  const color = S.own.color;
  const rows = vals
    .map(
      (x) => `<div class="funnel-row">
      <div class="label">${x.l}<span class="src">${x.src}</span></div>
      <div class="funnel-bar" style="--c:${color}">${x.v != null ? `<i style="width:${(x.v / scale) * 100}%"></i>` : ''}${cap ? `<span class="cap" style="left:${(cap / scale) * 100}%" title="정원"></span>` : ''}</div>
      <div class="v">${x.v != null ? fmt(x.v) : '–'}</div>
    </div>`,
    )
    .join('');
  return `<div class="funnel">${rows}</div>
    <div class="footnote">세로선 = 정원 합계 ${fmt(cap)}명 · ${scoped.length}개 회차${READONLY ? '' : ' · 내부 집계는 아래 표에 입력한 최신값'}</div>`;
}

function renderOwn(v) {
  if (!S.own) {
    v.innerHTML = '<div class="card empty">설정 탭에서 "우리 회사"로 표시할 기관을 하나 고르세요.<br><br><button class="btn" type="button" data-goto="settings">설정으로 이동</button></div>';
    return;
  }
  const list = ownCourses();
  const co = S.own;
  const rec = list.filter((c) => c.phase === 'recruiting');
  const tableRows = list
    .map((c) => {
      const i = c.int || {};
      const confirmRate = i.confirmed != null && c.capacity ? i.confirmed / c.capacity : null;
      const num = (field, val) => `<input type="number" min="0" inputmode="numeric" data-key="${esc(c.key)}" data-field="${field}" value="${val ?? ''}" aria-label="${field}">`;
      if (READONLY) {
        return `<tr data-key="${esc(c.key)}" tabindex="0">
        <td class="cell-title"><div class="t">${esc(c.title)}</div><div class="s">${esc(c.trprDegr)}회차 · ${esc(c.start || '–')} ~ ${esc(c.end || '–')}</div></td>
        <td>${phaseCell(c)}</td>
        <td class="num">${fmt(c.capacity)}</td>
        <td class="num"><b>${fmt(c.applicants)}</b></td>
        <td class="num">${meter(c, co)}</td>
        <td class="num">${showEnrolled(c) ? fmt(c.enrolled) : '–'}</td>
        <td class="num">${pct(showEnrolled(c) && c.capacity ? c.enrolled / c.capacity : null)}</td>
        <td class="num">${c.delta7 == null ? '–' : signed(c.delta7)}</td>
      </tr>`;
      }
      return `<tr data-row="${esc(c.key)}">
        <td class="cell-title"><div class="t"><a href="#" data-open="${esc(c.key)}">${esc(c.title)}</a></div><div class="s">${esc(c.trprDegr)}회차 · ${esc(c.start || '–')} ~ ${esc(c.end || '–')}</div></td>
        <td>${phaseCell(c)}</td>
        <td class="num">${fmt(c.capacity)}</td>
        <td class="num"><b>${fmt(c.applicants)}</b></td>
        <td class="num">${showEnrolled(c) ? fmt(c.enrolled) : '–'}</td>
        <td class="num input-cell">${num('applicants', i.applicants)}</td>
        <td class="num input-cell">${num('passed', i.passed)}</td>
        <td class="num input-cell">${num('confirmed', i.confirmed)}</td>
        <td class="num" data-rate>${pct(confirmRate)}</td>
        <td class="input-cell"><input type="text" class="memo" data-key="${esc(c.key)}" data-field="memo" value="${esc(i.memo || '')}" placeholder="메모" aria-label="메모"></td>
        <td class="small muted" data-updated>${i.at ? fmtTime(i.at) : '–'}</td>
      </tr>`;
    })
    .join('');

  v.innerHTML = `<div class="grid grid-2">
      <div class="card hero">
        <div class="eyebrow">${dot(co)}${esc(co.name)}${co.brand ? ` · ${esc(co.brand)}` : ''}</div>
        <div class="hero-label">개강 전 회차 신청 인원 (고용24)</div>
        <div class="hero-value">${fmt(rec.reduce((t, c) => t + (c.applicants || 0), 0))}<span style="font-size:22px;font-weight:600;color:var(--ink-2)"> 명</span></div>
        <div class="hero-sub">${rec.length}개 회차 · 정원 ${fmt(rec.reduce((t, c) => t + (c.capacity || 0), 0))}명 · 최근 7일 ${signed(rec.reduce((t, c) => t + (c.delta7 || 0), 0))}명</div>
        <div class="footnote">${READONLY ? '고용24에 공개된 수강신청·수강확정 인원입니다. 지원서 접수·합격 같은 내부 단계는 이 페이지에 없습니다.' : '고용24에는 지원서 접수·합격 같은 내부 단계가 없습니다. 아래 표에 내부 집계를 넣으면 퍼널로 함께 봅니다.'}</div>
      </div>
      <div class="card">
        <div class="card-head"><div><h2 class="card-title">모집 퍼널</h2><div class="card-sub">${READONLY ? '고용24 공개 수치' : '고용24 공개 수치 + 내부 집계'}</div></div>
          <div class="seg" role="group" aria-label="범위">${[['recruiting', '개강 전'], ['training', '훈련중'], ['all', '전체']].map(([k, l]) => `<button type="button" data-scope="${k}" aria-pressed="${S.ownScope === k}">${l}</button>`).join('')}</div>
        </div>
        <div id="funnel">${funnelHtml(list)}</div>
      </div>
    </div>
    ${
      READONLY
        ? `<div class="card row-gap">
      <div class="card-head"><div><h2 class="card-title">회차별 현황</h2><div class="card-sub">${list.length}개 회차 · 행을 누르면 상세와 추이를 봅니다</div></div></div>
      ${list.length ? `<div class="table-scroll"><table class="data clickable">
        <thead><tr><th>과정 · 회차</th><th>상태</th><th class="num">정원</th><th class="num">신청</th><th class="num">충원율</th><th class="num">수강 확정</th><th class="num">확정률</th><th class="num">최근 7일</th></tr></thead>
        <tbody>${tableRows}</tbody></table></div>` : '<div class="empty">조건에 맞는 우리 회차가 없습니다.</div>'}
    </div>`
        : `<div class="card row-gap">
      <div class="card-head">
        <div><h2 class="card-title">회차별 현황 · 내부 집계 입력</h2><div class="card-sub">숫자를 고치면 바로 저장됩니다. 저장 위치: 이 PC의 data/store.json</div></div>
        <div class="toolbar">
          <button class="btn btn-sm" type="button" id="csvTemplate">CSV 양식 내려받기</button>
          <label class="btn btn-sm" style="cursor:pointer">CSV 가져오기<input type="file" id="csvImport" accept=".csv,text/csv" hidden></label>
        </div>
      </div>
      ${list.length ? `<div class="table-scroll"><table class="data">
        <thead><tr><th>과정 · 회차</th><th>상태</th><th class="num">정원</th><th class="num">고용24 신청</th><th class="num">고용24 ${isWeb() ? '수강확정' : '수강인원'}</th><th class="num">지원자</th><th class="num">합격</th><th class="num">수강 확정</th><th class="num">확정률</th><th>메모</th><th>수정</th></tr></thead>
        <tbody>${tableRows}</tbody></table></div>` : '<div class="empty">조건에 맞는 우리 회차가 없습니다. 설정에서 기관명 검색어를 확인하세요.</div>'}
    </div>`
    }`;
}

async function saveInternal(input) {
  const key = input.dataset.key;
  const field = input.dataset.field;
  const c = S.data.courses.find((x) => x.key === key);
  if (!c) return;
  try {
    const r = await api('/api/internal', { method: 'POST', body: { key, [field]: input.value } });
    c.internal = r.internal;
    derive(c);
    const row = $(`tr[data-row="${CSS.escape(key)}"]`);
    if (row) {
      const i = c.int || {};
      row.querySelector('[data-rate]').textContent = pct(i.confirmed != null && c.capacity ? i.confirmed / c.capacity : null);
      row.querySelector('[data-updated]').textContent = i.at ? fmtTime(i.at) : '–';
    }
    $('#funnel').innerHTML = funnelHtml(ownCourses());
    toast('저장했습니다');
  } catch (e) {
    toast(`저장 실패: ${e.message}`);
  }
}

/* ═════════ CSV ═════════ */
function csvCell(v) {
  let s = String(v ?? '');
  if (typeof v === 'string' && /^[=+\-@]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const toCsv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

function download(name, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

function exportCourses() {
  const phaseName = { recruiting: '개강 전', training: '훈련중', done: '종료', unknown: '' };
  const rows = sortRows(visible().filter((c) => S.phase === 'all' || c.phase === S.phase));
  const web = isWeb();
  const out = [['기관', '훈련기관명', '과정명', '회차', '개강일', '종료일', '상태', '모집상태(고용24)', '정원', '신청인원', '충원율(%)', '최근7일 신청증가', '수강인원(확정)', '수료인원', web ? '과정 취업률' : '3개월 취업률', '만족도', '과정ID', '훈련기관ID', '데이터', '고용24 상세']];
  for (const c of rows) {
    out.push([
      (S.byId[c.companyId] || {}).name,
      c.orgName,
      c.title,
      c.trprDegr,
      c.start,
      c.end,
      phaseName[c.phase],
      c.webStatus || '',
      c.capacity,
      c.applicants,
      c.fill != null ? Math.round(c.fill * 1000) / 10 : '',
      c.delta7 ?? '',
      c.enrolled ?? '',
      c.completed ?? '',
      emplText(c.empl),
      c.satisfaction ?? '',
      c.trprId,
      c.orgId,
      S.data.demo ? '데모(가상)' : SOURCE_NAME[S.data.source] || '고용24',
      work24Link(c),
    ]);
  }
  if (READONLY) {
    // claude.ai 페이지는 다운로드를 막으므로 클립보드로 복사 (엑셀·시트에 붙여넣기)
    const tsv = out.map((r) => r.map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');
    navigator.clipboard.writeText(tsv).then(
      () => toast(`${rows.length}개 회차를 복사했습니다. 엑셀이나 구글 시트에 붙여넣으세요.`),
      () => toast('복사하지 못했습니다. 브라우저가 클립보드를 막았을 수 있습니다.'),
    );
    return;
  }
  download(`ai-campus-courses-${S.today}.csv`, toCsv(out));
}

function downloadTemplate() {
  const out = [['과정ID', '회차', '과정명', '개강일', '지원자', '합격', '확정', '메모']];
  for (const c of ownCourses()) {
    const i = c.int || {};
    out.push([c.trprId, c.trprDegr, c.title, c.start, i.applicants ?? '', i.passed ?? '', i.confirmed ?? '', i.memo || '']);
  }
  download(`internal-template-${S.today}.csv`, toCsv(out));
}

async function importInternal(file) {
  const text = await file.text();
  const rows = parseCsv(text);
  if (rows.length < 2) return toast('CSV에 데이터 행이 없습니다.');
  const map = { 과정id: 'trprId', trprid: 'trprId', 회차: 'trprDegr', trprdegr: 'trprDegr', 지원자: 'applicants', applicants: 'applicants', 합격: 'passed', 합격자: 'passed', passed: 'passed', 확정: 'confirmed', 수강확정: 'confirmed', confirmed: 'confirmed', 메모: 'memo', memo: 'memo', 기준일: 'd', 날짜: 'd' };
  const header = rows[0].map((h) => map[h.replace(/\s+/g, '').toLowerCase()] || null);
  if (!header.includes('trprId') || !header.includes('trprDegr')) return toast('첫 줄에 "과정ID"와 "회차" 열이 있어야 합니다.');
  const own = new Set(S.data.courses.filter((c) => c.companyId === S.own.id).map((c) => c.key));
  const payload = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const o = {};
    header.forEach((h, i) => {
      if (h) o[h] = (r[i] ?? '').trim().replace(/^'/, '');
    });
    const key = `${o.trprId}_${o.trprDegr}`;
    if (!own.has(key)) {
      skipped++;
      continue;
    }
    const rec = { key };
    for (const f of ['applicants', 'passed', 'confirmed', 'memo']) if (o[f] !== undefined) rec[f] = o[f];
    if (o.d && /^\d{4}-\d{2}-\d{2}$/.test(o.d)) rec.d = o.d;
    payload.push(rec);
  }
  if (!payload.length) return toast(`반영할 행이 없습니다 (우리 회차와 맞지 않는 행 ${skipped}개).`);
  try {
    const r = await api('/api/internal/import', { method: 'POST', body: { rows: payload } });
    await load();
    toast(`${r.saved}개 회차 반영${skipped ? ` · ${skipped}행 건너뜀` : ''}`);
  } catch (e) {
    toast(`가져오기 실패: ${e.message}`);
  }
}

/* ═════════ 상세 드로어 ═════════ */
let lastFocus = null;
function openDrawer(key) {
  const c = S.data.courses.find((x) => x.key === key);
  if (!c) return;
  const co = S.byId[c.companyId];
  const link = work24Link(c);
  const i = c.int;
  const s = c.schedule || {};
  const tile = (l, val) => `<div><div class="l">${l}</div><div class="v">${val}</div></div>`;
  const web = c.source === 'web';
  lastFocus = document.activeElement;
  const dr = $('#drawer');
  dr.innerHTML = `
    <div class="drawer-head">
      <div style="min-width:0">
        <div class="eyebrow">${co ? `${dot(co)}${esc(co.name)} · ` : ''}${esc(c.orgName)}</div>
        <h2 class="drawer-title" id="drawerTitle">${esc(c.title)}</h2>
      </div>
      <button class="btn btn-ghost" type="button" data-close aria-label="닫기">✕</button>
    </div>
    <div class="drawer-meta">
      <span>${esc(c.trprDegr)}회차</span><span>${esc(c.start || '–')} ~ ${esc(c.end || '–')}</span>${phaseCell(c)}
      ${link ? `<a class="btn btn-sm" href="${esc(link)}" target="_blank" rel="noopener noreferrer">고용24에서 보기 ↗</a>` : ''}
    </div>
    <div class="mini-tiles">
      ${tile('정원', fmt(c.capacity))}${tile('신청', fmt(c.applicants))}${tile('충원율', pct(c.fill))}${tile('최근 7일', c.delta7 == null ? '–' : signed(c.delta7))}
      ${
        web
          ? `${tile('수강 확정', showEnrolled(c) ? fmt(c.enrolled) : '–')}${tile('확정률', pct(showEnrolled(c) && c.capacity ? c.enrolled / c.capacity : null))}${tile('모집 상태', esc(c.webStatus || '–'))}${tile('과정 취업률', esc(emplText(c.empl)))}`
          : `${tile('수강 확정', showEnrolled(c) ? fmt(c.enrolled) : '–')}${tile('수료', c.completed ? fmt(c.completed) : '–')}${tile('3개월 취업률', esc(emplText(c.empl)))}${tile('만족도', c.satisfaction ?? '–')}`
      }
    </div>
    <div class="section-title">신청 인원 추이</div>
    <div id="drawerChart"></div>
    <div class="section-title">개강 전 시점별 신청 · 정원</div>
    <dl class="kv">${[180, 90, 30].map((n) => `<dt>D-${n}</dt><dd>${snapText(c, n)}</dd>`).join('')}<dt>${c.phase === 'recruiting' ? '현재' : '최종 수집'}</dt><dd><b>${fmt(c.applicants)}</b> / ${fmt(c.capacity)}명${c.fill != null ? ` · ${pct(c.fill)}` : ''}</dd></dl>
    <div class="footnote">"기록 없음"은 그 시점에 아직 이 회차를 수집하기 전이었다는 뜻입니다 (이 회차 첫 수집: ${esc(c.firstSeen || '–')}).</div>
    ${i ? `<div class="section-title">내부 집계 (최신)</div>
      <dl class="kv"><dt>지원자</dt><dd>${fmt(i.applicants)}</dd><dt>합격</dt><dd>${fmt(i.passed)}</dd><dt>수강 확정</dt><dd>${fmt(i.confirmed)}</dd><dt>메모</dt><dd>${esc(i.memo || '–')}</dd><dt>기준일</dt><dd>${esc(i.d)}</dd></dl>` : ''}
    <div class="section-title">과정 정보</div>
    <dl class="kv">
      <dt>사업</dt><dd>${esc(S.programName[c.program || 'aicampus'] || c.program || '–')}</dd>
      <dt>과정 구분</dt><dd>${esc(c.category || '–')}</dd>
      <dt>과정ID</dt><dd>${esc(c.trprId)}</dd>
      <dt>훈련기관ID</dt><dd>${esc(c.orgId)}</dd>
      ${web ? '' : `<dt>수강신청(일정)</dt><dd>${fmt(s.applied)}</dd>`}
      <dt>주소</dt><dd>${esc(c.address || '–')}</dd>
      <dt>인원 수집 시각</dt><dd>${esc(s.fetchedAt ? fmtTime(s.fetchedAt) : '–')}${web ? ' · 공개 페이지' : s.source === 'api' ? ' · Open API' : ''}</dd>
      <dt>처음 수집</dt><dd>${esc(c.firstSeen || '–')}</dd>
      <dt>마지막 수집</dt><dd>${esc(c.lastSeen || '–')}</dd>
    </dl>
    ${
      READONLY || !co
        ? ''
        : `<div style="margin-top:22px"><button class="btn btn-sm" type="button" data-exclude="${esc(c.key)}" data-to="${c.hidden === 'manual' ? '0' : '1'}">${c.hidden === 'manual' ? '다시 추적하기' : '이 회차를 추적에서 빼기'}</button>
    ${c.hidden && c.hidden !== 'manual' ? `<div class="footnote">설정의 ${c.hidden === 'org' ? '훈련기관 선택' : '과정명 키워드'} 때문에 숨겨진 회차입니다.</div>` : ''}</div>`
    }`;
  dr.setAttribute('aria-labelledby', 'drawerTitle');
  dr.hidden = false;
  $('#drawerBackdrop').hidden = false;

  const h = c.history || [];
  const series = [{ id: 'reg', name: '신청', color: isOther(co) ? 'var(--ink)' : co.color, points: h.map((r) => ({ x: r.d, y: r.reg })) }];
  if (h.some((r) => r.par || (web && r.par != null))) series.push({ id: 'par', name: '수강 확정', color: 'var(--ink-3)', points: h.map((r) => ({ x: r.d, y: r.par })) });
  Charts.line($('#drawerChart'), {
    series,
    title: '신청 인원 추이',
    height: 220,
    refLines: c.capacity ? [{ y: c.capacity, label: `정원 ${c.capacity}명` }] : [],
    emptyText: '이 회차는 아직 하루치 기록만 있습니다.',
  });
  dr.querySelector('[data-close]').focus();
}

function closeDrawer() {
  $('#drawer').hidden = true;
  $('#drawerBackdrop').hidden = true;
  Charts.hideTip();
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

/* ═════════ 설정 ═════════ */
function lowestFreeSlot(companies) {
  const used = new Set(companies.map((c) => c.slot).filter((x) => x != null));
  let s = 0;
  while (used.has(s)) s++;
  return s;
}

function renderSettings(v) {
  const cfg = S.data.config;
  if (!S.draft) {
    S.draft = JSON.parse(JSON.stringify({ ...cfg, companies: cfg.companies }));
  }
  const d = S.draft;
  const log = (S.data.meta && S.data.meta.log) || [];

  const companies = d.companies
    .map((c, idx) => {
      const orgs = (S.data.orgs && S.data.orgs[c.id]) || [];
      const color = slotColor(c.slot ?? 0);
      return `<div class="company-block" data-idx="${idx}">
        <div class="cb-head"><span class="dot" style="background:${color}"></span><span class="name">${esc(c.name || '새 기관')}</span>
          <label class="radio-inline"><input type="radio" name="own" data-own="${idx}" ${c.own ? 'checked' : ''}> 우리 회사</label>
          <button class="btn btn-sm btn-ghost btn-danger" type="button" data-remove="${idx}">삭제</button></div>
        <div class="form-grid">
          <label class="field">표시 이름<input type="text" data-f="name" value="${esc(c.name)}"></label>
          <label class="field">브랜드 · 과정명<input type="text" data-f="brand" value="${esc(c.brand || '')}" placeholder="예: KANT"></label>
          <label class="field">고용24 기관명 검색어<input type="text" data-f="keywords" value="${esc((c.keywords || []).join(', '))}"><span class="hint">쉼표로 여러 개. 훈련기관명에 이 글자가 들어간 과정을 모읍니다.</span></label>
          <label class="field">과정명 포함 키워드<input type="text" data-f="titleInclude" value="${esc((c.titleInclude || []).join(', '))}" placeholder="비우면 전체"><span class="hint">AI 캠퍼스 과정만 고를 때 사용</span></label>
          <label class="field">과정명 제외 키워드<input type="text" data-f="titleExclude" value="${esc((c.titleExclude || []).join(', '))}" placeholder="예: 내일배움캠프"></label>
        </div>
        ${orgs.length ? `<div class="org-list"><div class="small muted">찾은 훈련기관 (체크 해제하면 화면에서 뺍니다)</div>
          ${orgs.map((o) => `<label><input type="checkbox" data-org="${esc(o.id)}" ${(c.excludeOrgIds || []).includes(o.id) ? '' : 'checked'}> ${esc(o.name)} <span class="cnt">기관ID ${esc(o.id)} · ${o.courses}개 회차</span></label>`).join('')}</div>` : '<div class="footnote">아직 이 검색어로 찾은 훈련기관이 없습니다. 저장 후 수집하면 여기에 나옵니다.</div>'}
      </div>`;
    })
    .join('');

  const src = d.source || 'auto';
  const sourceCard = `<div class="card">
      <div class="card-head"><div><h2 class="card-title">데이터 출처</h2>
        <div class="card-sub">지금 쓰는 출처: <span class="source-now"><span class="mode-chip ${S.data.demo ? 'demo' : 'live'}">${esc(SOURCE_NAME[S.data.source] || '')}</span></span></div></div></div>
      <div class="source-options" role="radiogroup" aria-label="데이터 출처">
        ${SOURCE_OPTS.map(([k, l, desc]) => `<label class="source-opt"><input type="radio" name="source" value="${k}" ${src === k ? 'checked' : ''}><b>${l}</b><span class="d">${desc}</span></label>`).join('')}
      </div>
      <div class="footnote">공개 페이지 수집은 고용24 robots.txt 가 허용하는 경로(/hr/)만 읽고, 요청을 한 번에 하나씩 0.8초 간격으로 보냅니다. 첫 수집은 50건 안팎, 이후에는 모집 중인 회차 위주로 다시 봅니다. 고용24 이용약관은 과도한 자동 접근과 상업적 재가공·제3자 제공을 제한하므로 사내 참고용으로만 쓰세요. 담당자 연락처 같은 개인정보는 읽지 않습니다.</div>
    </div>`;

  const mk = S.data.market;
  const marketCard =
    S.data.source === 'web' && mk
      ? `<div class="card">
      <div class="card-head"><div><h2 class="card-title">전국 AI캠퍼스 훈련기관</h2>
        <div class="card-sub">${fmt(mk.orgs.length)}개 기관 · ${fmt(mk.courses)}개 과정 · 개강일 ${esc(mk.window[0].replace(/(\d{4})(\d{2})(\d{2})/, '$1.$2.$3'))} ~ ${esc(mk.window[1].replace(/(\d{4})(\d{2})(\d{2})/, '$1.$2.$3'))} · ${esc(fmtTime(mk.at))} 수집</div></div></div>
      <div class="market-scroll"><table class="data compact">
        <thead><tr><th>훈련기관</th><th class="num">과정</th><th class="num">회차</th><th>추적</th></tr></thead>
        <tbody>${mk.orgs
          .map((o) => {
            const co = o.companyId && S.byId[o.companyId];
            return `<tr><td>${esc(o.name)}</td><td class="num">${fmt(o.courses)}</td><td class="num">${fmt(o.cohorts)}</td>
              <td>${co ? `<span class="cell-company">${dot(co)}${esc(co.name)}</span>` : `<button class="btn btn-sm" type="button" data-track-org="${esc(o.name)}">추적 추가</button>`}</td></tr>`;
          })
          .join('')}</tbody>
      </table></div>
      <div class="footnote">"추적 추가"를 누르면 아래 추적 기관에 들어갑니다. 설정 저장 후 다음 수집부터 반영됩니다.</div>
    </div>`
      : '';

  v.innerHTML = `<div class="stack">
    ${sourceCard}
    ${marketCard}
    <div class="card">
      <div class="card-head"><div><h2 class="card-title">고용24 Open API 인증키</h2>
        <div class="card-sub">${cfg.hasKey ? `설정됨 (${esc(cfg.keyHint)})${cfg.keyFromEnv ? ' · 환경변수 WORK24_AUTH_KEY 사용 중' : ''}` : '없음 · 선택 사항입니다. 없으면 공개 페이지로 수집합니다'}</div></div></div>
      <div class="key-row">
        <input type="password" id="authKey" placeholder="${cfg.hasKey ? '바꿀 때만 새 인증키 입력' : '인증키 붙여넣기'}" autocomplete="off" spellcheck="false" aria-label="인증키">
        <button class="btn" type="button" id="testKey">연결 테스트</button>
        ${cfg.hasKey && !cfg.keyFromEnv ? '<button class="btn btn-ghost btn-danger" type="button" id="clearKey">인증키 지우기</button>' : ''}
        <span id="testResult" class="test-result"></span>
      </div>
      <div class="help" style="margin-top:12px">발급 방법
        <ol>
          <li>고용24에 <b>기업회원</b>으로 로그인합니다.</li>
          <li><a href="https://www.work24.go.kr/cm/e/a/0110/selectOpenApiSvcInfo.do?fullApiSvcId=000000000000000000000000000004" target="_blank" rel="noopener noreferrer">고객센터 › OPEN-API › 서비스 소개 및 신청</a>에서 <b>국민내일배움카드 훈련과정</b>을 신청합니다.</li>
          <li>승인되면 마이페이지의 인증키를 위 칸에 붙여넣고 저장합니다. 키는 이 PC의 config.json 에만 저장됩니다.</li>
        </ol>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2 class="card-title">수집 범위</h2><div class="card-sub">기간은 훈련 시작일(개강일) 기준입니다</div></div></div>
      <div class="form-grid">
        <div class="field">수집 사업 (공개 페이지)<div class="check-row">${(cfg.programCatalog || [])
          .map((p) => `<label><input type="checkbox" data-program-opt="${esc(p.id)}" ${(d.programs || ['aicampus']).includes(p.id) ? 'checked' : ''}> ${esc(p.name)}</label>`)
          .join('')}</div><span class="hint">K-디지털트레이닝 일반은 과정이 800개 넘게 있어 첫 수집이 40분쯤 걸립니다. 기초역량훈련은 회차가 수천 개라 권하지 않습니다</span></div>
        <label class="field">수집 기관 범위 (공개 페이지)<select id="marketScope"><option value="all" ${d.marketScope !== 'tracked' ? 'selected' : ''}>사업 안의 모든 기관 (순위 · 인기 과정용)</option><option value="tracked" ${d.marketScope === 'tracked' ? 'selected' : ''}>추적 기관만</option></select><span class="hint">모든 기관이면 순위 탭에서 전체 시장을 비교합니다. 개요 · 과정 목록은 어느 쪽이든 추적 기관만 보여 줍니다</span></label>
        <label class="field">훈련유형 (Open API)<select id="crseTracseSe">${TRAIN_TYPES.map(([k, l]) => `<option value="${k}" ${d.crseTracseSe === k ? 'selected' : ''}>${l}</option>`).join('')}</select><span class="hint">AI 캠퍼스는 K-디지털 트레이닝 안에 있습니다. 공개 페이지 모드는 AI캠퍼스 과정만 모읍니다</span></label>
        <label class="field">과거 몇 개월 개강분까지<input type="number" id="monthsBack" min="0" max="36" value="${d.monthsBack}"></label>
        <label class="field">앞으로 몇 개월 개강분까지<input type="number" id="monthsForward" min="0" max="18" value="${d.monthsForward}"></label>
        <label class="field">자동 새로고침 주기 (시간)<input type="number" id="refreshHours" min="0" max="168" value="${d.refreshHours}"><span class="hint">0이면 끔. 서버가 켜져 있을 때만 동작</span></label>
        <label class="field">수강·수료 인원 재조회 간격 (시간)<input type="number" id="scheduleMinHours" min="0" max="168" value="${d.scheduleMinHours}"><span class="hint">Open API 호출 수를 줄입니다. 새로고침 버튼은 무시. 공개 페이지는 모집 중 회차 3시간, 마감 회차 7일 간격</span></label>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div><h2 class="card-title">추적 기관</h2><div class="card-sub">최대 ${MAX_CO}곳 · 색은 기관에 고정됩니다 (9번째부터는 회색)</div></div>
        ${d.companies.length < MAX_CO ? '<button class="btn btn-sm" type="button" id="addCompany">+ 기관 추가</button>' : ''}</div>
      ${companies}
    </div>

    <div class="save-bar"><button class="btn" type="button" id="resetDraft">되돌리기</button><button class="btn btn-primary" type="button" id="saveSettings">설정 저장</button></div>

    <div class="card">
      <div class="card-head"><div><h2 class="card-title">수집 기록</h2><div class="card-sub">최근 30회</div></div></div>
      ${log.length ? `<div class="table-scroll"><table class="data compact"><thead><tr><th>시각</th><th>출처</th><th>결과</th><th class="num">회차</th><th class="num">요청</th><th class="num">오류</th><th class="num">소요</th><th>내용</th></tr></thead><tbody>
        ${log.map((l) => `<tr><td>${esc(fmtTime(l.at))}</td><td class="small">${l.source === 'web' ? '공개 페이지' : 'Open API'}</td><td>${l.ok ? '<span class="status good"><i aria-hidden="true">✓</i>성공</span>' : '<span class="status critical"><i aria-hidden="true">!</i>실패</span>'}</td><td class="num">${fmt(l.courses)}</td><td class="num">${fmt(l.calls)}</td><td class="num">${fmt(l.errorCount || 0)}</td><td class="num">${Math.round((l.durationMs || 0) / 1000)}초</td><td class="small">${esc(l.error || (l.errors || []).slice(0, 3).join(' / ') || '')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty small">아직 수집 기록이 없습니다.</div>'}
    </div>
  </div>`;
}

function readDraftFromForm() {
  const d = S.draft;
  for (const id of ['monthsBack', 'monthsForward', 'refreshHours', 'scheduleMinHours']) d[id] = Number($(`#${id}`).value);
  d.crseTracseSe = $('#crseTracseSe').value;
  const progs = $$('[data-program-opt]').filter((x) => x.checked).map((x) => x.dataset.programOpt);
  d.programs = progs.length ? progs : ['aicampus'];
  d.marketScope = $('#marketScope').value;
  const srcInput = $('input[name="source"]:checked');
  if (srcInput) d.source = srcInput.value;
  $$('.company-block').forEach((blk) => {
    const c = d.companies[Number(blk.dataset.idx)];
    const val = (f) => blk.querySelector(`[data-f="${f}"]`).value;
    const list = (f) => val(f).split(',').map((x) => x.trim()).filter(Boolean);
    c.name = val('name').trim();
    c.brand = val('brand').trim();
    c.keywords = list('keywords');
    c.titleInclude = list('titleInclude');
    c.titleExclude = list('titleExclude');
    c.excludeOrgIds = $$('[data-org]', blk).filter((x) => !x.checked).map((x) => x.dataset.org);
  });
  const own = $('input[name="own"]:checked');
  d.companies.forEach((c, i) => (c.own = own ? Number(own.dataset.own) === i : false));
}

async function saveSettings() {
  readDraftFromForm();
  const d = S.draft;
  if (d.companies.some((c) => !c.name)) return toast('기관 표시 이름을 비워둘 수 없습니다.');
  const body = {
    source: d.source,
    monthsBack: d.monthsBack,
    monthsForward: d.monthsForward,
    refreshHours: d.refreshHours,
    scheduleMinHours: d.scheduleMinHours,
    crseTracseSe: d.crseTracseSe,
    programs: d.programs,
    marketScope: d.marketScope,
    companies: d.companies,
  };
  const key = $('#authKey').value.trim();
  if (key) body.authKey = key;
  try {
    const r = await api('/api/config', { method: 'POST', body });
    S.draft = null;
    await load();
    toast(r.refreshing ? '저장했습니다. 고용24에서 수집을 시작합니다.' : '저장했습니다.');
    if (r.refreshing) poll();
  } catch (e) {
    toast(`저장 실패: ${e.message}`);
  }
}

/* ═════════ 새로고침 ═════════ */
async function doRefresh() {
  if (S.data && S.data.demo) {
    toast('데모 모드입니다. 설정에서 데이터 출처를 바꾸면 고용24 실제 데이터를 수집합니다.');
    setTab('settings');
    return;
  }
  try {
    await api('/api/refresh', { method: 'POST', body: { force: true } });
    poll();
  } catch (e) {
    toast(e.message);
  }
}

async function poll() {
  if (S.polling) return;
  S.polling = true;
  const btn = $('#refreshBtn');
  btn.disabled = true;
  const finish = () => {
    S.polling = false;
    btn.disabled = false;
    btn.textContent = '새로고침';
  };
  try {
    for (;;) {
      const st = await api('/api/status');
      if (!st.running) {
        finish();
        await load();
        const l = st.last;
        if (l) toast(l.ok ? `수집 완료 · ${l.courses}개 회차 · ${l.source === 'web' ? '페이지 요청' : 'API'} ${l.calls}회${l.errorCount ? ` · 오류 ${l.errorCount}건` : ''}` : `수집 실패: ${l.error}`);
        return;
      }
      btn.textContent = `${st.phase || '수집 중'} ${st.done ?? 0}${st.total != null ? `/${st.total}` : ''}`;
      await new Promise((r) => setTimeout(r, 1200));
    }
  } catch (e) {
    finish();
    toast(e.message);
  }
}

/* ═════════ 이벤트 ═════════ */
document.addEventListener('click', (e) => {
  const t = e.target;
  const tab = t.closest('[role="tab"]');
  if (tab) return setTab(tab.dataset.tab);

  const go = t.closest('[data-goto]');
  if (go) {
    if (go.dataset.phase) S.phase = go.dataset.phase;
    return setTab(go.dataset.goto);
  }

  if (t.closest('#refreshBtn')) return doRefresh();
  if (t.closest('[data-close]') || t.id === 'drawerBackdrop') return closeDrawer();

  const chip = t.closest('[data-company]');
  if (chip) {
    const id = chip.dataset.company;
    if (S.filters.off.has(id)) S.filters.off.delete(id);
    else S.filters.off.add(id);
    renderFilters();
    return renderView();
  }
  const per = t.closest('[data-period]');
  if (per) {
    S.filters.period = per.dataset.period;
    if (S.filters.period !== 'upcoming') S.filters.within = 0;
    renderFilters();
    return renderView();
  }
  const prog = t.closest('[data-program]');
  if (prog) {
    S.filters.program = prog.dataset.program;
    renderFilters();
    return renderView();
  }
  const within = t.closest('[data-within]');
  if (within) {
    S.filters.within = Number(within.dataset.within);
    S.rank.limit = 30;
    if (S.tab !== 'rank') renderFilters();
    return renderView();
  }
  // 순위 · 인기 탭 조건
  const rk = t.closest('[data-rank-scope], [data-rank-at], [data-rank-metric], [data-rank-group]');
  if (rk) {
    const ds = rk.dataset;
    if (ds.rankScope) {
      S.rank.scope = ds.rankScope;
      if (S.rank.scope !== 'upcoming') S.filters.within = 0;
    }
    if (ds.rankAt != null) S.rank.at = Number(ds.rankAt);
    if (ds.rankMetric) S.rank.metric = ds.rankMetric;
    if (ds.rankGroup) S.rank.group = ds.rankGroup;
    S.rank.limit = 30;
    S.rank.orgLimit = 20;
    return renderView();
  }
  const more = t.closest('[data-rank-more]');
  if (more) {
    if (more.dataset.rankMore === 'org') S.rank.orgLimit += 20;
    else S.rank.limit += 30;
    return renderView();
  }
  const met = t.closest('[data-metric]');
  if (met) {
    S.metric = met.dataset.metric;
    return renderView();
  }
  const ph = t.closest('#view [data-phase]');
  if (ph) {
    S.phase = ph.dataset.phase;
    return renderView();
  }
  const sc = t.closest('[data-scope]');
  if (sc) {
    S.ownScope = sc.dataset.scope;
    $$('[data-scope]').forEach((b) => b.setAttribute('aria-pressed', String(b === sc)));
    $('#funnel').innerHTML = funnelHtml(ownCourses());
    return;
  }
  const th = t.closest('th[data-sort]');
  if (th) {
    const k = th.dataset.sort;
    S.sort = S.sort.key === k ? { key: k, dir: -S.sort.dir } : { key: k, dir: COLS.find((c) => c.key === k).num ? -1 : 1 };
    return renderView();
  }
  if (t.closest('#toggleHidden')) {
    S.showHidden = !S.showHidden;
    return renderView();
  }
  if (t.closest('#exportCsv')) return exportCourses();
  if (t.closest('#csvTemplate')) return downloadTemplate();

  const open = t.closest('[data-open]');
  if (open) {
    e.preventDefault();
    return openDrawer(open.dataset.open);
  }
  const row = t.closest('#view tr[data-key], #view .up-item[data-key]');
  if (row && !t.closest('input, a, button')) return openDrawer(row.dataset.key);

  const ex = t.closest('[data-exclude]');
  if (ex) {
    api('/api/exclude', { method: 'POST', body: { key: ex.dataset.exclude, excluded: ex.dataset.to === '1' } })
      .then(async () => {
        closeDrawer();
        await load();
        toast(ex.dataset.to === '1' ? '추적에서 뺐습니다. 과정 목록의 "숨긴 회차 보기"로 되살릴 수 있습니다.' : '다시 추적합니다.');
      })
      .catch((err) => toast(err.message));
    return;
  }

  // 설정
  if (t.closest('#testKey')) {
    const out = $('#testResult');
    out.className = 'test-result';
    out.textContent = '확인 중…';
    api('/api/test-key', { method: 'POST', body: { authKey: $('#authKey').value.trim() } })
      .then((r) => {
        out.className = `test-result ${r.ok ? 'ok' : 'fail'}`;
        out.textContent = r.ok ? `연결 성공 · "${r.keyword}" 검색 결과 ${fmt(r.total)}건` : `실패: ${r.error}`;
      })
      .catch((err) => {
        out.className = 'test-result fail';
        out.textContent = `실패: ${err.message}`;
      });
    return;
  }
  if (t.closest('#clearKey')) {
    if (!confirm('저장된 인증키를 지울까요? 데이터 출처가 자동이면 공개 페이지 수집으로 바뀝니다. (수집해 둔 데이터는 남습니다)')) return;
    api('/api/config', { method: 'POST', body: { authKey: '' } })
      .then(async () => {
        S.draft = null;
        await load();
        toast('인증키를 지웠습니다.');
      })
      .catch((err) => toast(err.message));
    return;
  }
  const trackOrg = t.closest('[data-track-org]');
  if (trackOrg) {
    readDraftFromForm();
    if (S.draft.companies.length >= MAX_CO) return toast(`추적 기관은 ${MAX_CO}곳까지입니다. 하나를 지운 뒤 추가하세요.`);
    const name = trackOrg.dataset.trackOrg.replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\(재\)|재단법인|\(사\)|사단법인/g, '').trim() || trackOrg.dataset.trackOrg;
    S.draft.companies.push({ id: '', name, brand: '', keywords: [name], own: false, titleInclude: [], titleExclude: [], excludeOrgIds: [], slot: lowestFreeSlot(S.draft.companies) });
    renderSettings($('#view'));
    const blocks = $$('.company-block');
    if (blocks.length) blocks[blocks.length - 1].scrollIntoView({ block: 'center', behavior: 'smooth' });
    return toast(`"${name}"을(를) 추가했습니다. 설정 저장을 눌러야 반영됩니다.`);
  }
  if (t.closest('#addCompany')) {
    readDraftFromForm();
    S.draft.companies.push({ id: '', name: '새 기관', brand: '', keywords: [], own: false, titleInclude: [], titleExclude: [], excludeOrgIds: [], slot: lowestFreeSlot(S.draft.companies) });
    return renderSettings($('#view'));
  }
  const rm = t.closest('[data-remove]');
  if (rm) {
    readDraftFromForm();
    const c = S.draft.companies[Number(rm.dataset.remove)];
    if (!confirm(`"${c.name}" 기관을 추적 목록에서 뺄까요? 저장해야 반영됩니다.`)) return;
    S.draft.companies.splice(Number(rm.dataset.remove), 1);
    return renderSettings($('#view'));
  }
  if (t.closest('#resetDraft')) {
    S.draft = null;
    return renderSettings($('#view'));
  }
  if (t.closest('#saveSettings')) return saveSettings();
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'fSearch') {
    S.filters.q = e.target.value;
    renderView();
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'fCategory') {
    S.filters.category = t.value;
    return renderView();
  }
  if (t.matches('#view [data-field][data-key]')) return saveInternal(t);
  if (t.id === 'csvImport' && t.files[0]) {
    importInternal(t.files[0]);
    t.value = '';
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#drawer').hidden) return closeDrawer();
  if (e.key === 'Enter' && e.target.matches('#view tr[data-key], #view .up-item[data-key]')) openDrawer(e.target.dataset.key);
});

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (S.data && S.tab === 'overview') renderView();
  }, 200);
});

window.addEventListener('hashchange', () => {
  const t = location.hash.slice(1);
  if (TABS.includes(t) && t !== S.tab) setTab(t);
});

const initial = location.hash.slice(1);
if (TABS.includes(initial) && !(READONLY && initial === 'settings')) S.tab = initial;
load();
