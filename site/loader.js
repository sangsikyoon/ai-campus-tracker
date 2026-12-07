'use strict';

/**
 * 공개 사이트(GitHub Pages)용 데이터 로더. 같은 폴더의 data/state.json 을 읽습니다.
 * site/build.js 가 6시간마다 이 파일을 새로 만듭니다.
 */
window.SHARE_MODE = true;
window.SHARE_STALE_HINT = '자동 수집(GitHub Actions)이 멈췄거나 실패했을 수 있습니다.';

window.loadShareState = async function () {
  const r = await fetch('data/state.json', { cache: 'no-store' });
  if (!r.ok) throw new Error(`데이터 파일을 읽지 못했습니다 (${r.status}).`);
  const state = await r.json();
  // D-day 계산은 보는 사람의 오늘 날짜 기준
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  state.today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return state;
};
