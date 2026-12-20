'use strict';
const $=id=>document.getElementById(id);
let api, state={}, historyTurns=[], waiting=false, autoTimer, generation=0;
function part(tag,text,cls='') {
  const el=document.createElement(tag);
  el.className=cls;
  el.textContent=text;
  return el;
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
}
function showRoute() {
  $('location').textContent=state.location||state.name||'随玩向导';
  $('saved').textContent=state.slot?state.slot+' · '+state.status:state.source||'请在百科选择游戏';
  $('saved').disabled=!state.canRead;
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
    if(state.step.key) {
      const detail=part('button','查看详情 ›','link');
      detail.onclick=()=>api.companion_action('book',state.step.key);
      head.append(detail);
    }
    step.append(head,part('h2',state.step.title),part('p',state.step.text));
    if(state.person?.route) step.append(part('p',state.person.title+' · '+state.person.route,'directions'));
    if(state.alternate) {
      const help=part('details','');
      help.append(part('summary','找不到？换个参照物'),part('p',state.alternate));
      step.append(help);
    }
  } else if(state.tips?.length) {
    step.append(part('h2','下一步'),part('p',state.tips[0]));
  } else {
    step.append(part('h2',state.slot?'暂无下一步':'百科问答'));
    step.append(part('p',state.slot?'可在百科查阅其他任务。':state.canRead?'读到存档后，这里会显示下一步和错过提醒。':'可以根据当前游戏的百科资料提问。'));
  }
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
    if(state.game!==next.game) $('prompt').value='';
    resetChat();
  }
  state=next;
  showRoute();
  $('setup').textContent=state.ai?'AI 设置':'AI · 未配置';
  $('send').textContent=state.ai?'发送':'设置 AI';
  $('explain').hidden=!state.ai || !state.step;
  $('prompt').placeholder=state.slot?'现在做这一步会错过什么？':'查一查人物、任务和地点…';
  if(refresh) {
    clearTimeout(autoTimer);
    if(state.auto && state.step && state.ai) autoTimer=setTimeout(()=>ask(''),900);
  }
}
async function ask(question) {
  if(waiting) return;
  if(!state.ai) return api.companion_action('settings');
  if(!state.slot && !state.book) { $('feedback').textContent='请先在百科选择游戏。'; return; }
  clearTimeout(autoTimer);
  const ticket=++generation;
  waiting=true;
  $('send').disabled=true;
  $('explain').disabled=true;
  $('feedback').textContent=state.slot?'正在结合当前存档查资料…':'正在查询百科…';
  if(question) $('prompt').value='';
  try {
    const answer=await api.ask(question,state.revision,state.mode,historyTurns,state.game);
    if(ticket!==generation) return;
    $('feedback').textContent='';
    historyTurns.push({question:question || '解读这一步',answer});
    historyTurns=historyTurns.slice(-4);
    $('forget').hidden=false;
    if(question) {
      $('conversation').append(part('p',question,'question'),part('p',answer,'response'));
    } else {
      $('explanation').hidden=false;
      $('explanation').textContent=answer;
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
    }
  }
}
window.addEventListener('pywebviewready',()=>{
  api=window.pywebview.api;
  $('book').onclick=()=>api.companion_action('book');
  $('saved').onclick=()=>api.companion_action('save');
  $('setup').onclick=()=>api.companion_action('settings');
  $('goal').onchange=()=>api.companion_action('mode',$('goal').value);
  $('forget').onclick=resetChat;
  $('explain').onclick=()=>ask('');
  $('ask').onsubmit=e=>{
    e.preventDefault();
    const question=$('prompt').value.trim();
    if(question || !state.ai) ask(question);
    else $('prompt').focus();
  };
  api.companion_state().then(initial=>{if(!state.game) apply(initial);});
});
