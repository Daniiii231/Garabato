// Motor de dibujo sobre un lienzo lógico de 800x600, igual en todos los clientes
function blank(g){ g.fillStyle='#ffffff'; g.fillRect(0,0,800,600); }
function paint(g,o,from=0){
  if(o.t==='clear') return blank(g);
  const [x,y]=o.pts, [a,b]=o.pts.slice(-2);
  if(o.t==='fill') return flood(g,x,y,o.c);
  g.strokeStyle=g.fillStyle=o.tool==='eraser'?'#ffffff':o.c;
  g.lineWidth=o.tool==='pencil'?Math.max(1,o.w/3):o.tool==='eraser'?o.w*2:o.w;
  g.lineCap=g.lineJoin='round'; g.beginPath();
  if(o.t==='path'){
    if(o.pts.length===2){ g.arc(x,y,g.lineWidth/2,0,7); return g.fill(); }
    g.moveTo(o.pts[from],o.pts[from+1]);
    for(let i=from+2;i<o.pts.length;i+=2) g.lineTo(o.pts[i],o.pts[i+1]);
  } else if(o.t==='line'){ g.moveTo(x,y); g.lineTo(a,b); }
  else if(o.t==='rect') g.rect(x,y,a-x,b-y);
  else g.ellipse((x+a)/2,(y+b)/2,Math.abs(a-x)/2,Math.abs(b-y)/2,0,0,7);
  g.stroke();
}
function flood(g,x,y,hex){
  if(x<0||y<0||x>=800||y>=600) return;
  const im=g.getImageData(0,0,800,600), d=new Uint32Array(im.data.buffer), t=d[y*800+x];
  const n=parseInt(hex.slice(1),16), fill=(0xff000000|((n&255)<<16)|(n&0xff00)|(n>>16))>>>0;
  const near=v=>Math.abs((v&255)-(t&255))+Math.abs((v>>8&255)-(t>>8&255))+Math.abs((v>>16&255)-(t>>16&255))<=120;
  const seen=new Uint8Array(480000), st=[y*800+x];
  while(st.length){
    const i=st.pop(); if(seen[i]) continue; seen[i]=1;
    const match=near(d[i]); d[i]=fill; if(!match) continue; // cubre también el borde suavizado
    if(i%800>0) st.push(i-1); if(i%800<799) st.push(i+1); if(i>=800) st.push(i-800); if(i<479200) st.push(i+800);
  }
  g.putImageData(im,0,0);
}
function picture(ops){ const c=document.createElement('canvas'); c.width=800; c.height=600; const g=c.getContext('2d',{willReadFrequently:true}); blank(g); ops.forEach(o=>paint(g,o)); return c; }
