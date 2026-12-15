(() => {
  const KEY='beekids-team-review-v1';
  const CSV_URL='https://docs.google.com/spreadsheets/d/e/2PACX-1vR3P6p5UnGEkOSwMfRDNtmxhiTmpQigTBUe-CEWVKWLJNXDntJLeEE2XA3xpdi-iX_tMZsrdCT0RtAM/pub?gid=499184396&single=true&output=csv';
  const $=id=>document.getElementById(id), page=document.body.dataset.page;
  const now=new Date();
  const dateISO=d=>{const x=new Date(d);return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;};
  const pretty=d=>new Intl.DateTimeFormat('zh-TW',{year:'numeric',month:'long',day:'numeric'}).format(new Date(`${d}T00:00:00`));
  let db=load(), currentId=db.currentWeekId;
  function load(){try{const x=JSON.parse(localStorage.getItem(KEY));if(x&&Array.isArray(x.members)&&Array.isArray(x.weeks))return x;}catch(e){}return {members:[],weeks:[],currentWeekId:null};}
  function save(){localStorage.setItem(KEY,JSON.stringify(db));}
  function uid(){return crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random().toString(16).slice(2)}`;}
  function current(){return db.weeks.find(w=>w.id===currentId)||null;}
  function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function toast(msg){const t=$('toast');if(!t)return;t.textContent=msg;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2400);}
  function participants(w){if(!w)return [];const ids=Array.isArray(w.participantIds)?w.participantIds:null;return db.members.filter(m=>m.active&&(ids?ids.includes(m.id):true));}
  function isVisible(w){return !!w&&(w.visibility==='visible'||w.phase==='discussion'||w.phase==='published');}
  function nextSunday(){const d=new Date(now.getFullYear(),now.getMonth(),now.getDate());d.setDate(d.getDate()+((7-d.getDay())%7));return dateISO(d);}
  function sundayName(date){const d=new Date(`${date}T00:00:00`);return `${d.getFullYear()} 年 ${d.getMonth()+1} 月 ${d.getDate()} 日｜本週檢討`;}
  function addWeek(name,date,type='extra'){
    const w={id:uid(),name,date,type,visibility:'hidden',participantIds:db.members.filter(m=>m.active).map(m=>m.id),createdAt:new Date().toISOString(),feedbacks:[]};
    db.weeks.unshift(w);db.currentWeekId=w.id;currentId=w.id;save();render();
  }
  function parseCSV(text){
    const rows=[];let row=[],cell='',quoted=false;
    for(let i=0;i<text.length;i++){
      const c=text[i];
      if(quoted){if(c==='"'&&text[i+1]==='"'){cell+='"';i++;}else if(c==='"'){quoted=false;}else cell+=c;}
      else if(c==='"')quoted=true;
      else if(c===','){row.push(cell);cell='';}
      else if(c==='\n'){row.push(cell.replace(/\r$/,''));rows.push(row);row=[];cell='';}
      else cell+=c;
    }
    if(cell.length||row.length){row.push(cell.replace(/\r$/,''));rows.push(row);}
    return rows.filter(r=>r.some(v=>String(v).trim()!==''));
  }
  function norm(s){return String(s||'').replace(/[\s　]/g,'').toLowerCase();}
  function importRoster(csv){
    const rows=parseCSV(csv);if(rows.length<2)throw new Error('CSV 沒有可讀取的名單資料。');
    const headers=rows[0].map(x=>String(x).trim());
    const nameIdx=headers.findIndex(h=>/(姓名|名字|人員|成員|同工|服事者)/.test(h));
    const statusIdx=headers.findIndex(h=>/(服事狀態|服事情況|狀態|服事情形)/.test(h));
    if(nameIdx<0||statusIdx<0)throw new Error(`找不到姓名或服事狀態欄位。讀取到的欄位：${headers.join('、')}`);
    const roster=[];
    rows.slice(1).forEach(r=>{
      const name=String(r[nameIdx]||'').replace(/[\s　]+$/g,'').replace(/^[\s　]+/g,'').trim();
      const status=String(r[statusIdx]||'').trim();
      if(name&&status&&!/休息/.test(status))roster.push(name);
    });
    if(!roster.length)throw new Error('目前沒有符合「服事狀態非休息」的成員，或欄位資料格式不符。');
    const unique=[...new Set(roster)];
    const oldByName=new Map(db.members.map(m=>[norm(m.name),m]));
    const next=unique.map(name=>{const old=oldByName.get(norm(name));return old?{...old,name,active:true}:{id:uid(),name,active:true};});
    const nextIds=new Set(next.map(m=>m.id));
    db.members.forEach(m=>{if(!nextIds.has(m.id))m.active=false;});
    db.members=[...next,...db.members.filter(m=>!nextIds.has(m.id))];
    // Newly imported people are included in the current week's roster by default.
    const w=current();if(w){const selected=new Set(w.participantIds||[]);next.forEach(m=>selected.add(m.id));w.participantIds=[...selected];}
    save();return unique.length;
  }
  async function syncRoster(){
    const status=$('rosterSyncStatus');if(status)status.textContent='正在同步服事名單…';
    try{
      const response=await fetch(CSV_URL,{cache:'no-store'});if(!response.ok)throw new Error(`Google 試算表回應 ${response.status}`);
      const csv=await response.text();const count=importRoster(csv);
      if(status)status.textContent=`已同步 ${count} 位服事人員（已排除休息中的成員）`;
      render();
    }catch(err){
      if(status)status.textContent=`名單同步失敗：${err.message}。請確認網站以 HTTPS 網址開啟，且 Google 試算表已發布為 CSV。`;
      console.error('Bee Kids roster sync failed:',err);
    }
  }
  function render(){renderWeeks();if(page==='host'){renderParticipants();renderRoster();renderHostResponses();renderHistory();}else{renderMemberForm();renderMemberResponses();}}
  function renderWeeks(){
    const s=$('weekSelect'),w=current();
    if(s){s.innerHTML=db.weeks.map(x=>`<option value="${x.id}" ${x.id===currentId?'selected':''}>${esc(x.name)}</option>`).join('')||'<option value="">尚未建立週次</option>';}
    if($('weekTitle'))$('weekTitle').textContent=w?w.name:'尚未建立週次';
    if($('weekDate'))$('weekDate').textContent=w?pretty(w.date):'請等待主持人建立週次';
    const visible=isVisible(w);
    if($('phaseBadge')){$('phaseBadge').textContent=visible?'顯示':'隱藏';$('phaseBadge').classList.toggle('public',visible);}
    if(page==='host'&&w){
      const ps=participants(w),done=new Set((w.feedbacks||[]).map(f=>f.authorId||f.author)),n=ps.filter(m=>done.has(m.id)||done.has(m.name)).length;
      if($('progressText'))$('progressText').textContent=`${n} / ${ps.length} 人已填寫`;
      if($('progressBar'))$('progressBar').style.width=ps.length?`${n/ps.length*100}%`:'0%';
      if($('visibilitySelect'))$('visibilitySelect').value=visible?'visible':'hidden';
      if($('visibilitySelect'))$('visibilitySelect').disabled=false;
      if($('visibilityHelp'))$('visibilityHelp').textContent=visible?'目前團員可以在團員觀看頁查看所有回饋。':'目前團員只能填寫回饋，無法查看任何人的回饋內容。';
    }else if(page==='host'){
      if($('progressText'))$('progressText').textContent='尚未建立檢討';
      if($('progressBar'))$('progressBar').style.width='0%';
      if($('visibilitySelect'))$('visibilitySelect').disabled=true;
    }else if($('phaseHelp'))$('phaseHelp').textContent=visible?'主持人已公開本週回饋，所有團員都可以查看。':'回饋內容尚未公開；你仍然可以留下本週回饋。';
  }
  function renderParticipants(){
    const w=current();const selected=new Set(w?.participantIds||db.members.filter(m=>m.active).map(m=>m.id));
    const active=db.members.filter(m=>m.active);
    $('participantList').innerHTML=active.length?`<div class="participant-title">本週參與名單（來源：服事名單）</div>`+active.map(m=>`<label class="participant-item"><input type="checkbox" data-participant="${m.id}" ${selected.has(m.id)?'checked':''}><span>${esc(m.name)}</span></label>`).join(''):'<p class="muted small">尚未同步到服事名單。</p>';
  }
  function renderRoster(){const w=current(),ps=participants(w),done=new Set((w?.feedbacks||[]).map(f=>f.authorId||f.author));$('rosterList').innerHTML=ps.length?ps.map(m=>{const yes=done.has(m.id)||done.has(m.name);return `<div class="roster-item"><i class="roster-dot ${yes?'done':''}"></i><span class="roster-name">${esc(m.name)}</span><span class="roster-status ${yes?'done':''}">${yes?'已填寫':'尚未填寫'}</span></div>`;}).join(''):'<p class="muted small">本週尚未設定參與人員。</p>';}
  function responseCards(w){return (w?.feedbacks||[]).slice().sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt)).map(f=>`<article class="response-card"><div class="response-top"><span class="response-author">${esc(f.author)}</span><span class="kind-tag ${f.kind==='檢討'?'review':''}">${esc(f.kind)}</span><time class="response-time">${new Intl.DateTimeFormat('zh-TW',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(f.createdAt))}</time></div><div class="response-body">${esc(f.content)}</div></article>`).join('');}
  function renderHostResponses(){const w=current(),items=w?.feedbacks||[];$('responseCount').textContent=`${items.length} 則`;$('responseList').innerHTML=responseCards(w);$('responsesNotice').hidden=items.length>0;if(!items.length)$('responsesNotice').innerHTML='<span>☘</span><b>目前尚無回饋</b><p>團員送出回饋後，內容會顯示在這裡。</p>';}
  function renderMemberForm(){const w=current(),sel=$('authorSelect'),ps=participants(w);if(sel)sel.innerHTML='<option value="">請選擇姓名</option>'+ps.map(m=>`<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');const locked=!w||!ps.length;$('feedbackForm').querySelectorAll('input,select,textarea,button').forEach(el=>el.disabled=locked);$('submitBtn').textContent=locked?'目前沒有可填寫的週次':'送出回饋';}
  function renderMemberResponses(){const w=current(),visible=isVisible(w),items=w?.feedbacks||[];$('responseCount').textContent=visible?`${items.length} 則`:'隱藏中';$('responseList').innerHTML=visible?responseCards(w):'';$('responsesNotice').hidden=visible&&items.length>0;if(!visible)$('responsesNotice').innerHTML='<span>☘</span><b>回饋內容目前隱藏</b><p>主持人公開後，所有團員即可在這裡查看本週回饋。</p>';else if(!items.length){$('responsesNotice').hidden=false;$('responsesNotice').innerHTML='<span>✿</span><b>目前還沒有回饋</b><p>團員提交後，回應會依照實際填寫時間由舊到新排列。</p>';}}
  function csvBlobFor(w){const rows=[['週次','日期','填寫者','類型','內容','填寫時間'],...(w.feedbacks||[]).slice().sort((a,b)=>new Date(a.createdAt)-new Date(b.createdAt)).map(f=>[w.name,w.date,f.author,f.kind,f.content,f.createdAt])];const csv='\ufeff'+rows.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');return new Blob([csv],{type:'text/csv;charset=utf-8;'});}
  function exportWeek(w){if(!w)return;const url=URL.createObjectURL(csvBlobFor(w)),a=document.createElement('a');a.href=url;a.download=`BeeKids_團隊回饋_${w.date}_${w.name.replace(/[\\/:*?"<>|]/g,'_')}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(`已匯出「${w.name}」`);}
  function renderHistory(){const el=$('historyList');el.innerHTML=db.weeks.length?db.weeks.map(w=>`<div class="history-row ${w.id===currentId?'current':''}"><span class="history-name">${esc(w.name)}</span><span class="history-meta">${pretty(w.date)} · ${(w.feedbacks||[]).length} 則回饋 · ${isVisible(w)?'已顯示':'隱藏中'}</span><button class="button button-light" data-open-week="${w.id}">${w.id===currentId?'目前週次':'查看'}</button><button class="button button-outline" data-export-week="${w.id}">下載內容</button></div>`).join(''):'<p class="muted small">尚無歷史週次。</p>';}
  if($('weekSelect'))$('weekSelect').addEventListener('change',e=>{currentId=e.target.value;db.currentWeekId=currentId;save();render();});
  if($('newWeeklyBtn'))$('newWeeklyBtn').addEventListener('click',()=>{const d=nextSunday(),existing=db.weeks.find(w=>w.date===d&&w.type!=='extra');if(existing){currentId=existing.id;db.currentWeekId=currentId;save();render();toast('本週檢討已存在，已切換至該週');return;}addWeek(sundayName(d),d,'weekly');toast('已新增本週檢討');});
  if($('newExtraBtn'))$('newExtraBtn').addEventListener('click',()=>{$('weekName').value='';$('weekDay').value=dateISO(now);$('weekDialog').showModal();});
  if($('weekForm'))$('weekForm').addEventListener('submit',e=>{if(e.submitter?.value==='cancel')return;e.preventDefault();const name=$('weekName').value.trim(),date=$('weekDay').value;if(name&&date){addWeek(name,date,'extra');$('weekDialog').close();toast('已新增額外檢討');}});
  if($('visibilitySelect'))$('visibilitySelect').addEventListener('change',e=>{const w=current();if(!w)return;w.visibility=e.target.value;delete w.phase;save();render();toast(e.target.value==='visible'?'已公開本週回饋':'已隱藏本週回饋');});
  if($('exportBtn'))$('exportBtn').addEventListener('click',()=>exportWeek(current()));
  if($('participantList'))$('participantList').addEventListener('change',e=>{const id=e.target.dataset.participant;if(!id)return;const w=current();if(!w)return;if(!Array.isArray(w.participantIds))w.participantIds=db.members.filter(m=>m.active).map(m=>m.id);w.participantIds=e.target.checked?[...new Set([...w.participantIds,id])]:w.participantIds.filter(x=>x!==id);save();render();});
  if($('historyList'))$('historyList').addEventListener('click',e=>{const download=e.target.closest('[data-export-week]');if(download){const w=db.weeks.find(x=>x.id===download.dataset.exportWeek);exportWeek(w);return;}const b=e.target.closest('[data-open-week]');if(!b)return;currentId=b.dataset.openWeek;db.currentWeekId=currentId;save();render();window.scrollTo({top:0,behavior:'smooth'});});
  if($('feedbackText'))$('feedbackText').addEventListener('input',e=>$('charCount').textContent=`${e.target.value.length} / 2000`);
  if($('feedbackForm'))$('feedbackForm').addEventListener('submit',e=>{e.preventDefault();const w=current(),member=db.members.find(m=>m.id===$('authorSelect').value),content=$('feedbackText').value.trim(),kind=document.querySelector('input[name="kind"]:checked')?.value;if(!w||!member||!content||!participants(w).some(m=>m.id===member.id))return;w.feedbacks.push({id:uid(),authorId:member.id,author:member.name,kind,content,createdAt:new Date().toISOString()});save();$('feedbackText').value='';$('charCount').textContent='0 / 2000';$('formNotice').textContent='回饋已送出並保存。';render();$('authorSelect').value=member.id;toast('回饋已成功保存');});
  // 相容舊版資料結構。
  db.members.forEach(m=>{if(!m.id)m.id=uid();});db.weeks.forEach(w=>{if(w.phase==='discussion'||w.phase==='published')w.visibility='visible';if(!w.visibility)w.visibility='hidden';if(!w.type)w.type='extra';if(Array.isArray(w.participantIds))w.participantIds=w.participantIds.map(id=>db.members.find(m=>m.id===id||m.name===id)?.id).filter(Boolean);});
  if(!db.weeks.length&&page==='host'){const d=nextSunday();addWeek(sundayName(d),d,'weekly');}else{if(!current())currentId=db.weeks[0]?.id||null;db.currentWeekId=currentId;save();render();}
  if(page==='host'){window.syncBeeKidsRoster=syncRoster;syncRoster();}
  window.addEventListener('storage',e=>{if(e.key===KEY){db=load();currentId=db.currentWeekId;render();}});
})();
