'use strict';

/**
 * 고용24 Open API 클라이언트 (국민내일배움카드 훈련과정)
 *  - 310L01 목록      : 정원(yardMan), 수강신청인원(regCourseMan) 등
 *  - 310L02 과정/기관 : 주요 훈련과정 구분(trprTargetNm) 등
 *  - 310L03 훈련일정  : 모집정원(totFxnum), 수강인원(totParMks), 수강신청인원(totTrpCnt), 수료인원(finiCnt)
 * 명세: https://www.work24.go.kr/cm/e/a/0110/selectOpenApiSvcInfo.do
 *
 * 응답 JSON 구조가 공식 문서에 없어서, 응답 안에서 trprId 를 가진 객체를 찾아 행으로 씁니다.
 * JSON 으로 행을 못 찾으면 XML 로 한 번 더 요청합니다.
 */

const { toInt } = require('./util');

const BASE = 'https://www.work24.go.kr/cm/openApi/call/hr/';

class Work24Error extends Error {}

let callCount = 0;

function snakeToCamel(k) {
  if (!/^[A-Z0-9_]+$/.test(k)) return k;
  return k.toLowerCase().replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function normalizeKeys(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[snakeToCamel(k)] = v;
  return out;
}

function tryParseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** 문자열 안에 다시 JSON 이 들어있는 경우(구 HRD-Net 방식)까지 풀어줍니다. */
function unwrap(v) {
  if (typeof v === 'string') {
    const t = v.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      const p = tryParseJSON(t);
      if (p !== undefined) return unwrap(p);
    }
    return v;
  }
  if (Array.isArray(v)) return v.map(unwrap);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = unwrap(x);
    return o;
  }
  return v;
}

function collectRows(node, out = []) {
  if (Array.isArray(node)) {
    node.forEach((n) => collectRows(n, out));
  } else if (node && typeof node === 'object') {
    const n = normalizeKeys(node);
    if ('trprId' in n) {
      out.push(n);
    } else {
      Object.values(node).forEach((v) => collectRows(v, out));
    }
  }
  return out;
}

function findScalar(node, keys) {
  if (!node || typeof node !== 'object') return undefined;
  for (const [k, v] of Object.entries(node)) {
    if (keys.includes(k) && (typeof v === 'string' || typeof v === 'number')) return v;
  }
  for (const v of Object.values(node)) {
    if (v && typeof v === 'object') {
      const r = findScalar(v, keys);
      if (r !== undefined) return r;
    }
  }
  return undefined;
}

/** 310L02 처럼 trprId 행이 여러 블록에 흩어진 응답에서 원하는 키 하나를 찾습니다. */
function findField(node, camelKey) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findField(n, camelKey);
      if (r !== undefined) return r;
    }
    return undefined;
  }
  const n = normalizeKeys(node);
  if (camelKey in n && typeof n[camelKey] !== 'object') return n[camelKey];
  for (const v of Object.values(node)) {
    const r = findField(v, camelKey);
    if (r !== undefined) return r;
  }
  return undefined;
}

function decodeXml(s) {
  const t = String(s).trim();
  const cdata = t.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdata) return cdata[1];
  return t
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&');
}

function parseXml(text) {
  if (/<html[\s>]/i.test(text)) {
    throw new Work24Error('고용24가 HTML 페이지를 돌려줬습니다. 점검 중일 수 있습니다.');
  }
  const err = text.match(/<error>([\s\S]*?)<\/error>/);
  if (err) return { error: decodeXml(err[1]), total: null, rows: [], raw: null };
  const total = text.match(/<scn_cnt>([\s\S]*?)<\/scn_cnt>/);
  const rows = [];
  const flat = {};
  const blockRe = /<(scn_list|inst_base_info|inst_detail_info)>([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = blockRe.exec(text))) {
    const obj = {};
    const fieldRe = /<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>|<([A-Za-z0-9_]+)\s*\/>/g;
    let f;
    while ((f = fieldRe.exec(m[2]))) {
      if (f[3]) obj[f[3]] = '';
      else if (!f[2].includes('<') || /^\s*<!\[CDATA\[/.test(f[2])) obj[f[1]] = decodeXml(f[2]);
    }
    const n = normalizeKeys(obj);
    Object.assign(flat, n);
    if ('trprId' in n && m[1] === 'scn_list') rows.push(n);
  }
  return { error: null, total: total ? toInt(decodeXml(total[1])) : null, rows, raw: flat };
}

function parseBody(text) {
  const json = tryParseJSON(text);
  if (json !== undefined) {
    const data = unwrap(json);
    const error = findScalar(data, ['error']);
    const total = findScalar(data, ['scn_cnt', 'scnCnt', 'SCN_CNT', 'totalCount']);
    return { error: error ? String(error) : null, total: toInt(total), rows: collectRows(data), raw: data };
  }
  if (text.trim().startsWith('<')) return parseXml(text);
  throw new Work24Error('고용24 응답 형식을 알 수 없습니다.');
}

async function call(endpoint, params) {
  const url = new URL(BASE + endpoint);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  callCount++;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(25000) });
  } catch (e) {
    const why = e && e.name === 'TimeoutError' ? '응답 시간 초과' : (e && e.message) || '네트워크 오류';
    throw new Work24Error(`고용24 연결 실패: ${why}`);
  }
  const text = await res.text();
  if (!res.ok) throw new Work24Error(`고용24 HTTP ${res.status}`);
  const parsed = parseBody(text);
  if (parsed.error) throw new Work24Error(`고용24: ${parsed.error}`);
  return parsed;
}

/** JSON 으로 받되, 건수는 있는데 행을 못 찾으면 XML 로 다시 받습니다. */
async function callWithFallback(endpoint, params) {
  const r = await call(endpoint, { ...params, returnType: 'JSON' });
  if (r.rows.length === 0 && (r.total === null || r.total > 0)) {
    const x = await call(endpoint, { ...params, returnType: 'XML' });
    if (x.rows.length > 0 || x.total !== null) return x;
  }
  return r;
}

/** 310L01 훈련과정 목록. start/end 는 '훈련 시작일' 범위(YYYYMMDD). */
function listCourses({ authKey, start, end, orgName, crseTracseSe, pageNum = 1, pageSize = 100 }) {
  return callWithFallback('callOpenApiSvcInfo310L01.do', {
    authKey,
    outType: '1',
    pageNum,
    pageSize,
    srchTraStDt: start,
    srchTraEndDt: end,
    sort: 'ASC',
    sortCol: '2',
    crseTracseSe,
    srchTraOrganNm: orgName,
  });
}

/** 310L03 훈련일정: 회차별 모집정원 · 수강인원 · 수강신청인원 · 수료인원 */
function courseSchedule({ authKey, trprId, trprDegr, torgId }) {
  return callWithFallback('callOpenApiSvcInfo310L03.do', {
    authKey,
    outType: '2',
    srchTrprId: trprId,
    srchTrprDegr: trprDegr,
    srchTorgId: torgId,
  });
}

/** 310L02 과정/기관정보: 주요 훈련과정 구분명 등 (과정당 한 번만 호출) */
async function courseDetail({ authKey, trprId, trprDegr, torgId }) {
  const params = { authKey, outType: '2', srchTrprId: trprId, srchTrprDegr: trprDegr, srchTorgId: torgId };
  let r = await call('callOpenApiSvcInfo310L02.do', { ...params, returnType: 'JSON' });
  let src = r.raw;
  if (findField(src, 'trprNm') === undefined) {
    r = await call('callOpenApiSvcInfo310L02.do', { ...params, returnType: 'XML' });
    src = r.raw;
  }
  return {
    targetName: findField(src, 'trprTargetNm') ?? '',
    target: findField(src, 'trprTarget') ?? '',
    totalHours: toInt(findField(src, 'trtm')),
    totalDays: toInt(findField(src, 'trDcnt')),
    homepage: findField(src, 'hpAddr') ?? '',
    ncsName: findField(src, 'ncsNm') ?? '',
  };
}

function getCallCount() {
  return callCount;
}

module.exports = { listCourses, courseSchedule, courseDetail, getCallCount, Work24Error, parseBody };
