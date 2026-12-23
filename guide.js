'use strict';
const $ = id => document.getElementById(id);
const navButtons = document.querySelectorAll('nav button');
const selected = Object.create(null);
const categories = {tasks:'任务',chests:'宝箱',relics:'奇珍',people:'人物',areas:'区域'};
let game='', page='home', view=null, rows=[], revision='', lastOptions='';
let book={}, following=false, canRead=false;
let api, timer, sequence=0, openKey=null;
const trail=[];

function el(tag, value='', className='') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = value;
  return item;
}
function icon(name) {
  const symbol=el('canvas');
  paint(symbol,name);
  return symbol;
}
function action(label,fn,cls='link') {
  const button=el('button',label,cls);
  button.onclick=fn;
  return button;
}
function message(value) {
  $('notice').textContent=value;
  $('notice').hidden=!value;
}
function slotOptions(saves) {
  const signature=JSON.stringify([game,selected[game],saves]);
  if (signature===lastOptions) return;
  lastOptions=signature;
  $('slots').replaceChildren(new Option('跟随最新存档',''));
  for(const saved of saves) {
    const opt=new Option(saved.label,saved.path);
    opt.title=saved.path;
    $('slots').add(opt);
  }
  if(selected[game] && !saves.some(s=>s.path===selected[game])) {
    $('slots').add(new Option('找不到已选存档',selected[game]));
  }
  $('slots').value=selected[game]||'';
}
function stat(art,label) {
  const item=el('span');
  item.append(icon(art),label);
  $('stats').append(item);
}
function decorate(row,group) {
  const state = group==='chests' ? (row.done==null?'':row.done?'已开启':'未开启') : row.status;
  const regions=[row.area,...(row.steps||[]).map(step=>step.area),row.scene].filter(Boolean)
    .flatMap(place=>place.split('、')).filter(Boolean);
  const search=[row.title,row.kind,...regions,row.current,row.route,row.alternate,row.reward,row.condition,row.warning,row.material,
    ...(row.steps||[]).map(step=>step.text)].join(' ').toLowerCase();
  return {...row, regions, group, state:state||'', key:group+'/'+row.id, search};
}
function prepare(data) {
  view=data;
  rows=[];
  const journal=view?.journal;
  const name=profile.games.find(item=>item.id===game)?.name;
  $('source').textContent=view?[view.origin,view.label].filter(Boolean).join(' · '):
    following?'正在查找存档':'浏览百科';
  $('chapter').textContent=view?'当前进度 · '+view.location:'游戏百科';
  $('place').textContent=name||'行迹';
  $('thumb').hidden=!journal?.image;
  if(journal?.image) $('thumb').src=journal.image;
  else $('thumb').removeAttribute('src');
  $('stats').replaceChildren();
  const counts={};
  for(const group of Object.keys(categories)) {
    // 以百科为全集，进度只覆盖同一条目。互斥分支仍然可以查阅。
    const entries=new Map((book[group]||[]).map(item=>[String(item.id),item]));
    for(const item of journal?.[group]||[]) {
      const id=String(item.id);
      entries.set(id,{...entries.get(id),...item});
    }
    counts[group]=entries.size;
    for(const item of entries.values()) rows.push(decorate(item,group));
  }
  for(const button of navButtons) {
    const group=button.dataset.page;
    if(group in categories) button.hidden=!counts[group];
    if(group==='route') button.hidden=!view;
    const count=button.querySelector('small');
    if(count) count.textContent=group==='home'?rows.length:counts[group];
  }
  $('query').disabled=!rows.length;
  $('query').parentElement.hidden=!rows.length;
  $('nav').hidden=!rows.length && !view;
  $('history').hidden=!view?.changes?.length;
  if((page==='history' && $('history').hidden) || (page==='route' && !view)) page='home';
  if(!rows.length && view) page='route';
  if(rows.length) stat('scroll',rows.length.toLocaleString('zh-CN')+' 条资料');
  if(view?.facts?.['金钱']!=null) stat('coin',view.facts['金钱']);
  if(view?.facts?.['宝箱记录']!=null) stat('chest','已开宝箱 '+view.facts['宝箱记录']);
  if(view?.facts?.['八仙奇珍']!=null) stat('gem','奇珍 '+view.facts['八仙奇珍']);
  if(journal) {
    const order=row=>{
      if(row.group==='tasks') {
        if(row.id===journal.tracked) return 0;
        if(row.id===journal.main) return 1;
        if(row.state==='进行中') return row.area===view.location?2:3;
        return row.state==='已完成'?7:6;
      }
      if(row.group==='chests') return (row.area===view.location?0:4)+(row.done===false?0:row.done===true?1:2);
      return row.state==='修复中'?1:row.state==='未收集'?2:3;
    };
    rows.sort((a,b)=>order(a)-order(b));
  }
  if(openKey) {
    const updated=rows.find(row=>row.key===openKey);
    if (updated) detail(updated,true);
    else $('sheet').close();
  }
  configureFilters();
  renderPage();
}
function status(row) {
  const cls=['已关闭','已完成','已开启','已修复','未接取'].includes(row.state)?'dim':
    ['待确认','修复中','未开启','未收集'].includes(row.state)?'warn':'';
  return el('span',row.state,'state '+cls);
}
function headline(name,art) {
  const title=el('h2','','lineTitle');
  title.append(icon(art),name);
  return title;
}
function panel(title,art,link,fn) {
  const container=el('section','','panel');
  const bar=el('div','','sideHeader');
  bar.append(headline(title,art));
  if(link) bar.append(action(link+' ›',fn));
  container.append(bar);
  return container;
}
function summary(row) {
  if(row.group==='relics' && row.state==='修复中') return '准备'+row.material+'，交给李清浊。';
  return row.current || row.route || row.condition || row.steps?.[0]?.text || row.area || '';
}
function entry(row,compact=false) {
  const node=action('',()=>detail(row),compact?'entry':'result');
  const head=el('div','','rowHead');
  if (!compact) head.append(el('span',row.kind || categories[row.group],'tag'));
  if (compact) head.append(el('h3',row.title));
  if(row.state) head.append(status(row));
  node.append(head);
  if(!compact) {
    node.append(el('h3',row.title));
    if(row.area || row.regions[0]) node.append(el('small',row.area || row.regions[0]));
  }
  const text=summary(row);
  if(text) node.append(el('p',text));
  if(row.reward && (!compact || row.group==='chests')) node.append(el('div',row.reward,'reward clamp'));
  if(row.group==='relics' && !compact) node.append(el('div','修复材料 · '+row.material,'reward'));
  return node;
}
function meter(part,total,label) {
  const line=el('div','','progressLine');
  const bar=el('div','','meter');
  for(let i=0;i<total;i++) bar.append(el('i','',i<part?'lit':''));
  line.append(bar,label+' '+part+' / '+total);
  return line;
}
function chestMap(row) {
  const others=rows.filter(r=>r.group==='chests' && r.area===row.area && r.scene===row.scene &&
     Number.isFinite(r.x) && Number.isFinite(r.y)).sort((a,b)=>Number(a.id)-Number(b.id));
  if (!others.length || !Number.isFinite(row.x) || !Number.isFinite(row.y)) return null;
  const diagram=el('div','','diagram');
  diagram.append(el('h3',(row.scene || row.area)+' · 宝箱相对位置'));
  const plane=el('div','','map');
  const labels=el('div','','mapLabels');
  const pxy=view?.location===row.area ? view?.journal?.radar?.playerXY : null;
  if(pxy && Number.isFinite(pxy.x) && Number.isFinite(pxy.y)) {
    const you=el('span','你','point playerDot');
    you.style.left=Math.max(5,Math.min(95,pxy.x))+'%';
    you.style.top=Math.max(11,Math.min(89,pxy.y))+'%';
    you.title='存档位置';
    plane.append(you);
  }
  others.forEach((chest,index)=>{
    const go=()=>detail(chest);
    const n=String(index+1);
    const mark=action(n,go,'point');
    mark.style.left=Math.max(5,Math.min(95,chest.x))+'%';
    mark.style.top=Math.max(11,Math.min(89,chest.y))+'%';
    mark.title=chest.title;
    mark.setAttribute('aria-label',chest.title);
    const key=action(n+' · '+chest.title,go,'key');
    for(const item of [mark,key]) {
      item.classList.toggle('opened',chest.done===true);
      item.classList.toggle('current',chest.key===row.key);
    }
    plane.append(mark);
    labels.append(key);
  });
  diagram.append(plane,labels);
  return diagram;
}
function detail(row,refresh=false) {
  if(!refresh && openKey && openKey!==row.key && $('sheet').open) {
    if(trail[trail.length-1]===row.key) trail.pop();
    else trail.push(openKey);
  }
  openKey=row.key;
  const dialog=$('sheet');
  const scrollPos=refresh?dialog.scrollTop:0;
  const crumb=$('breadcrumb');
  crumb.replaceChildren();
  const previous=rows.find(item=>item.key===trail[trail.length-1]);
  if(previous) crumb.append(action('← 返回',()=>detail(previous)));
  crumb.append([row.kind || categories[row.group],row.area].filter(Boolean).join('  /  '));
  const body=$('detail');
  const title=el('div','','titleBar');
  title.append(el('h2',row.title));
  if(row.state) title.append(status(row));
  body.replaceChildren(title);
  const section=(name,text)=>{ if(text) body.append(el('h3',name),el('p',text)); };
  if(row.warning) body.append(el('div',row.warning,'warning'));
  if(row.group==='tasks') {
    const inRoute = row.steps?.some(s=>s.text===row.current && s.state==='current');
    if(!inRoute || row.steps.findIndex(s=>s.state==='current')>2) section(row.state==='进行中'?'当前目标':'任务提示',row.current);
    if(row.condition!==row.current) section('触发条件',row.condition);
    if(row.steps?.length) {
      body.append(el('h3','任务路线'));
      const list=el('ol','','steps');
      for(const step of row.steps) {
        const item=el('li','',step.state);
        if(step.state==='current') item.append(el('span','当前'));
        if(step.state==='next') item.append(el('span','后续  '));
        if(step.area && !step.text.includes(step.area)) item.append(el('span',step.area+'  ·  ','muted'));
        if(step.state==='done') item.append(el('span','✓  '));
        item.append(step.text);
        personLinks(item,step.text,step.area);
        list.append(item);
      }
      body.append(list);
    }
  } else {
    section('相对存档方位',row.bearing);
    section(row.group==='people'?'出现条件':row.group==='relics'?'收集与交付':'前置条件',row.condition);
    const routeLabel=row.group==='relics'?'获取路线':row.verified===false?'参考路标（待实测）':'位置与走法';
    section(routeLabel,row.route);
    section('换个参照物',row.alternate);
    if(row.verified===false) body.append(el('p','坐标方位来自游戏数据；文字路标尚未实测，若现场对不上可在悬浮窗看方位雷达或按 Alt+S 截屏问 AI。','muted'));
    if(row.group==='relics') personLinks(body,row.condition,'雾岛');
    if(row.group==='chests') {
      section('奖励',row.reward);
      const diagram=chestMap(row);
      if(diagram) body.append(diagram);
    }
    if(row.material) section('前往雾岛找李清浊修复',row.material+'。');
  }
  if(row.group!=='chests') section('奖励',row.reward);
  if(row.group==='chests' || row.group==='relics') {
    const other=rows.find(r=>row.group==='chests'
      ? r.group==='relics' && String(r.box)===String(row.id)
      : r.group==='chests' && String(row.box)===String(r.id));
    if(other) {
      body.append(el('h3',other.group==='chests'?'对应宝箱':'对应奇珍'));
      body.append(entry(other,true));
    }
  }
  if(row.group==='tasks' && row.area) {
    const stops=row.area.split('、');
    const nearby=rows.filter(box=>box.group==='chests' && stops.includes(box.area) && (!view || box.done===false));
    if(nearby.length) {
      body.append(el('h3',(view?'沿途未开宝箱':'沿途宝箱')+' · '+nearby.length+' 处'));
      for(const box of nearby) body.append(entry(box,true));
    }
  }
  extraDetail(row,body);
  if(row.source) body.append(el('footer','资料来源 · '+row.source));
  if(!dialog.open) dialog.showModal();
  dialog.scrollTop=scrollPos;
}
function options(id,label,values,requested) {
  const select=$(id);
  const previous=requested ?? select.value;
  select.replaceChildren(new Option(label,''));
  for(const val of values) select.add(new Option(val,val));
  select.value=values.includes(previous)?previous:'';
  select.hidden=values.length<2;
}
function configureFilters(defaults=null) {
  const scope=rows.filter(row=>page==='home'||page==='search'||row.group===page);
  const unique=key=>[...new Set(scope.map(r=>r[key]).filter(Boolean))];
  const selectedValue=name=>defaults?(defaults[name]||''):undefined;
  const areas=[...new Set(scope.flatMap(row=>row.regions))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
  options('area','全部地区',areas,selectedValue('area'));
  options('kind','全部类型',unique('kind'),selectedValue('kind'));
  options('state','全部进度',unique('state'),selectedValue('state'));
}
function navigate(target,filters={}) {
  page=target;
  if(target!=='search') $('query').value='';
  configureFilters(filters);
  renderPage();
  window.scrollTo(0,0);
}
function bindSearch() {
  const query=$('query');
  let composing=false;
  function search() {
    if(query.value.trim()) {
      if(page==='search') renderPage();
      else navigate('search');
    } else if(page==='search') {
      // 只退出结果页，保留光标和用户正在编辑的空格。
      page='home';
      configureFilters({});
      renderPage();
    }
  }
  query.addEventListener('compositionstart',()=>{composing=true;});
  query.addEventListener('compositionend',()=>{
    composing=false;
    search();
  });
  query.addEventListener('input',event=>{
    if(!composing && !event.isComposing) search();
  });
  document.addEventListener('keydown',event=>{
    if(event.key!=='/' || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
    if(query.disabled || document.querySelector('dialog[open]')) return;
    if(event.target.isContentEditable || event.target.matches('input, textarea, select')) return;
    event.preventDefault();
    query.focus();
  });
}
function renderPage() {
  syncMode();
  const content=$('content');
  content.replaceChildren();
  $('filters').hidden=true;
  navButtons.forEach(button=>button.setAttribute('aria-pressed',button.dataset.page===(page==='search'?'home':page)));
  if(!view && !rows.length) return;
  if(page==='route' && !activePlan()) {
    const tips=panel('下一步建议','compass');
    for (const text of view.tips||[]) tips.append(el('p',text,'historyRow'));
    const details=panel('存档进度','scroll');
    for (const [name,value] of Object.entries(view.facts||{})) details.append(el('p',name+'  ·  '+value,'historyRow'));
    if(view.tips?.length) content.append(tips);
    if(details.childElementCount>1) content.append(details);
    return;
  }
  if(page==='route') {
    content.append(planHome());
    return;
  }
  if(page==='history') {
    const history=panel('与上次读取相比','scroll');
    for (const change of view.changes) history.append(el('p',change,'historyRow'));
    content.append(history);
    return;
  }
  $('filters').hidden=false;
  const terms=$('query').value.trim().toLowerCase().split(/\s+/);
  const filterKeys=['kind','state'];
  const filtered=rows.filter(row=>(page==='home'||page==='search'||page===row.group) &&
    (!$('area').value || row.regions.includes($('area').value)) &&
    filterKeys.every(key=>!$(key).value || row[key]===$(key).value) && terms.every(term=>row.search.includes(term)));
  if(page==='search') {
    const query=$('query').value.trim();
    const rank=row=>row.title===query?0:row.title.includes(query)?1:2;
    filtered.sort((a,b)=>rank(a)-rank(b));
  }
  $('total').textContent='共 '+filtered.length+' 条';
  if(!filtered.length) {
    content.append(el('p','没有匹配的攻略，试试其他关键词或清空筛选。','blank'));
    return;
  }
  const results=el('div','','results');
  content.append(results);
  let shown=0;
  const more=action('继续浏览',draw,'more');
  function draw() {
    for(const row of filtered.slice(shown,shown+60)) results.append(entry(row));
    shown=results.childElementCount;
    more.hidden=shown===filtered.length;
    more.textContent='继续浏览 · 还有 '+(filtered.length-shown)+' 条';
  }
  draw();
  content.append(more);
}
async function update(force=false) {
  clearTimeout(timer);
  if(!game || !following || changingPlugin) return;
  const ticket=++sequence;
  if(force) $('status').textContent='正在读取';
  try {
    const snapshot=await api.refresh(game,selected[game]||'',force,revision);
    if(ticket!==sequence) return;
    slotOptions(snapshot.saves||[]);
    revision=snapshot.revision||'';
    if('view' in snapshot && (snapshot.view || view)) prepare(snapshot.view);
    const warning=snapshot.warning;
    $('empty').hidden=!!view || !!rows.length;
    if(!view) $('source').textContent=snapshot.hint||'等待存档';
    $('empty').textContent=snapshot.hint || (warning?'请检查存档文件，或选取其他存档。':'');
    if(!rows.length && !view) {
      $('empty').append(el('p','这个版本的插件需要存档才能查看攻略。'),action('检查百科更新',openPlugins,'primary'));
    }
    message(warning?warning+(view?' 当前显示上次读取的进度。':''):'');
    $('status').textContent=warning?'等待重试':view?'自动同步中':'等待存档';
    $('status').classList.toggle('live',!!view && !warning);
    publishGuide();
  } catch(error) {
    if(ticket===sequence) {
      $('status').textContent='等待重试';
      $('status').classList.remove('live');
      message('暂时无法更新。'+error.message);
      publishGuide();
    }
  } finally {
    if(ticket===sequence && game && !changingPlugin) timer=setTimeout(update,2000);
  }
}
async function openBook() {
  clearTimeout(timer);
  const ticket=++sequence;
  const key=game;
  book={};
  canRead=false;
  following=false;
  revision='';
  page='home';
  $('query').value='';
  message('');
  prepare(null);
  $('saveTools').hidden=!key;
  $('mini').hidden=!key;
  $('mini').disabled=!!key;
  $('autoSave').hidden=true;
  $('changeSave').hidden=true;
  $('status').classList.remove('live');
  $('empty').hidden=!!key;
  $('status').textContent=key?'正在载入':'等待安装';
  if(!key) {
    $('chapter').textContent='开始使用';
    $('place').textContent='选择游戏插件';
    $('empty').replaceChildren(el('p','安装游戏插件后，即可打开这款游戏的百科。'),action('打开插件中心',openPlugins,'primary'));
    publishGuide();
    return;
  }
  try {
    const result=await api.encyclopedia(key);
    if(ticket!==sequence) return;
    book=result.journal||{};
    canRead=result.canRead;
    prepare(null);
    $('mini').disabled=false;
    updateSaveControls();
    if(!rows.length) {
      $('empty').hidden=false;
      $('empty').replaceChildren(el('p','当前插件仅支持读档，更新插件可查看独立百科。'),action('打开插件中心',openPlugins,'primary'));
      if(canRead) switchSave();
    } else if(companionOpen && canRead) switchSave();
    else publishGuide();
  } catch(error) {
    if(ticket!==sequence) return;
    $('status').textContent='加载失败';
    message(error.message);
    publishGuide();
  }
}
function updateSaveControls() {
  $('autoSave').hidden=!canRead;
  $('changeSave').hidden=!canRead;
  $('autoSave').textContent=following && Object.keys(book).length?'停止跟随':'自动读档';
  $('autoSave').title=following?'回到纯百科模式':'跟随当前 Steam 用户的最新存档';
  if(!following) {
    $('source').textContent=canRead?'打开悬浮窗时自动匹配存档':'当前插件提供百科资料';
    $('status').textContent='百科模式';
    $('status').classList.remove('live');
  }
}
function switchSave(enabled=true) {
  clearTimeout(timer);
  sequence++;
  revision='';
  following=enabled && canRead;
  $('slotTools').hidden=true;
  $('changeSave').setAttribute('aria-expanded','false');
  message('');
  prepare(null);
  updateSaveControls();
  $('empty').hidden=!!rows.length || following;
  if(following) update(true);
  else publishGuide();
}
window.addEventListener('pywebviewready',()=>{
  api=window.pywebview.api;
  $('game').onchange=()=>selectGame($('game').value);
  $('changeSave').onclick=()=>{
    $('slotTools').hidden=!$('slotTools').hidden;
    $('changeSave').setAttribute('aria-expanded',!$('slotTools').hidden);
    if(!following && !$('slotTools').hidden) {
      switchSave();
      $('slotTools').hidden=false;
      $('changeSave').setAttribute('aria-expanded','true');
    }
  };
  $('slots').onchange=()=>{selected[game]=$('slots').value;switchSave();};
  $('refresh').onclick=()=>update(true);
  $('browse').onclick=async()=>{
    const target=game;
    try {
      const path=await api.browse(target);
      if(path && target===game) {selected[game]=path;switchSave();}
    } catch(error) {message(error.message);}
  };
  $('pin').onclick=async function() {
    try {
      const flag=await api.pin(this.getAttribute('aria-pressed')!=='true');
      this.setAttribute('aria-pressed',flag);
      this.textContent=flag?'取消置顶':'置顶';
    } catch(error) {message(error.message);}
  };
  for(const btn of navButtons) btn.onclick=()=>navigate(btn.dataset.page);
  for(const name of ['kind','state','area']) $(name).onchange=renderPage;
  bindSearch();
  $('reset').onclick=()=>navigate(page==='search'?'home':page);
  $('close').onclick=()=>$('sheet').close();
  $('sheet').onclose=()=>{openKey=null;trail.length=0;};
  $('sheet').onclick=event=>{if(event.target===$('sheet')) $('sheet').close();};
  startJourney();
});
