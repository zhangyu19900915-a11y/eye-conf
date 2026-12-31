// 从 index.html 生成可订阅的会议日历 ics/*.ics
// 用法：node scripts/build-ics.js   （每次改完会议数据后跑一次；输出确定性，同一份数据重复运行结果一致）
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
function grab(re, what) { const m = html.match(re); if (!m) throw new Error('index.html 里没找到 ' + what); return m[1]; }
const CONFS = vm.runInNewContext(grab(/var CONFS=(\[[\s\S]*?\n\]);/, 'CONFS'));
const DIRS = vm.runInNewContext(grab(/var DIRS=(\[[\s\S]*?\n\]);/, 'DIRS'));
const FEEDS = vm.runInNewContext(grab(/var ICS_FEEDS=(\[[\s\S]*?\]);\s*\n/, 'ICS_FEEDS'));
const SITE = grab(/var SITE_URL="([^"]+)"/, 'SITE_URL');
// Keep existing calendar event UIDs stable when the public site moves.
const HOST = 'meeting.globalstar.org.cn';
const STAMP = grab(/更新于 (\d{4}-\d{2}-\d{2})/, '更新于日期'); // 以页面「更新于」日期作为 DTSTAMP 和过期线，保证输出可复现

function hid(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }
function dirsOf(c) {
  const t = c.n + ' ' + (c.a || ''), d = [];
  DIRS.forEach(x => { if (x[1].test(t)) d.push(x[0]); });
  return d.length ? d : ['综合'];
}
const ymd = s => s.replace(/-/g, '');
function addDay(s) { const a = s.split('-').map(Number); const d = new Date(Date.UTC(a[0], a[1] - 1, a[2] + 1)); return d.toISOString().slice(0, 10); }
const esc = t => String(t).replace(/<[^>]+>/g, '').replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
function fold(line) { // 75 字节折行（按 UTF-8 字符边界，续行以空格开头）
  if (Buffer.byteLength(line) <= 75) return line;
  const out = []; let cur = '', len = 0, lim = 75;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (len + b > lim) { out.push(cur); cur = ' '; len = 1; lim = 75; }
    cur += ch; len += b;
  }
  out.push(cur);
  return out.join('\r\n');
}
const stampDT = ymd(STAMP) + 'T000000Z';

function events(c) {
  const id = hid(c.n), nm = c.a || c.n, link = SITE + '/#c=' + id, ev = [];
  const desc = [c.n, c.sub ? '投稿：' + c.sub : '', c.reg ? '注册：' + c.reg : '', c.note || '', c.u ? '官网：' + c.u : '', '详情：' + link, '—— 来自《医学进行时》2027会议查询'].filter(Boolean).join('\n');
  ev.push(['BEGIN:VEVENT', 'UID:' + id + '@' + HOST, 'DTSTAMP:' + stampDT,
    'DTSTART;VALUE=DATE:' + ymd(c.s), 'DTEND;VALUE=DATE:' + ymd(addDay(c.e)),
    'SUMMARY:' + esc(nm), 'LOCATION:' + esc(c.p), 'DESCRIPTION:' + esc(desc), 'URL:' + (c.u || link),
    'TRANSP:TRANSPARENT', 'END:VEVENT']);
  (c.hots || []).forEach((h, k) => {
    if (h.d < STAMP) return;
    ev.push(['BEGIN:VEVENT', 'UID:' + id + '-' + ymd(h.d) + '-' + k + '@' + HOST, 'DTSTAMP:' + stampDT,
      'DTSTART;VALUE=DATE:' + ymd(h.d), 'DTEND;VALUE=DATE:' + ymd(addDay(h.d)),
      'SUMMARY:' + esc('⏰ ' + nm + ' · ' + h.t), 'DESCRIPTION:' + esc(c.n + '\n' + h.t + '\n详情：' + link), 'URL:' + link,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'TRIGGER:-P3D', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(nm + ' ' + h.t + '（3天后）'), 'END:VALARM',
      'END:VEVENT']);
  });
  return ev;
}

function pick(feed) {
  const key = feed[0], dir = feed[2];
  return CONFS.filter(c => c.e >= STAMP && (
    key === 'all' || (key === 'core' && c.core) || (key === 'cn' && c.cn) || (key === 'intl' && !c.cn) ||
    (dir && dirsOf(c).indexOf(dir) >= 0)));
}

const outDir = path.join(root, 'ics');
fs.mkdirSync(outDir, { recursive: true });
fs.readdirSync(outDir).filter(f => f.endsWith('.ics')).forEach(f => fs.unlinkSync(path.join(outDir, f)));
FEEDS.forEach(feed => {
  const list = pick(feed).sort((a, b) => a.s.localeCompare(b.s));
  let lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//yixuejinxingshi//eyeconf//CN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + esc('2027会议查询 · ' + feed[1]), 'X-WR-TIMEZONE:Asia/Shanghai', 'X-WR-CALDESC:' + esc('《医学进行时》整理，以各会议官网为准；更新于 ' + STAMP),
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H', 'X-PUBLISHED-TTL:PT12H'];
  list.forEach(c => { events(c).forEach(e => { lines = lines.concat(e); }); });
  lines.push('END:VCALENDAR');
  fs.writeFileSync(path.join(outDir, feed[0] + '.ics'), lines.map(fold).join('\r\n') + '\r\n');
  console.log(feed[0].padEnd(14), String(list.length).padStart(3), '场');
});
console.log('已生成 ' + FEEDS.length + ' 个日历订阅文件 → ics/（数据更新于 ' + STAMP + '）');
