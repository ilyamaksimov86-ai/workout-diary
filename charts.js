import { formatDecimalRu, formatShortDateRu } from './engine.js';

export function renderLineChartSVG(points, { valueKey = 'value', unit = 'кг', minZero = false, height = 188 } = {}) {
  const valid = points.filter((p) => p[valueKey] !== null && p[valueKey] !== undefined && Number.isFinite(p[valueKey]));
  if (valid.length === 0) {
    return `<div class="muted" style="padding:18px 0;text-align:center;">Нет числовых данных для графика</div>`;
  }

  const W = 560;
  const H = height;
  const padL = 44;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const vals = valid.map((p) => Number(p[valueKey]));
  let minV = minZero ? 0 : Math.min(...vals);
  let maxV = Math.max(...vals);
  if (maxV === minV) {
    minV = Math.max(0, minV - 5);
    maxV = maxV + 5;
  } else {
    const span = maxV - minV;
    minV = minZero ? 0 : Math.max(0, minV - span * 0.14);
    maxV = maxV + span * 0.14;
  }

  const xAt = (i) => (valid.length === 1 ? padL + innerW / 2 : padL + (i / (valid.length - 1)) * innerW);
  const yAt = (v) => padT + innerH - ((v - minV) / (maxV - minV)) * innerH;

  const coords = valid.map((p, i) => ({
    x: xAt(i),
    y: yAt(Number(p[valueKey])),
    label: formatShortDateRu(p.date),
    val: Number(p[valueKey]),
  }));

  const poly = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const area = `${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} ${poly} ${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)}`;

  const ticks = [minV, (minV + maxV) / 2, maxV];
  const gridLines = ticks.map((t) => {
    const y = yAt(t).toFixed(1);
    return `
      <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.12" stroke-dasharray="3 4"/>
      <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" font-size="11" fill="currentColor" fill-opacity="0.58">${formatDecimalRu(Math.round(t * 10) / 10, 1)}</text>
    `;
  }).join('');

  const showEvery = coords.length > 9 ? 2 : 1;
  const dots = coords.map((c, idx) => `
    <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="var(--accent)" stroke="var(--bg)" stroke-width="2"/>
    <text x="${c.x.toFixed(1)}" y="${(c.y - 9).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${formatDecimalRu(c.val, 1)}</text>
    ${idx % showEvery === 0 || idx === coords.length - 1
      ? `<text x="${c.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.58">${c.label}</text>`
      : ''}
  `).join('');

  return `
    <div class="chart-wrap">
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="График динамики (${unit})">
        <defs>
          <linearGradient id="chartAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.26"/>
            <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        ${gridLines}
        ${coords.length > 1 ? `<polygon points="${area}" fill="url(#chartAreaGrad)"/>` : ''}
        ${coords.length > 1 ? `<polyline points="${poly}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        ${dots}
      </svg>
    </div>
  `;
}

export function renderBarChartSVG(items, { maxVal = 10, unit = '', height = 165 } = {}) {
  if (!items.length) {
    return `<div class="muted" style="padding:18px 0;text-align:center;">Нет данных</div>`;
  }
  const W = 560;
  const H = height;
  const padL = 32;
  const padR = 12;
  const padT = 22;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const topVal = Math.max(maxVal, ...items.map((i) => Number(i.value) || 0), 1);
  const slotW = innerW / items.length;
  const barW = Math.min(34, Math.max(12, slotW * 0.56));

  const bars = items.map((item, idx) => {
    const val = item.value;
    const x = padL + idx * slotW + (slotW - barW) / 2;
    const hasVal = val !== null && val !== undefined;
    const h = hasVal ? Math.max(4, (Number(val) / topVal) * innerH) : 0;
    const y = padT + innerH - h;
    return `
      ${hasVal
        ? `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="6" fill="var(--accent)" fill-opacity="0.82"/>
           <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${formatDecimalRu(val, 1)}${unit}</text>`
        : `<text x="${(x + barW / 2).toFixed(1)}" y="${(padT + innerH - 6).toFixed(1)}" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.45">—</text>`
      }
      <text x="${(x + barW / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="currentColor" fill-opacity="0.58">${item.label}</text>
    `;
  }).join('');

  return `
    <div class="chart-wrap">
      <svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Столбчатый график">
        <line x1="${padL}" y1="${padT + innerH}" x2="${W - padR}" y2="${padT + innerH}" stroke="currentColor" stroke-opacity="0.16"/>
        ${bars}
      </svg>
    </div>
  `;
}
