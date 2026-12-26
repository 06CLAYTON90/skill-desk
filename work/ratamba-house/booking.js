// Pure date and price logic first, so it can be tested in Node.
const DAY=864e5,utc=(y,m,d)=>Date.UTC(y,m,d),
taken=t=>{const n=Math.floor(t/DAY)%23;return n>=9&&n<=12||n===18||n===19},
yearEnd=t=>{const d=new Date(t);return d.getUTCMonth()===11&&d.getUTCDate()>=24},
nights=(a,b)=>Math.round((b-a)/DAY),
problem=(a,b)=>{const n=nights(a,b);if(n<1)return'Choose a leaving date after the arrival date.';let min=2;for(let t=a;t<b;t+=DAY){if(taken(t))return'Those dates include a night that is already booked. Choose a shorter stay or another week.';if(yearEnd(t))min=3}return n<min?`The shortest stay for these dates is ${min} nights.`:''},
quote=(a,b,months)=>{const by=new Map();for(let t=a;t<b;t+=DAY){const m=new Date(t).getUTCMonth();by.set(m,(by.get(m)||0)+1)}const lines=[...by].map(([m,n])=>({text:`${n} ${n===1?'night':'nights'} in ${months[m].name}`,amount:n*months[m].rate}));lines.push({text:'Cleaning',amount:2500});return{lines,total:lines.reduce((s,l)=>s+l.amount,0)}};
if(typeof module!=='undefined')module.exports={problem,quote,taken,nights,utc,DAY};
if(typeof document!=='undefined')(()=>{const $=s=>document.querySelector(s),d0=new Date(),today=utc(d0.getFullYear(),d0.getMonth(),d0.getDate());let from=null,to=null,off=0;
const inr=n=>'₹'+n.toLocaleString('en-IN'),say=t=>new Date(t).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
const cal=k=>{const y=d0.getFullYear(),m=d0.getMonth()+k,first=new Date(utc(y,m,1)),len=new Date(utc(y,m+1,0)).getUTCDate(),lead=(first.getUTCDay()+6)%7;let c=Array(lead).fill('<td></td>');
for(let d=1;d<=len;d++){const t=utc(y,m,d),past=t<today,free=!taken(t),checkout=from!==null&&to===null&&t>from&&taken(t)&&!problem(from,t),on=t===from||t===to;c.push(`<td><button type="button" data-t="${t}" aria-pressed="${on}" class="${from!==null&&to!==null&&t>from&&t<to?'in':''}" ${past||(!free&&!checkout&&!on)?'disabled':''} aria-label="${say(t)}${past?'':free?'':checkout?', leaving only':', booked'}">${d}</button></td>`)}
while(c.length%7)c.push('<td></td>');let rows='';for(let i=0;i<c.length;i+=7)rows+='<tr>'+c.slice(i,i+7).join('')+'</tr>';
return`<table><caption>${first.toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'})}</caption><thead><tr>${['Mo','Tu','We','Th','Fr','Sa','Su'].map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`};
const draw=focus=>{$('.cals').innerHTML=cal(off)+cal(off+1);$('#prev').disabled=off===0;$('#next').disabled=off>=10;
const p=from!==null&&to!==null?problem(from,to):'';$('#dates').textContent=from===null?'Choose the day you arrive.':to===null?`Arriving ${say(from)}. Now choose the day you leave.`:`${say(from)} to ${say(to)}`;
$('#dateErr').textContent=p;const ok=from!==null&&to!==null&&!p;$('#ask').disabled=!ok;
if(ok){const q=quote(from,to,MONTHS);$('#lines').innerHTML=q.lines.map(l=>`<div class="line"><span>${l.text}</span><span>${inr(l.amount)}</span></div>`).join('')+`<div class="line total"><span>Total</span><span>${inr(q.total)}</span></div>`}else $('#lines').innerHTML='';
if(focus){const b=$(`[data-t="${focus}"]`);b&&b.focus()}};
$('.cals').onclick=e=>{const b=e.target.closest('button');if(!b)return;const t=+b.dataset.t;if(from===null||to!==null||t<=from){from=t;to=null}else to=t;$('#sent').textContent='';draw(t)};
$('#prev').onclick=()=>{off--;draw()};$('#next').onclick=()=>{off++;draw()};
const rules={name:v=>v.trim()?'':'Enter your name.',email:v=>/^\S+@\S+\.\S+$/.test(v.trim())?'':'Enter an email address like name@example.com.'};
const test=k=>{const i=$('#'+k),m=rules[k](i.value);$('#'+k+'Err').textContent=m;i.setAttribute('aria-invalid',!!m);return!m};
for(const k in rules)$('#'+k).onblur=()=>$('#'+k).value&&test(k);
$('#form').onsubmit=e=>{e.preventDefault();const bad=Object.keys(rules).filter(k=>!test(k));if(bad.length){$('#'+bad[0]).focus();return}$('#sent').textContent=`This is a demonstration, so nothing was sent and nothing is booked. On a real site, your request for ${nights(from,to)} nights from ${say(from)} would now be with the owner.`};
draw()})();
