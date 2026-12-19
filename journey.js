'use strict';
let profile={mode:'balanced',ai:false,auto:true,games:[]};
let compact=false, requested='', reply='', pending=false, requestNo=0, autoTimer;
let draft='', lastQuestion='', loadingModules=false, changingPlugin=false;
let remoteGames=[], checkedPlugins=false;
let confirming='', pluginRequest=0, modeWrite=Promise.resolve();
const modes=document.querySelectorAll('[data-mode]');
const activePlan=()=>view?.plans?.[profile.mode];
const rowByKey=key=>rows.find(item=>item.key===key);

function peopleIn(text,area='') {
  const areas=(area||'').split('、').filter(Boolean);
  const found=rows.filter(row=>row.group==='people' && row.title.length>1 && text.includes(row.title) &&
    (!areas.length || areas.includes(row.area) || text.includes(row.area)));
  found.sort((a,b)=>Number(b.area===area)-Number(a.area===area)||text.indexOf(a.title)-text.indexOf(b.title)||b.title.length-a.title.length);
  return found.filter((p,i)=>!found.slice(0,i).some(other=>other.title.includes(p.title)));
}
function personLinks(node,text,area) {
  const people=peopleIn(text,area);
  if (!people.length) return;
  const bar=el('div','','persons');
  for(const person of people.slice(0,4)) bar.append(action('找'+person.title+' · '+person.area,()=>detail(person),'key'));
  node.append(bar);
}
function extraDetail(row,body) {
  if(row.group==='people') {
    const others=rows.filter(r=>r.group==='people' && r.title===row.title && r.key!==row.key);
    if(others.length) {
      body.append(el('h3','其他可能位置'));
      for(const other of others) body.append(action(other.area+' · '+other.title,()=>detail(other),'key'));
    }
    const involved=rows.filter(t=>t.group==='tasks' && t.search.includes(row.title));
    if(involved.length) {
      body.append(el('h3','相关任务'));
      for(const t of involved.slice(0,5)) body.append(entry(t,true));
    }
  } else if(row.group==='tasks') {
    const related=rows.filter(t=>t.group==='tasks' && t.key!==row.key && t.title.length>1 && (row.condition+row.warning+row.current).includes('「'+t.title+'」'));
    if(related.length) {
      body.append(el('h3','关联任务'));
      for(const t of related) body.append(entry(t,true));
    }
  }
}
function currentStep(step,mini=false) {
  const card=el('section','','feature');
  const head=el('div','','rowHead');
  head.append(icon('flag'),'下一步',el('span',step.area||view.location,'tag'));
  card.append(head,el('h2',step.title),el('p',step.text));
  const row=rowByKey(step.key);
  const people=peopleIn(step.title+' '+step.text,step.area);
  if(people.length && row?.group!=='chests') {
    const person=people[0];
    const hint=el('div','','directions');
    hint.append(el('strong',person.title+' · '+person.area+'　'),person.route);
    if(!mini) hint.append(action('人物详情 ›',()=>detail(person)));
    card.append(hint);
  }
  if(!mini) {
    const footer=el('div','','featureFooter');
    footer.append(el('small',step.reason,'muted'));
    if(row) footer.append(action('查看详情  →',()=>detail(row),'primary'));
    card.append(footer);
  }
  return card;
}
function planHome() {
  const plan=activePlan();
  const grid=el('div','','columns');
  const left=el('div'),right=el('div');
  const [step,...later]=plan.actions;
  if(step) left.append(currentStep(step));
  else left.append(el('p','当前路线已走完。可以在任务簿或宝箱图鉴查看其他目标。','panel'));
  const blockers=panel('先别错过','flag');
  for(const risk of plan.risks) {
    const row=rowByKey(risk.key);
    const line=action('',()=>row && detail(row),'entry');
    line.append(el('h3',risk.title,'danger'),el('p',risk.text));
    blockers.append(line);
  }
  if(plan.risks.length) right.append(blockers);
  else if(step?.warning) right.append(el('div',step.warning,'warning'));
  if(plan.dlc) {
    const dlc=plan.dlc;
    const task=rowByKey(dlc.key);
    const section=panel('DLC · '+dlc.title,'scroll',task?'查看任务':'',()=>detail(task));
    section.classList.add('dlc');
    section.append(el('p',dlc.text),el('p',dlc.timing,'timing'));
    right.append(section);
  }
  right.append(aiPanel());
  const next=panel('接下来','compass');
  for(const [i,upcoming] of later.entries()) {
    const row=rowByKey(upcoming.key);
    if(!row) continue;
    const btn=action('',()=>detail(row),'entry');
    const title=el('div','','rowHead');
    title.append(el('span',String(i+2),'tag'),el('h3',upcoming.title),el('small',upcoming.area,'muted'));
    btn.append(title,el('p',upcoming.text));
    next.append(btn);
  }
  left.append(next);
  const local=rows.filter(r=>r.group==='chests' && r.area===view.location);
  if(local.length) {
    const boxes=panel(view.location+' · 宝箱','chest','查看位置',()=>navigate('chests',{area:view.location}));
    const known=local.filter(b=>b.done!==null);
    if(known.length) boxes.append(meter(known.filter(b=>b.done).length,known.length,'已开启'));
    for(const box of local.filter(b=>b.done===false)) boxes.append(action(box.title,()=>detail(box),'key'));
    right.append(boxes);
  }
  grid.append(left,right);
  return grid;
}
function showMini() {
  const area=$('floating');
  area.hidden=!compact;
  if(!compact) return;
  const plan=activePlan();
  const head=el('div','','titleBar');
  head.append(el('strong',view?.location||'行迹'),el('small',$('status').textContent,'muted'),action('展开 ↗',toggleMini));
  area.replaceChildren(head);
  const first=plan?.actions[0];
  if(first) area.append(currentStep(first,true));
  else if(view) area.append(el('p',view.tips?.[0]||Object.entries(view.facts||{}).map(([k,v])=>k+' · '+v).join('　')));
  const alert=$('notice').textContent||first?.warning||plan?.risks[0]?.text;
  if(alert) area.append(el('div',alert,'warning'));
  if(reply && !lastQuestion) area.append(el('p',reply,'miniAI'));
}
async function toggleMini() {
  try {
    compact=await api.compact(!compact);
    document.body.classList.toggle('compact',compact);
    showMini();
    window.scrollTo(0,0);
  } catch(err) {message(err.message);}
}
function syncMode() {
  $('modes').hidden=!activePlan()||page!=='home';
  $('mini').hidden=!view;
  const summary=$('modeSummary');
  summary.hidden=$('modes').hidden;
  if(!summary.hidden) {
    const selectedMode=[...modes].find(btn=>btn.dataset.mode===profile.mode);
    summary.replaceChildren(el('strong',selectedMode.textContent+' · '),activePlan().goal);
  }
  for(const btn of modes) btn.setAttribute('aria-pressed',btn.dataset.mode===profile.mode);
  showMini();
}
function aiPanel() {
  const node=panel('AI 向导','gem',profile.ai?'设置':'填入 API Key',openSettings);
  node.id='adviser';
  if(lastQuestion) node.append(el('small',lastQuestion,'muted'));
  if(reply||pending) node.append(el('p',pending?'正在结合存档分析…':reply,'answer'));
  const ask=el('form','','ask');
  const input=el('input');
  input.placeholder='现在能晋升吗？道微在哪？';
  input.maxLength=300;
  input.value=draft;
  input.setAttribute('aria-label','向 AI 提问');
  input.oninput=()=>{draft=input.value;};
  const send=el('button','提问','primary');
  send.disabled=pending&&!!lastQuestion;
  ask.append(input,send);
  ask.onsubmit=event=>{
    event.preventDefault();
    if(!profile.ai) return openSettings();
    const question=input.value.trim();
    if(question) {draft='';askAI(question);}
    else input.focus();
  };
  node.append(ask);
  if(profile.ai && !pending && !reply) node.append(action('解读这一步',()=>askAI('')));
  return node;
}
function paintAI() {
  const node=$('adviser');
  if(node) {
    const focused=node.contains(document.activeElement) && document.activeElement.tagName==='INPUT';
    node.replaceWith(aiPanel());
    if(focused) $('adviser').querySelector('input').focus();
  }
  showMini();
}
function scheduleAI() {
  const plan=activePlan();
  const token=plan?JSON.stringify([game,profile.mode,view.location,plan.actions,plan.risks,plan.goal,plan.dlc]):'';
  if(token===requested) return;
  requested=token;
  clearTimeout(autoTimer);
  requestNo++;
  pending=false;
  reply='';lastQuestion='';
  paintAI();
  if(plan?.actions.length && profile.ai && profile.auto) autoTimer=setTimeout(()=>askAI(''),900);
}
async function askAI(question) {
  if(!profile.ai||!activePlan()) return;
  clearTimeout(autoTimer);
  const ticket=++requestNo;
  const snapshot=revision;
  lastQuestion=question;
  pending=true;
  paintAI();
  try {
    const answer=await api.ask(question,snapshot,profile.mode);
    if(ticket===requestNo) reply=answer;
  } catch(error) {
    if(ticket===requestNo) reply=error.message;
  } finally {
    if(ticket===requestNo) {pending=false;paintAI();}
  }
}
function openSettings() {
  $('secret').value='';
  $('secret').placeholder=profile.ai?'已保存，留空沿用原密钥':'粘贴 API Key';
  $('autoAI').checked=profile.auto;
  $('clearKey').hidden=!profile.ai;
  $('aiStatus').textContent=profile.ai?'已保存到当前 Windows 账户。':'';
  $('config').showModal();
  $('secret').focus();
}
async function configure(remove) {
  const value=$('secret').value.trim();
  if(!remove && !profile.ai && !value) { $('aiStatus').textContent='请填入 API Key。';return; }
  const auto=$('autoAI').checked;
  try {
    profile.ai=await api.configure_ai(remove?'':value||null,auto);
    profile.auto=auto;
    $('secret').value='';
    $('config').close();
    requested='';
    scheduleAI();
  } catch(e) { $('aiStatus').textContent=e.message; }
}
function selectGame(id) {
  if(id && !profile.games.some(item=>item.id===id)) return;
  game=id;
  $('game').value=id;
  $('game').hidden=!game;
  $('slotTools').hidden=true;
  $('changeSave').setAttribute('aria-expanded','false');
  draft='';
  slotOptions([]);
  switchSave();
}
function applyStartup(state, preferred=state.game) {
  profile=state;
  for(const id of ['storageWarning','pluginStorageWarning']) {
    $(id).textContent=state.storageWarning||'';
    $(id).hidden=!state.storageWarning;
  }
  if(state.catalog) {
    remoteGames=state.catalog.games;
    $('repository').textContent=' · '+state.catalog.source;
  }
  const installed=profile.games;
  $('game').replaceChildren(...installed.map(item=>new Option(item.name,item.id)));
  const next=installed.find(item=>item.id===preferred) || installed.find(item=>item.id===state.game) || installed[0];
  selectGame(next?.id||'');
}
function paintPlugins() {
  const local=new Map(profile.games.map(item=>[item.id,item]));
  const remote=new Map(remoteGames.map(item=>[item.id,item]));
  const ids=new Set([...local.keys(),...remote.keys()]);
  const busy=changingPlugin;
  $('pluginCount').textContent=local.size?'已安装 '+local.size+' 款游戏插件':'选择要支持的游戏';
  $('checkUpdates').textContent=loadingModules?'正在刷新…':local.size?'检查更新':'刷新插件列表';
  $('checkUpdates').disabled=loadingModules || changingPlugin;
  $('packages').querySelector('.dismiss').disabled=changingPlugin;
  const list=$('choices');
  list.replaceChildren();
  if(!ids.size && !busy && !loadingModules) {
    list.append(el('p',checkedPlugins?'目录中暂无可用插件。':'点击「刷新插件列表」从 GitHub 获取可用游戏。','pluginEmpty'));
  }
  for(const id of ids) {
    const installed=local.get(id), available=remote.get(id);
    const item=available||installed;
    const update=installed && available?.update && installed.version!==available.version;
    const block=el('section','','pluginRow');
    const info=el('div','','pluginInfo');
    const title=el('div','','pluginTitle');
    title.append(el('h3',item.name));
    if(id===game) title.append(el('small','使用中','usingPlugin'));
    const version=installed?'已安装 v'+installed.version:'v'+item.version;
    info.append(title,el('small',update?version+' → v'+item.version:version,update?'upgrade':'muted'));
    if(item.description) info.append(el('p',item.description));
    const buttons=el('div','','pluginActions');
    if(!installed || update) {
      buttons.append(action(installed?'更新':'安装',()=>changePlugin(item,false),'primary'));
    }
    if(installed) {
      if(id!==game) buttons.append(action('使用',()=>{
        $('packages').close();
        selectGame(id);
      },update?'link':'primary'));
      if(confirming===id) {
        buttons.replaceChildren(action('取消',()=>{confirming='';paintPlugins();}),
          action('确认卸载',()=>changePlugin(installed,true),'removePlugin'));
      } else {
        buttons.append(action('卸载',()=>{confirming=id;paintPlugins();},'removePlugin'));
      }
    }
    for(const button of buttons.children) button.disabled=busy;
    block.append(info,buttons);
    list.append(block);
  }
}
function openPlugins() {
  confirming='';
  if(!loadingModules && !changingPlugin) $('modNote').textContent=remoteGames.length?'已载入本地目录。':'';
  paintPlugins();
  if(!$('packages').open) $('packages').showModal();
  if(!remoteGames.length && !checkedPlugins) checkUpdates();
}
async function checkUpdates() {
  if(loadingModules || changingPlugin) return;
  const request=++pluginRequest;
  loadingModules=true;
  $('modNote').textContent=profile.games.length?'正在检查 GitHub 更新，已安装的插件可以继续使用。':'正在从 GitHub 获取可用游戏…';
  paintPlugins();
  let timeout;
  try {
    const deadline=new Promise((_,reject)=>{
      timeout=setTimeout(()=>reject(new Error('连接超时，已保留本地列表。')),7500);
    });
    const result=await Promise.race([api.modules(),deadline]);
    if(request!==pluginRequest) return;
    remoteGames=result.games;
    checkedPlugins=true;
    $('repository').textContent=result.source?' · '+result.source:'';
    const count=remoteGames.filter(item=>item.update).length;
    $('modNote').textContent=result.warning || (count?'有 '+count+' 个插件可更新。':'已刷新插件列表。');
  } catch(error) {
    if(request===pluginRequest) $('modNote').textContent='未能刷新插件列表。'+error.message;
  } finally {
    clearTimeout(timeout);
    if(request===pluginRequest) {
      loadingModules=false;
      paintPlugins();
    }
  }
}
async function changePlugin(item,remove) {
  if(changingPlugin) return;
  confirming='';
  pluginRequest++;
  loadingModules=false;
  const previous=game;
  const operation=remove?'卸载':item.installed?'更新':'安装';
  changingPlugin=true;
  clearTimeout(timer);
  clearTimeout(autoTimer);
  sequence++;
  $('modNote').textContent='正在'+operation+'「'+item.name+'」…';
  paintPlugins();
  try {
    const state=remove?await api.uninstall_game(item.id):await api.install_game(item.id);
    if(remove) delete selected[item.id];
    for(const available of remoteGames) {
      if(available.id!==item.id) continue;
      available.installed=remove?'':item.version;
      available.update=false;
    }
    changingPlugin=false;
    applyStartup(state,remove?previous:item.id);
    $('modNote').textContent='已'+operation+'「'+item.name+'」。';
    if(!remove) $('packages').close();
  } catch(error) {
    changingPlugin=false;
    $('modNote').textContent=operation+'失败。'+error.message;
    if(game) update();
  } finally {
    paintPlugins();
  }
}
async function startJourney() {
  $('autoSave').onclick=()=>{
    selected[game]='';
    $('slotTools').hidden=true;
    $('changeSave').setAttribute('aria-expanded','false');
    switchSave();
  };
  $('changeSave').onclick=()=>{
    $('slotTools').hidden=!$('slotTools').hidden;
    $('changeSave').setAttribute('aria-expanded',!$('slotTools').hidden);
  };
  $('mini').onclick=toggleMini;
  $('settings').onclick=openSettings;
  $('config').onclose=()=>{$('secret').value='';};
  $('keyForm').onsubmit=e=>{e.preventDefault();configure(false);};
  $('clearKey').onclick=()=>configure(true);
  document.querySelectorAll('.dismiss').forEach(btn=>btn.onclick=()=>btn.closest('dialog').close());
  $('packs').onclick=openPlugins;
  $('checkUpdates').onclick=checkUpdates;
  $('packages').oncancel=event=>{if(changingPlugin) event.preventDefault();};
  for(const btn of modes) btn.onclick=()=>{
    const mode=btn.dataset.mode;
    if(profile.mode===mode || !view?.plans?.[mode]) return;
    // 路线随读档一起计算。点击立即展示，偏好按点击顺序写入。
    profile.mode=mode;
    renderPage();
    scheduleAI();
    modeWrite=modeWrite.then(()=>api.mode(mode)).catch(()=>{
      if(profile.mode===mode) $('modeSummary').append(' · 本次已切换，偏好保存失败。');
    });
  };
  try {
    applyStartup(await api.startup());
    if(!game) openPlugins();
  } catch(err) {
    selectGame('');
    message('读取已安装插件失败。'+err.message);
  }
}
