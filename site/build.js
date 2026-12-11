'use strict';

/**
 * 공개 사이트(GitHub Pages) 만들기
 *
 *   node site/build.js               고용24 공개 페이지 수집 → site/data/store.json 갱신 → site/dist/ 생성
 *   node site/build.js --no-collect  수집 없이 지금 데이터로 site/dist/ 만 생성
 *
 * 로컬 앱(data/, config.json)과 따로 site/data/store.json · site/config.json 을 씁니다.
 * 그래서 로컬에 넣은 내부 집계나 인증키는 사이트에 들어가지 않습니다.
 * 수집에 실패해도 그 전 데이터로 사이트는 만들고, GitHub Actions 에는 collected=failed 를 남깁니다.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(__dirname, 'dist');

// lib/ 를 불러오기 전에 설정해야 합니다
process.env.TRACKER_DATA_DIR = path.join(__dirname, 'data');
process.env.TRACKER_CONFIG = path.join(__dirname, 'config.json');
delete process.env.WORK24_AUTH_KEY; // 공개 사이트는 인증키 없이 공개 페이지로만 수집

const collector = require('../lib/collector');
const { buildState } = require('../lib/state');

function replaceOnce(text, from, to) {
  if (!text.includes(from)) throw new Error(`share/index.html 에서 "${from.slice(0, 40)}" 를 찾지 못했습니다.`);
  return text.replace(from, to);
}

function pageHtml() {
  let html = fs.readFileSync(path.join(ROOT, 'share/index.html'), 'utf8');
  html = replaceOnce(html, '<script src="share.js"></script>', '<script src="loader.js"></script>');
  html = replaceOnce(html, '<meta name="viewport"', '<meta name="robots" content="noindex">\n  <meta name="viewport"');
  html = replaceOnce(
    html,
    '사내 참고용이며 외부 공유는 하지 마세요. 숫자는 수집 시점 기준입니다.',
    '6시간마다 자동으로 모아 보여 주는 비공식 집계이며, 숫자는 수집 시점 기준입니다.',
  );
  return html;
}

/** 사이트에 올릴 상태: 대시보드가 쓰는 것만 남깁니다 */
function publicState(s) {
  const last = (s.meta && s.meta.lastRefresh) || null;
  return {
    demo: false,
    source: s.source,
    today: s.today,
    generatedAt: new Date().toISOString(),
    config: {
      companies: s.config.companies.map((c) => ({
        id: c.id,
        name: c.name,
        brand: c.brand,
        own: c.own,
        slot: c.slot,
        keywords: c.keywords,
        titleInclude: [],
        titleExclude: [],
        excludeOrgIds: [],
      })),
      crseTracseSe: s.config.crseTracseSe,
      programs: s.config.programs,
      programList: s.config.programList,
      marketScope: s.config.marketScope,
      effectiveSource: s.source,
    },
    meta: { lastRefresh: last, log: last ? [last] : [] },
    status: { running: false },
    courses: s.courses.map((c) => ({ ...c, internal: [] })),
    orgs: {},
    market: s.market,
  };
}

function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function main() {
  const collect = !process.argv.includes('--no-collect');
  let collected = 'skipped';

  if (collect) {
    try {
      const { last } = await collector.refresh({ force: false });
      collected = last && last.ok ? 'ok' : 'failed';
      console.log(`수집: ${last.ok ? '성공' : '실패'} · 요청 ${last.calls}건 · 회차 ${last.courses}개 · 오류 ${last.errorCount || 0}건 · ${Math.round(last.durationMs / 1000)}초`);
      if (!last.ok) console.log(`  사유: ${last.error}`);
      for (const e of (last.errors || []).slice(0, 5)) console.log(`  - ${typeof e === 'string' ? e : JSON.stringify(e)}`);
    } catch (e) {
      collected = 'failed';
      console.log(`수집 중 오류: ${e.message}`);
    }
  }

  const state = buildState();
  if (state.demo) throw new Error('site/config.json 의 source 가 demo 입니다. web 으로 바꾸세요.');

  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
  fs.writeFileSync(path.join(DIST, 'index.html'), pageHtml(), 'utf8');
  for (const f of ['app.js', 'charts.js', 'style.css']) fs.copyFileSync(path.join(ROOT, 'public', f), path.join(DIST, f));
  fs.copyFileSync(path.join(__dirname, 'loader.js'), path.join(DIST, 'loader.js'));
  fs.writeFileSync(path.join(DIST, 'data/state.json'), JSON.stringify(publicState(state)), 'utf8');
  fs.writeFileSync(path.join(DIST, '.nojekyll'), '');

  const kb = Math.round(fs.statSync(path.join(DIST, 'data/state.json')).size / 1024);
  console.log(`사이트: ${path.relative(ROOT, DIST)} · 회차 ${state.courses.length}개 · state.json ${kb}KB`);
  setOutput('collected', collected);
}

main().catch((e) => {
  console.error(`오류: ${e.message}`);
  process.exit(1);
});
