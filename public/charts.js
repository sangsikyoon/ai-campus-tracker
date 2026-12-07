'use strict';

/**
 * 가벼운 SVG 라인 차트 (외부 라이브러리 없음)
 *  - 2px 선, 끝점 r=4 + 표면색 링, 헤어라인 그리드, 단일 y축
 *  - 2개 이상 시리즈면 범례, 4개 이하이고 겹치지 않으면 끝 라벨
 *  - 마우스/키보드 크로스헤어 + 툴팁, 표로 보기
 */
window.Charts = (function () {
  const NS = 'http://www.w3.org/2000/svg';

  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'style') Object.assign(e.style, v);
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v);
    }
    if (parent) parent.appendChild(e);
    return e;
  }

  function niceStep(raw) {
    if (raw <= 0) return 1;
    const exp = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / exp;
    const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return nf * exp;
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  const shortDate = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

  function tooltip() {
    return document.getElementById('tooltip');
  }

  function showTip(html, clientX, clientY) {
    const t = tooltip();
    t.innerHTML = html;
    t.hidden = false;
    const r = t.getBoundingClientRect();
    let x = clientX + 14;
    let y = clientY + 14;
    if (x + r.width > window.innerWidth - 8) x = clientX - r.width - 14;
    if (y + r.height > window.innerHeight - 8) y = clientY - r.height - 14;
    t.style.left = `${Math.max(8, x)}px`;
    t.style.top = `${Math.max(8, y)}px`;
  }

  function hideTip() {
    tooltip().hidden = true;
  }

  /**
   * opts: { series:[{id,name,color,points:[{x:'YYYY-MM-DD', y}]}], format, height, refLines:[{y,label}], emptyText, title }
   */
  function line(container, opts) {
    const series = opts.series || [];
    const format = opts.format || ((v) => v.toLocaleString('ko-KR'));
    container.innerHTML = '';
    container.classList.add('chart');

    const dates = [...new Set(series.flatMap((s) => s.points.filter((p) => p.y != null).map((p) => p.x)))].sort();
    if (dates.length < 2) {
      const empty = document.createElement('div');
      empty.className = 'chart-empty';
      empty.textContent = opts.emptyText || '추이를 그리려면 2일 이상 수집된 데이터가 필요합니다.';
      container.appendChild(empty);
      return;
    }

    if (series.length >= 2) {
      const lg = document.createElement('div');
      lg.className = 'legend';
      lg.innerHTML = series.map((s) => `<span class="lg-item"><i class="lg-key" style="background:${s.color}"></i>${esc(s.name)}</span>`).join('');
      container.appendChild(lg);
    }

    const width = Math.max(320, container.clientWidth || 640);
    const height = opts.height || 260;
    const lastVals = series.map((s) => {
      const pts = s.points.filter((p) => p.y != null);
      return pts[pts.length - 1];
    });
    const wantLabels = series.length <= 4;
    const m = { t: 12, r: wantLabels ? 112 : 20, b: 28, l: 44 };
    const iw = width - m.l - m.r;
    const ih = height - m.t - m.b;

    const allY = series.flatMap((s) => s.points.map((p) => p.y).filter((v) => v != null));
    (opts.refLines || []).forEach((r) => allY.push(r.y));
    const maxY = Math.max(1, ...allY);
    const step = niceStep(maxY / 4);
    const yMax = Math.ceil((maxY * 1.04) / step) * step;

    const t0 = Date.parse(dates[0]);
    const t1 = Date.parse(dates[dates.length - 1]);
    const X = (d) => m.l + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * iw;
    const Y = (v) => m.t + ih - (v / yMax) * ih;

    const svg = svgEl('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', tabindex: '0', 'aria-label': opts.title || '추이 차트' }, container);
    svg.classList.add('chart-svg');

    // 그리드 + y 눈금
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      const y = Y(v);
      svgEl('line', { x1: m.l, x2: m.l + iw, y1: y, y2: y, class: v === 0 ? 'axis' : 'grid' }, svg);
      svgEl('text', { x: m.l - 8, y: y + 4, class: 'tick', 'text-anchor': 'end', text: format(v) }, svg);
    }
    // x 눈금 (최대 6개)
    const nTicks = Math.min(6, dates.length);
    const used = new Set();
    for (let i = 0; i < nTicks; i++) {
      const idx = Math.round((i * (dates.length - 1)) / (nTicks - 1 || 1));
      if (used.has(idx)) continue;
      used.add(idx);
      const d = dates[idx];
      const anchor = i === 0 ? 'start' : i === nTicks - 1 ? 'end' : 'middle';
      svgEl('text', { x: X(d), y: m.t + ih + 18, class: 'tick', 'text-anchor': anchor, text: shortDate(d) }, svg);
    }

    // 기준선 (예: 정원)
    for (const r of opts.refLines || []) {
      const y = Y(r.y);
      svgEl('line', { x1: m.l, x2: m.l + iw, y1: y, y2: y, class: 'ref' }, svg);
      svgEl('text', { x: m.l + iw - 4, y: y - 6, class: 'tick', 'text-anchor': 'end', text: r.label }, svg);
    }

    // 선
    for (const s of series) {
      const pts = s.points.filter((p) => p.y != null);
      if (!pts.length) continue;
      const dAttr = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
      svgEl('path', { d: dAttr, class: 'series-line', style: { stroke: s.color } }, svg);
      const last = pts[pts.length - 1];
      svgEl('circle', { cx: X(last.x), cy: Y(last.y), r: 4, class: 'series-dot', style: { fill: s.color } }, svg);
    }

    // 끝 라벨: 서로 16px 이상 떨어져 있을 때만 (겹치면 범례·툴팁에 맡김)
    if (wantLabels) {
      const labels = series
        .map((s, i) => (lastVals[i] ? { s, y: Y(lastVals[i].y), v: lastVals[i].y, x: X(lastVals[i].x) } : null))
        .filter(Boolean)
        .sort((a, b) => a.y - b.y);
      const collide = labels.some((l, i) => i > 0 && l.y - labels[i - 1].y < 16);
      if (!collide) {
        for (const l of labels) {
          const txt = svgEl('text', { x: l.x + 10, y: l.y + 4, class: 'end-label' }, svg);
          svgEl('tspan', { class: 'end-name', text: series.length > 1 ? `${l.s.name} ` : '' }, txt);
          svgEl('tspan', { class: 'end-value', text: format(l.v) }, txt);
        }
      }
    }

    // 크로스헤어
    const cross = svgEl('line', { y1: m.t, y2: m.t + ih, class: 'crosshair', visibility: 'hidden' }, svg);
    const focusDots = series.map((s) => svgEl('circle', { r: 4, class: 'series-dot', visibility: 'hidden', style: { fill: s.color } }, svg));
    const hit = svgEl('rect', { x: m.l, y: m.t, width: iw, height: ih, fill: 'transparent' }, svg);
    let cur = -1;

    function valueOn(s, d) {
      const p = s.points.find((q) => q.x === d);
      return p ? p.y : null;
    }

    function focus(idx, clientX, clientY) {
      cur = Math.max(0, Math.min(dates.length - 1, idx));
      const d = dates[cur];
      const x = X(d);
      cross.setAttribute('x1', x);
      cross.setAttribute('x2', x);
      cross.setAttribute('visibility', 'visible');
      const rows = [];
      series.forEach((s, i) => {
        const v = valueOn(s, d);
        if (v == null) {
          focusDots[i].setAttribute('visibility', 'hidden');
          return;
        }
        focusDots[i].setAttribute('cx', x);
        focusDots[i].setAttribute('cy', Y(v));
        focusDots[i].setAttribute('visibility', 'visible');
        rows.push({ s, v });
      });
      rows.sort((a, b) => b.v - a.v);
      const html =
        `<div class="tip-title">${d}</div>` +
        rows.map((r) => `<div class="tip-row"><i class="lg-key" style="background:${r.s.color}"></i><span>${esc(r.s.name)}</span><b>${format(r.v)}</b></div>`).join('');
      if (clientX == null) {
        const box = svg.getBoundingClientRect();
        clientX = box.left + x;
        clientY = box.top + m.t + 10;
      }
      showTip(html, clientX, clientY);
    }

    function blur() {
      cross.setAttribute('visibility', 'hidden');
      focusDots.forEach((f) => f.setAttribute('visibility', 'hidden'));
      hideTip();
    }

    hit.addEventListener('pointermove', (e) => {
      const box = svg.getBoundingClientRect();
      const px = ((e.clientX - box.left) / box.width) * width;
      let best = 0;
      let bestD = Infinity;
      dates.forEach((d, i) => {
        const dist = Math.abs(X(d) - px);
        if (dist < bestD) {
          bestD = dist;
          best = i;
        }
      });
      focus(best, e.clientX, e.clientY);
    });
    hit.addEventListener('pointerleave', blur);
    svg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        focus((cur < 0 ? dates.length - 1 : cur) + (e.key === 'ArrowRight' ? 1 : -1));
      } else if (e.key === 'Escape') blur();
    });
    svg.addEventListener('focus', () => focus(cur < 0 ? dates.length - 1 : cur));
    svg.addEventListener('blur', blur);

    // 표로 보기
    const det = document.createElement('details');
    det.className = 'table-view';
    const head = `<tr><th>날짜</th>${series.map((s) => `<th class="num">${esc(s.name)}</th>`).join('')}</tr>`;
    const body = [...dates]
      .reverse()
      .map((d) => `<tr><td>${d}</td>${series.map((s) => { const v = valueOn(s, d); return `<td class="num">${v == null ? '–' : format(v)}</td>`; }).join('')}</tr>`)
      .join('');
    det.innerHTML = `<summary>표로 보기</summary><div class="table-scroll"><table class="data compact"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
    container.appendChild(det);
  }

  return { line, showTip, hideTip };
})();
