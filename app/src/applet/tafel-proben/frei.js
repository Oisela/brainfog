const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let yaw=-0.9,pitch=0.5,k=1,t=0,W,H,drag=null;
function rs(){const d=devicePixelRatio||1;W=cv.clientWidth;H=cv.clientHeight;cv.width=W*d;cv.height=H*d;ctx.setTransform(d,0,0,d,0,0)}
addEventListener('resize',rs);rs();
cv.onpointerdown=e=>{drag=[e.clientX,e.clientY];cv.setPointerCapture(e.pointerId);cv.style.cursor='grabbing'};
cv.onpointerup=()=>{drag=null;cv.style.cursor='grab'};
cv.onpointermove=e=>{if(!drag)return;yaw+=(e.clientX-drag[0])*0.008;pitch=Math.max(-0.2,Math.min(1.5,pitch+(e.clientY-drag[1])*0.008));drag=[e.clientX,e.clientY]};
const ks=document.getElementById('k');
function upd(){k=+ks.value;document.getElementById('kv').textContent=k.toFixed(1);document.getElementById('lv').textContent=(2*Math.PI/k).toFixed(2)}
ks.oninput=upd;upd();
function P(x,y,z){const cy=Math.cos(yaw),sy=Math.sin(yaw);let a=x*cy-y*sy,b=x*sy+y*cy;
const cp=Math.cos(pitch),sp=Math.sin(pitch);const sc=Math.min(W,H)/8.5;
return[W/2+a*sc,H/2+(b*sp-z*cp)*sc*1.0+10,b]}
function line(a,b,col,w,dash){const p=P(...a),q=P(...b);ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.strokeStyle=col;ctx.lineWidth=w;ctx.setLineDash(dash||[]);ctx.stroke();ctx.setLineDash([])}
function txt(s,p,col,sz){const q=P(...p);ctx.fillStyle=col;ctx.font=(sz||14)+'px system-ui';ctx.fillText(s,q[0],q[1])}
function tok(cs,name,fb){const v=cs.getPropertyValue(name).trim();return v||fb}
function f(x,y){return Math.cos(k*x-2*t)}
function frame(){t+=0.016;ctx.clearRect(0,0,W,H);
const X=3.2,Y=2.2;
const cs=getComputedStyle(document.documentElement);
const cRule=tok(cs,'--rule','#cdd1d5'),cWelle=tok(cs,'--x1','#3d5a80'),cMuted=tok(cs,'--muted','#5c636e'),cDue=tok(cs,'--due','#984a25'),cOk=tok(cs,'--ok','#3b6b49');
// Boden
for(let i=-2;i<=2;i++){line([-X,i,-1.4],[X,i,-1.4],cRule,1);}
for(let i=-3;i<=3;i++){line([i,-Y,-1.4],[i,Y,-1.4],cRule,1);}
// Wellenfronten (Berge) als Ebenen
const lam=2*Math.PI/k;
for(let n=-8;n<=8;n++){const x0=(2*Math.PI*n+2*t)/k;if(x0<-X||x0>X)continue;
const c=[[x0,-Y,-1.2],[x0,Y,-1.2],[x0,Y,1.2],[x0,-Y,1.2]].map(p=>P(...p));
ctx.beginPath();ctx.moveTo(c[0][0],c[0][1]);for(let i=1;i<4;i++)ctx.lineTo(c[i][0],c[i][1]);ctx.closePath();
ctx.globalAlpha=0.14;ctx.fillStyle=cWelle;ctx.fill();ctx.globalAlpha=0.45;ctx.strokeStyle=cWelle;ctx.lineWidth=1;ctx.stroke();ctx.globalAlpha=1}
// Fläche
const N=70;
ctx.globalAlpha=0.85;ctx.strokeStyle=cWelle;ctx.lineWidth=1.8;
for(let j=-4;j<=4;j++){const y=j*Y/4;ctx.beginPath();
for(let i=0;i<=N;i++){const x=-X+2*X*i/N,p=P(x,y,f(x,y));i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1])}
ctx.stroke()}
ctx.globalAlpha=0.25;ctx.lineWidth=1;
for(let i=0;i<=12;i++){const x=-X+2*X*i/12;ctx.beginPath();
for(let j=0;j<=20;j++){const y=-Y+2*Y*j/20,p=P(x,y,f(x,y));j?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1])}
ctx.stroke()}
ctx.globalAlpha=1;
// Achsen
line([-X,0,0],[X+0.4,0,0],cMuted,1.2);
txt('x',[X+0.55,0,0],cMuted);
// k-Pfeil
const a=[-X+0.2,0,1.9],b=[-X+0.2+Math.min(2.6,k*1.1),0,1.9];
line(a,b,cDue,4);
const pb=P(...b),pa=P(...a);const ang=Math.atan2(pb[1]-pa[1],pb[0]-pa[0]);
ctx.save();ctx.translate(pb[0],pb[1]);ctx.rotate(ang);ctx.fillStyle=cDue;ctx.beginPath();ctx.moveTo(4,0);ctx.lineTo(-12,-7);ctx.lineTo(-12,7);ctx.closePath();ctx.fill();ctx.restore();
txt('k',[(a[0]+b[0])/2,0,2.3],cDue,22);
// λ-Klammer
const xl=-X+0.2,xr=xl+lam;if(xr<X){line([xl,-Y-0.3,-1.4],[xr,-Y-0.3,-1.4],cOk,3);txt('λ',[(xl+xr)/2,-Y-0.3,-1.15],cOk,18)}
requestAnimationFrame(frame)}
frame();
