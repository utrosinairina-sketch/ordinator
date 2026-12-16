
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
  const sourceNumber=Number.isInteger(item.sourceNumber)&&item.sourceNumber>=1&&item.sourceNumber<=300?item.sourceNumber:null;
  const status=str(item.status||'Черновик',200);
  return {id,generic,trade,referenceGroup,sections,sources,sourceNumber,status,verified:false,draftOnly:true};
 });
 const revision=str(doc.revision||'',100);
 const interactions=(Array.isArray(doc.interactions)?doc.interactions:[]).slice(0,100).map(x=>({risk:str(x?.risk||'',500),references:str(x?.references||'',2000),action:str(x?.action||'',3000)}));
 return {format:FORMAT,revision,interactions,cards};
}
function loadDraftCatalog(){try{const raw=localStorage.getItem(KEY);return raw?parseDraftCatalog(raw):{cards:[],interactions:[],revision:''};}catch{return {cards:[],interactions:[],revision:''};}}
function riskClass(c){const t=(c.status+' '+(c.sections['Результат проверки']||'')).toUpperCase();return /СТОП|НЕ СООТВЕТСТВУЕТ/.test(t)?'stop':/НЕПОЛН|УСЛОВНО|НЕ ВЕРИФИЦИРОВАНО/.test(t)?'caution':'draft';}
function riskLabel(c){return riskClass(c)==='stop'?'СТОП · не использовать как шаблон':riskClass(c)==='caution'?'Требуется уточнение':'Черновик · не допущен';}
function renderInteractionTable(rows){if(!rows.length)return '';return '<details class="card"><summary><strong>Взаимодействия и дублирование · '+rows.length+'</strong></summary><p class="alert">Справочные предупреждения, а не автоматическая проверка листа назначений или указания к изменению доз. Перепроверить по ОХЛП.</p>'+rows.map(r=>'<section class="metric"><strong>'+esc(r.risk)+'</strong><p class="muted">№ в документе: '+esc(r.references)+'</p><p>'+esc(r.action)+'</p></section>').join('')+'</details>';}
function renderCard(c){const spectrum=Object.entries(c.sections).filter(([k])=>k.startsWith('Спектр'));const rest=Object.entries(c.sections).filter(([k])=>!k.startsWith('Спектр')&&!k.startsWith('Внешн'));const stop=riskClass(c)==='stop';return '<details class="metric" data-draft-catalog-card data-risk="'+riskClass(c)+'" data-spectrum="'+(spectrum.length?'yes':'no')+'"><summary><strong>'+(c.sourceNumber?esc(String(c.sourceNumber).padStart(2,'0'))+' · ':'')+esc(c.generic||c.trade)+'</strong> <span class="'+(stop?'danger-text':'muted')+'"> — '+esc(riskLabel(c))+'</span></summary><p class="alert">Не является назначением. ГРЛС не подтверждён.</p>'+spectrum.map(([k,v])=>'<div class="card"><h4>Спектр действия</h4><p class="pdf-extract">'+esc(v)+'</p><p class="muted">Чувствительность конкретного изолята и показание нужно подтверждать отдельно.</p></div>').join('')+rest.map(([k,v])=>'<h4>'+esc(k)+'</h4><p class="pdf-extract">'+esc(v)+'</p>').join('')+c.sources.map(s=>'<p><a href="'+esc(s.url)+'" target="_blank" rel="noopener noreferrer">'+esc(s.note)+'</a></p>').join('')+'</details>';}
function filterDraftCards(app){const q=(app.querySelector('#draft-catalog-search')?.value||'').toLocaleLowerCase('ru').trim(),mode=app.querySelector('#draft-catalog-filter')?.value||'all';let n=0;for(const card of app.querySelectorAll('[data-draft-catalog-card]')){card.hidden=!(card.textContent.toLocaleLowerCase('ru').includes(q)&&(mode==='all'||(mode==='spectrum'&&card.dataset.spectrum==='yes')||card.dataset.risk===mode));if(!card.hidden)n++;}for(const group of app.querySelectorAll('[data-draft-catalog-group]'))group.hidden=![...group.querySelectorAll('[data-draft-catalog-card]')].some(card=>!card.hidden);const count=app.querySelector('[data-draft-catalog-count]');if(count)count.textContent='Найдено: '+n;}
export function renderDraftCatalog(){
 const catalog=loadDraftCatalog(),cards=catalog.cards,groups=[...new Set(cards.map(c=>c.referenceGroup))];
 return '<section class="card" data-draft-catalog><h2 class="syshead">Лекарственные карточки · проверочная библиотека</h2><p class="alert">Все карточки — черновики. Даже совпадение дозы по отдельному показанию не означает допуска к назначению. Действующие ОХЛП конкретных производителей в ГРЛС не подтверждены. Дозы не переносятся в терапию.</p><p class="muted">Каталог хранится только в этом браузере, отдельно от пациентов, после импорта доступен без сети. Импорт заменяет только эту справочную библиотеку. Сохраните исходный JSON отдельно.</p><label for="draft-catalog-file">Импорт обновлённого JSON карточек</label><input id="draft-catalog-file" type="file" accept=".json,application/json"><p data-draft-catalog-status role="status" class="muted"></p><p class="muted">Редакция: '+esc(catalog.revision||'не указана')+' · Карточек: '+cards.length+' · подтверждено по ГРЛС: 0</p>'+renderInteractionTable(catalog.interactions)+'<label for="draft-catalog-search">Поиск по названию, спектру и содержанию</label><input id="draft-catalog-search" type="search" placeholder="Например: меропенем, Pseudomonas"><label for="draft-catalog-filter">Фильтр</label><select id="draft-catalog-filter"><option value="all">Все карточки</option><option value="stop">СТОП</option><option value="caution">Требует уточнения</option><option value="spectrum">Противомикробный спектр</option></select><p data-draft-catalog-count class="muted">Карточек: '+cards.length+'</p>'+groups.map(group=>'<section data-draft-catalog-group><h3>'+esc(group)+'</h3>'+cards.filter(c=>c.referenceGroup===group).map(renderCard).join('')+'</section>').join('')+'</section>';
}
export function bindDraftCatalog(app){
 app.addEventListener('change',async e=>{
  if(e.target.id!=='draft-catalog-file')return;
  const file=e.target.files?.[0];if(!file)return;
  const status=app.querySelector('[data-draft-catalog-status]');
  try{
   if(file.size>5*1024*1024)throw Error('Файл превышает 5 МБ.');
   const incoming=parseDraftCatalog(await file.text()),previous=loadDraftCatalog().cards;
   if(previous.length&&!confirm('Заменить только проверочный каталог ('+previous.length+' карточек) новым? Библиотека ГРЛС и данные пациентов не меняются.')){e.target.value='';return;}
   localStorage.setItem(KEY,JSON.stringify(incoming));
   const root=app.querySelector('[data-draft-catalog]');if(root)root.outerHTML=renderDraftCatalog();
   const newStatus=app.querySelector('[data-draft-catalog-status]');if(newStatus)newStatus.textContent='Импортировано '+incoming.cards.length+' черновиков. Данные пациентов не изменены.';
  }catch(err){if(status)status.textContent='Импорт не выполнен: '+err.message;e.target.value='';}
 });
 app.addEventListener('input',e=>{if(e.target.id==='draft-catalog-search')filterDraftCards(app);});
 app.addEventListener('change',e=>{if(e.target.id==='draft-catalog-filter')filterDraftCards(app);});
}
