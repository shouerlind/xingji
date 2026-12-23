'use strict';
const $ = id => document.getElementById(id);
let api, state = {}, historyTurns = [], waiting = false, autoTimer, pulseTimer, generation = 0;
let activeShot = null, useWeb = false, focusedRadarKey = '';
let hudCompact = false, hudOpacity = 0.92, lastChangeSig = '';
const OPACITY_STEPS = [0.92, 0.78, 1.0];

function part(tag, text, cls = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function applyCompactUI() {
  document.body.classList.toggle('compact', hudCompact);
  $('compactBtn').textContent = hudCompact ? '展开' : '极简';
  $('expandToggle').textContent = hudCompact ? '展开雷达与 AI ▾' : '极简 HUD ▴';
}

function setCompact(flag, syncHost = true) {
  hudCompact = Boolean(flag);
  applyCompactUI();
  if (syncHost && api && api.hud_set_mode) {
    api.hud_set_mode(hudCompact).catch(() => {});
  }
}

function applyOpacityUI() {
  $('opacityBtn').textContent = Math.round(hudOpacity * 100) + '%';
}

function clearShot() {
  activeShot = null;
  $('shotBox').hidden = true;
  $('shotPreview').removeAttribute('src');
  $('prompt').placeholder = state.slot ? '按 Alt+S 截屏，或直接追问…' : '查一查人物、任务和地点…';
}

function attachShot(shot) {
  if (!shot || !shot.id || !shot.dataUrl) return;
  if (hudCompact) setCompact(false, true);
  activeShot = shot;
  $('shotPreview').src = shot.dataUrl;
  $('shotSource').textContent = (shot.source || '当前画面') + (shot.capturedAt ? ' · ' + shot.capturedAt : '');
  $('shotBox').hidden = false;
  $('prompt').placeholder = '已附截图，直接发送或点上方快捷问题…';
  $('prompt').focus();
}

function resetChat() {
  generation++;
  waiting = false;
  historyTurns = [];
  $('conversation').replaceChildren();
  $('feedback').textContent = '';
  $('explanation').hidden = true;
  $('forget').hidden = true;
  $('send').disabled = false;
  $('explain').disabled = false;
  $('snap').disabled = false;
  $('quickSnap').disabled = false;
}

function radarItems() {
  const radar = state.radar;
  if (!radar) return [];
  const items = [];
  for (const c of radar.chests || []) items.push({ ...c, kind: 'chest' });
  const stepText = (state.step?.title || '') + ' ' + (state.step?.text || '');
  const mentioned = new Set();
  for (const p of radar.people || []) {
    if (p.title && p.title.length >= 2 && stepText.includes(p.title)) mentioned.add(p.key);
  }
  let extra = 0;
  for (const p of radar.people || []) {
    if (mentioned.has(p.key)) items.push({ ...p, kind: 'person', relevant: true });
    else if (extra < 4 && p.dist < 5500) { items.push({ ...p, kind: 'person', relevant: false }); extra++; }
  }
  return items;
}

function updateCompass(target) {
  const dial = $('compassDial');
  if (!target || typeof target.dx !== 'number' || typeof target.dy !== 'number') {
    dial.hidden = true;
    return;
  }
  dial.hidden = false;
  // 游戏画面：+dx 向上(0deg)，+dy 向右(90deg)
  const angle = Math.round(Math.atan2(target.dy, target.dx) * 180 / Math.PI);
  $('compassNeedle').style.transform = `rotate(${angle}deg)`;
  const steps = Math.max(1, Math.round((target.dist || 0) / 150));
  $('compassDist').textContent = target.dist < 420 ? '附近' : `${steps}步`;
}

function renderRadar() {
  const box = $('radarBox');
  const items = radarItems();
  if (!state.radar || !items.length) {
    box.hidden = true;
    updateCompass(null);
    return;
  }
  box.hidden = false;
  const openChests = (state.radar.chests || []).filter(c => c.done === false);
  $('radarMeta').textContent = (openChests.length ? `未开 ${openChests.length} 箱 · ` : '') + '保存刷新';

  const stepKey = state.step?.key || '';
  if (!items.some(i => i.key === focusedRadarKey)) {
    const preferred = items.find(i => i.key === stepKey)
      || items.find(i => i.kind === 'chest' && i.done === false)
      || items.find(i => i.relevant)
      || items[0];
    focusedRadarKey = preferred?.key || '';
  }

  const current = items.find(i => i.key === focusedRadarKey) || items[0];
  updateCompass(current);

  const core = items.filter(i => i.key === focusedRadarKey || i.key === stepKey || (i.kind === 'chest' && i.done === false) || i.relevant);
  const dists = (core.length ? core : items).map(i => Math.max(Math.abs(i.dx), Math.abs(i.dy)));
  const maxSpan = Math.max(1600, Math.min(12000, Math.max(...dists, 1600) * 1.18));

  const plane = $('radarPlane');
  plane.replaceChildren(
    part('span', '上', 'compassMark n'),
    part('span', '下', 'compassMark s'),
    part('span', '左', 'compassMark w'),
    part('span', '右', 'compassMark e'),
    part('i', '', 'radarRing r1'),
    part('i', '', 'radarRing r2'),
    part('span', '你', 'radarYou')
  );

  for (const item of items) {
    let nx = item.dy / maxSpan;
    let ny = -item.dx / maxSpan;
    const mag = Math.hypot(nx, ny);
    if (mag > 0.88) { nx = nx / mag * 0.88; ny = ny / mag * 0.88; }
    const btn = document.createElement('button');
    btn.type = 'button';
    let cls = 'radarDot ' + item.kind;
    if (item.done === true) cls += ' opened';
    if (item.key === stepKey) cls += ' target';
    if (item.key === focusedRadarKey) cls += ' selected';
    btn.className = cls;
    btn.style.left = (50 + nx * 46).toFixed(1) + '%';
    btn.style.top = (50 + ny * 44).toFixed(1) + '%';
    const lvl = item.level && item.level !== '同层' ? ` · ${item.level}` : '';
    btn.title = `${item.title}（${item.dir}${lvl}）`;
    btn.textContent = item.kind === 'person' ? '人' : (item.done === true ? '✓' : '箱');
    btn.onclick = () => { focusedRadarKey = item.key; renderRadar(); };
    plane.append(btn);
  }

  const focus = $('radarFocus');
  focus.replaceChildren();
  if (!current) return;
  const head = part('div', '', 'radarFocusHead');
  head.append(part('strong', current.title));
  if (current.level && current.level !== '同层') {
    head.append(part('span', current.level, 'badge ' + (current.level === '高处' ? 'high' : 'low')));
  }
  head.append(part('span', current.verified ? '实测' : '坐标参考', 'badge ' + (current.verified ? 'verified' : 'unverified')));
  const askBtn = part('button', '问 AI', 'link');
  askBtn.type = 'button';
  askBtn.onclick = () => ask(`我在${state.location || '当前地图'}，怎么去「${current.title}」？`);
  head.append(askBtn);
  focus.append(head);
  focus.append(part('p', current.bearing || `相对存档位置：${current.dir}`, 'radarBearing'));
  if (current.reward) focus.append(part('p', '奖励：' + current.reward, 'radarReward'));
}

function flashPulse(changes) {
  if (!Array.isArray(changes) || !changes.length) return;
  const sig = (state.revision || '') + '|' + changes.join(',');
  if (sig === lastChangeSig) return;
  lastChangeSig = sig;
  const bar = $('pulseBar');
  bar.textContent = '✓ 进度更新：' + changes.slice(0, 2).join(' · ');
  bar.hidden = false;
  clearTimeout(pulseTimer);
  pulseTimer = setTimeout(() => { bar.hidden = true; }, 5500);
}

function showRoute() {
  $('location').textContent = state.location || state.name || '随玩 HUD';
  const hk = state.hotkeys || {};
  const hkHint = hk.toggle ? ` · ${hk.toggle}` : '';
  $('saved').textContent = (state.slot ? state.slot + ' · ' + state.status : state.source || '请在百科选择游戏') + hkHint;
  $('saved').disabled = !state.canRead;
  $('liveDot').style.background = state.slot ? 'var(--teal)' : 'var(--brass)';

  $('goal').hidden = !state.modes?.length;
  $('goal').replaceChildren(...(state.modes || []).map(mode => new Option(mode.name, mode.id)));
  $('goal').value = state.mode;

  const meta = $('trackerMeta');
  meta.replaceChildren();
  const altWrap = $('trackerAlt');
  altWrap.hidden = true;

  if (state.step) {
    if (state.step.area) meta.append(part('span', state.step.area, 'tag'));
    if (state.verified === true) meta.append(part('span', '实测', 'badge verified'));
    else if (state.verified === false) meta.append(part('span', '坐标参考', 'badge unverified'));
    if (state.step.key) {
      const detail = part('button', '详情 ›', 'link');
      detail.style.marginLeft = 'auto';
      detail.onclick = () => api.companion_action('book', state.step.key);
      meta.append(detail);
    }
    $('trackerTitle').textContent = state.step.title;
    const pText = state.person ? [state.person.bearing, state.person.route].filter(Boolean).join(' ') : '';
    $('trackerText').textContent = state.step.text + (pText ? `（${state.person.title}：${pText}）` : '');
    if (state.alternate) {
      altWrap.hidden = false;
      $('trackerAltText').textContent = state.alternate;
    }
  } else if (state.tips?.length) {
    $('trackerTitle').textContent = '当前目标';
    $('trackerText').textContent = state.tips[0];
  } else {
    $('trackerTitle').textContent = state.slot ? '本阶段已完成' : '百科问答';
    $('trackerText').textContent = state.slot ? '可在地图探索或百科查阅其他目标。'
      : state.canRead ? '在游戏里保存一次后，这里会自动指示方向与防错过提醒。' : '可以根据当前游戏的百科资料提问。';
  }

  // 紧凑首条风险提示（在极简 HUD 下也可见！）
  const risks = state.risks || [];
  const topRisk = risks.find(r => r.text);
  const riskBar = $('trackerRisk');
  if (topRisk) {
    riskBar.hidden = false;
    riskBar.textContent = `⚠ ${topRisk.title || '别错过'}：${topRisk.text}`;
  } else if (state.warning) {
    riskBar.hidden = false;
    riskBar.textContent = `⚠ ${state.warning}`;
  } else {
    riskBar.hidden = true;
  }

  renderRadar();

  // 展开区附加提醒与 DLC
  const alerts = $('warnings');
  alerts.replaceChildren();
  if (state.notice) alerts.append(part('div', state.notice, 'warning'));
  const seen = new Set(topRisk ? [topRisk.text] : []);
  for (const risk of risks) {
    if (!risk.text || seen.has(risk.text)) continue;
    seen.add(risk.text);
    const item = part('div', '', 'warning');
    item.append(part('strong', risk.title || '别错过'), part('p', risk.text));
    alerts.append(item);
  }
  if (state.dlc) {
    const dlc = part('details', '', 'dlc');
    dlc.style.marginTop = '8px';
    dlc.append(part('summary', 'DLC · ' + state.dlc.title), part('p', state.dlc.text), part('p', state.dlc.timing, 'timing'));
    alerts.append(dlc);
  }
}

function apply(next) {
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  const changed = state.game !== next.game || state.revision !== next.revision || state.mode !== next.mode ||
    state.aiRevision !== next.aiRevision;
  const refresh = changed || state.ai !== next.ai || state.auto !== next.auto;
  const hadRevision = Boolean(state.revision);
  if (changed || state.ai !== next.ai) {
    if (state.game !== next.game) { $('prompt').value = ''; clearShot(); }
    resetChat();
  }
  if (typeof next.hudOpacity === 'number' && !state.game) {
    hudOpacity = next.hudOpacity;
    applyOpacityUI();
  }
  if (typeof next.hudCompact === 'boolean' && !state.game) {
    hudCompact = next.hudCompact;
    applyCompactUI();
  }
  state = next;
  showRoute();
  if (hadRevision && next.changes?.length) flashPulse(next.changes);
  $('setup').textContent = state.ai ? 'AI 设置' : 'AI · 未配置';
  $('send').textContent = state.ai ? '发送' : '设置 AI';
  $('explain').hidden = !state.ai || !state.step;
  if (refresh) {
    clearTimeout(autoTimer);
    if (state.auto && state.step && state.ai && !hudCompact) autoTimer = setTimeout(() => ask(''), 900);
  }
}

async function captureGame() {
  if (waiting) return;
  $('snap').disabled = true;
  $('quickSnap').disabled = true;
  if (hudCompact) setCompact(false, true);
  $('feedback').textContent = '正在截取游戏画面…';
  try {
    const shot = await api.capture_screen(true);
    $('feedback').textContent = '';
    attachShot(shot);
  } catch (error) {
    $('feedback').textContent = '截屏失败：' + error.message;
  } finally {
    $('snap').disabled = false;
    $('quickSnap').disabled = false;
  }
}

function renderReplyCard(question, result) {
  const wrap = part('div', '', 'replyCard');
  wrap.append(part('p', result.answer, 'response'));
  const meta = part('div', '', 'replyMeta');
  if (result.usedImage) meta.append(part('span', '📷 已看图', 'badge verified'));
  if (result.usedWeb) meta.append(part('span', result.webCount ? `🌐 联网 ${result.webCount} 条` : '🌐 未检出网页', 'badge unverified'));
  if (result.loggedGap) {
    meta.append(part('span', '✓ 已记本地缺口', 'badge gap'));
  } else if (question) {
    const flag = part('button', '记为攻略缺口', 'link');
    flag.type = 'button';
    flag.onclick = async () => {
      flag.disabled = true;
      try {
        await api.log_gap(question, result.answer, state.game || '', state.location || '', state.mode || '', state.step?.title || '', result.sources || []);
        flag.replaceWith(part('span', '✓ 已记本地缺口', 'badge gap'));
      } catch {
        flag.disabled = false;
      }
    };
    meta.append(flag);
  }
  wrap.append(meta);
  if (result.sources?.length) {
    const details = part('details', '', 'webSources');
    details.append(part('summary', `网络参考来源（待核实 · ${result.sources.length} 条）`));
    const list = part('ul', '');
    for (const src of result.sources) {
      const li = part('li', '');
      li.append(part('strong', src.title || '网页'), part('small', ' · ' + src.url));
      list.append(li);
    }
    details.append(list);
    wrap.append(details);
  }
  return wrap;
}

async function ask(question, { allowAutoShot = true } = {}) {
  if (waiting) return;
  if (!state.ai) return api.companion_action('settings');
  if (!state.slot && !state.book) { $('feedback').textContent = '请先在百科选择游戏。'; return; }
  if (hudCompact) setCompact(false, true);
  clearTimeout(autoTimer);
  const ticket = ++generation;
  const shot = allowAutoShot ? activeShot : null;
  const web = Boolean(useWeb && (question || shot));
  waiting = true;
  $('send').disabled = true;
  $('explain').disabled = true;
  $('snap').disabled = true;
  $('quickSnap').disabled = true;
  const statusParts = [];
  if (shot) statusParts.push('分析游戏画面');
  if (web) statusParts.push('联网检索公开攻略');
  if (!statusParts.length) statusParts.push(state.slot ? '结合当前存档查资料' : '查询百科');
  $('feedback').textContent = '正在' + statusParts.join('并') + '…';
  if (question) $('prompt').value = '';
  try {
    let result;
    if (question || shot) {
      result = await api.ask_plus(question, state.revision, state.mode, historyTurns, state.game, shot?.id || '', web);
    } else {
      const answer = await api.ask('', state.revision, state.mode, historyTurns, state.game);
      result = { answer, sources: [], loggedGap: false, usedImage: false, usedWeb: false, webCount: 0 };
    }
    if (ticket !== generation) return;
    $('feedback').textContent = '';
    const shownQuestion = question || (shot ? '[游戏截图] 帮我看当前画面' : '解读这一步');
    historyTurns.push({ question: shownQuestion, answer: result.answer });
    historyTurns = historyTurns.slice(-4);
    $('forget').hidden = false;
    if (shot) clearShot();
    if (question || shot) {
      const qNode = part('p', (shot ? '📷 ' : '') + (question || '看我当前游戏画面，告诉我怎么走或注意什么'), 'question');
      $('conversation').append(qNode, renderReplyCard(shownQuestion, result));
    } else {
      $('explanation').hidden = false;
      $('explanation').textContent = result.answer;
    }
    $('guideScroll').scrollTop = $('guideScroll').scrollHeight;
  } catch (error) {
    if (ticket === generation) {
      $('feedback').textContent = error.message;
      if (question && !$('prompt').value) $('prompt').value = question;
    }
  } finally {
    if (ticket === generation) {
      waiting = false;
      $('send').disabled = false;
      $('explain').disabled = false;
      $('snap').disabled = false;
      $('quickSnap').disabled = false;
    }
  }
}

window.addEventListener('error', e => {
  if (api && api.report_js_error) api.report_js_error('hud', `${e.message} @ ${e.lineno}:${e.colno}`);
});
window.addEventListener('unhandledrejection', e => {
  if (api && api.report_js_error) api.report_js_error('hud', String(e.reason || 'rejection'));
});
function bindHudDrag() {
  const bar = $('hudBar');
  if (!bar) return;
  let dragging = false, stepping = false, queued = false;

  async function pump() {
    if (!dragging) return;
    if (stepping) { queued = true; return; }
    stepping = true;
    try { await api.hud_drag_step(); } catch {}
    stepping = false;
    if (queued && dragging) {
      queued = false;
      requestAnimationFrame(pump);
    }
  }

  bar.addEventListener('pointerdown', async e => {
    if (e.button !== 0 || e.target.closest('button, select, option, input')) return;
    e.preventDefault();
    dragging = true;
    bar.setPointerCapture(e.pointerId);
    try { await api.hud_drag_begin(); } catch { dragging = false; }
  });
  bar.addEventListener('pointermove', () => {
    if (dragging) requestAnimationFrame(pump);
  });
  const stop = () => {
    if (!dragging) return;
    dragging = false;
    queued = false;
    if (api && api.hud_drag_end) api.hud_drag_end().catch(() => {});
  };
  bar.addEventListener('pointerup', stop);
  bar.addEventListener('pointercancel', stop);
}

window.addEventListener('pywebviewready', () => {
  api = window.pywebview.api;
  bindHudDrag();
  $('book').onclick = () => api.companion_action('book');
  $('saved').onclick = () => api.companion_action('save');
  $('setup').onclick = () => api.companion_action('settings');
  $('goal').onchange = () => api.companion_action('mode', $('goal').value);
  $('closeHud').onclick = () => api.close_companion();
  $('compactBtn').onclick = () => setCompact(!hudCompact, true);
  $('expandToggle').onclick = () => setCompact(!hudCompact, true);
  $('opacityBtn').onclick = async () => {
    const idx = OPACITY_STEPS.findIndex(v => Math.abs(v - hudOpacity) < 0.04);
    const next = OPACITY_STEPS[(idx + 1) % OPACITY_STEPS.length];
    hudOpacity = next;
    applyOpacityUI();
    try { await api.hud_set_opacity(next); } catch {}
  };
  $('forget').onclick = resetChat;
  $('explain').onclick = () => ask('', { allowAutoShot: false });
  $('snap').onclick = captureGame;
  $('quickSnap').onclick = captureGame;
  $('clearShot').onclick = clearShot;
  $('webToggle').onclick = () => {
    useWeb = !useWeb;
    $('webToggle').setAttribute('aria-pressed', String(useWeb));
    $('webToggle').textContent = useWeb ? '🌐 联网:开' : '🌐 联网';
  };
  for (const chip of document.querySelectorAll('.shotChips .chip')) {
    chip.onclick = () => ask(chip.dataset.quick || '');
  }
  $('ask').onsubmit = e => {
    e.preventDefault();
    const question = $('prompt').value.trim();
    if (question || activeShot || !state.ai) ask(question);
    else $('prompt').focus();
  };
  api.companion_state().then(initial => { if (!state.game) apply(initial); });
  api.consume_pending_shot().then(shot => { if (shot) attachShot(shot); });
});
