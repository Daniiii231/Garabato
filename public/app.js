const $=id=>document.getElementById(id), socket=io({reconnectionDelay:300,reconnectionDelayMax:1500});
const esc=s=>String(s).replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
const canvas=$('board'), g=canvas.getContext('2d',{willReadFrequently:true});
let S=null, got=0, lastKey='', tool='brush', color='#000000', cur=null, snap, drawing=false, buffer=[];
blank(g);

// --- entrada, nombre guardado y reconexión ---
const load=store=>{ try{ return JSON.parse(store.getItem('garabato')); }catch{ return null; } };
const forget=()=>[sessionStorage,localStorage].forEach(x=>x.removeItem('garabato'));
let invite=new URLSearchParams(location.search).get('sala')?.toUpperCase(), kicked=false;
$('name').value=localStorage.getItem('garabato_nombre')||'';
$('name').oninput=()=>localStorage.setItem('garabato_nombre',$('name').value);
$('code').value=invite||'';
function goHome(){ S=null; lastKey=''; ['lobby','game','final','overlay','exit'].forEach(i=>$(i).hidden=true); $('home').hidden=false; $('info').textContent=''; }
function enter(ev,data){ socket.emit(ev,data,res=>{
  if(res.busy) return; // la partida sigue abierta en otra pestaña
  if(res.error){ if(data.token){ forget(); goHome(); } return toast(res.error); }
  const v=JSON.stringify(res); sessionStorage.setItem('garabato',v); localStorage.setItem('garabato',v);
  invite=null; history.replaceState(null,'','/');
}); }
$('create').onclick=()=>enter('create',{name:$('name').value});
$('join').onclick=()=>{ const name=$('name').value.trim(), code=$('code').value.trim().toUpperCase(), s=load(localStorage);
  enter('join',{name,code,token:s?.code===code&&s.name===name?s.token:undefined}); };
$('exit').onclick=()=>{ if(confirm('¿Salir de la sala?')) socket.emit('leave',{},()=>{ forget(); location.href='/'; }); };
$('skip').onclick=()=>{ socket.emit('skip'); };
socket.on('connect',()=>{ const own=load(sessionStorage), s=own||load(localStorage); if(s&&(!invite||invite===s.code)) enter('join',{...s,passive:!own}); });
socket.on('disconnect',why=>{ kicked=why==='io server disconnect'; toast(kicked?'Abriste la partida en otra pestaña.':'Conexión perdida. Reconectando…'); });
function wake(){
  if(document.hidden||kicked) return;
  if(!socket.connected) return socket.connect();
  socket.timeout(3000).emit('hi',{},err=>err&&socket.io.engine.close()); // conexión zombi: forzar otra
}
document.addEventListener('visibilitychange',wake); addEventListener('online',wake);
$('share').onclick=()=>{ const url=`${location.origin}/?sala=${S.code}`; navigator.clipboard?.writeText(url).then(()=>toast('Enlace copiado'),()=>prompt('Copia el enlace',url)) ?? prompt('Copia el enlace',url); };
function toast(t){ $('toast').textContent=t; clearTimeout(toast.t); toast.t=setTimeout(()=>$('toast').textContent='',3000); }
const fail=r=>r?.error&&toast(r.error);
$('start').onclick=()=>socket.emit('start',{},fail);

// --- ajustes ---
const onoff=[[true,'Sí'],[false,'No']];
const FIELDS=[['rounds','Rondas',[3,5,8,10]],['time','Segundos para dibujar',[60,80,100,120,[0,'ilimitado']]],['fast','Tiempo tras el primer acierto',[[10,'10 s'],[15,'15 s'],[20,'20 s'],[30,'30 s'],[50,'50 s'],[60,'1 min'],[90,'1.5 min'],[120,'2 min']]],
 ['cat','Categoría',['todas','animales','comida','objetos','lugares','profesiones','películas']],['level','Dificultad',[[0,'fácil'],[1,'intermedia'],[2,'difícil']]],
 ['hints','Pistas de letras',onoff],['reactions','Reacciones',onoff],['custom','Palabras personalizadas',onoff]];
const val=o=>Array.isArray(o)?o[0]:o;
FIELDS.forEach(([k,label,opts])=>{
  $('settings').insertAdjacentHTML('beforeend',`<label>${label}<select id="set_${k}">${opts.map((o,i)=>`<option value="${i}">${Array.isArray(o)?o[1]:o}</option>`).join('')}</select></label>`);
  $('set_'+k).onchange=e=>socket.emit('settings',{[k]:val(opts[e.target.value])});
});

// --- estado ---
socket.on('state',s=>{
  const before=S; S=s; got=performance.now();
  $('home').hidden=true; $('exit').hidden=false; $('lobby').hidden=s.phase!=='lobby'; $('final').hidden=s.phase!=='final';
  $('game').hidden=!['choosing','drawing','results'].includes(s.phase);
  const host=s.me===s.host, mine=s.me===s.drawer, drawer=s.players.find(p=>p.id===s.drawer)?.name||'';
  $('info').textContent=s.phase==='lobby'?'':`Sala ${s.code}, ronda ${s.round} de ${s.settings.rounds}`;
  $('roomCode').textContent=s.code;
  const item=p=>`<li class="${p.on?'':'off'} ${p.got?'got':''}"><span>${p.id===s.drawer?'🖌️ ':''}${p.id===s.host?'👑 ':''}${esc(p.name)}${p.id===s.me?' (tú)':''}</span><b>${p.score}</b></li>`;
  $('lobbyPlayers').innerHTML=$('players').innerHTML=s.players.map(item).join('');
  FIELDS.forEach(([k,,opts])=>{ const e=$('set_'+k); e.value=opts.findIndex(o=>val(o)===s.settings[k]); e.disabled=!host; });
  $('start').hidden=!host; $('wait').hidden=host;
  const me=s.players.find(p=>p.id===s.me);
  $('word').textContent=s.phase!=='drawing'?'':s.word?s.word.toUpperCase():s.settings.hints?s.mask.join(' ').toUpperCase():s.mask.map(c=>c===' '?' ':'_').join(' ');
  $('skip').hidden=!(s.phase==='drawing'&&s.left===null&&(mine||host));
  $('tools').hidden=!(mine&&s.phase==='drawing');
  canvas.classList.toggle('draw',mine&&s.phase==='drawing');
  $('reactions').hidden=mine||s.phase!=='drawing'||!s.settings.reactions;
  $('msg').disabled=$('send').disabled=mine&&s.phase==='drawing';
  $('msg').placeholder=mine&&s.phase==='drawing'?'Te toca dibujar':me.got?'¡Acertaste! Chatea con quienes ya saben':'Escribe tu respuesta';
  if(!(mine&&s.phase==='drawing')) drawing=false;
  // las pantallas emergentes solo se reconstruyen al cambiar de fase
  const key=s.phase+s.round;
  if(key!==lastKey){ lastKey=key; screen(s,mine,drawer); }
  else if(s.phase==='final') $('again')&&($('again').hidden=!host);
});
function screen(s,mine,drawer){
  const o=$('overlay'); o.hidden=!['choosing','results'].includes(s.phase);
  if(s.phase==='choosing'){
    o.innerHTML=`<div class="paper"><h2>Le toca dibujar a</h2><div class="reveal" id="who"></div><div id="pick" hidden></div></div>`;
    let n=0; const spin=setInterval(()=>{
      const who=$('who'); if(!who) return clearInterval(spin);
      if(n<14){ who.textContent=s.players[n++%s.players.length].name; return; }
      clearInterval(spin); who.textContent=drawer;
      const pick=$('pick'); pick.hidden=false;
      if(!mine){ pick.textContent='Está eligiendo una palabra…'; return; }
      pick.innerHTML=`<p>Elige una palabra (25 s)</p>${s.options.map(w=>`<button data-w="${esc(w)}">${esc(w)}</button> `).join('')}
        ${s.settings.custom?'<div class="row" style="margin-top:12px"><input id="own" maxlength="30" placeholder="O escribe la tuya"><button id="ownBtn">Usar</button></div>':''}`;
      pick.querySelectorAll('[data-w]').forEach(b=>b.onclick=()=>socket.emit('choose',{word:b.dataset.w},fail));
      if($('ownBtn')) $('ownBtn').onclick=()=>socket.emit('choose',{word:$('own').value},fail);
    },120);
  }
  if(s.phase==='results'){
    const r=s.result, medal=['🥇','🥈','🥉'];
    o.innerHTML=`<div class="paper"><p>La palabra era</p><div class="reveal">${esc(r.word.toUpperCase())}</div><div id="art"></div>
     <p>🖌️ ${esc(r.name)}: +${r.dpts} puntos</p><ul>${r.hits.map(h=>`<li><span>${medal[h.pos-1]||h.pos+'.º'} ${esc(h.name)}</span><b>+${h.pts}</b></li>`).join('')||'<li>Nadie adivinó esta vez</li>'}</ul></div>`;
    $('art').append(picture(r.ops)); confetti(30);
  }
  if(s.phase==='final'){
    const rank=[...s.players].sort((a,b)=>b.score-a.score);
    const place=p=>rank.findIndex(q=>q.score===p.score)+1; // empates comparten puesto
    const f=$('final'), st=s.stats;
    f.innerHTML=`<h1>🏆 ${esc(rank.filter(p=>p.score===rank[0].score).map(p=>p.name).join(' y '))} gana</h1>
     <ul class="podium">${rank.map(p=>`<li><span>${['🥇','🥈','🥉'][place(p)-1]||place(p)+'.º'} ${esc(p.name)}</span><b>${p.score} pts</b></li>`).join('')}</ul>
     <p>Dibujos: ${s.gallery.length}. Aciertos: ${st.hits}.${st.fastest?` Acierto más rápido: ${esc(st.fastest.name)} (${st.fastest.secs.toFixed(1)} s).`:''}</p>
     <h2>Galería</h2><div id="gallery"></div><button id="again" class="yellow">Volver al lobby</button>`;
    s.gallery.forEach(a=>{ const fig=document.createElement('figure'); fig.innerHTML=`<figcaption><b>${esc(a.word)}</b><br>Ronda ${a.round}, por ${esc(a.name)}</figcaption>`; fig.prepend(picture(a.ops)); $('gallery').append(fig); });
    $('again').hidden=s.me!==s.host; $('again').onclick=()=>socket.emit('lobby'); confetti(150);
  }
}
function confetti(n){ for(let i=0;i<n;i++){ const c=document.createElement('i'); c.className='confetti'; c.style.cssText=`left:${Math.random()*100}vw;background:hsl(${Math.random()*360} 85% 60%);animation-delay:${Math.random()*1.5}s`; document.body.append(c); setTimeout(()=>c.remove(),5200); } }
setInterval(()=>{
  if(S?.phase!=='drawing'){ $('timer').textContent='–'; $('timer').className=''; return; }
  $('timer').textContent=S.left===null?'∞':Math.ceil(Math.max(0,S.left-(performance.now()-got)*S.rate)/1000);
  $('timer').className=S.rate>1?'fast':'';
},100);

// --- chat y reacciones ---
function send(){ const text=$('msg').value.trim(); if(text) socket.emit('chat',{text}); $('msg').value=''; }
$('send').onclick=send; $('msg').onkeydown=e=>{ if(e.key==='Enter') send(); };
socket.on('msg',m=>{
  const d=document.createElement('div'); d.className=m.type;
  if(m.type==='hit') d.innerHTML=`🏆 <b>¡${esc(m.name)} adivinó la palabra!</b><br>${['🥇 Primer lugar','🥈 Segundo lugar','🥉 Tercer lugar'][m.pts>2?m.pos-1:3]||'✅ Acierto n.º '+m.pos}: +${m.pts} puntos`;
  else d.innerHTML=m.name?`<b>${esc(m.name)}:</b> ${esc(m.text)}`:esc(m.text);
  $('chat').append(d); while($('chat').children.length>100) $('chat').firstChild.remove();
  $('chat').scrollTop=1e9;
});
['😂','🤣','😭','❤️','🔥','👏','🤔','💀'].forEach(e=>{ const b=document.createElement('button'); b.textContent=e; b.onclick=()=>socket.emit('react',{emoji:e}); $('reactions').append(b); });
socket.on('react',({emoji,name})=>{ const e=document.createElement('span'); e.innerHTML=`${emoji}<small>${esc(name)}</small>`; e.style.left=5+Math.random()*80+'%'; $('floats').append(e); setTimeout(()=>e.remove(),3000); });

// --- herramientas y sincronización del dibujo ---
function start(op){ cur=op; snap=g.getImageData(0,0,800,600); paint(g,op); }
function extend(pts){
  if(!cur) return;
  if(cur.t==='path'){ const from=cur.pts.length-2; cur.pts.push(...pts); paint(g,cur,from); }
  else if(cur.t!=='fill'){ cur.pts=[cur.pts[0],cur.pts[1],...pts.slice(-2)]; g.putImageData(snap,0,0); paint(g,cur); }
}
socket.on('draw',d=>d.a==='start'?start(d.op):extend(d.pts));
socket.on('ops',ops=>{ cur=null; drawing=false; blank(g); ops.forEach(o=>paint(g,o)); });
const point=e=>{ const r=canvas.getBoundingClientRect(); return [Math.round((e.clientX-r.left)*800/r.width),Math.round((e.clientY-r.top)*600/r.height)]; };
function flush(){ if(buffer.length){ socket.emit('draw',{a:'pts',pts:buffer.splice(0,1000)}); } }
function emitOp(t,pts){ const op={t,c:color,w:+$('size').value,tool,pts}; socket.emit('draw',{a:'start',op}); start(structuredClone(op)); }
canvas.onpointerdown=e=>{
  if(S?.phase!=='drawing'||S.me!==S.drawer||!e.isPrimary||e.button) return;
  canvas.setPointerCapture(e.pointerId);
  const shape=['line','rect','ellipse','fill'].includes(tool)?tool:'path';
  emitOp(shape,point(e)); drawing=shape!=='fill';
};
canvas.onpointermove=e=>{ if(!drawing||!e.isPrimary) return; const p=point(e); extend(p); if(!buffer.length) requestAnimationFrame(flush); buffer.push(...p); };
canvas.onpointerup=canvas.onpointercancel=()=>{ flush(); drawing=false; };
const TOOLS=[['brush','🖌️ Pincel'],['pencil','✏️ Lápiz'],['eraser','🧽 Borrador'],['fill','🪣 Cubeta'],['line','📏 Línea'],['rect','▭ Rectángulo'],['ellipse','◯ Círculo'],['undo','↶ Deshacer'],['redo','↷ Rehacer'],['clear','🗑️ Limpiar']];
TOOLS.forEach(([id,label])=>{
  const b=document.createElement('button'); b.textContent=label; if(id===tool) b.className='sel';
  b.onclick=()=>{
    flush(); drawing=false;
    if(id==='undo'||id==='redo') return socket.emit(id);
    if(id==='clear') return emitOp('clear',[]);
    tool=id; [...$('toolBtns').children].forEach(x=>x.className=x===b?'sel':'');
  };
  $('toolBtns').append(b);
});
const picker=document.createElement('input'); picker.type='color'; picker.title='Color personalizado';
['#000000','#ffffff','#808080','#e53935','#fb8c00','#fdd835','#43a047','#00acc1','#1e88e5','#8e24aa','#ec407a','#795548'].forEach(c=>{
  const b=document.createElement('button'); b.style.background=c; b.title=c; b.onclick=()=>{ color=picker.value=c; preview(); }; $('colors').append(b);
});
$('colors').append(picker); picker.oninput=()=>{ color=picker.value; preview(); };
function preview(){ const w=$('size').value+'px'; Object.assign($('dot').style,{width:w,height:w,background:color}); }
$('size').oninput=preview; preview();
