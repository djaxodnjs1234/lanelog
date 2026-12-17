// 공유 이미지: 주간·월간 기록을 인스타그램·카카오톡·블로그에 올리기 좋은 그림(1080×1350, 4:5)으로 그린다.
// 화면이 다크 모드여도 이미지는 늘 밝은 색으로 그린다. 그릴 숫자(날짜별 합계)만 받는다.
import { STROKES, WEEKDAY_NAMES, addDays, weekday } from './store.js';

const W = 1080, H = 1350, PAD = 72;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
const C = {
  ink: '#132b29', ink2: '#3f5753', muted: '#6c817c', faint: '#a9b8b3',
  primary: '#19765e', softInk: '#0d4636', track: '#edf3f0',
  sat: '#2f6f93', sun: '#c0473d',
  free: '#3b9a74', back: '#4c9ec2', breast: '#d29e45', other: '#918bcc',
};
const BRAND_PATH = 'M4 12.5q3-3.5 6 0t6 0 6 0 6 0M4 20.5q3-3.5 6 0t6 0 6 0 6 0';
const WAVE_PATH = 'M0 8q10-8 20 0t20 0 20 0 20 0';

const num = n => Number(n || 0).toLocaleString('ko-KR');
const font = (weight, size) => `${weight} ${size}px ${FONT}`;
export const durText = min => (min >= 60 ? `${Math.floor(min / 60)}시간${min % 60 ? ` ${min % 60}분` : ''}` : `${num(min)}분`);
const dayColor = i => (i === 5 ? C.sat : i === 6 ? C.sun : C.ink2);

function setup() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  return [canvas, canvas.getContext('2d')];
}

function rr(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function text(ctx, str, x, y, { weight = 700, size = 30, color = C.ink, align = 'left', spacing = 0 } = {}) {
  ctx.font = font(weight, size);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(str, x, y);
  const w = ctx.measureText(str).width;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.textAlign = 'left';
  return w;
}

/** 물빛 배경, 레인 줄, 물결 */
function backdrop(ctx) {
  const g = ctx.createLinearGradient(0, 0, W * 0.35, H);
  g.addColorStop(0, '#eef8f3');
  g.addColorStop(0.5, '#d3eee3');
  g.addColorStop(1, '#a6d9c6');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W - 120, 120, 0, W - 120, 120, 520);
  glow.addColorStop(0, 'rgba(255,255,255,.75)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.7)';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.setLineDash([2, 22]);
  for (const y of [28, H - 28]) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();
  const wave = new Path2D(WAVE_PATH);
  ctx.save();
  ctx.strokeStyle = 'rgba(79,169,140,.45)';
  ctx.lineCap = 'round';
  for (const [x, y, s] of [[770, 214, 2.2], [880, 262, 1.6]]) {
    ctx.setTransform(s, 0, 0, s, x, y);
    ctx.lineWidth = 4.5 / s;
    ctx.stroke(wave);
  }
  ctx.restore();
}

function brand(ctx, label) {
  const x = PAD, y = 64;
  ctx.fillStyle = C.primary;
  rr(ctx, x, y, 64, 64, 20);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(2, 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D(BRAND_PATH));
  ctx.restore();
  text(ctx, '레인로그', x + 82, y + 45, { weight: 800, size: 36, spacing: -0.5 });
  // 오른쪽 위 꼬리표
  ctx.font = font(800, 26);
  const tw = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  rr(ctx, W - PAD - tw - 44, y + 8, tw + 44, 48, 24);
  ctx.fill();
  text(ctx, label, W - PAD - 22, y + 42, { weight: 800, size: 26, color: C.primary, align: 'right' });
}

/** 제목, 큰 거리 숫자, 요약 칩 */
function headline(ctx, eyebrow, title, distance, chips) {
  text(ctx, eyebrow, PAD, 226, { weight: 700, size: 30, color: C.ink2 });
  text(ctx, title, PAD, 296, { weight: 800, size: 58, spacing: -1.2 });
  const big = num(distance);
  const bw = text(ctx, big, PAD - 6, 470, { weight: 900, size: 168, spacing: -5 });
  text(ctx, 'm', PAD - 6 + bw + 14, 470, { weight: 800, size: 64, color: C.primary });
  let x = PAD;
  for (const c of chips.filter(Boolean)) {
    ctx.font = font(800, 28);
    const w = ctx.measureText(c).width + 44;
    ctx.fillStyle = 'rgba(255,255,255,.78)';
    rr(ctx, x, 512, w, 58, 29);
    ctx.fill();
    text(ctx, c, x + 22, 551, { weight: 800, size: 28, color: C.softInk });
    x += w + 12;
  }
}

function card(ctx, y, h) {
  ctx.save();
  ctx.shadowColor = 'rgba(16,40,36,.14)';
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = '#ffffff';
  rr(ctx, PAD, y, W - PAD * 2, h, 44);
  ctx.fill();
  ctx.restore();
}

function footer(ctx) {
  text(ctx, '수영 끝나고 1분, 한 레인씩 쌓이는 기록 · 레인로그', W / 2, H - 52, { weight: 700, size: 25, color: C.ink2, align: 'center' });
}

/** 영법별 색으로 나눈 막대 (아래에서 위로) */
function stackedBar(ctx, t, x, bottom, w, h) {
  ctx.save();
  rr(ctx, x, bottom - h, w, h, Math.min(22, w / 2));
  ctx.clip();
  let y = bottom;
  const parts = STROKES.filter(s => t[s.key]);
  parts.forEach((s, i) => {
    const sh = (t[s.key] / t.distance) * h;
    ctx.fillStyle = C[s.key];
    ctx.fillRect(x, y - sh, w, sh - (i < parts.length - 1 ? 4 : 0));
    y -= sh;
  });
  ctx.restore();
}

function legend(ctx, t, y) {
  const items = STROKES.filter(s => t[s.key]).map(s => [C[s.key], `${s.name} ${num(t[s.key])}m`]);
  if (!items.length) return;
  ctx.font = font(700, 26);
  const widths = items.map(([, l]) => 26 + ctx.measureText(l).width);
  const gap = 34;
  let x = (W - (widths.reduce((a, b) => a + b, 0) + gap * (items.length - 1))) / 2;
  items.forEach(([color, label], i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x + 8, y - 9, 9, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, label, x + 26, y, { weight: 700, size: 26, color: C.ink2 });
    x += widths[i] + gap;
  });
}

const rangeTitle = start => {
  const end = addDays(start, 6);
  const m1 = Number(start.slice(5, 7)), m2 = Number(end.slice(5, 7));
  return `${m1}월 ${Number(start.slice(8))}일 – ${m2 === m1 ? '' : `${m2}월 `}${Number(end.slice(8))}일`;
};

/**
 * 주간 이미지: 월요일부터 일요일까지 요일별 거리 막대
 * @param {{ start: string, days: { date: string, t: object }[], total: object }} data
 */
export function weekCanvas({ start, days, total }) {
  const [canvas, ctx] = setup();
  backdrop(ctx);
  brand(ctx, '주간 기록');
  headline(ctx, `${start.slice(0, 4)}년 주간 수영 기록`, rangeTitle(start), total.distance,
    [`${total.count}회 수영`, total.minutes ? durText(total.minutes) : '', total.laps ? `${num(total.laps)}바퀴` : '']);

  const top = 620, h = 616;
  card(ctx, top, h);
  text(ctx, '요일별 거리', PAD + 48, top + 74, { weight: 800, size: 32 });
  const best = days.reduce((a, x) => (x.t.distance > (a?.t.distance || 0) ? x : a), null);
  if (best) text(ctx, `최고 ${num(best.t.distance)}m · ${WEEKDAY_NAMES[weekday(best.date)]}요일`, W - PAD - 48, top + 74, { weight: 700, size: 26, color: C.muted, align: 'right' });

  const max = Math.max(250, ...days.map(x => x.t.distance));
  const inner = W - PAD * 2 - 96, colW = inner / 7, barW = 70;
  const trackTop = top + 150, bottom = top + 420;
  days.forEach((x, i) => {
    const cx = PAD + 48 + colW * i + colW / 2;
    ctx.fillStyle = C.track;
    rr(ctx, cx - barW / 2, trackTop, barW, bottom - trackTop, 22);
    ctx.fill();
    if (x.t.distance) {
      const bh = Math.max(18, (x.t.distance / max) * (bottom - trackTop));
      stackedBar(ctx, x.t, cx - barW / 2, bottom, barW, bh);
      text(ctx, num(x.t.distance), cx, bottom - bh - 16, { weight: 800, size: 27, color: C.ink, align: 'center', spacing: -0.5 });
    }
    text(ctx, WEEKDAY_NAMES[i], cx, bottom + 50, { weight: 800, size: 30, color: dayColor(i), align: 'center' });
    text(ctx, String(Number(x.date.slice(8))), cx, bottom + 86, { weight: 700, size: 24, color: C.faint, align: 'center' });
  });
  legend(ctx, total, top + h - 50);
  footer(ctx);
  return canvas;
}

/**
 * 월간 이미지: 달력 칸마다 그날 거리
 * @param {{ month: string, days: { date: string, t: object }[], total: object }} data
 */
export function monthCanvas({ month, days, total }) {
  const [canvas, ctx] = setup();
  backdrop(ctx);
  brand(ctx, '월간 기록');
  const swum = days.filter(x => x.t.count).length;
  headline(ctx, `${month.slice(0, 4)}년 월간 수영 기록`, `${Number(month.slice(5, 7))}월의 기록`, total.distance,
    [`${swum}일 수영`, `${total.count}회`, total.minutes ? durText(total.minutes) : '']);

  const top = 620, h = 616;
  card(ctx, top, h);
  const inner = W - PAD * 2 - 80, colW = inner / 7, left = PAD + 40;
  WEEKDAY_NAMES.forEach((d, i) => text(ctx, d, left + colW * i + colW / 2, top + 66, { weight: 800, size: 27, color: dayColor(i), align: 'center' }));
  const lead = weekday(days[0].date);
  const rows = Math.ceil((lead + days.length) / 7);
  const gridTop = top + 92, rowH = Math.min(104, (top + h - 28 - gridTop) / rows);
  const max = Math.max(250, ...days.map(x => x.t.distance));
  days.forEach((x, i) => {
    const slot = lead + i, col = slot % 7, row = Math.floor(slot / 7);
    const cx = left + colW * col + colW / 2, y = gridTop + rowH * row;
    const d = x.t.distance;
    text(ctx, String(i + 1), cx, y + 30, { weight: d ? 800 : 600, size: 25, color: d ? C.ink : C.faint, align: 'center' });
    if (!d) return;
    // 많이 헤엄친 날일수록 진한 초록 (연한 칸은 글자를 어둡게)
    const a = 0.3 + 0.7 * (d / max), ph = Math.min(38, rowH - 44);
    ctx.fillStyle = `rgba(25,118,94,${a.toFixed(3)})`;
    rr(ctx, cx - 52, y + 40, 104, ph, ph / 2);
    ctx.fill();
    text(ctx, num(d), cx, y + 40 + ph / 2 + 8, { weight: 800, size: 22, color: a >= 0.75 ? '#ffffff' : C.softInk, align: 'center', spacing: -0.3 });
  });
  footer(ctx);
  return canvas;
}

export const toBlob = canvas => new Promise((resolve, reject) => {
  canvas.toBlob(b => (b ? resolve(b) : reject(new Error('이미지를 만들지 못했어요.'))), 'image/png');
});
