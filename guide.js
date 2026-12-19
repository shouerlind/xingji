'use strict';
const $ = id => document.getElementById(id);
const navButtons = document.querySelectorAll('nav button');
const selected = Object.create(null);
const categories = {tasks:'任务',chests:'宝箱',relics:'奇珍',people:'人物'};
let game='', page='home', view=null, rows=[], revision='', lastOptions='';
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
  const state = group==='chests' ? (row.done===null?'待确认':row.done?'已开启':'未开启') : row.status;
  const regions=[row.area,...(row.steps||[]).map(step=>step.area),row.scene].filter(Boolean)
    .flatMap(place=>place.split('、')).filter(Boolean);
  const search=[row.title,row.kind,...regions,row.current,row.route,row.reward,row.condition,row.warning,row.material,
    ...(row.steps||[]).map(step=>step.text)].join(' ').toLowerCase();
  return {...row, regions, group, state:state||'', key:group+'/'+row.id, search};
}
function prepare(data) {
  view=data;
  rows=[];
  const journal=view?.journal;
  $('source').textContent=[view?.origin,view?.label].filter(Boolean).join(' · ');
  $('place').textContent=view?.location || '等待存档';
  $('chapter').textContent=view ? '当前位置' : $('game').selectedOptions[0]?.text||'行迹';
  $('thumb').hidden=!journal?.image;
  if(journal?.image) $('thumb').src=journal.image;
  else $('thumb').removeAttribute('src');
  $('stats').replaceChildren();
  for(const button of navButtons) {
    const group=button.dataset.page;
    if(group in categories) button.hidden=!journal?.[group]?.length;
  }
  $('query').disabled=!Object.keys(categories).some(group=>journal?.[group]?.length);
  $('query').parentElement.hidden=$('query').disabled;
  $('nav').hidden=$('query').disabled && !view?.changes?.length;
  $('history').hidden=!view?.changes?.length;
  if (page==='history' && $('history').hidden) page='home';
  if (journal) {
    for(const group of Object.keys(categories)) {
      if(Array.isArray(journal[group])) rows.push(...journal[group].map(row=>decorate(row,group)));
    }
    if(view.facts?.['金钱']!=null) stat('coin',view.facts['金钱']);
    if(view.facts?.['宝箱记录']!=null) stat('chest','已开宝箱 '+view.facts['宝箱记录']);
    if(view.facts?.['八仙奇珍']!=null) stat('gem','奇珍 '+view.facts['八仙奇珍']);
    const order = row => {
      if (row.group==='tasks') {
        if (row.id===journal.tracked) return 0;
        if (row.id===journal.main) return 1;
        if (row.state==='进行中') return row.area===view.location?2:3;
        return row.state==='已完成'?7:6;
      }
      if (row.group==='chests') return (row.area===view.location?0:4)+(row.done===false?0:row.done===null?1:2);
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
  head.append(status(row));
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
  title.append(el('h2',row.title),status(row));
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
    section(row.group==='people'?'出现条件':row.group==='relics'?'收集与交付':'前置条件',row.condition);
    section(row.group==='relics'?'获取路线':'位置与走法',row.route);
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
    const nearby=rows.filter(box=>box.group==='chests' && stops.includes(box.area) && box.done===false);
    if(nearby.length) {
      body.append(el('h3','沿途未开宝箱 · '+nearby.length+' 处'));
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
  const scope=rows.filter(row=>page==='search'||row.group===page);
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
    if(query.disabled || document.querySelector('dialog[open]') || document.body.classList.contains('compact')) return;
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
  navButtons.forEach(button=>button.setAttribute('aria-pressed',button.dataset.page===page));
  if(!view) return;
  if(page==='home' && !activePlan()) {
    const tips=panel('下一步建议','compass');
    for (const text of view.tips||[]) tips.append(el('p',text,'historyRow'));
    const details=panel('存档进度','scroll');
    for (const [name,value] of Object.entries(view.facts||{})) details.append(el('p',name+'  ·  '+value,'historyRow'));
    if(view.tips?.length) content.append(tips);
    if(details.childElementCount>1) content.append(details);
    return;
  }
  if(page==='home') {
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
  const filtered=rows.filter(row=>(page==='search'||page===row.group) &&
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
  for(const row of filtered) results.append(entry(row));
  content.append(results);
}
async function update(force=false) {
  clearTimeout(timer);
  if(!game || changingPlugin) return;
  const ticket=++sequence;
  if(force) $('status').textContent='正在读取';
  try {
    const snapshot=await api.refresh(game,selected[game]||'',force,revision);
    if(ticket!==sequence) return;
    slotOptions(snapshot.saves||[]);
    if('view' in snapshot) prepare(snapshot.view);
    revision=snapshot.revision||'';
    const warning=snapshot.warning;
    $('empty').hidden=!!view;
    $('empty').textContent=snapshot.hint || (warning?'请检查存档文件，或选取其他存档。':'');
    message(warning?warning+(view?' 当前显示上次读取的进度。':''):'');
    $('status').textContent=warning?'等待重试':view?'自动同步中':'等待存档';
    $('status').classList.toggle('live',!!view && !warning);
    scheduleAI();
    showMini();
  } catch(error) {
    if(ticket===sequence) {
      $('status').textContent='等待重试';
      $('status').classList.remove('live');
      message('暂时无法更新。'+error.message);
    }
  } finally {
    if(ticket===sequence && game && !changingPlugin) timer=setTimeout(update,2000);
  }
}
function switchSave() {
  clearTimeout(timer);
  sequence++;
  revision='';
  page='home';
  $('query').value='';
  message('');
  prepare(null);
  scheduleAI();
  $('saveTools').hidden=!game;
  $('status').classList.remove('live');
  if(!game) {
    $('status').textContent='等待安装';
    $('chapter').textContent='开始使用';
    $('place').textContent='选择游戏插件';
    $('empty').hidden=false;
    $('empty').replaceChildren(el('p','安装游戏插件后，行迹会自动查找本机存档。'),action('打开插件中心',openPlugins,'primary'));
    return;
  }
  $('empty').hidden=true;
  $('place').textContent='正在读取存档';
  update(true);
}
window.addEventListener('pywebviewready',()=>{
  api=window.pywebview.api;
  $('game').onchange=()=>selectGame($('game').value);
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
