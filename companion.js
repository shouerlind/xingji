'use strict';
const $=id=>document.getElementById(id);
let api, state={}, historyTurns=[], waiting=false, autoTimer, generation=0;
let activeShot=null, useWeb=false, focusedRadarKey='';

function part(tag,text,cls='') {
  const el=document.createElement(tag);
  el.className=cls;
  el.textContent=text;
  return el;
}

function clearShot() {
  activeShot=null;
  $('shotBox').hidden=true;
  $('shotPreview').removeAttribute('src');
  $('prompt').placeholder=state.slot?'现在做这一步会错过什么？':'查一查人物、任务和地点…';
}

function attachShot(shot) {
  if(!shot || !shot.id || !shot.dataUrl) return;
  activeShot=shot;
  $('shotPreview').src=shot.dataUrl;
  $('shotSource').textContent=(shot.source||'当前画面')+(shot.capturedAt?' · '+shot.capturedAt:'');
  $('shotBox').hidden=false;
  $('prompt').placeholder='已附截图，直接发送或点上方快捷问题…';
  $('prompt').focus();
}

function resetChat() {
  generation++;
  waiting=false;
  historyTurns=[];
  $('conversation').replaceChildren();
  $('feedback').textContent='';
  $('explanation').hidden=true;
  $('forget').hidden=true;
  $('send').disabled=false;
  $('explain').disabled=false;
  $('snap').disabled=false;
}

function radarItems() {
  const radar=state.radar;
  if(!radar) return [];
  const items=[];
  for(const c of radar.chests||[]) items.push({...c, kind:'chest'});
  // 仅显示当前步骤提及的人物，或距离最近的 4 位人物，保持雷达清爽。
  const stepText=(state.step?.title||'')+' '+(state.step?.text||'');
  const mentioned=new Set();
  for(const p of radar.people||[]) {
    if(p.title && p.title.length>=2 && stepText.includes(p.title)) mentioned.add(p.key);
  }
  let extra=0;
  for(const p of radar.people||[]) {
    if(mentioned.has(p.key)) items.push({...p, kind:'person', relevant:true});
    else if(extra<4 && p.dist<5500) { items.push({...p, kind:'person', relevant:false}); extra++; }
  }
  return items;
}

function renderRadar() {
  const box=$('radarBox');
  const items=radarItems();
  if(!state.radar || !items.length) {
    box.hidden=true;
    return;
  }
  box.hidden=false;
  const openChests=(state.radar.chests||[]).filter(c=>c.done===false);
  $('radarMeta').textContent=(openChests.length?`未开宝箱 ${openChests.length} 处 · `:'')+'你在中心 · 保存刷新';

  const stepKey=state.step?.key||'';
  if(!items.some(i=>i.key===focusedRadarKey)) {
    const preferred=items.find(i=>i.key===stepKey)
      || items.find(i=>i.kind==='chest' && i.done===false)
      || items.find(i=>i.relevant)
      || items[0];
    focusedRadarKey=preferred?.key||'';
  }

  // 自动定标半径：覆盖关注点和附近未开箱，避免远点把近点挤成一团。
  const core=items.filter(i=>i.key===focusedRadarKey || i.key===stepKey || (i.kind==='chest' && i.done===false) || i.relevant);
  const dists=(core.length?core:items).map(i=>Math.max(Math.abs(i.dx),Math.abs(i.dy)));
  const maxSpan=Math.max(1600, Math.min(12000, Math.max(...dists, 1600)*1.18));

  const plane=$('radarPlane');
  plane.replaceChildren();
  plane.append(
    part('span','上','compassMark n'),
    part('span','下','compassMark s'),
    part('span','左','compassMark w'),
    part('span','右','compassMark e'),
    part('i','','radarRing r1'),
    part('i','','radarRing r2'),
    part('span','你','radarYou')
  );

  for(const item of items) {
    // 画面视角：+dy 向右，+dx 向上（CSS top 减小）
    let nx=item.dy/maxSpan;
    let ny=-item.dx/maxSpan;
    const mag=Math.hypot(nx,ny);
    let edge=false;
    if(mag>0.88) { nx=nx/mag*0.88; ny=ny/mag*0.88; edge=true; }
    const left=50+nx*46;
    const top=50+ny*44;

    const btn=document.createElement('button');
    btn.type='button';
    let cls='radarDot '+item.kind;
    if(item.done===true) cls+=' opened';
    if(item.key===stepKey) cls+=' target';
    if(item.key===focusedRadarKey) cls+=' selected';
    if(edge) cls+=' edge';
    btn.className=cls;
    btn.style.left=left.toFixed(1)+'%';
    btn.style.top=top.toFixed(1)+'%';
    const lvl=item.level && item.level!=='同层' ? ` · ${item.level}` : '';
    btn.title=`${item.title}（${item.dir}${lvl}）`;
    btn.setAttribute('aria-label',btn.title);
    btn.textContent=item.kind==='person'?'人':(item.done===true?'✓':'箱');
    btn.onclick=()=>{ focusedRadarKey=item.key; renderRadar(); };
    plane.append(btn);
  }

  const focus=$('radarFocus');
  focus.replaceChildren();
  const current=items.find(i=>i.key===focusedRadarKey);
  if(!current) return;
  const head=part('div','','radarFocusHead');
  head.append(part('strong',current.title));
  if(current.level && current.level!=='同层') {
    head.append(part('span',current.level,'badge '+(current.level==='高处'?'high':'low')));
  }
  head.append(part('span',current.verified?'实测路标':'坐标参考','badge '+(current.verified?'verified':'unverified')));
  const askBtn=part('button','问 AI 怎么走','link');
  askBtn.type='button';
  askBtn.onclick=()=>ask(`我在${state.location||'当前地图'}，怎么去「${current.title}」？`);
  head.append(askBtn);
  focus.append(head);
  focus.append(part('p',current.bearing || `相对存档位置：${current.dir}`,'radarBearing'));
  if(current.reward) focus.append(part('p','奖励：'+current.reward,'radarReward'));
}

function showRoute() {
  $('location').textContent=state.location||state.name||'随玩向导';
  $('saved').textContent=state.slot?state.slot+' · '+state.status:state.source||'请在百科选择游戏';
  $('saved').disabled=!state.canRead;
  const hk=state.hotkeys||{};
  const hints=[hk.toggle?hk.toggle+' 显隐':'', hk.capture?hk.capture+' 截屏':''].filter(Boolean).join(' · ');
  $('hotkeyHint').textContent=hints;
  $('hotkeyHint').hidden=!hints;

  $('goal').hidden=!state.modes?.length;
  $('goal').replaceChildren(...(state.modes||[]).map(mode=>new Option(mode.name,mode.id)));
  $('goal').value=state.mode;
  $('goal').title=state.goal||'';
  const step=$('step');
  step.replaceChildren();
  step.hidden=false;
  if(state.step) {
    const head=part('div','下一步','rowHead');
    if(state.step.area) head.append(part('span',state.step.area,'tag'));
    if(state.verified===false) head.append(part('span','坐标参考','badge unverified'));
    else if(state.verified===true) head.append(part('span','实测','badge verified'));
    if(state.step.key) {
      const detail=part('button','查看详情 ›','link');
      detail.onclick=()=>api.companion_action('book',state.step.key);
      head.append(detail);
    }
    step.append(head,part('h2',state.step.title),part('p',state.step.text));
    if(state.person?.bearing || state.person?.route) {
      const pText=[state.person.bearing, state.person.route].filter(Boolean).join(' ');
      step.append(part('p',state.person.title+' · '+pText,'directions'));
    }
    if(state.alternate) {
      const help=part('details','');
      help.append(part('summary','找不到？换个参照物'),part('p',state.alternate));
      step.append(help);
    }
  } else if(state.tips?.length) {
    step.append(part('h2','下一步'),part('p',state.tips[0]));
  } else {
    step.append(part('h2',state.slot?'暂无下一步':'百科问答'));
    step.append(part('p',state.slot?'可在百科查阅其他任务。':state.canRead?'读到存档后，这里会显示下一步和方位雷达。':'可以根据当前游戏的百科资料提问。'));
  }
  renderRadar();
  const alerts=$('warnings');
  alerts.replaceChildren();
  if(state.notice) alerts.append(part('div',state.notice,'warning'));
  const risks=state.risks||[];
  const seen=new Set();
  for(const risk of risks) {
    if(!risk.text || seen.has(risk.text)) continue;
    seen.add(risk.text);
    const item=part('div','','warning');
    item.append(part('strong',risk.title||'别错过'),part('p',risk.text));
    alerts.append(item);
  }
  if(state.warning && !seen.has(state.warning)) alerts.append(part('div',state.warning,'warning'));
  if(state.dlc) {
    const dlc=part('details','','dlc');
    dlc.append(part('summary','DLC · '+state.dlc.title),part('p',state.dlc.text),part('p',state.dlc.timing,'timing'));
    alerts.append(dlc);
  }
}

function apply(next) {
  if(JSON.stringify(next)===JSON.stringify(state)) return;
  const changed=state.game!==next.game || state.revision!==next.revision || state.mode!==next.mode ||
    state.aiRevision!==next.aiRevision;
  const refresh=changed || state.ai!==next.ai || state.auto!==next.auto;
  if(changed || state.ai!==next.ai) {
    if(state.game!==next.game) { $('prompt').value=''; clearShot(); }
    resetChat();
  }
  state=next;
  showRoute();
  $('setup').textContent=state.ai?'AI 设置':'AI · 未配置';
  $('send').textContent=state.ai?'发送':'设置 AI';
  $('explain').hidden=!state.ai || !state.step;
  if(!activeShot) {
    $('prompt').placeholder=state.slot?'现在做这一步会错过什么？':'查一查人物、任务和地点…';
  }
  if(refresh) {
    clearTimeout(autoTimer);
    if(state.auto && state.step && state.ai) autoTimer=setTimeout(()=>ask(''),900);
  }
}

async function captureGame() {
  if(waiting) return;
  $('snap').disabled=true;
  $('feedback').textContent='正在截取游戏画面…';
  try {
    const shot=await api.capture_screen(true);
    $('feedback').textContent='';
    attachShot(shot);
  } catch(error) {
    $('feedback').textContent='截屏失败：'+error.message;
  } finally {
    $('snap').disabled=false;
  }
}

function renderReplyCard(question, result) {
  const wrap=part('div','','replyCard');
  wrap.append(part('p',result.answer,'response'));
  const meta=part('div','','replyMeta');
  if(result.usedImage) meta.append(part('span','📷 已看图','badge verified'));
  if(result.usedWeb) meta.append(part('span',result.webCount?`🌐 联网 ${result.webCount} 条`:'🌐 未检出网页','badge unverified'));
  if(result.loggedGap) {
    meta.append(part('span','✓ 已记本地缺口','badge gap'));
  } else if(question) {
    const flag=part('button','记为攻略缺口','link');
    flag.type='button';
    flag.onclick=async()=>{
      flag.disabled=true;
      try {
        await api.log_gap(question, result.answer, state.game||'', state.location||'', state.mode||'', state.step?.title||'', result.sources||[]);
        flag.replaceWith(part('span','✓ 已记本地缺口','badge gap'));
      } catch {
        flag.disabled=false;
      }
    };
    meta.append(flag);
  }
  wrap.append(meta);
  if(result.sources?.length) {
    const details=part('details','','webSources');
    details.append(part('summary',`网络参考来源（待核实 · ${result.sources.length} 条）`));
    const list=part('ul','');
    for(const src of result.sources) {
      const li=part('li','');
      li.append(part('strong',src.title||'网页'), part('small',' · '+src.url));
      list.append(li);
    }
    details.append(list);
    wrap.append(details);
  }
  return wrap;
}

async function ask(question, {allowAutoShot=true}={}) {
  if(waiting) return;
  if(!state.ai) return api.companion_action('settings');
  if(!state.slot && !state.book) { $('feedback').textContent='请先在百科选择游戏。'; return; }
  clearTimeout(autoTimer);
  const ticket=++generation;
  const shot=allowAutoShot ? activeShot : null;
  const web=boolWeb(question, shot);
  waiting=true;
  $('send').disabled=true;
  $('explain').disabled=true;
  $('snap').disabled=true;
  const statusParts=[];
  if(shot) statusParts.push('分析游戏画面');
  if(web) statusParts.push('联网检索公开攻略');
  if(!statusParts.length) statusParts.push(state.slot?'结合当前存档查资料':'查询百科');
  $('feedback').textContent='正在'+statusParts.join('并')+'…';
  if(question) $('prompt').value='';
  try {
    let result;
    if(question || shot) {
      result=await api.ask_plus(question, state.revision, state.mode, historyTurns, state.game, shot?.id||'', web);
    } else {
      const answer=await api.ask('', state.revision, state.mode, historyTurns, state.game);
      result={answer, sources:[], loggedGap:false, usedImage:false, usedWeb:false, webCount:0};
    }
    if(ticket!==generation) return;
    $('feedback').textContent='';
    const shownQuestion=question || (shot?'[游戏截图] 帮我看当前画面':'解读这一步');
    historyTurns.push({question:shownQuestion, answer:result.answer});
    historyTurns=historyTurns.slice(-4);
    $('forget').hidden=false;
    if(shot) clearShot();
    if(question || shot) {
      const qNode=part('p',(shot?'📷 ':'')+(question||'看我当前游戏画面，告诉我怎么走或注意什么'), 'question');
      $('conversation').append(qNode, renderReplyCard(shownQuestion, result));
    } else {
      $('explanation').hidden=false;
      $('explanation').textContent=result.answer;
    }
    $('guideScroll').scrollTop=$('guideScroll').scrollHeight;
  } catch(error) {
    if(ticket===generation) {
      $('feedback').textContent=error.message;
      if(question && !$('prompt').value) $('prompt').value=question;
    }
  } finally {
    if(ticket===generation) {
      waiting=false;
      $('send').disabled=false;
      $('explain').disabled=false;
      $('snap').disabled=false;
    }
  }
}

function boolWeb(question, shot) {
  return Boolean(useWeb && (question || shot));
}

window.addEventListener('pywebviewready',()=>{
  api=window.pywebview.api;
  $('book').onclick=()=>api.companion_action('book');
  $('saved').onclick=()=>api.companion_action('save');
  $('setup').onclick=()=>api.companion_action('settings');
  $('goal').onchange=()=>api.companion_action('mode',$('goal').value);
  $('forget').onclick=resetChat;
  $('explain').onclick=()=>ask('',{allowAutoShot:false});
  $('snap').onclick=captureGame;
  $('clearShot').onclick=clearShot;
  $('webToggle').onclick=()=>{
    useWeb=!useWeb;
    $('webToggle').setAttribute('aria-pressed',String(useWeb));
    $('webToggle').textContent=useWeb?'🌐 联网:开':'🌐 联网';
  };
  for(const chip of document.querySelectorAll('.shotChips .chip')) {
    chip.onclick=()=>ask(chip.dataset.quick||'');
  }
  $('ask').onsubmit=e=>{
    e.preventDefault();
    const question=$('prompt').value.trim();
    if(question || activeShot || !state.ai) ask(question);
    else $('prompt').focus();
  };
  api.companion_state().then(initial=>{if(!state.game) apply(initial);});
  api.consume_pending_shot().then(shot=>{if(shot) attachShot(shot);});
});
