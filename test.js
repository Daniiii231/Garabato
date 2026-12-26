// Prueba de integración: 5 jugadores, dibujo, puntuación, tiempo acelerado y rotación
const assert=require('assert'), {spawn}=require('child_process'), {io}=require('socket.io-client');
const srv=spawn('node',['server.js'],{cwd:__dirname,env:{...process.env,PORT:3999}});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  await wait(700);
  const P=Array.from({length:5},()=>{ const s=io('http://localhost:3999'); s.msgs=[]; s.draws=[]; s.on('state',x=>s.st=x); s.on('msg',m=>s.msgs.push(m)); s.on('draw',d=>s.draws.push(d)); s.on('ops',o=>s.ops=o); return s; });
  const {code}=await P[0].emitWithAck('create',{name:'J0'});
  for(let i=1;i<5;i++) await P[i].emitWithAck('join',{name:'J'+i,code});
  P[0].emit('start'); await wait(200);
  const d=P.find(s=>s.st.me===s.st.drawer), others=P.filter(s=>s!==d);
  assert.equal(d.st.options.length,3); assert(others.every(s=>!s.st.options));
  assert((await d.emitWithAck('choose',{word:'abc123'})).error);
  d.emit('choose',{word:'camión'}); await wait(200);
  assert(others.every(s=>!s.st.word&&s.st.mask.length===6));
  d.emit('draw',{a:'start',op:{t:'path',c:'#000000',w:5,pts:[1,1]}}); d.emit('draw',{a:'pts',pts:[9,9]}); await wait(200);
  assert(others.every(s=>s.draws.length===2));
  others[0].emit('draw',{a:'start',op:{t:'clear'}}); d.emit('undo'); await wait(200); assert.equal(others[1].ops.length,0);
  others[0].emit('chat',{text:'es un camion'}); await wait(200); assert(!others[1].msgs.some(m=>m.type==='chat'));
  others[0].emit('chat',{text:'CAMION'}); await wait(400); assert(others[1].st.rate>1);
  for(const s of others.slice(1)){ s.emit('chat',{text:'Camión'}); await wait(200); }
  assert.equal(d.st.phase,'results');
  assert.deepEqual(d.st.result.hits.map(h=>h.pts),[15,10,7,2]); assert.equal(d.st.result.dpts,12);
  const first=d.st.drawer; await wait(9200);
  assert.equal(d.st.phase,'choosing'); assert.notEqual(d.st.drawer,first);
  console.log('TODAS LAS PRUEBAS PASARON');
})().then(()=>0,e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{srv.kill();setTimeout(()=>process.exit(),100);});
