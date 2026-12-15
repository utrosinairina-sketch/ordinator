
const KEY='ordinator-library-drafts-v1';
const FORMAT=KEY;
const str=(v,max=12000)=>{if(typeof v!=='string'||v.length>max)throw Error('Некорректное поле карточки.');return v.trim();};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safeHttps(raw){try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';}catch{return '';}}
export function parseDraftCatalog(raw){
 const doc=JSON.parse(raw);
 if(!doc||doc.format!==FORMAT||!Array.isArray(doc.cards)||!doc.cards.length||doc.cards.length>300)throw Error('Требуется JSON каталога черновиков, не резервная копия пациентов.');
 const ids=new Set();
 const cards=doc.cards.map(item=>{
  if(!item||typeof item!=='object'||Array.isArray(item))throw Error('Некорректная карточка.');
  const id=str(item.id,160),generic=str(item.generic||'',200),trade=str(item.trade||'',200);
  if(!id||ids.has(id)||(!generic&&!trade))throw Error('Пустое название или повтор идентификатора.');
  ids.add(id);
  const referenceGroup=str(item.referenceGroup||'Прочие',200);
  if(!item.sections||typeof item.sections!=='object'||Array.isArray(item.sections))throw Error('Нет разделов карточки.');
  const entries=Object.entries(item.sections);if(entries.length>40)throw Error('Слишком много разделов.');
  const sections=Object.fromEntries(entries.map(([k,v])=>[str(k,200),str(v)]));
  const sources=(Array.isArray(item.sources)?item.sources:[]).slice(0,20).map(s=>({url:safeHttps(s?.url),note:str(s?.note||'Внешний источник',500)})).filter(s=>s.url);
  return {id,generic,trade,referenceGroup,sections,sources,verified:false,draftOnly:true};
 });
 return {format:FORMAT,cards};
}
function loadDraftCatalog(){try{const raw=localStorage.getItem(KEY);return raw?parseDraftCatalog(raw).cards:[];}catch{return [];}}
export function renderDraftCatalog(){
 const cards=loadDraftCatalog(),groups=[...new Set(cards.map(c=>c.referenceGroup))];
 return '<section class="card" data-draft-catalog><h2 class="syshead">Лекарственные карточки · проверочная библиотека</h2><p class="alert">Черновики не являются назначениями. Действующие инструкции конкретных производителей должны быть независимо сверены с ГРЛС. Дозы не переносятся в терапию.</p><p class="muted">Каталог хранится отдельно в этом браузере, работает после импорта без сети и не входит в синхронизацию или резервную копию пациентов. Сохраните исходный JSON отдельно.</p><label for="draft-catalog-file">Импорт JSON каталога (не резервная копия)</label><input id="draft-catalog-file" type="file" accept=".json,application/json"><p data-draft-catalog-status role="status" class="muted"></p><label for="draft-catalog-search">Поиск по черновикам и спектру действия</label><input id="draft-catalog-search" type="search" placeholder="Например: меропенем, Pseudomonas"><p data-draft-catalog-count class="muted">Карточек: '+cards.length+'</p>'+groups.map(group=>'<section data-draft-catalog-group><h3>'+esc(group)+'</h3>'+cards.filter(c=>c.referenceGroup===group).map(c=>'<details class="metric" data-draft-catalog-card><summary>'+esc(c.generic||c.trade)+' · черновик</summary>'+Object.entries(c.sections).filter(([k])=>!k.startsWith('Внешние источники')).map(([k,v])=>'<h4>'+esc(k)+'</h4><p class="pdf-extract">'+esc(v)+'</p>').join('')+c.sources.map(s=>'<p><a href="'+esc(s.url)+'" target="_blank" rel="noopener noreferrer">'+esc(s.note)+'</a></p>').join('')+'</details>').join('')+'</section>').join('')+'</section>';
}
export function bindDraftCatalog(app){
 app.addEventListener('change',async e=>{
  if(e.target.id!=='draft-catalog-file')return;
  const file=e.target.files?.[0];if(!file)return;
  const status=app.querySelector('[data-draft-catalog-status]');
  try{
   if(file.size>5*1024*1024)throw Error('Файл превышает 5 МБ.');
   const incoming=parseDraftCatalog(await file.text()),previous=loadDraftCatalog();
   if(previous.length&&!confirm('Заменить только проверочный каталог ('+previous.length+' карточек) новым? Библиотека ГРЛС и данные пациентов не меняются.')){e.target.value='';return;}
   localStorage.setItem(KEY,JSON.stringify(incoming));
   const root=app.querySelector('[data-draft-catalog]');if(root)root.outerHTML=renderDraftCatalog();
   const newStatus=app.querySelector('[data-draft-catalog-status]');if(newStatus)newStatus.textContent='Импортировано '+incoming.cards.length+' черновиков. Данные пациентов не изменены.';
  }catch(err){if(status)status.textContent='Импорт не выполнен: '+err.message;e.target.value='';}
 });
 app.addEventListener('input',e=>{
  if(e.target.id!=='draft-catalog-search')return;
  const q=e.target.value.toLocaleLowerCase('ru').trim();let n=0;
  for(const card of app.querySelectorAll('[data-draft-catalog-card]')){card.hidden=!card.textContent.toLocaleLowerCase('ru').includes(q);if(!card.hidden)n++;}
  for(const group of app.querySelectorAll('[data-draft-catalog-group]'))group.hidden=![...group.querySelectorAll('[data-draft-catalog-card]')].some(card=>!card.hidden);
  const count=app.querySelector('[data-draft-catalog-count]');if(count)count.textContent='Найдено: '+n;
 });
}
