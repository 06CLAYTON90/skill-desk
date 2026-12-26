(()=>{const $=s=>document.querySelector(s),r=document.documentElement.style,rail=$('.rail');
const show=i=>{const m=MONTHS[i];r.setProperty('--sky',m.sky);
for(const[k,id]of[['sea','#sea'],['far','#far'],['field','#field'],['fieldB','#fieldB']])$(id).style.fill=m[k];
$('#clouds').style.opacity=m.cloud;$('#clouds').style.fill=m.rain?'#7f979b':'#fff';$('#rain').style.opacity=m.rain;$('#sun').style.opacity=m.sun;$('#fruit').style.opacity=m.fruit;
$('#note').textContent=m.note;$('#rate').textContent=`₹${m.rate.toLocaleString('en-IN')} a night in ${m.name}, for the whole house`;};
const now=new Date().getMonth();
rail.innerHTML=MONTHS.map((m,i)=>`<label style="--c:${m.field}"><input type="radio" name="m" value="${i}" ${i===now?'checked':''} aria-label="${m.name}"><span>${m.short}</span></label>`).join('');
rail.addEventListener('change',e=>show(+e.target.value));show(now);})();
