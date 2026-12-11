'use strict';

/**
 * AI 캠퍼스 모집 트래커 - 로컬 서버
 *   node server.js  →  http://localhost:4300
 * 외부 패키지 없이 Node 18+ 내장 모듈만 씁니다.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT } = require('./lib/util');
const { loadConfig, saveConfig, publicConfig, effectiveSource } = require('./lib/config');
const store = require('./lib/store');
const collector = require('./lib/collector');
const { buildState: buildStateWith } = require('./lib/state');

const PORT = Number(process.env.PORT) || 4300;
const HOST = '127.0.0.1';
const PUBLIC = path.join(ROOT, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function buildState() {
  return buildStateWith(collector.getStatus());
}

function send(res, code, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(code, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readJson(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('요청이 너무 큽니다.'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('JSON 형식이 아닙니다.'));
      }
    });
    req.on('error', reject);
  });
}

/** 로컬 전용 도구: 다른 사이트에서 들어오는 요청(DNS 리바인딩·CSRF)을 막습니다. */
function isLocalRequest(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) return false;
  const origin = req.headers.origin;
  if (req.method !== 'GET' && origin) {
    try {
      const o = new URL(origin);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(o.hostname)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function startRefresh(force) {
  collector.refresh({ force }).catch((e) => console.error('[수집 실패]', e.message));
}

async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  switch (route) {
    case 'GET /api/state':
      return send(res, 200, buildState());

    case 'GET /api/status':
      return send(res, 200, collector.getStatus());

    case 'POST /api/refresh': {
      const cfg = loadConfig();
      if (effectiveSource(cfg) === 'demo') return send(res, 400, { error: '데모 모드에서는 수집하지 않습니다. 설정에서 데이터 출처를 바꾸세요.' });
      const body = await readJson(req);
      startRefresh(!!body.force);
      return send(res, 202, { started: true });
    }

    case 'POST /api/config': {
      const body = await readJson(req);
      const before = loadConfig();
      const patch = {};
      for (const k of ['source', 'refreshHours', 'monthsBack', 'monthsForward', 'crseTracseSe', 'scheduleMinHours', 'programs', 'marketScope', 'companies']) {
        if (body[k] !== undefined) patch[k] = body[k];
      }
      if (typeof body.authKey === 'string') patch.authKey = body.authKey;
      const cfg = saveConfig(patch);
      const src = effectiveSource(cfg);
      const sourceChanged = effectiveSource(before) !== src;
      const scopeChanged =
        JSON.stringify(before.companies.map((c) => c.keywords)) !== JSON.stringify(cfg.companies.map((c) => c.keywords)) ||
        (src === 'api' && before.crseTracseSe !== cfg.crseTracseSe) ||
        (src === 'web' && (before.programs.join() !== cfg.programs.join() || before.marketScope !== cfg.marketScope)) ||
        before.monthsBack !== cfg.monthsBack ||
        before.monthsForward !== cfg.monthsForward;
      const refreshing = src !== 'demo' && (sourceChanged || scopeChanged) && !collector.getStatus().running;
      if (refreshing) startRefresh(false);
      return send(res, 200, { ok: true, config: publicConfig(cfg), refreshing });
    }

    case 'POST /api/test-key': {
      const body = await readJson(req);
      const key = String(body.authKey || '').trim() || loadConfig().authKey;
      if (!key) return send(res, 400, { ok: false, error: '인증키를 입력하세요.' });
      try {
        const r = await collector.testKey(key);
        return send(res, 200, { ok: true, ...r });
      } catch (e) {
        return send(res, 200, { ok: false, error: e.message });
      }
    }

    case 'POST /api/exclude': {
      const body = await readJson(req);
      if (!body.key) return send(res, 400, { error: 'key 가 필요합니다.' });
      store.setExcluded(String(body.key), !!body.excluded);
      return send(res, 200, { ok: true });
    }

    case 'POST /api/internal': {
      const body = await readJson(req);
      if (!body.key) return send(res, 400, { error: 'key 가 필요합니다.' });
      const list = store.setInternal(String(body.key), body);
      return send(res, 200, { ok: true, internal: list });
    }

    case 'POST /api/internal/import': {
      const body = await readJson(req);
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, 2000) : [];
      let saved = 0;
      for (const r of rows) {
        if (!r.key) continue;
        store.setInternal(String(r.key), r);
        saved++;
      }
      return send(res, 200, { ok: true, saved });
    }

    default:
      return send(res, 404, { error: '없는 API 입니다.' });
  }
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    if (!isLocalRequest(req)) return send(res, 403, { error: '로컬에서만 쓸 수 있습니다.' });
    try {
      await handleApi(req, res, url);
    } catch (e) {
      console.error(e);
      send(res, 500, { error: e.message || '서버 오류' });
    }
    return;
  }
  if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
  serveStatic(req, res, url);
});

// 자동 새로고침: 10분마다 확인해서 주기가 지났으면 수집
function maybeAutoRefresh() {
  const cfg = loadConfig();
  const src = effectiveSource(cfg);
  if (src === 'demo' || !cfg.refreshHours) return;
  const last = store.load().meta.lastRefresh;
  // 출처를 바꾼 뒤 첫 수집도 바로 함
  const due = !last || last.source !== src || Date.now() - Date.parse(last.at) >= cfg.refreshHours * 3600e3;
  if (due && !collector.getStatus().running) startRefresh(false);
}

const SOURCE_LABEL = {
  api: '고용24 Open API (인증키)',
  web: '고용24 공개 페이지 (인증키 없음, AI캠퍼스 과정)',
  demo: '데모 데이터',
};

server.listen(PORT, HOST, () => {
  const cfg = loadConfig();
  console.log('');
  console.log('  AI 캠퍼스 모집 트래커');
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  데이터 출처: ${SOURCE_LABEL[effectiveSource(cfg)]}`);
  console.log('  종료하려면 Ctrl + C');
  console.log('');
  setTimeout(maybeAutoRefresh, 3000);
  setInterval(maybeAutoRefresh, 10 * 60 * 1000);
});
