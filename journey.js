'use strict';
let profile={mode:'balanced',ai:false,auto:false,games:[]};
let companionOpen=false, verified=false, configuring=false;
let loadingModules=false, changingPlugin=false;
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
function currentStep(step) {
  const card=el('section','','feature');
  const head=el('div','','rowHead');
  head.append('下一步',el('span',step.area||view.location,'tag'));
  card.append(head,el('h2',step.title),el('p',step.text));
  const row=rowByKey(step.key);
  const people=peopleIn(step.title+' '+step.text,step.area);
  if(people.length && row?.group!=='chests') {
    const person=people[0];
    const hint=el('div','','directions');
    hint.append(el('strong',person.title+' · '+person.area+'　'),person.route);
    hint.append(action('人物详情 ›',()=>detail(person)));
    card.append(hint);
  }
  const footer=el('div','','featureFooter');
  footer.append(el('small',step.reason,'muted'));
  if(row) footer.append(action('查看详情  →',()=>detail(row),'primary'));
  card.append(footer);
  return card;
}
function planHome() {
  const plan=activePlan();
  const grid=el('div','','columns');
  const left=el('div'),right=el('div');
  const [step,...later]=plan.actions;
  if(step) left.append(currentStep(step));
  else left.append(el('p','当前路线已走完。可以在任务簿或宝箱图鉴查看其他目标。','panel'));
  const blockers=panel('先别错过');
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
    const section=panel('DLC · '+dlc.title,task?'查看任务':'',()=>detail(task));
    section.classList.add('dlc');
    section.append(el('p',dlc.text),el('p',dlc.timing,'timing'));
    right.append(section);
  }
  right.append(action('打开无框随玩 HUD',showCompanion,'primary'));
  const next=panel('接下来');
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
    const boxes=panel(view.location+' · 宝箱','查看位置',()=>navigate('chests',{area:view.location}));
    const known=local.filter(b=>b.done!=null);
    if(known.length) boxes.append(meter(known.filter(b=>b.done).length,known.length,'已开启'));
    for(const box of local.filter(b=>b.done===false)) boxes.append(action(box.title,()=>detail(box),'key'));
    right.append(boxes);
  }
  grid.append(left,right);
  return grid;
}
function switchMode(mode) {
  if(profile.mode===mode || !view?.plans?.[mode]) return;
  profile.mode=mode;
  renderAtlas();
  renderPage();
  publishGuide();
  modeWrite=modeWrite.then(()=>api.mode(mode)).catch(()=>{
    if(profile.mode===mode) $('modeSummary').append(' · 本次已切换，偏好保存失败。');
  });
}
function publishGuide() {
  const plan=activePlan();
  const step=plan?.actions?.[0];
  const stepRow=step ? rowByKey(step.key) : null;
  const person=step && peopleIn(step.title+' '+step.text,step.area)[0];
  const modeNames=Array.from(modes).filter(btn=>view?.plans?.[btn.dataset.mode])
    .map(btn=>({id:btn.dataset.mode,name:btn.textContent}));
  const state={
    game, name:profile.games.find(item=>item.id===game)?.name||'',
    mode:profile.mode, modes:modeNames, ai:profile.ai, auto:profile.auto, aiRevision:profile.aiRevision,
    revision, location:view?.location, slot:view?.name, book:!!rows.length, canRead,
    notice:$('notice').textContent, status:$('status').textContent,
    source:$('source').textContent, step, person,
    alternate:stepRow?.alternate,
    verified:typeof stepRow?.verified==='boolean'?stepRow.verified:null,
    radar:view?.journal?.radar||null,
    changes:view?.changes||[],
    hotkeys:profile.hotkeys||{},
    hudOpacity:profile.hudOpacity ?? 0.92,
    hudCompact:Boolean(profile.hudCompact),
    risks:plan?.risks||[], dlc:plan?.dlc,
    goal:plan?.goal, tips:view?.tips||[], warning:step?.warning
  };
  return api.update_companion(state);
}
function companionVisible(visible) {
  companionOpen=Boolean(visible);
  $('mini').textContent=companionOpen?'HUD · 开':'HUD';
  $('mini').setAttribute('aria-pressed',String(companionOpen));
}
function companionClosed() {
  companionVisible(false);
}
async function showCompanion() {
  $('mini').disabled=true;
  try {
    if(canRead && !following) switchSave();
    await publishGuide();
    await api.show_companion();
    companionVisible(true);
  } catch(error) {message(error.message);}
  finally {$('mini').disabled=false;}
}
async function toggleCompanion() {
  if(!companionOpen) return showCompanion();
  $('mini').disabled=true;
  try {
    const visible=await api.toggle_companion();
    companionVisible(visible);
  } catch(error) {message(error.message);}
  finally {$('mini').disabled=false;}
}
function companionAction(actionName,value) {
  if(actionName==='settings') openSettings();
  if(actionName==='save') {
    if(canRead && !following) switchSave();
    $('savePopover').hidden=false;
    $('changeSave').setAttribute('aria-expanded','true');
  }
  if(actionName==='book') {
    const item=rowByKey(value);
    if(item) detail(item);
    else if(!$('query').disabled) $('query').focus();
  }
  if(actionName==='mode') switchMode(value);
}
function syncMode() {
  $('modes').hidden=!activePlan()||page!=='route';
  const summary=$('modeSummary');
  summary.hidden=$('modes').hidden;
  if(!summary.hidden) {
    const selectedMode=Array.from(modes).find(btn=>btn.dataset.mode===profile.mode);
    summary.replaceChildren(el('strong',selectedMode.textContent+' · '),activePlan().goal);
  }
  for(const btn of modes) btn.setAttribute('aria-pressed',btn.dataset.mode===profile.mode);
}
function aiStatus(text,kind='') {
  $('aiStatus').textContent=text;
  $('aiStatus').dataset.kind=kind;
}
let settingsRequest=0;
const apiSuffix=/\/(chat\/completions|responses)\/*$/i;
function serviceForm() {
  return {base_url:$('baseUrl').value.trim(),protocol:$('protocol').value,model:$('modelId').value.trim()};
}
function sameAddress() {
  return $('baseUrl').value.trim().replace(/\/+$/,'')===profile.aiService.base_url;
}
function hasChanges() {
  const saved=profile.aiService;
  return !profile.ai || !sameAddress() || !!$('secret').value.trim() || $('protocol').value!==saved.protocol ||
    $('modelId').value.trim()!==saved.model;
}
function updateKeyForm() {
  const local=/^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test($('baseUrl').value.trim());
  const savedKey=profile.aiHasKey && sameAddress();
  $('secret').placeholder=savedKey?'已加密保存，粘贴新密钥可替换':local?'本机服务可留空':'粘贴此服务的 API Key';
  $('testKey').textContent=hasChanges() || profile.auto!==$('autoAI').checked?'测试并保存':'测试连接';
  $('clearKey').hidden=!profile.ai;
  if(!hasChanges() && verified) aiStatus('连接成功，可以在悬浮窗中提问。','ok');
  else if(!hasChanges()) aiStatus('已保存，可测试连接。');
  else if(!sameAddress()) aiStatus('支持基础地址和完整接口链接。更换地址后需重新填写密钥，本机服务可留空。');
  else if($('secret').value.trim() || local || savedKey) aiStatus('点击「测试并保存」验证所选模型。');
  else aiStatus('可直接粘贴 DeepSeek 密钥，也可更换上方地址。');
}
function manualModel(value) {
  $('modelId').value=value;
  $('modelId').hidden=false;
  $('modelList').hidden=true;
  $('modelLabel').htmlFor='modelId';
}
function addressChanged() {
  const endpoint=$('baseUrl').value.trim().match(apiSuffix);
  if(endpoint) $('protocol').value=endpoint[1].toLowerCase()==='responses'?'responses':'chat';
  $('secret').value='';
  manualModel(sameAddress()?profile.aiService.model:'');
  updateKeyForm();
}
function fillService(service) {
  $('baseUrl').value=service.base_url;
  $('protocol').value=service.protocol;
  $('secret').value='';
  manualModel(service.model);
  updateKeyForm();
}
function openSettings() {
  if($('config').open || !profile.aiService) return;
  $('autoAI').checked=profile.auto;
  fillService(profile.aiService);
  $('config').showModal();
  if(!profile.ai) $('secret').focus();
}
function setConfigBusy(busy) {
  configuring=busy;
  for(const field of $('keyForm').querySelectorAll('input,select,button')) field.disabled=busy;
}
async function configure(operation) {
  if(configuring) return;
  const ticket=++settingsRequest;
  const service=serviceForm();
  const changed=hasChanges();
  const key=$('secret').value.trim() || (sameAddress()?null:'');
  const remove=operation==='delete';
  const check=operation==='test';
  const auto=!remove && $('autoAI').checked;
  setConfigBusy(true);
  try {
    if(operation==='models') {
      aiStatus('正在获取模型列表…');
      const models=await api.ai_models(key,service);
      if(ticket!==settingsRequest) return;
      const list=$('modelList');
      list.replaceChildren(...models.map(id=>new Option(id,id)),new Option('手动输入模型 ID…',''));
      if(models.includes(service.model)) list.value=service.model;
      $('modelId').value=list.value;
      $('modelId').hidden=true;
      $('modelLabel').htmlFor='modelList';
      list.hidden=false;
      updateKeyForm();
      aiStatus('已获取 '+models.length+' 个模型，请确认所选模型和协议。','ok');
      return;
    }
    if(check) {
      aiStatus('正在测试 '+service.model+'，部分模型需要等待几十秒…');
      await api.test_ai(key,service);
      if(ticket!==settingsRequest) return;
    }
    await api.configure_ai(remove?'':key,auto,remove?null:service);
    Object.assign(profile,await api.ai_state());
    verified=check || (!remove && !changed && verified);
    if(ticket===settingsRequest) {
      $('autoAI').checked=profile.auto;
      fillService(profile.aiService);
      if(remove) aiStatus('AI 配置和密钥已清除，自动解读已关闭。','ok');
      else if(check) aiStatus('连接成功 · '+profile.aiService.model+' 已保存，可在悬浮窗提问。','ok');
      else aiStatus(verified?'设置已保存，连接测试成功。':'已保存，尚未测试连接。','ok');
    }
    $('settings').textContent=verified?'AI 已连接':profile.ai?'AI 已配置':'AI 设置';
    await publishGuide();
  } catch(error) {
    if(ticket!==settingsRequest) return;
    if(check && !changed) {
      verified=false;
      $('settings').textContent='AI 已配置';
    }
    aiStatus(error.message+(check && changed?' 新配置尚未保存。':''),'error');
  } finally {
    if(ticket===settingsRequest) setConfigBusy(false);
  }
}
function selectGame(id) {
  if(id && !profile.games.some(item=>item.id===id)) return;
  game=id;
  $('game').value=id;
  $('game').hidden=!game;
  $('savePopover').hidden=true;
  $('changeSave').setAttribute('aria-expanded','false');
  slotOptions([]);
  openBook();
}
function applyStartup(state, preferred=state.game) {
  profile=state;
  if(typeof state.spoilerGuard==='boolean') { spoilerGuard=state.spoilerGuard; syncSpoilerBtn(); }
  $('settings').textContent=verified?'AI ✓':profile.ai?'AI':'AI 设置';
  const hk=state.hotkeys||{};
  if(hk.toggle || hk.capture) {
    $('mini').title='无框随玩 HUD（'+[hk.toggle?hk.toggle+' 显隐':'',hk.capture?hk.capture+' 截屏问 AI':''].filter(Boolean).join(' / ')+'）';
  }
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
    switchSave(!following || !Object.keys(book).length);
  };
  $('mini').onclick=toggleCompanion;
  $('settings').onclick=openSettings;
  $('config').onclose=()=>{
    settingsRequest++;
    setConfigBusy(false);
    $('secret').value='';
  };
  $('getModels').onclick=()=>configure('models');
  $('aiDefault').onclick=()=>fillService(profile.aiDefault);
  $('baseUrl').oninput=addressChanged;
  $('protocol').onchange=()=>{
    $('baseUrl').value=$('baseUrl').value.trim().replace(apiSuffix,'');
    updateKeyForm();
  };
  $('modelList').onchange=()=>{
    const model=$('modelList').value;
    if(model) $('modelId').value=model;
    else {manualModel('');$('modelId').focus();}
    updateKeyForm();
  };
  $('secret').oninput=()=>{
    const value=$('secret').value.trim();
    if(/^https?:\/\//i.test(value) && !/[?@#]/.test(value)) {
      $('baseUrl').value=value;
      addressChanged();
    } else updateKeyForm();
  };
  $('modelId').oninput=updateKeyForm;
  $('autoAI').onchange=updateKeyForm;
  $('keyForm').onsubmit=e=>{e.preventDefault();configure('test');};
  $('saveOnly').onclick=()=>configure('save');
  $('clearKey').onclick=()=>configure('delete');
  document.querySelectorAll('.dismiss').forEach(btn=>btn.onclick=()=>btn.closest('dialog').close());
  $('packs').onclick=openPlugins;
  $('checkUpdates').onclick=checkUpdates;
  $('packages').oncancel=event=>{if(changingPlugin) event.preventDefault();};
  for(const btn of modes) btn.onclick=()=>switchMode(btn.dataset.mode);
  try {
    applyStartup(await api.startup());
    if(!game) openPlugins();
  } catch(err) {
    selectGame('');
    message('读取已安装插件失败。'+err.message);
  }
}
