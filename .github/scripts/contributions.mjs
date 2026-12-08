// Generates assets/contributions.svg from real GitHub contribution data.
// Primary source: GitHub GraphQL API (GITHUB_TOKEN). Fallback: public contributions page.
import fs from 'node:fs';
import path from 'node:path';

const USER = process.env.GH_USER || 'neiljan-dev';
const OUT = process.env.OUT || 'assets/contributions.svg';
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

async function loadGraphQL() {
  const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{weeks{contributionDays{date contributionCount contributionLevel}}}}}}`;
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'contrib-svg' },
    body: JSON.stringify({ query, variables: { login: USER } }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  const weeks = json.data.user.contributionsCollection.contributionCalendar.weeks;
  return weeks.flatMap((w) =>
    w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0 })),
  );
}

async function loadHtml() {
  const res = await fetch(`https://github.com/users/${USER}/contributions`, { headers: { 'User-Agent': 'contrib-svg' } });
  if (!res.ok) throw new Error(`HTML HTTP ${res.status}`);
  const html = await res.text();
  const counts = new Map();
  for (const m of html.matchAll(/<tool-tip[^>]*\sfor="([^"]+)"[^>]*>([^<]*)<\/tool-tip>/g)) {
    const n = m[2].match(/^(\d+)\s+contribution/);
    counts.set(m[1], n ? Number(n[1]) : 0);
  }
  const days = [];
  for (const m of html.matchAll(/<td\b[^>]*>/g)) {
    const tag = m[0];
    const date = tag.match(/data-date="([^"]+)"/)?.[1];
    if (!date) continue;
    const id = tag.match(/\sid="([^"]+)"/)?.[1];
    const level = Number(tag.match(/data-level="(\d)"/)?.[1] ?? 0);
    days.push({ date, count: counts.get(id) ?? 0, level });
  }
  if (!days.length) throw new Error('no days parsed');
  return days;
}

async function loadDays() {
  if (TOKEN) {
    try {
      return await loadGraphQL();
    } catch (e) {
      console.warn('GraphQL failed, falling back to HTML:', e.message);
    }
  }
  return loadHtml();
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const DAY = 864e5;
const utc = (s) => Date.parse(`${s}T00:00:00Z`);

function stats(days) {
  const total = days.reduce((a, d) => a + d.count, 0);
  const peak = days.reduce((a, d) => Math.max(a, d.count), 0);
  let longest = 0;
  let run = 0;
  for (const d of days) {
    run = d.count > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--; // today may not have activity yet
  let current = 0;
  while (i >= 0 && days[i].count > 0) {
    current++;
    i--;
  }
  const active = days.filter((d) => d.count > 0).length;
  return { total, peak, longest, current, active };
}

function build(daysRaw) {
  const days = [...daysRaw].sort((a, b) => utc(a.date) - utc(b.date));
  const s = stats(days);
  const first = utc(days[0].date);
  const firstSunday = first - new Date(first).getUTCDay() * DAY;
  const STEP = 15, CELL = 12, GX = 62, GY = 116;
  const cols = Math.floor((utc(days[days.length - 1].date) - firstSunday) / DAY / 7) + 1;
  const H = 268;

  const FILL = ['#1b1b1b', '#3b5a0c', '#6a9412', '#8fbe17', '#a8d91a'];
  let cells = '';
  let glow = '';
  const byCol = new Map();
  for (const d of days) {
    const t = utc(d.date);
    const col = Math.floor((t - firstSunday) / DAY / 7);
    const row = new Date(t).getUTCDay();
    const x = GX + col * STEP;
    const y = GY + row * STEP;
    const stroke = d.level === 0 ? ' stroke="#2a2a2a" stroke-width="1"' : '';
    const rect = `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="3" fill="${FILL[d.level]}"${stroke}><title>${d.count} contribution${d.count === 1 ? '' : 's'} on ${d.date}</title></rect>`;
    if (!byCol.has(col)) byCol.set(col, '');
    byCol.set(col, byCol.get(col) + rect);
    if (d.level === 4) glow += `<rect x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="3" fill="#a8d91a"/>`;
  }
  for (const [col, rects] of [...byCol.entries()].sort((a, b) => a[0] - b[0])) {
    cells += `<g class="col" style="animation-delay:${(col * 0.028).toFixed(3)}s">${rects}</g>\n`;
  }

  // month labels
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  let months = '';
  let lastMonth = -1;
  let lastCol = -10;
  for (let c = 0; c < cols; c++) {
    const d = new Date(firstSunday + c * 7 * DAY);
    const m = d.getUTCMonth();
    if (m !== lastMonth && c - lastCol >= 3) {
      months += `<text x="${GX + c * STEP}" y="${GY - 10}" class="mo">${MONTHS[m]}</text>`;
      lastMonth = m;
      lastCol = c;
    }
  }
  const dayLabels = [1, 3, 5]
    .map((r, i) => `<text x="${GX - 12}" y="${GY + r * STEP + 10}" text-anchor="end" class="mo">${['MON', 'WED', 'FRI'][i]}</text>`)
    .join('');

  const blocks = [
    [String(s.total), 'CONTRIBUTIONS / YEAR'],
    [`${s.longest}`, 'LONGEST STREAK (DAYS)'],
    [`${s.current}`, 'CURRENT STREAK (DAYS)'],
    [String(s.peak), 'PEAK DAY'],
  ]
    .map(([v, l], i) => {
      const w = 197;
      const x = 38 + i * (w + 12);
      return `<g transform="translate(${x},24)"><rect width="${w}" height="60" rx="8" fill="#101010" stroke="#d6d6d6" stroke-opacity=".16"/><rect x="0" y="14" width="3" height="32" rx="1.5" fill="#a8d91a"/><text x="18" y="35" class="val">${esc(v)}</text><text x="18" y="51" class="lab">${l}</text></g>`;
    })
    .join('');

  const legendX = 900 - 38 - (5 * 15) - 70;
  const legend =
    `<text x="${legendX}" y="${H - 20}" text-anchor="end" class="lab">LESS</text>` +
    FILL.map((f, i) => `<rect x="${legendX + 8 + i * 15}" y="${H - 30}" width="12" height="12" rx="3" fill="${f}"${i === 0 ? ' stroke="#2a2a2a"' : ''}/>`).join('') +
    `<text x="${legendX + 8 + 5 * 15 + 4}" y="${H - 20}" class="lab">MORE</text>`;

  const updated = new Date().toISOString().slice(0, 10);
  const gridW = cols * STEP;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 ${H}" width="900" height="${H}" role="img" aria-label="GitHub contribution calendar for ${USER}: ${s.total} contributions in the last year, longest streak ${s.longest} days">
  <title>GitHub contribution calendar for ${USER}</title>
  <defs>
    <style>
      .val { font: 900 26px Impact,'Arial Black','Segoe UI',sans-serif; letter-spacing: 1px; fill: url(#steel); }
      .lab { font: 700 10px Consolas,'Courier New',monospace; letter-spacing: 2px; fill: #a8d91a; }
      .mo { font: 700 10px Consolas,'Courier New',monospace; letter-spacing: 1.5px; fill: #d6d6d6; opacity: .65; }
      .src { font: 600 10px Consolas,'Courier New',monospace; letter-spacing: 1.5px; fill: #d6d6d6; opacity: .55; }
      @keyframes reveal { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
      @keyframes trace { from { stroke-dashoffset: 0; } to { stroke-dashoffset: -100; } }
      @keyframes bar { 0%,100% { opacity: .7; } 50% { opacity: 1; } }
      @keyframes sweep { 0% { transform: translateX(0); opacity: 0; } 10% { opacity: .22; } 90% { opacity: .22; } 100% { transform: translateX(${gridW + 60}px); opacity: 0; } }
      @keyframes glowIn { 0%,100% { opacity: .35; } 50% { opacity: .9; } }
      .col { animation: reveal .55s ease-out both; }
      .trace { stroke-dasharray: 9 91; animation: trace 6s linear infinite; }
      .bar { animation: bar 2.8s ease-in-out infinite; }
      .sweep { animation: sweep 7s linear 2.2s infinite; opacity: 0; }
      .glow { opacity: 0; animation: glowIn 3.2s ease-in-out 1.8s infinite; }
    </style>
    <linearGradient id="cb" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#171717"/><stop offset="1" stop-color="#0c0c0c"/></linearGradient>
    <linearGradient id="steel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f4f4"/><stop offset=".5" stop-color="#d6d6d6"/><stop offset="1" stop-color="#9a9a9a"/></linearGradient>
    <linearGradient id="swg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#a8d91a" stop-opacity="0"/><stop offset=".5" stop-color="#d6d6d6"/><stop offset="1" stop-color="#a8d91a" stop-opacity="0"/></linearGradient>
    <pattern id="cx" width="36" height="31.18" patternUnits="userSpaceOnUse"><path d="M18 0 L36 10.39 L36 20.78 L18 31.18 L0 20.78 L0 10.39 Z" fill="none" stroke="#d6d6d6" stroke-opacity=".04" stroke-width="1"/></pattern>
    <filter id="cg" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="blur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="3.2"/></filter>
    <clipPath id="gridClip"><rect x="${GX - 4}" y="${GY - 4}" width="${gridW + 8}" height="${7 * STEP + 4}"/></clipPath>
  </defs>
  <rect x="2" y="2" width="896" height="${H - 4}" rx="12" fill="url(#cb)" stroke="#d6d6d6" stroke-opacity=".22" stroke-width="1.5"/>
  <rect x="2" y="2" width="896" height="${H - 4}" rx="12" fill="url(#cx)"/>
  <rect class="trace" x="2" y="2" width="896" height="${H - 4}" rx="12" fill="none" stroke="#a8d91a" stroke-width="2.4" pathLength="100" filter="url(#cg)"/>
  <rect class="bar" x="2" y="24" width="5" height="${H - 48}" rx="2.5" fill="#a8d91a"/>
  ${blocks}
  ${months}
  ${dayLabels}
  <g class="glow" filter="url(#blur)">${glow}</g>
  ${cells}
  <g clip-path="url(#gridClip)"><rect class="sweep" x="${GX - 40}" y="${GY - 4}" width="40" height="${7 * STEP + 4}" fill="url(#swg)"/></g>
  <text x="38" y="${H - 20}" class="src">SOURCE: GITHUB CONTRIBUTIONS &#183; @${USER.toUpperCase()} &#183; SYNCED ${updated}</text>
  ${legend}
</svg>
`;
}

const days = await loadDays();
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, build(days), 'utf8');
const s = stats([...days].sort((a, b) => utc(a.date) - utc(b.date)));
console.log(`wrote ${OUT}: ${days.length} days, ${s.total} contributions, longest ${s.longest}, current ${s.current}`);
