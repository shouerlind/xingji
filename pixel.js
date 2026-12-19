// A low-resolution landscape and game sprites, drawn at integer pixel boundaries.
function landscape() {
  const canvas = document.getElementById('land');
  const ctx = canvas.getContext('2d');
  let seed = 13819;
  function rand(n) {
    seed = (seed * 16807) % 2147483647;
    return Math.floor(n * seed / 2147483647);
  }
  function box(x,y,w,h,color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.floor(x),Math.floor(y),Math.ceil(w),Math.ceil(h));
  }
  function disk(x,y,r,color) {
    for(let i=-r;i<=r;i++) {
      const width = Math.round(Math.sqrt(r*r-i*i));
      box(x-width,y+i,width*2+1,1,color);
    }
  }
  const sky=ctx.createLinearGradient(0,0,0,83);
  ['#202856','#49428c','#9865b1','#ec849b','#ffb282','#ffe0a6'].forEach((c,i)=>sky.addColorStop(i/5,c));
  box(0,0,600,104,sky);
  for(let i=0;i<125;i++) {
    const x=rand(600), y=rand(39);
    box(x,y,1,1,'#fff5d99e');
    if(i%16===0){box(x-1,y,3,1,'#ffe0bc');box(x,y-2,1,5,'#ffe0bc');}
  }
  disk(409,49,35,'#ffb88136');
  disk(409,49,28,'#ffca8f45');
  disk(409,49,21,'#ffe4ac');
  disk(409,49,19,'#fff1c2');
  function cloud(x,y,size) {
    for(let i=0;i<size;i++) {
      const radius=rand(8)+2;
      const a=x+rand(53);
      box(a-radius,y-rand(5),radius*4,2,'#e495ba60');
      box(a-radius,y+1,radius*4,1,'#ffc1988a');
    }
    box(x-11,y+2,68,1,'#ffd7b08a');
  }
  cloud(236,35,11); cloud(330,47,8); cloud(438,26,12);cloud(486,40,10);cloud(460,54,5);cloud(353,22,4);
  function range(base,height,frequency,color,light) {
    let drift=0,prev=base;
    for(let x=0;x<600;x++) {
      drift = drift*.89 + (rand(5)-2)*.53;
      const top=base+Math.sin(x*frequency)*height+Math.sin(x*.138+height)*2+Math.sin(x*.035+base)*5+drift;
      box(x,top,1,105-top,color);
      if((x<409)===(prev<top)) box(x,top,1,1+rand(4),light);
      prev=top;
    }
  }
  range(66,9,.054,'#aa6894','#ee9c9c');
  range(72,6,.061,'#6e538e','#c07fa1');
  range(81,9,.047,'#453e78','#96629d');
  box(0,80,600,24,'#695994');
  for(let i=0;i<420;i++) {
    const x=rand(600), y=80+rand(25);
    const lit=Math.abs(x-407)<rand(12)+(y-80)*.94;
    box(x,y,rand(13)+1,1,lit?'#ffc599':i%2?'#a274ab':'#493f7e');
  }
  function pine(x,y,h,shade,edge) {
    box(x,y-h,1,h,shade);
    for(let a=2;a<h-1;a++) {
      const w=Math.floor(a*.21+(a%5)*.6);
      box(x-w,y-h+a,2*w+1,1,shade);
      box(x-w,y-h+a,rand(3),1,edge);
    }
  }
  const ink='#11172f';
  for(let x=465;x<600;x++) {
    const top=Math.floor(76+Math.sin(x/13)*4+(x<497?(497-x)*.55:0)+rand(2));
    box(x,top,1,104-top,'#292552');
    box(x,top,1,rand(4)+1,'#57417b');
    if(rand(7)===1) pine(x,top,rand(14)+5,'#28244d','#63477c');
  }
  function tower(x,y,w,h) {
    box(x-w,y-h,w*2,h,'#34274e');
    box(x-w,y-h,2,h,'#885075');
    for(let a=0;a<h-3;a+=6) {
      for(let b=-w+2;b<w-1;b+=4) box(x+b,y-h+2+a,1,3,rand(4)?'#ffbe76':'#6b4068');
    }
    for(let i=0;i<=w+2;i++) {
      const z=Math.floor(i*1.55);
      box(x-i,y-h-z/2+(i-w)*2,2*i+1,2,'#231d42');
      box(x-i,y-h-z/2+(i-w)*2,1,1,'#eb9976');
    }
    box(x,y-h-w*2-5,1,6,'#2a2247');
    box(x+1,y-h-w*2-5,6,2,'#df597c');
  }
  box(486,61,66,14,'#33244e');
  tower(518,65,10,24);tower(530,71,7,19);tower(505,68,6,13);tower(493,74,5,9);tower(545,72,6,16);
  for(let x=0;x<382;x++) {
    const y=75+Math.sin(x*.05)*5 + (x>359?(x-359)*.55:0)+rand(2);
    box(x,y,1,104-y,ink);box(x,y,1,rand(3)+1,'#686093');
    if(x>308 && x<359) box(x,74,1,18,ink);
    if(x%5===0 && x<300)pine(x,y,rand(45)+12,ink,'#302953');
  }
  for(let x=560;x<608;x+=5)pine(x,102,rand(35)+x-548,ink,'#392c58');
  for(let x=520;x<600;x+=4)pine(x,111,rand(12)+(x-510)*.25,ink,'#251e41');
  // Travelling adventurer on the ridge, cape and backpack lit by the sunset.
  const hero=['         cccc','       ccbbbhc','      cbbbbbbh','      cbdddddh','      cbdddddh','      ccddddd','   ggggrrrrrr',' gg  grrrbbaa','g    grbbsbaa','    grrbbsbaa','   grrrbbsbaa','  grrrrbbbbbba',' grrrrbbbbbbba','grrrrrbbbbbbbba','rrrgr bbb bbb','rgg  bbb   bba','    bbb    bba','    bbbb   bbbb'];
  sprite(ctx,hero,324,55,{a:'#f6b781',b:'#171832',c:'#373456',d:'#111328',g:'#853955',h:'#fea789',r:'#f0576d',s:'#58436b'});
  box(341,59,1,15,'#131632');box(340,58,3,3,'#fad29c');
  for(const [x,y] of [[377,29],[387,24],[381,32],[451,45]]) {
    box(x,y,2,1,'#52355e');box(x+2,y+1,1,1,'#52355e');box(x+3,y,2,1,'#52355e');
  }
}
function sprite(ctx,lines,x,y,palette) {
  lines.forEach((line,i)=>Array.from(line).forEach((pixel,j)=>{
    if(palette[pixel]) {
      ctx.fillStyle=palette[pixel];
      ctx.fillRect(x+j,y+i,1,1);
    }
  }));
}
const sprites={
  pad:['   www      www','  wwppwwwwwwppww',' wwppppppppppppw',' wppwpppppppgppw',' pppwpppppprppgp',' pwwwwwpppppyppp',' pppwppppppppppp',' ppbwppbbbbppbpp',' ppbbb      bbbp',' pbbb        bbb'],
  chest:['  yyyyyyyyyy',' ywwooooooowy',' yorryrryyroy',' yooryrryrooy',' yyyyyyyyyyyy',' ordrrwwrrdro',' yyyyoyyoyyyy',' yorroyyorroy',' yorroooorroy',' yooooooooooy',' oyyyyyyyyyyo'],
  gem:['     ww','   wwaacc','  waaaaacc',' wwaaaacccb',' waaaaccccb',' caacccccbb','  ccccbbbp','   ccbbbp','    cbbp','     bp'],
  compass:['     yy','   yywwyy','  ybbbbbby',' ybbbbbrwby',' ybbbbrrbby','ywbbyrrbbbyw','yybbwwbbbbyy',' ybwwbbbbby',' ywwbbbbbbby','  ybbbbbby','   yywwyy','     yy'],
  scroll:['  yyyyyyyyyyy',' yoowwwwwywoy',' yoywwwwwwyoy','  yywoooowy','   ywwwwwwy','   ywooowwy','   ywwwwwwy','   ywoooowy','  yyyyyyywy',' yowwwwwywy',' yooooooyy','  yyyyyy'],
  coin:['   yyyy','  ywwwoy',' ywyoyyoy',' ywyoyyoy',' ywyoyyoy',' yoyoyyoy','  yooooy','   yyyy'],
  sword:['          ww','         waw','        waw','       waw','      waw','     waw',' y  waw','  yyaw','   yy','  oy y',' yo','oo'],
  flag:[' www','  yoyyyyy','  yorrrrrryy','  yorrrrrrry','  yorrrrrry','  yoyyyyy','  yo','  yo','  yo','  yo','  yo',' yyyy']
};
function paint(canvas,name) {
  const lines=sprites[name];
  canvas.width=Math.max(...lines.map(line=>line.length));
  canvas.height=lines.length;
  sprite(canvas.getContext('2d'),lines,0,0,{w:'#f4efff',p:'#b59aff',b:'#7256bf',r:'#ef706a',o:'#b16b38',y:'#ffcd6e',a:'#91ffe9',g:'#54f4bf',c:'#27bbbf',d:'#4d2c42'});
  canvas.setAttribute('aria-hidden','true');
}
landscape();
document.querySelectorAll('canvas[data-art]').forEach(el=>paint(el,el.dataset.art));
