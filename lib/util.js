'use strict';

const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function pad(n) {
  return String(n).padStart(2, '0');
}

/** 로컬(서버) 시간 기준 YYYY-MM-DD */
function ymd(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** YYYY-MM-DD → YYYYMMDD (고용24 요청 파라미터 형식) */
function compact(dateStr) {
  return String(dateStr).replace(/-/g, '');
}

function addMonths(dateStr, months) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  return ymd(dt);
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + days));
}

/** '2026-08-05' / '20260805' / '2026.08.05' → '2026-08-05' */
function normDate(v) {
  if (!v) return null;
  const digits = String(v).replace(/[^0-9]/g, '');
  if (digits.length < 8) return null;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

function toInt(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s));
}

function toFloat(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/,/g, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { ROOT, ymd, compact, addMonths, addDays, normDate, toInt, toFloat, sleep };
