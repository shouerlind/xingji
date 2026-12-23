'use strict';
const $ = id => document.getElementById(id);
const navButtons = document.querySelectorAll('#nav button[data-page]');
const selected = Object.create(null);
const categories = { tasks: '任务', chests: '宝箱', relics: '奇珍', people: '人物', areas: '区域' };
const pageTitles = {
  map: '地图探索', route: '路线脉络', tasks: '任务簿', chests: '宝箱图鉴',
  relics: '奇珍名录', people: '人物志', areas: '区域志', home: '全部百科',
  search: '搜索结果', history: '存档变化',
};

let game = '', page = 'home', view = null, rows = [], revision = '', lastOptions = '';
let book = {}, following = false, canRead = false;
let api, timer, sequence = 0, openKey = null;
const trail = [];

// 地图画布状态
let mapTargetKey = '';
let drawerCollapsed = false;
let showNpcPins = true;
let panX = 0, panY = 0, zoom = 1;
let spoilerGuard = true;
const revealedSpoilers = new Set();

function el(tag, value = '', className = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = value;
  return item;
}
function action(label, fn, cls = 'link') {
  const button = el('button', label, cls);
  button.type = 'button';
  button.onclick = fn;
  return button;
}
function message(value) {
  $('notice').textContent = value;
  $('notice').hidden = !value;
}
function hasRadar() {
  const r = view?.journal?.radar;
  return Boolean(r && ((r.chests && r.chests.length) || (r.people && r.people.length)));
}
function slotOptions(saves) {
  const signature = JSON.stringify([game, selected[game], saves]);
  if (signature === lastOptions) return;
  lastOptions = signature;
  $('slots').replaceChildren(new Option('跟随最新存档', ''));
  for (const saved of saves) {
    const opt = new Option(saved.label, saved.path);
    opt.title = saved.path;
    $('slots').add(opt);
  }
  if (selected[game] && !saves.some(s => s.path === selected[game])) {
    $('slots').add(new Option('找不到已选存档', selected[game]));
  }
  $('slots').value = selected[game] || '';
}
function decorate(row, group) {
  const state = group === 'chests' ? (row.done == null ? '' : row.done ? '已开启' : '未开启') : row.status;
  const regions = [row.area, ...(row.steps || []).map(step => step.area), row.scene].filter(Boolean)
    .flatMap(place => place.split('、')).filter(Boolean);
  const search = [row.title, row.kind, ...regions, row.current, row.route, row.alternate, row.reward,
    row.condition, row.warning, row.material, ...(row.steps || []).map(step => step.text)].join(' ').toLowerCase();
  return { ...row, regions, group, state: state || '', key: group + '/' + row.id, search };
}
function stat(label, value) {
  const span = el('span');
  span.append(label + ' ', el('strong', value));
  $('stats').append(span);
}

function prepare(data) {
  const prevMap = view?.journal?.radar?.map || '';
  view = data;
  rows = [];
  const journal = view?.journal;
  const name = profile.games.find(item => item.id === game)?.name;
  $('source').textContent = view ? [view.origin, view.label].filter(Boolean).join(' · ') :
    following ? '正在查找存档' : '免读档百科模式';
  $('chapter').textContent = view ? (view.name + ' · ' + (view.origin || '当前存档')) : (name ? '游戏百科' : '开始使用');
  $('place').textContent = view?.location || name || '行迹';
  $('thumb').hidden = !journal?.image;
  if (journal?.image) $('thumb').src = journal.image;
  else $('thumb').removeAttribute('src');

  $('stats').replaceChildren();
  const counts = {};
  for (const group of Object.keys(categories)) {
    const entries = new Map((book[group] || []).map(item => [String(item.id), item]));
    for (const item of journal?.[group] || []) {
      const id = String(item.id);
      entries.set(id, { ...entries.get(id), ...item });
    }
    counts[group] = entries.size;
    for (const item of entries.values()) rows.push(decorate(item, group));
  }

  const radarReady = hasRadar();
  $('navMap').hidden = !radarReady;
  for (const button of navButtons) {
    const group = button.dataset.page;
    if (group in categories) button.hidden = !counts[group];
    if (group === 'route') button.hidden = !view;
    const count = button.querySelector('small');
    if (count) count.textContent = group === 'home' ? rows.length : counts[group];
  }
  $('query').disabled = !rows.length;
  $('nav').hidden = !rows.length && !view;
  $('history').hidden = !view?.changes?.length;

  // 读到带 3D 雷达的存档时，首次自动落到「地图探索」画布！
  const nextMap = journal?.radar?.map || '';
  if (radarReady && !prevMap && (page === 'home' || page === 'route')) {
    page = 'map';
    resetPanZoom(false);
  }
  if (!radarReady && page === 'map') page = view ? 'route' : 'home';
  if ((page === 'history' && $('history').hidden) || (page === 'route' && !view)) {
    page = radarReady ? 'map' : 'home';
  }
  if (!rows.length && view) page = 'route';
  if (nextMap && nextMap !== prevMap) {
    mapTargetKey = '';
    resetPanZoom(false);
  }

  if (radarReady) {
    const localChests = journal.radar.chests || [];
    const opened = localChests.filter(c => c.done === true).length;
    if (localChests.length) stat('本图箱', opened + '/' + localChests.length);
  } else if (rows.length) {
    stat('条目', rows.length.toLocaleString('zh-CN'));
  }
  if (view?.facts?.['八仙奇珍'] != null) stat('奇珍', view.facts['八仙奇珍']);
  if (view?.facts?.['金钱'] != null) stat('金钱', view.facts['金钱']);

  if (journal) {
    const order = row => {
      if (row.group === 'tasks') {
        if (row.id === journal.tracked) return 0;
        if (row.id === journal.main) return 1;
        if (row.state === '进行中') return row.area === view.location ? 2 : 3;
        return row.state === '已完成' ? 7 : 6;
      }
      if (row.group === 'chests') return (row.area === view.location ? 0 : 4) + (row.done === false ? 0 : row.done === true ? 1 : 2);
      return row.state === '修复中' ? 1 : row.state === '未收集' ? 2 : 3;
    };
    rows.sort((a, b) => order(a) - order(b));
  }
  if (openKey) {
    const updated = rows.find(row => row.key === openKey);
    if (updated) detail(updated, true);
    else $('sheet').close();
  }
  configureFilters();
  renderAtlas();
  renderPage();
}

/* ==================== 全幅等高线地形画布（骨架 A 主角） ==================== */
function applyTransform(snap = false) {
  const stage = $('atlasStage');
  stage.classList.toggle('snapping', snap);
  stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
}
function resetPanZoom(snap = true) {
  panX = 0; panY = 0; zoom = 1;
  applyTransform(snap);
}

function atlasEntities() {
  const radar = view?.journal?.radar;
  if (!radar) return [];
  const plan = activePlan();
  const stepText = (plan?.actions?.[0]?.title || '') + ' ' + (plan?.actions?.[0]?.text || '');
  const list = [];
  for (const c of radar.chests || []) list.push({ ...c, kind: 'chest' });
  if (showNpcPins) {
    for (const p of (radar.people || []).slice(0, 18)) {
      const relevant = Boolean(p.title && p.title.length >= 2 && stepText.includes(p.title));
      list.push({ ...p, kind: 'person', relevant });
    }
  }
  return list;
}

function renderAtlas() {
  const svg = $('atlasSvg');
  const pinsHost = $('atlasPins');
  const entities = atlasEntities();
  const radar = view?.journal?.radar;

  // 背景经纬线 + 罗盘水印（无论有无存档都有海图氛围）
  const grid = [];
  for (let x = 120; x < 1200; x += 120) grid.push(`<line x1="${x}" y1="0" x2="${x}" y2="800"/>`);
  for (let y = 100; y < 800; y += 100) grid.push(`<line x1="0" y1="${y}" x2="1200" y2="${y}"/>`);

  if (!radar || !entities.length) {
    svg.innerHTML = `
      <g stroke="#29444e" stroke-opacity="0.22" stroke-width="1">${grid.join('')}</g>
      <g transform="translate(600,400)" opacity="0.22" stroke="#e2a856" fill="none">
        <circle r="190" stroke-dasharray="4 6"/><circle r="280"/>
        <line x1="-320" y1="0" x2="320" y2="0"/><line x1="0" y1="-320" x2="0" y2="320"/>
      </g>`;
    pinsHost.replaceChildren();
    $('atlasDrawer').hidden = true;
    $('reopenDrawer').hidden = true;
    $('mapControls').hidden = true;
    return;
  }

  // 选择焦点目标：保留上次点选，否则选当前路线第一步，否则选最近未开宝箱
  const stepKey = activePlan()?.actions?.[0]?.key || '';
  if (!entities.some(e => e.key === mapTargetKey)) {
    const pick = entities.find(e => e.key === stepKey)
      || entities.find(e => e.kind === 'chest' && e.done === false)
      || entities[0];
    mapTargetKey = pick?.key || '';
  }
  const active = entities.find(e => e.key === mapTargetKey) || entities[0];

  // 仅在抽屉展开时把地图投影集中在左侧 66% 画布区，确保标点永不被右侧抽屉遮挡。
  const narrowMap = page === 'map' && !drawerCollapsed;
  const centerX = narrowMap ? 36 : 50;
  const centerY = 50;
  const allPts = [...entities.map(e => ({ dx: e.dx, dy: e.dy })), { dx: 0, dy: 0 }];
  const spanX = Math.max(1800, ...allPts.map(p => Math.abs(p.dy))) * 1.32;
  const spanY = Math.max(1400, ...allPts.map(p => Math.abs(p.dx))) * 1.38;
  const scaleSpan = Math.max(spanX, spanY);

  const project = (dx, dy) => ({
    px: Math.max(8, Math.min(narrowMap ? 66 : 90, centerX + (dy / scaleSpan) * (narrowMap ? 27 : 38))),
    py: Math.max(14, Math.min(82, centerY - (dx / scaleSpan) * 34)),
  });

  // 生成有机等高线包络（基于实际点群质心与范围）
  const projected = allPts.map(p => project(p.dx, p.dy));
  const minX = Math.min(...projected.map(p => p.px)) * 12;
  const maxX = Math.max(...projected.map(p => p.px)) * 12;
  const minY = Math.min(...projected.map(p => p.py)) * 8;
  const maxY = Math.max(...projected.map(p => p.py)) * 8;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const rx = Math.max(210, (maxX - minX) / 2 + 120);
  const ry = Math.max(150, (maxY - minY) / 2 + 95);

  const playerPt = project(0, 0);
  const targetPt = active ? project(active.dx, active.dy) : playerPt;

  svg.innerHTML = `
    <g stroke="#29444e" stroke-opacity="0.24" stroke-width="1">${grid.join('')}</g>
    <g fill="none">
      <ellipse cx="${cx}" cy="${cy}" rx="${rx * 1.18}" ry="${ry * 1.18}" fill="#122026" stroke="#2c4952" stroke-width="1.4"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx * 0.92}" ry="${ry * 0.9}" fill="#17272c" stroke="#395b63" stroke-width="1" stroke-dasharray="5 5"/>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx * 0.62}" ry="${ry * 0.6}" fill="#1b2e31" stroke="#476c70" stroke-width="0.9" stroke-opacity="0.6"/>
      <circle cx="${playerPt.px * 12}" cy="${playerPt.py * 8}" r="76" stroke="#5ec2a4" stroke-opacity="0.22" stroke-dasharray="3 4"/>
      <circle cx="${playerPt.px * 12}" cy="${playerPt.py * 8}" r="165" stroke="#e2a856" stroke-opacity="0.14" stroke-dasharray="2 6"/>
    </g>
    <text x="${playerPt.px * 12}" y="${playerPt.py * 8 - 172}" fill="#6e8991" font-size="11" text-anchor="middle" font-family="Consolas,monospace">上 · NORTH</text>
    ${active ? `<line x1="${playerPt.px * 12}" y1="${playerPt.py * 8}" x2="${targetPt.px * 12}" y2="${targetPt.py * 8}" stroke="#e2a856" stroke-width="2" stroke-dasharray="7 5" stroke-opacity="0.85"/>` : ''}
  `;

  pinsHost.replaceChildren();
  // 玩家脉冲标点
  const you = el('div', '', 'playerMarker');
  you.style.left = playerPt.px + '%';
  you.style.top = playerPt.py + '%';
  you.append(el('span', '你', 'playerCore'), el('span', '存档点', 'playerCaption'));
  pinsHost.append(you);

  // 先绘人物、再绘宝箱，保证宝箱永远在最上层清晰可点。
  const ordered = [
    ...entities.filter(e => e.kind === 'person'),
    ...entities.filter(e => e.kind === 'chest'),
  ];
  let chestNum = 0;
  for (const item of ordered) {
    const pos = project(item.dx, item.dy);
    const btn = el('button', '', 'mapPin');
    btn.type = 'button';
    if (item.kind === 'person') btn.classList.add('npc');
    if (item.relevant) btn.classList.add('relevant');
    if (item.done === true) btn.classList.add('opened');
    if (item.key === mapTargetKey) btn.classList.add('selected');
    btn.style.left = pos.px + '%';
    btn.style.top = pos.py + '%';
    let code = '人';
    if (item.kind === 'chest') {
      chestNum++;
      code = item.done === true ? '✓' : String(chestNum).padStart(2, '0');
    }
    btn.append(el('span', code, 'pinDisc'), el('span', item.title, 'pinTag'));
    btn.onclick = ev => {
      ev.stopPropagation();
      mapTargetKey = item.key;
      drawerCollapsed = false;
      renderAtlas();
    };
    pinsHost.append(btn);
  }

  renderDrawer(active, entities);
}

function elevationSvg(dz) {
  const playerY = 44;
  const targetY = Math.max(12, Math.min(54, playerY - Math.round((dz || 0) / 14)));
  const color = Math.abs(dz || 0) >= 160 ? '#e2a856' : '#5ec2a4';
  return `<svg viewBox="0 0 260 66" width="100%" height="58" style="display:block">
    <path d="M0,${playerY} L95,${playerY} L145,${targetY} L260,${targetY} L260,66 L0,66 Z" fill="rgba(226,168,86,0.08)"/>
    <path d="M0,${playerY} L95,${playerY} L145,${targetY} L260,${targetY}" fill="none" stroke="rgba(232,224,206,0.34)" stroke-width="1.4"/>
    <line x1="200" y1="${playerY}" x2="200" y2="${targetY}" stroke="${color}" stroke-dasharray="2 2"/>
    <circle cx="54" cy="${playerY}" r="4" fill="#5ec2a4"/>
    <text x="54" y="${playerY - 8}" fill="#5ec2a4" font-size="10" text-anchor="middle">你</text>
    <circle cx="200" cy="${targetY}" r="4.5" fill="${color}"/>
    <text x="200" y="${targetY - 8}" fill="${color}" font-size="10" text-anchor="middle">目标</text>
  </svg>`;
}

function renderDrawer(active, entities) {
  const drawer = $('atlasDrawer');
  const reopen = $('reopenDrawer');
  const mapActive = page === 'map' && hasRadar();
  $('mapControls').hidden = !mapActive;
  if (!mapActive || !active) {
    drawer.hidden = true;
    reopen.hidden = true;
    return;
  }
  drawer.hidden = drawerCollapsed;
  reopen.hidden = !drawerCollapsed;
  if (drawerCollapsed) return;

  drawer.replaceChildren();
  // 模式切换条
  const modeStrip = el('div', '', 'drawerModes');
  for (const [id, label] of [['balanced', '推荐'], ['collect', '全收集'], ['ending', '结局'], ['story', '主线']]) {
    const b = action(label, () => switchMode(id), '');
    b.setAttribute('aria-pressed', String(profile.mode === id));
    modeStrip.append(b);
  }
  drawer.append(modeStrip);

  const scroll = el('div', '', 'drawerScroll');
  const head = el('div', '', 'drawerHead');
  const leftMeta = el('div', '', 'rowHead');
  leftMeta.append(
    el('span', active.kind === 'chest' ? 'CHEST TARGET' : 'NPC TARGET', 'drawerCode'),
    el('span', active.verified ? '实测路标' : '坐标参考', 'badge ' + (active.verified ? 'verified' : 'unverified'))
  );
  head.append(leftMeta, action('收起 ›', () => { drawerCollapsed = true; renderAtlas(); }, 'link'));
  scroll.append(head);

  scroll.append(el('h2', active.title, 'serif drawerTitle'));
  if (active.reward) scroll.append(el('div', active.reward, 'drawerReward'));

  const steps = Math.max(1, Math.round((active.dist || 0) / 150));
  const metrics = el('div', '', 'drawerMetrics mono');
  const m1 = el('div', '', 'metricCell');
  m1.append(el('span', '方向与步数'), el('strong', active.dir === '附近' ? '存档点附近' : `${active.dir} · 约 ${steps} 步`));
  const m2 = el('div', '', 'metricCell');
  const dz = active.dz || 0;
  m2.append(el('span', '垂直高差'), el('strong', `${active.level || '同层'} (${dz >= 0 ? '+' : ''}${dz})`));
  metrics.append(m1, m2);
  scroll.append(metrics);

  const elev = el('div', '', 'elevBox');
  const elevHead = el('div', '', 'elevHead mono');
  elevHead.append(el('span', '垂直海拔剖面'), el('span', active.level === '高处' ? '需往上走' : active.level === '低处' ? '在低处/台下' : '基本同层'));
  elev.append(elevHead);
  const svgWrap = document.createElement('div');
  svgWrap.innerHTML = elevationSvg(dz);
  elev.append(svgWrap);
  scroll.append(elev);

  if (active.route) {
    scroll.append(el('p', (active.verified ? '' : '参考路标（待实测）：') + active.route, 'drawerText'));
  } else {
    scroll.append(el('p', active.bearing || '暂无文字路标，请按上方方位与高差前行，或按 Alt+S 截屏问 AI。', 'drawerText'));
  }
  if (active.alternate) scroll.append(el('div', '换个参照物：' + active.alternate, 'drawerAlt'));

  // 当前路线关键防错过风险（精简展示首条）
  const risk = activePlan()?.risks?.[0];
  if (risk) {
    const warn = el('div', '', 'warning');
    warn.append(el('strong', '节点提醒 · ' + risk.title), el('p', risk.text));
    scroll.append(warn);
  }

  // 本图宝箱快速清单
  const chests = entities.filter(e => e.kind === 'chest');
  if (chests.length > 1) {
    const listBox = el('div', '', 'drawerList');
    listBox.append(el('h4', `本图宝箱 (${chests.filter(c => c.done === true).length}/${chests.length})`));
    for (const c of chests) {
      const rowBtn = action('', () => { mapTargetKey = c.key; renderAtlas(); },
        'drawerItem' + (c.key === active.key ? ' active' : '') + (c.done === true ? ' done' : ''));
      rowBtn.append(el('span', c.title), el('span', c.done === true ? '已开' : `${c.dir} · ${Math.max(1, Math.round(c.dist / 150))}步`, 'mono muted'));
      listBox.append(rowBtn);
    }
    scroll.append(listBox);
  }
  drawer.append(scroll);

  const footer = el('div', '', 'drawerFooter');
  const fullRow = rowByKey(active.key);
  if (fullRow) footer.append(action('完整详情', () => detail(fullRow), 'subtle'));
  footer.append(action('📷 截屏指路', () => api.capture_to_companion(), 'primary'));
  drawer.append(footer);
}

/* ==================== 百科条目与详情弹窗（含防剧透分级揭示） ==================== */
function status(row) {
  const cls = ['已关闭', '已完成', '已开启', '已修复', '未接取'].includes(row.state) ? 'dim' :
    ['待确认', '修复中', '未开启', '未收集'].includes(row.state) ? 'warn' : '';
  return el('span', row.state, 'state ' + cls);
}
function panel(title, link, fn) {
  const container = el('section', '', 'panel');
  const bar = el('div', '', 'sideHeader');
  bar.append(el('h2', title, 'lineTitle'));
  if (link) bar.append(action(link + ' ›', fn));
  container.append(bar);
  return container;
}
function summary(row) {
  if (row.group === 'relics' && row.state === '修复中') return '准备' + row.material + '，交给李清浊。';
  return row.bearing || row.current || row.route || row.condition || row.steps?.[0]?.text || row.area || '';
}
function entry(row, compact = false) {
  const node = action('', () => detail(row), compact ? 'entry' : 'result');
  const head = el('div', '', 'rowHead');
  if (!compact) head.append(el('span', row.kind || categories[row.group], 'tag'));
  if (compact) head.append(el('h3', row.title));
  if (row.state) head.append(status(row));
  node.append(head);
  if (!compact) {
    node.append(el('h3', row.title));
    if (row.area || row.regions[0]) node.append(el('small', row.area || row.regions[0]));
  }
  const text = summary(row);
  if (text) node.append(el('p', text));
  if (row.reward && (!compact || row.group === 'chests')) node.append(el('div', row.reward, 'reward clamp'));
  if (row.group === 'relics' && !compact) node.append(el('div', '修复材料 · ' + row.material, 'reward'));
  return node;
}
function meter(part, total, label) {
  const line = el('div', '', 'progressLine');
  const bar = el('div', '', 'meter');
  for (let i = 0; i < total; i++) bar.append(el('i', '', i < part ? 'lit' : ''));
  line.append(bar, label + ' ' + part + ' / ' + total);
  return line;
}
function chestMap(row) {
  const others = rows.filter(r => r.group === 'chests' && r.area === row.area && r.scene === row.scene &&
    Number.isFinite(r.x) && Number.isFinite(r.y)).sort((a, b) => Number(a.id) - Number(b.id));
  if (!others.length || !Number.isFinite(row.x) || !Number.isFinite(row.y)) return null;
  const diagram = el('div', '', 'diagram');
  diagram.append(el('h3', (row.scene || row.area) + ' · 宝箱相对位置'));
  const plane = el('div', '', 'map');
  const labels = el('div', '', 'mapLabels');
  const pxy = view?.location === row.area ? view?.journal?.radar?.playerXY : null;
  if (pxy && Number.isFinite(pxy.x) && Number.isFinite(pxy.y)) {
    const you = el('span', '你', 'point playerDot');
    you.style.left = Math.max(5, Math.min(95, pxy.x)) + '%';
    you.style.top = Math.max(11, Math.min(89, pxy.y)) + '%';
    you.title = '存档位置';
    plane.append(you);
  }
  others.forEach((chest, index) => {
    const go = () => detail(chest);
    const n = String(index + 1);
    const mark = action(n, go, 'point');
    mark.style.left = Math.max(5, Math.min(95, chest.x)) + '%';
    mark.style.top = Math.max(11, Math.min(89, chest.y)) + '%';
    mark.title = chest.title;
    mark.setAttribute('aria-label', chest.title);
    const key = action(n + ' · ' + chest.title, go, 'key');
    for (const item of [mark, key]) {
      item.classList.toggle('opened', chest.done === true);
      item.classList.toggle('current', chest.key === row.key);
    }
    plane.append(mark);
    labels.append(key);
  });
  diagram.append(plane, labels);
  return diagram;
}
function detail(row, refresh = false) {
  if (!refresh && openKey && openKey !== row.key && $('sheet').open) {
    if (trail[trail.length - 1] === row.key) trail.pop();
    else trail.push(openKey);
  }
  openKey = row.key;
  const dialog = $('sheet');
  const scrollPos = refresh ? dialog.scrollTop : 0;
  const crumb = $('breadcrumb');
  crumb.replaceChildren();
  const previous = rows.find(item => item.key === trail[trail.length - 1]);
  if (previous) crumb.append(action('← 返回', () => detail(previous)));
  crumb.append([row.kind || categories[row.group], row.area].filter(Boolean).join('  /  '));
  const body = $('detail');
  const title = el('div', '', 'titleBar');
  title.append(el('h2', row.title));
  if (row.state) title.append(status(row));
  body.replaceChildren(title);
  const section = (name, text) => { if (text) body.append(el('h3', name), el('p', text)); };
  if (row.warning) body.append(el('div', row.warning, 'warning'));

  if (row.group === 'tasks') {
    const inRoute = row.steps?.some(s => s.text === row.current && s.state === 'current');
    if (!inRoute || row.steps.findIndex(s => s.state === 'current') > 2) {
      section(row.state === '进行中' ? '当前目标' : '任务提示', row.current);
    }
    if (row.condition !== row.current) section('触发条件', row.condition);
    if (row.steps?.length) {
      body.append(el('h3', '任务路线'));
      const curIdx = row.steps.findIndex(s => s.state === 'current');
      const shouldHide = spoilerGuard && !revealedSpoilers.has(row.key) && row.state !== '已完成';
      const cut = shouldHide ? (curIdx >= 0 ? curIdx + 1 : 1) : row.steps.length;
      const visibleSteps = row.steps.slice(0, cut);
      const hiddenCount = row.steps.length - visibleSteps.length;
      const list = el('ol', '', 'steps');
      for (const step of visibleSteps) {
        const item = el('li', '', step.state);
        if (step.state === 'current') item.append(el('span', '当前'));
        if (step.state === 'next') item.append(el('span', '后续  '));
        if (step.area && !step.text.includes(step.area)) item.append(el('span', step.area + '  ·  ', 'muted'));
        if (step.state === 'done') item.append(el('span', '✓  '));
        item.append(step.text);
        personLinks(item, step.text, step.area);
        list.append(item);
      }
      body.append(list);
      if (hiddenCount > 0) {
        const veil = el('div', '', 'spoilerVeil');
        veil.append(
          el('span', `防剧透保护中 · 已遮盖后续 ${hiddenCount} 步剧情`),
          action('揭晓后续步骤', () => { revealedSpoilers.add(row.key); detail(row, true); }, 'subtle')
        );
        body.append(veil);
      }
    }
  } else {
    section('相对存档方位', row.bearing);
    section(row.group === 'people' ? '出现条件' : row.group === 'relics' ? '收集与交付' : '前置条件', row.condition);
    const routeLabel = row.group === 'relics' ? '获取路线' : row.verified === false ? '参考路标（待实测）' : '位置与走法';
    section(routeLabel, row.route);
    section('换个参照物', row.alternate);
    if (row.verified === false) {
      body.append(el('p', '坐标方位来自游戏数据；文字路标尚未实测，若现场对不上可在地图探索或按 Alt+S 截屏问 AI。', 'muted'));
    }
    if (row.group === 'relics') personLinks(body, row.condition, '雾岛');
    if (row.group === 'chests') {
      section('奖励', row.reward);
      const diagram = chestMap(row);
      if (diagram) body.append(diagram);
    }
    if (row.material) section('前往雾岛找李清浊修复', row.material + '。');
  }
  if (row.group !== 'chests') section('奖励', row.reward);
  if (row.group === 'chests' || row.group === 'relics') {
    const other = rows.find(r => row.group === 'chests'
      ? r.group === 'relics' && String(r.box) === String(row.id)
      : r.group === 'chests' && String(row.box) === String(r.id));
    if (other) {
      body.append(el('h3', other.group === 'chests' ? '对应宝箱' : '对应奇珍'));
      body.append(entry(other, true));
    }
  }
  if (row.group === 'tasks' && row.area) {
    const stops = row.area.split('、');
    const nearby = rows.filter(box => box.group === 'chests' && stops.includes(box.area) && (!view || box.done === false));
    if (nearby.length) {
      body.append(el('h3', (view ? '沿途未开宝箱' : '沿途宝箱') + ' · ' + nearby.length + ' 处'));
      for (const box of nearby) body.append(entry(box, true));
    }
  }
  extraDetail(row, body);
  if (row.source) body.append(el('footer', '资料来源 · ' + row.source));
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = scrollPos;
}

function options(id, label, values, requested) {
  const select = $(id);
  const previous = requested ?? select.value;
  select.replaceChildren(new Option(label, ''));
  for (const val of values) select.add(new Option(val, val));
  select.value = values.includes(previous) ? previous : '';
  select.hidden = values.length < 2;
}
function configureFilters(defaults = null) {
  const scope = rows.filter(row => page === 'home' || page === 'search' || row.group === page);
  const unique = key => [...new Set(scope.map(r => r[key]).filter(Boolean))];
  const selectedValue = name => defaults ? (defaults[name] || '') : undefined;
  const areas = [...new Set(scope.flatMap(row => row.regions))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  options('area', '全部地区', areas, selectedValue('area'));
  options('kind', '全部类型', unique('kind'), selectedValue('kind'));
  options('state', '全部进度', unique('state'), selectedValue('state'));
}
function navigate(target, filters = {}) {
  page = target;
  if (target !== 'search') $('query').value = '';
  configureFilters(filters);
  renderAtlas();
  renderPage();
  $('overlayScroll').scrollTop = 0;
}
function bindSearch() {
  const query = $('query');
  let composing = false;
  function search() {
    if (query.value.trim()) {
      if (page === 'search') renderPage();
      else navigate('search');
    } else if (page === 'search') {
      page = hasRadar() ? 'map' : 'home';
      configureFilters({});
      renderAtlas();
      renderPage();
    }
  }
  query.addEventListener('compositionstart', () => { composing = true; });
  query.addEventListener('compositionend', () => { composing = false; search(); });
  query.addEventListener('input', event => { if (!composing && !event.isComposing) search(); });
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if (query.disabled || document.querySelector('dialog[open]')) return;
    if (event.target.isContentEditable || event.target.matches('input, textarea, select')) return;
    event.preventDefault();
    query.focus();
  });
}

function renderPage() {
  syncMode();
  const overlay = $('overlayPanel');
  const content = $('content');
  content.replaceChildren();
  $('filters').hidden = true;
  $('total').textContent = '';

  const activeNav = page === 'search' ? 'home' : page;
  navButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.page === activeNav)));

  // 地图探索态：隐藏百科浮层，把全屏画布交给地图！
  if (page === 'map' && hasRadar()) {
    overlay.hidden = true;
    document.body.classList.remove('overlayOpen');
    return;
  }

  overlay.hidden = false;
  document.body.classList.add('overlayOpen');
  $('backToMap').hidden = !hasRadar();
  $('overlayHeading').textContent = pageTitles[page] || '游戏百科';

  if (!view && !rows.length) return;
  if (page === 'route' && !activePlan()) {
    const tips = panel('下一步建议');
    for (const text of view.tips || []) tips.append(el('p', text, 'historyRow'));
    const details = panel('存档进度');
    for (const [name, value] of Object.entries(view.facts || {})) details.append(el('p', name + '  ·  ' + value, 'historyRow'));
    if (view.tips?.length) content.append(tips);
    if (details.childElementCount > 1) content.append(details);
    return;
  }
  if (page === 'route') {
    content.append(planHome());
    return;
  }
  if (page === 'history') {
    const history = panel('与上次读取相比');
    for (const change of view.changes) history.append(el('p', change, 'historyRow'));
    content.append(history);
    return;
  }

  $('filters').hidden = false;
  const terms = $('query').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filterKeys = ['kind', 'state'];
  const filtered = rows.filter(row => (page === 'home' || page === 'search' || row.group === page) &&
    (!$('area').value || row.regions.includes($('area').value)) &&
    filterKeys.every(key => !$(key).value || row[key] === $(key).value) &&
    terms.every(term => row.search.includes(term)));
  if (page === 'search') {
    const q = $('query').value.trim();
    const rank = row => row.title === q ? 0 : row.title.includes(q) ? 1 : 2;
    filtered.sort((a, b) => rank(a) - rank(b));
  }
  $('total').textContent = '共 ' + filtered.length + ' 条';
  if (!filtered.length) {
    content.append(el('p', '没有匹配的攻略，试试其他关键词或清空筛选。', 'blank'));
    return;
  }
  const results = el('div', '', 'results');
  content.append(results);
  let shown = 0;
  const more = action('继续浏览', draw, 'more');
  function draw() {
    for (const row of filtered.slice(shown, shown + 60)) results.append(entry(row));
    shown = results.childElementCount;
    more.hidden = shown === filtered.length;
    more.textContent = '继续浏览 · 还有 ' + (filtered.length - shown) + ' 条';
  }
  draw();
  content.append(more);
}

async function update(force = false) {
  clearTimeout(timer);
  if (!game || !following || changingPlugin) return;
  const ticket = ++sequence;
  if (force) $('status').textContent = '正在读取';
  try {
    const snapshot = await api.refresh(game, selected[game] || '', force, revision);
    if (ticket !== sequence) return;
    slotOptions(snapshot.saves || []);
    revision = snapshot.revision || '';
    if ('view' in snapshot && (snapshot.view || view)) prepare(snapshot.view);
    const warning = snapshot.warning;
    $('empty').hidden = !!view || !!rows.length;
    if (!view) $('source').textContent = snapshot.hint || '等待存档';
    $('empty').textContent = snapshot.hint || (warning ? '请检查存档文件，或选取其他存档。' : '');
    if (!rows.length && !view) {
      $('empty').append(el('p', '这个版本的插件需要存档才能查看攻略。'), action('检查百科更新', openPlugins, 'primary'));
    }
    message(warning ? warning + (view ? ' 当前显示上次读取的进度。' : '') : '');
    $('status').textContent = warning ? '等待重试' : view ? '实时同步' : '等待存档';
    $('status').classList.toggle('live', !!view && !warning);
    publishGuide();
  } catch (error) {
    if (ticket === sequence) {
      $('status').textContent = '等待重试';
      $('status').classList.remove('live');
      message('暂时无法更新。' + error.message);
      publishGuide();
    }
  } finally {
    if (ticket === sequence && game && !changingPlugin) timer = setTimeout(update, 2000);
  }
}

async function openBook() {
  clearTimeout(timer);
  const ticket = ++sequence;
  const key = game;
  book = {};
  canRead = false;
  following = false;
  revision = '';
  page = 'home';
  mapTargetKey = '';
  $('query').value = '';
  message('');
  prepare(null);
  $('mini').hidden = !key;
  $('mini').disabled = !!key;
  $('changeSave').hidden = true;
  $('savePopover').hidden = true;
  $('status').classList.remove('live');
  $('empty').hidden = !!key;
  $('status').textContent = key ? '正在载入' : '等待安装';
  if (!key) {
    $('chapter').textContent = '开始使用';
    $('place').textContent = '行迹';
    $('overlayPanel').hidden = false;
    $('empty').hidden = false;
    $('empty').replaceChildren(el('p', '安装游戏插件后，即可打开百科并跟随本机存档。'), action('打开插件中心', openPlugins, 'primary'));
    publishGuide();
    return;
  }
  try {
    const result = await api.encyclopedia(key);
    if (ticket !== sequence) return;
    book = result.journal || {};
    canRead = result.canRead;
    prepare(null);
    $('mini').disabled = false;
    updateSaveControls();
    // 有读档能力的游戏默认自动跟读，直接激活全幅地形画布！
    if (canRead) switchSave(true);
    else publishGuide();
  } catch (error) {
    if (ticket === sequence) {
      $('status').textContent = '加载失败';
      message(error.message);
      publishGuide();
    }
  }
}

function updateSaveControls() {
  $('changeSave').hidden = !canRead;
  $('autoSave').textContent = following && Object.keys(book).length ? '停止跟随' : '自动读档';
  if (!following) {
    $('source').textContent = canRead ? '已暂停跟随存档（纯百科模式）' : '当前插件提供百科资料';
    $('status').textContent = '百科模式';
    $('status').classList.remove('live');
  }
}

function switchSave(enabled = true) {
  clearTimeout(timer);
  sequence++;
  revision = '';
  following = enabled && canRead;
  message('');
  prepare(null);
  updateSaveControls();
  $('empty').hidden = !!rows.length || following;
  if (following) update(true);
  else publishGuide();
}

function bindCanvasPanZoom() {
  const vp = $('atlasViewport');
  let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
  vp.addEventListener('pointerdown', e => {
    if (e.target.closest('.mapPin')) return;
    dragging = true;
    vp.classList.add('dragging');
    sx = e.clientX; sy = e.clientY; ox = panX; oy = panY;
    vp.setPointerCapture(e.pointerId);
  });
  vp.addEventListener('pointermove', e => {
    if (!dragging) return;
    panX = ox + (e.clientX - sx);
    panY = oy + (e.clientY - sy);
    applyTransform(false);
  });
  const stop = () => { dragging = false; vp.classList.remove('dragging'); };
  vp.addEventListener('pointerup', stop);
  vp.addEventListener('pointercancel', stop);
  vp.addEventListener('wheel', e => {
    if (page !== 'map') return;
    e.preventDefault();
    zoom = Math.max(0.65, Math.min(2.4, zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
    applyTransform(false);
  }, { passive: false });
  vp.addEventListener('dblclick', () => resetPanZoom(true));

  $('zoomIn').onclick = () => { zoom = Math.min(2.4, zoom * 1.2); applyTransform(true); };
  $('zoomOut').onclick = () => { zoom = Math.max(0.65, zoom / 1.2); applyTransform(true); };
  $('zoomReset').onclick = () => resetPanZoom(true);
  $('toggleNpc').onclick = () => {
    showNpcPins = !showNpcPins;
    $('toggleNpc').setAttribute('aria-pressed', String(showNpcPins));
    renderAtlas();
  };
  $('reopenDrawer').onclick = () => { drawerCollapsed = false; renderAtlas(); };
  $('backToMap').onclick = () => navigate('map');
}

function syncSpoilerBtn() {
  const btn = $('spoilerBtn');
  btn.setAttribute('aria-pressed', String(spoilerGuard));
  btn.textContent = spoilerGuard ? '防剧透:开' : '防剧透:关';
}

window.addEventListener('error', e => {
  if (api && api.report_js_error) api.report_js_error('guide', `${e.message} @ ${e.lineno}:${e.colno}`);
});
window.addEventListener('unhandledrejection', e => {
  if (api && api.report_js_error) api.report_js_error('guide', String(e.reason || 'rejection'));
});
window.addEventListener('pywebviewready', () => {
  api = window.pywebview.api;
  $('game').onchange = () => selectGame($('game').value);
  $('changeSave').onclick = () => {
    const hidden = !$('savePopover').hidden;
    $('savePopover').hidden = hidden;
    $('changeSave').setAttribute('aria-expanded', String(!hidden));
  };
  document.addEventListener('click', e => {
    if (!$('savePopover').hidden && !e.target.closest('#savePopover, #changeSave')) {
      $('savePopover').hidden = true;
      $('changeSave').setAttribute('aria-expanded', 'false');
    }
  });
  $('slots').onchange = () => { selected[game] = $('slots').value; switchSave(true); };
  $('refresh').onclick = () => update(true);
  $('browse').onclick = async () => {
    const target = game;
    try {
      const path = await api.browse(target);
      if (path && target === game) { selected[game] = path; switchSave(true); }
    } catch (error) { message(error.message); }
  };
  $('pin').onclick = async function () {
    try {
      const flag = await api.pin(this.getAttribute('aria-pressed') !== 'true');
      this.setAttribute('aria-pressed', String(flag));
      this.textContent = flag ? '取消置顶' : '置顶';
    } catch (error) { message(error.message); }
  };
  $('spoilerBtn').onclick = () => {
    spoilerGuard = !spoilerGuard;
    revealedSpoilers.clear();
    syncSpoilerBtn();
    api.set_spoiler_guard(spoilerGuard).catch(() => {});
    if (openKey) {
      const cur = rowByKey(openKey);
      if (cur) detail(cur, true);
    }
  };
  for (const btn of navButtons) btn.onclick = () => navigate(btn.dataset.page);
  for (const name of ['kind', 'state', 'area']) $(name).onchange = renderPage;
  bindSearch();
  bindCanvasPanZoom();
  $('reset').onclick = () => navigate(page === 'search' ? 'home' : page);
  $('close').onclick = () => $('sheet').close();
  $('sheet').onclose = () => { openKey = null; trail.length = 0; };
  $('sheet').onclick = event => { if (event.target === $('sheet')) $('sheet').close(); };
  startJourney();
});
