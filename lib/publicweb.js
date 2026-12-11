'use strict';

/**
 * 고용24 공개 페이지 수집 (인증키 불필요)
 *  - 목록: K-디지털 훈련 검색에 사업(훈련유형) 필터를 걸어 전국 과정을 받음. 기본은 "K-디지털트레이닝(AI캠퍼스)"(kdgtal_tgcr_ai_cam_yn)
 *  - 상세: 회차별 "수강확정인원 / 수강신청인원 / 모집인원"과 모집상태
 *
 * robots.txt 상 /hr/ 경로는 허용되어 있습니다. 다만 이용약관(제14조의2)은 과도한 트래픽을 일으키는
 * 자동 접근을 제한할 수 있다고 정하고 있으므로 요청은 순차로, 사이에 간격을 두고 보냅니다.
 * 페이지 HTML 구조가 바뀌면 파싱이 깨질 수 있습니다. 그때는 오류로 알려줍니다.
 */

const { sleep } = require('./util');

const BASE = 'https://www.work24.go.kr';
const UA = 'ai-campus-tracker/1.0 (internal monitoring; low-volume)';
const PAGE_ROWS = 100;
const GAP_MS = 800;

class WebError extends Error {}

let requestCount = 0;

async function get(url) {
  requestCount++;
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(30000) });
  } catch (e) {
    const why = e && e.name === 'TimeoutError' ? '응답 시간 초과' : (e && e.message) || '네트워크 오류';
    throw new WebError(`고용24 연결 실패: ${why}`);
  }
  if (!res.ok) throw new WebError(`고용24 HTTP ${res.status}`);
  return res.text();
}

const ymdDash = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

const AI_CAMPUS_FILTER = 'kdgtal_tgcr_ai_cam_yn|K-디지털트레이닝(AI캠퍼스)';

function listUrl(start, end, page, filter = AI_CAMPUS_FILTER) {
  const p = new URLSearchParams({
    dghtSe: 'A',
    traingMthCd: 'A',
    startDate: start,
    endDate: end,
    startDate_datepicker: ymdDash(start),
    endDate_datepicker: ymdDash(end),
    pageSize: String(PAGE_ROWS),
    pageRow: String(PAGE_ROWS),
    pageIndex: String(page),
    orderBy: 'ASC',
    orderKey: '2',
    pageOrder: '2ASC',
    currentTab: '1',
    totamtSuptYn: 'A',
    keywordTrngNm: '',
    keywordType: '1',
    area: '00|전국 전체',
    srchType: 'all_type',
    crseTracseSe: 'A|디지털신기술분야 전체',
    crseTracseSeKDT: filter,
    pageId: '6',
    programMenuIdentification: 'EBG020000000313',
    action: 'trnnCrsInf2Post.do',
  });
  return `${BASE}/hr/a/a/1100/trnnCrsInf2.do?${p.toString()}`;
}

function detailUrl({ tracseId, degr, crseTracseSe, orgId }) {
  const p = new URLSearchParams({ tracseId, tracseTme: String(degr), crseTracseSe: crseTracseSe || 'C0061', trainstCstmrId: orgId });
  return `${BASE}/hr/a/a/3100/selectTracseDetl.do?${p.toString()}`;
}

function text(s) {
  return String(s)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTotal(html) {
  const m = text(html).match(/총\s*([\d,]+)\s*건/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/** 목록 HTML → 과정(대표 회차 + 다른 회차) 배열 */
function parseList(html) {
  const chunks = html.split(/<div class="list" data-tracseid=/).slice(1);
  return chunks
    .map((ch) => {
      const tracseId = (ch.match(/^"([^"]+)"/) || [])[1];
      const org = ch.match(/fn_viewTrainstInfo\('[^']*','[^']*','([^']*)','([^']*)'\)"\s*>([\s\S]*?)<\/a>/);
      const title = ch.match(/fn_viewTracseInfo\([^)]*\);"\s*>([\s\S]*?)<\/a>/);
      const tag = ch.match(/<span class="clr_blue fw600">([\s\S]*?)<\/span>/);
      const plain = text(ch);
      const dates = plain.match(/(\d{4}-\d{2}-\d{2}) ~ (\d{4}-\d{2}-\d{2}) \((\d+)회차\)/);
      const status = ch.match(/<span class="t3_sb" style="color:[^"]*">\s*([^<]+?)\s*<\/span>/);
      const others = [
        ...ch.matchAll(
          /data-tgcr_id\s*=\s*"([^"]+)"\s*data-tgcr_tme\s*=\s*"([^"]+)"\s*data-crse_trng_crse_se\s*=\s*"([^"]*)"\s*data-trin_cstm_id\s*=\s*"([^"]+)"\s*>\s*\d+회차\s*(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/g,
        ),
      ].map((m) => ({ tracseId: m[1], degr: m[2], crseTracseSe: m[3], orgId: m[4], start: m[5], end: m[6], status: null }));
      if (!tracseId || !org || !title) return null;
      return {
        tracseId,
        degr: dates ? dates[3] : (ch.match(/data-tracsetme="([^"]+)"/) || [])[1],
        orgId: org[1],
        crseTracseSe: org[2],
        orgName: text(org[3]),
        title: text(title[1]),
        tag: tag ? text(tag[1]) : '',
        start: dates ? dates[1] : null,
        end: dates ? dates[2] : null,
        status: status ? status[1].trim() : null,
        others,
      };
    })
    .filter(Boolean);
}

/** 상세 HTML → 회차 인원 */
function parseDetail(html) {
  const t = text(html);
  const m = t.match(/수강확정인원\s*([\d,]+)\s*명\s*\/\s*수강신청인원\s*([\d,]+)\s*명\s*\/\s*모집인원\s*([\d,]+)\s*명\s*([가-힣]+)?/);
  if (!m) return null;
  const n = (s) => Number(String(s).replace(/,/g, ''));
  const empl = t.match(/훈련과정별 취업률\s*([\d.]+%|[가-힣]+)/);
  const type = t.match(/훈련유형\s+(.+?)\s+훈련기간/);
  const addr = t.match(/훈련실시장소 및 담당자\s*주소\s*(.+?)\s*지도 보기/);
  return {
    confirmed: n(m[1]),
    applied: n(m[2]),
    capacity: n(m[3]),
    status: m[4] && /모집|마감|예정|종료/.test(m[4]) ? m[4] : null,
    emplRateCourse: empl ? empl[1] : '',
    trainType: type ? type[1].trim() : '',
    address: addr ? addr[1].trim() : '',
  };
}

/** 사업 하나의 전국 과정 목록 (훈련 시작일 start~end, YYYYMMDD). filter = 고용24 훈련유형 필터 값 */
async function listCourses({ start, end, filter = AI_CAMPUS_FILTER, onPage } = {}) {
  const items = [];
  let total = null;
  for (let page = 1; page <= 20; page++) {
    const html = await get(listUrl(start, end, page, filter));
    if (/<html[\s>]/i.test(html) === false) throw new WebError('고용24 응답이 HTML이 아닙니다.');
    if (page === 1) total = parseTotal(html);
    const rows = parseList(html);
    items.push(...rows);
    if (onPage) onPage(page, items.length, total);
    if (rows.length < PAGE_ROWS || (total !== null && items.length >= total)) break;
    await sleep(GAP_MS);
  }
  return { total, items };
}

const listAiCampus = (opts = {}) => listCourses({ ...opts, filter: AI_CAMPUS_FILTER });

async function cohortDetail(cohort) {
  const html = await get(detailUrl(cohort));
  return parseDetail(html);
}

function getRequestCount() {
  return requestCount;
}

module.exports = { listCourses, listAiCampus, cohortDetail, detailUrl, parseList, parseDetail, parseTotal, getRequestCount, WebError, GAP_MS };
