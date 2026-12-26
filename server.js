const express = require('express'), http = require('http'), crypto = require('crypto');
const { Server } = require('socket.io');
const WORDS = require('./words');

const app = express(); app.use(express.static(__dirname + '/public'));
const server = http.createServer(app), io = new Server(server, { pingInterval:10000, pingTimeout:8000 });
const rooms = new Map();
const ALLOWED = { rounds:[3,5,8,10], time:[60,80,100,120,0], fast:[10,15,20,30,50,60,90,120], cat:['todas',...Object.keys(WORDS)], level:[0,1,2], hints:[true,false], reactions:[true,false], custom:[true,false] };
const EMOJIS = ['😂','🤣','😭','❤️','🔥','👏','🤔','💀'];
const DRAWER_PTS = [0,5,7,10,12];

const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u0302\u0308]/g,'').normalize('NFC');
const compact = s => norm(s).replace(/[^a-zñ]/g,'');
const validWord = s => s.length>=2 && s.length<=30 && /^[a-záéíóúüñ]+( [a-záéíóúüñ]+)*$/i.test(s);
const shuffle = a => { for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];} return a; };
const online = r => [...r.players.values()].filter(p=>p.on);
const present = r => [...r.players.values()].filter(p=>p.on||p.grace); // incluye a quien está reconectando
const allGuessed = r => present(r).every(q=>q.id===r.drawer||r.hits.some(h=>h.id===q.id));
const gc = r => { clearTimeout(r.gc); if(!online(r).length) r.gc=setTimeout(()=>{stop(r);rooms.delete(r.code);},600000); };
const say = (r,m) => io.to(r.code).emit('msg',m);

function view(r,p){
  const playing = r.phase==='drawing', isDrawer = p.id===r.drawer, knows = isDrawer || r.hits.some(h=>h.id===p.id);
  return { code:r.code, me:p.id, host:r.host, phase:r.phase, settings:r.settings, round:r.round, drawer:r.drawer,
    players:[...r.players.values()].map(q=>({id:q.id,name:q.name,score:q.score,on:q.on,got:r.hits.some(h=>h.id===q.id)})),
    mask: playing ? [...r.word].map((c,i)=>c===' '?' ':r.shown.has(i)?c:'_') : null,
    word: playing&&knows ? r.word : null,
    options: r.phase==='choosing'&&isDrawer ? r.options : null,
    left: playing ? r.left : 0, rate:r.rate,
    result: r.phase==='results' ? r.result : null,
    gallery: r.phase==='final' ? r.gallery : null, stats: r.phase==='final' ? r.stats : null };
}
const sync = r => online(r).forEach(p=>io.to(p.sid).emit('state',view(r,p)));
const stop = r => { clearTimeout(r.timer); clearInterval(r.tick); };

function startGame(r){
  r.players.forEach(p=>{ if(!p.on){ clearTimeout(p.grace); p.grace=null; r.players.delete(p.id); } else p.score=0; });
  Object.assign(r,{round:0,drawn:new Set(),used:new Set(),gallery:[],stats:{hits:0,fastest:null},ptr:crypto.randomInt(r.players.size)-1});
  nextTurn(r);
}
function nextTurn(r){
  stop(r);
  if(r.round>=r.settings.rounds || present(r).length<2) return finish(r);
  if(online(r).length<2){ r.timer=setTimeout(()=>nextTurn(r),2000); return; }
  const ids=[...r.players.keys()];
  if(!online(r).some(p=>!r.drawn.has(p.id))) r.drawn.clear();
  for(let i=1;i<=ids.length;i++){
    const k=(r.ptr+i+ids.length)%ids.length, p=r.players.get(ids[k]);
    if(p.on && !r.drawn.has(p.id)){ r.ptr=k; r.drawer=p.id; r.drawn.add(p.id); break; }
  }
  const {cat,level}=r.settings;
  const pool=(cat==='todas'?Object.values(WORDS):[WORDS[cat]]).flatMap(c=>c[level].split(','));
  let free=pool.filter(w=>!r.used.has(w)); if(free.length<3){r.used.clear();free=pool;}
  Object.assign(r,{phase:'choosing',round:r.round+1,options:shuffle(free).slice(0,3),word:'',hits:[],ops:[],redo:[],shown:new Set(),rate:1});
  io.to(r.code).emit('ops',[]);
  sync(r);
  r.timer=setTimeout(()=>begin(r,r.options[0]),25000);
}
function begin(r,word){
  stop(r);
  r.word=word.toLowerCase(); r.used.add(r.word); r.phase='drawing';
  r.total=r.left=r.settings.time*1000||Infinity; r.last=r.start=Date.now();
  r.guessers=present(r).filter(p=>p.id!==r.drawer).length;
  sync(r);
  r.tick=setInterval(()=>tick(r),200);
}
function advance(r){ const now=Date.now(); r.left=Math.max(0,r.left-(now-r.last)*r.rate); r.last=now; }
function tick(r){
  advance(r);
  if(r.left<=0) return endTurn(r);
  if(!r.settings.hints) return;
  const idx=[...r.word].map((c,i)=>c===' '?-1:i).filter(i=>i>=0);
  const done=r.total===Infinity?(Date.now()-r.start)/100000:1-r.left/r.total; // ilimitado: pistas según el tiempo jugado
  const max=Math.floor(idx.length/2), want=Math.min(max,Math.floor(done*(max+1)));
  if(r.shown.size<want){ const hidden=idx.filter(i=>!r.shown.has(i)); r.shown.add(hidden[crypto.randomInt(hidden.length)]); sync(r); }
}
function guess(r,p){
  advance(r);
  if(r.left<=0) return endTurn(r);
  const pos=r.hits.length+1, podium=r.guessers>=4?[15,10,7]:[15,10], pts=podium[pos-1]||2;
  p.score+=pts; r.hits.push({id:p.id,name:p.name,pos,pts});
  r.stats.hits++;
  const secs=(Date.now()-r.start)/1000;
  if(!r.stats.fastest||secs<r.stats.fastest.secs) r.stats.fastest={name:p.name,secs};
  say(r,{type:'hit',name:p.name,pos,pts});
  if(pos===1){
    const ms=r.settings.fast*1000;
    if(r.left!==Infinity&&r.left>ms) r.rate=r.left/ms; // quedaba más: se acelera
    else r.left=r.total=ms; // ilimitado o quedaba menos: cuenta atrás normal
    say(r,{type:'sys',text:`⚡ ¡Primer acierto! Quedan ${r.settings.fast} segundos.`});
  }
  if(allGuessed(r)) endTurn(r); else sync(r);
}
function endTurn(r){
  if(r.phase!=='drawing') return;
  stop(r); r.phase='results';
  const d=r.players.get(r.drawer), dpts=DRAWER_PTS[Math.min(r.hits.length,4)];
  if(d) d.score+=dpts;
  const art={word:r.word,name:d?.name||'?',round:r.round,ops:r.ops};
  r.gallery.push(art); r.result={...art,hits:r.hits,dpts};
  sync(r);
  r.timer=setTimeout(()=>nextTurn(r),9000);
}
function finish(r){ stop(r); r.phase='final'; r.drawer=null; sync(r); }

function cleanOp(o){
  if(!o||!['path','line','rect','ellipse','fill','clear'].includes(o.t)) return null;
  const pts=cleanPts(o.pts);
  if(o.t!=='clear'&&pts.length<2) return null;
  return { t:o.t, c:/^#[0-9a-f]{6}$/i.test(o.c)?o.c:'#000000', w:Math.min(60,Math.max(1,+o.w||5)), tool:['brush','pencil','eraser'].includes(o.tool)?o.tool:'brush', pts };
}
const cleanPts = a => Array.isArray(a)&&a.length%2===0&&a.length<=2000&&a.every(Number.isFinite) ? a.map(Math.round) : [];

// Se aplica solo si el jugador no vuelve a tiempo, o si pulsa "Salir"
function drop(r,p){
  clearTimeout(p.grace); p.grace=null; p.on=false;
  say(r,{type:'sys',text:`${p.name} se desconectó.`});
  if(r.phase==='lobby') r.players.delete(p.id);
  const rest=online(r); if(!rest.length) return;
  if(r.host===p.id) r.host=rest[0].id;
  if(['choosing','drawing','results'].includes(r.phase)&&present(r).length<2) return finish(r);
  if(p.id===r.drawer&&r.phase==='choosing'){ r.round--; return nextTurn(r); }
  if(r.phase==='drawing'&&(p.id===r.drawer||allGuessed(r))) return endTurn(r);
  sync(r);
}

io.on('connection', s=>{
  let r, p;
  const on=(ev,fn)=>s.on(ev,(data,ack)=>{ try{ fn(data||{}, typeof ack==='function'?ack:()=>{}); }catch(e){ console.error(e); } });
  const isHost=()=>r&&p.id===r.host, isDrawer=()=>r&&r.phase==='drawing'&&p.id===r.drawer;

  function enter(data,ack,create){
    if(r) return ack({error:'Ya estás en una sala.'});
    let room=create?null:rooms.get(String(data.code).toUpperCase().trim());
    if(!create&&!room) return ack({error:'No existe una sala con ese código.'});
    let player=room&&data.token&&[...room.players.values()].find(q=>q.token===data.token);
    if(player&&data.passive&&player.on) return ack({busy:true});
    const back=!!player;
    if(!player){
      let name=String(data.name||'').replace(/\s+/g,' ').trim().slice(0,16);
      if(!name) return ack({error:'Escribe tu nombre.'});
      if(room&&online(room).length>=12) return ack({error:'La sala está llena.'});
      if(create){
        let code; do code=Array.from({length:5},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); while(rooms.has(code));
        room={code,players:new Map(),phase:'lobby',hits:[],ops:[],settings:{rounds:3,time:80,fast:15,cat:'todas',level:0,hints:true,reactions:true,custom:true}};
        rooms.set(code,room);
      }
      while([...room.players.values()].some(q=>norm(q.name)===norm(name))) name+=' 2';
      player={id:crypto.randomUUID().slice(0,8),token:crypto.randomUUID(),name,score:0};
      room.players.set(player.id,player);
    }
    const old=player.on&&io.sockets.sockets.get(player.sid);
    r=room; p=player; clearTimeout(p.grace); p.grace=null; p.sid=s.id; p.on=true; clearTimeout(r.gc);
    if(old) old.disconnect(true); // su "disconnect" ya no hace nada: el jugador tiene otro socket
    const h=r.players.get(r.host); if(!h||!(h.on||h.grace)) r.host=p.id;
    s.join(r.code); ack({code:r.code,token:p.token,name:p.name});
    s.emit('ops',r.ops); sync(r); say(r,{type:'sys',text:`${p.name} ${back?'volvió':'entró a la sala'}.`});
  }
  on('create',(d,a)=>enter(d,a,true));
  on('join',(d,a)=>enter(d,a,false));
  on('settings',d=>{ if(!isHost()||r.phase!=='lobby') return; for(const k in ALLOWED) if(ALLOWED[k].includes(d[k])) r.settings[k]=d[k]; sync(r); });
  on('start',(_,a)=>{ if(!isHost()||r.phase!=='lobby') return; if(online(r).length<2) return a({error:'Se necesitan al menos 2 jugadores.'}); startGame(r); });
  on('choose',(d,a)=>{
    if(!r||r.phase!=='choosing'||p.id!==r.drawer) return;
    const w=String(d.word||'').trim().replace(/\s+/g,' ');
    if(!r.options.includes(w)&&!(r.settings.custom&&validWord(w))) return a({error:'Usa solo letras y espacios (2 a 30).'});
    begin(r,w);
  });
  on('draw',d=>{
    if(!isDrawer()) return;
    if(d.a==='start'){ const op=cleanOp(d.op); if(!op||r.ops.length>=3000) return; r.ops.push(op); r.redo=[]; r.open=op; s.to(r.code).emit('draw',{a:'start',op}); }
    else if(d.a==='pts'&&r.open){
      const pts=cleanPts(d.pts), o=r.open; if(!pts.length||o.pts.length>20000) return;
      if(o.t==='path') o.pts.push(...pts); else o.pts=[o.pts[0],o.pts[1],...pts.slice(-2)];
      s.to(r.code).emit('draw',{a:'pts',pts});
    }
  });
  const history=(from,to)=>()=>{ if(!isDrawer()||!r[from].length) return; r[to].push(r[from].pop()); r.open=null; io.to(r.code).emit('ops',r.ops); };
  on('undo',history('ops','redo')); on('redo',history('redo','ops'));
  on('chat',d=>{
    if(!r||(r.phase==='drawing'&&p.id===r.drawer)) return;
    const text=String(d.text||'').trim().slice(0,100), now=Date.now();
    if(!text||now-(p.lastChat||0)<150) return; p.lastChat=now;
    if(r.phase!=='drawing') return say(r,{type:'chat',name:p.name,text});
    const w=compact(r.word), t=compact(text), got=r.hits.some(h=>h.id===p.id);
    if(!got&&t===w) return guess(r,p);
    const leaks = t===w || (w.length>=4&&t.includes(w)) || norm(text).split(/[^a-zñ]+/).includes(w);
    if(leaks) return s.emit('msg',{type:'sys',text:'Mensaje oculto: revelaba la palabra.'});
    // quien ya acertó solo conversa con los que saben la palabra
    if(got) online(r).filter(q=>q.id===r.drawer||r.hits.some(h=>h.id===q.id)).forEach(q=>io.to(q.sid).emit('msg',{type:'secret',name:p.name,text}));
    else say(r,{type:'chat',name:p.name,text});
  });
  on('react',d=>{
    if(!r||r.phase!=='drawing'||!r.settings.reactions||p.id===r.drawer||!EMOJIS.includes(d.emoji)||Date.now()-(p.lastReact||0)<600) return;
    p.lastReact=Date.now(); io.to(r.code).emit('react',{emoji:d.emoji,name:p.name});
  });
  on('lobby',()=>{ if(!isHost()||r.phase!=='final') return; r.phase='lobby'; r.round=0; r.hits=[]; r.ops=[]; r.players.forEach(q=>{q.score=0; if(!q.on&&!q.grace) r.players.delete(q.id);}); io.to(r.code).emit('ops',[]); sync(r); });

  on('skip',()=>{ if(r&&r.phase==='drawing'&&r.left===Infinity&&(p.id===r.drawer||p.id===r.host)) endTurn(r); });
  on('hi',(_,a)=>a());
  on('leave',(_,a)=>{ if(r){ p.sid=p.token=null; drop(r,p); gc(r); s.leave(r.code); r=p=null; } a(); });
  s.on('disconnect',()=>{
    if(!r||p.sid!==s.id) return;
    const room=r, me=p; me.on=false;
    me.grace=setTimeout(()=>drop(room,me), room.phase==='lobby'?300000:25000);
    gc(room); sync(room);
  });
});
server.listen(process.env.PORT||3000,()=>console.log('http://localhost:'+(process.env.PORT||3000)));
