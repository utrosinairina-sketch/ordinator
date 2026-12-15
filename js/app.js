import {wordFromSheet} from './weekly-word.js';
import {timerUI} from './timers.js?v=17';
import { labBySystem, studyBySystem, examFields, roundFields } from './catalog.js';
import { STORAGE_KEY, emptyState, normalizeState, loadData, saveData, createBackup, readBackup } from './storage.js';
import {LAB_GROUPS, LAB_BY_ID, legacyMetricId, STUDY_GROUPS, ECG_RHYTHMS, DRAIN_LOCATIONS, THERAPY_GROUPS, THERAPY_STATUSES, BUILTIN_DRUGS, numeric, ageOn, egfr2021, roundBalance} from './clinical.js';
import {seriesForPatient,svgPlot} from './dynamics.js';
import {readTables} from './excel.js';
import {ruDate,decorateDates,refreshDatePreview} from './dates.js';
import {multiPlot} from './charts.js';
import {getSharedCopy, putSharedCopy, syncAction} from './sync.js';
import {bindCalculators, renderCalculators} from './calculators.js?v=22';
import {bindDraftCatalog, renderDraftCatalog} from './drug-drafts.js?v=1';
import {putPdf,getPdf,deletePdf,pdfText,pdfSections} from './pdf_store.js';

const app = document.getElementById('app');
bindCalculators(app);
bindDraftCatalog(app);
const status = document.getElementById('save-status');
const alertBox = document.getElementById('storage-alert');
const toastBox = document.getElementById('toast');
const backupInput = document.getElementById('backup-file');
const loaded = loadData();
let state = loaded.state;
if (!state.labRefs || typeof state.labRefs !== 'object') state.labRefs={};
if (!Array.isArray(state.drugCatalog)) state.drugCatalog=[];
if (!Array.isArray(state.libraryDrugs)) state.libraryDrugs=[];
let storageError = loaded.error;
let syncMeta = loaded.sync;
const emptySnapshot = JSON.stringify(normalizeState(emptyState()));
let savedSnapshot = JSON.stringify(state);
let syncView = 'checking', syncMessage = '', syncConflict = null, syncBusy = false, syncTimer;
let saveTimer = null;
let toastTimer = null;
let page = 'patients';
let selected = null;
let patientTab = 'walk';
let graphPatient = null;
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let selectedCalendarDate = today();
let bulkPatient='',bulkDate=selectedCalendarDate;
let librarySearch='';
let libraryPatient='';
let libraryEditing=null;
const graphSelection=new Set();
const expandedPanels=new Map();
function show(html){app.innerHTML=html;for(const el of app.querySelectorAll('details[data-panel]'))if(expandedPanels.has(el.dataset.panel))el.open=expandedPanels.get(el.dataset.panel);decorateDates(app);updateSyncPanel();}

function dateKey(d) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
function today() { return dateKey(new Date()); }
function localDateTime() {
  const d = new Date();
  return `${today()}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}
function id(prefix) { return `${prefix}${globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`}`; }
const getPatient = pid => state.patients.find(p => String(p.id) === String(pid));
function ensure(p) {
  if (!p) return;
  if (!p.exam || typeof p.exam !== 'object' || Array.isArray(p.exam)) p.exam = {};
  if (!Array.isArray(p.rounds)) p.rounds = [];
  if (!Array.isArray(p.results)) p.results = [];
  if (typeof p.notes !== 'string') p.notes = String(p.notes ?? '');
  if (!p.systemNotes || typeof p.systemNotes !== 'object') p.systemNotes = {};
  if (!Array.isArray(p.examHistory))p.examHistory=[];
  if (!Array.isArray(p.studies))p.studies=[];
  if (!Array.isArray(p.documents))p.documents=[];
  if (!Array.isArray(p.therapy))p.therapy=[];
  if (!Array.isArray(p.therapyHistory))p.therapyHistory=[];
  if (!Array.isArray(p.therapySnapshots))p.therapySnapshots=[];
}
function btn(label, action, props = {}, kind = 'btn') {
  const attrs = Object.entries(props).map(([key, value]) => ` data-${key}="${esc(value)}"`).join('');
  return `<button type="button" class="${kind}" data-action="${esc(action)}"${attrs}>${esc(label)}</button>`;
}
function msg(message) {
  toastBox.textContent = storageError ? 'Ошибка сохранения. Проверьте сообщение над карточкой.' : message;
  toastBox.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastBox.classList.remove('visible'), 2300);
}
function updateStorageAlert() {
  alertBox.classList.toggle('hidden', !storageError);
  if (storageError) {
    alertBox.replaceChildren();
    const info = document.createElement('div');
    info.textContent = `⚠ ${storageError}`;
    alertBox.append(info);
    const controls = document.createElement('div');
    controls.className = 'inline-actions';
    controls.innerHTML = `${btn('Экспорт текущих данных', 'export', {}, 'btn small secondary')}${btn('Скачать исходное хранилище', 'raw-backup', {}, 'btn small secondary')}`;
    alertBox.append(controls);
  }
}
function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  if (storageError) { status.textContent = 'Ошибка сохранения'; updateStorageAlert(); return false; }
  try {
    const snapshot = JSON.stringify(state);
    if (snapshot === savedSnapshot && localStorage.getItem(STORAGE_KEY) !== null) {
      status.textContent = '✓ В браузере';
      return true;
    }
    if (syncMeta && snapshot !== savedSnapshot) syncMeta = {...syncMeta, dirty: true};
    saveData(state, syncMeta);
    savedSnapshot = snapshot;
    if (syncMeta?.dirty && !syncBusy && syncView !== 'conflict' && syncView !== 'account') queueSync();
    status.textContent = '✓ В браузере';
    return true;
  } catch (error) {
    storageError = `Изменения сейчас не сохраняются: ${error.message}. Выгрузите резервную копию текущих данных.`;
    status.textContent = 'Ошибка сохранения';
    updateStorageAlert();
    return false;
  }
}
function changed() {
  status.textContent = 'Сохраняется…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 250);
}
function draft(scope, key, defaultValue = '') {
  const value = state.drafts?.[scope]?.[key];
  return esc(value === undefined ? defaultValue : value);
}
function input(scope, key, label, opts = {}) {
  const a = [
    `type="${opts.type || 'text'}"`,
    `data-key="${esc(key)}"`,
    `aria-label="${esc(label)}"`,
    opts.inputmode ? `inputmode="${esc(opts.inputmode)}"` : '',
    `value="${draft(scope, key, opts.value ?? '')}"`,
    opts.placeholder ? `placeholder="${esc(opts.placeholder)}"` : '',
    opts.step ? `step="${esc(opts.step)}"` : '',
    opts.min ? `min="${esc(opts.min)}"` : '',
    opts.max ? `max="${esc(opts.max)}"` : '',
  ].filter(Boolean).join(' ');
  return `<div><label>${esc(label)}</label><input ${a}></div>`;
}
function textarea(scope, key, label, placeholder = '') {
  return `<label>${esc(label)}</label><textarea data-key="${esc(key)}" aria-label="${esc(label)}" placeholder="${esc(placeholder)}">${draft(scope, key)}</textarea>`;
}
function select(scope, key, label, choices, defaultValue = '') {
  const value = state.drafts?.[scope]?.[key] ?? defaultValue;
  return `<label>${esc(label)}</label><select data-key="${esc(key)}">${choices.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
}
function draftValues(scope, keys) {
  const container = [...app.querySelectorAll('[data-draft-scope]')].find(x => x.dataset.draftScope === scope);
  if (!container) return null;
  for (const el of container.querySelectorAll('[data-key]')) {
    if (!el.checkValidity()) { el.reportValidity(); return null; }
  }
  const out = {};
  for (const key of keys) {
    const el = [...container.querySelectorAll('[data-key]')].find(x => x.dataset.key === key);
    out[key] = String(el?.value ?? '').trim();
  }
  return out;
}
function sortByDateNewest(a, b) { return String(b.date ?? '').localeCompare(String(a.date ?? '')); }
const clocks = timerUI({patients:()=>state.patients,today,id,persist,render,msg,therapyEvent});
let renderedDay = today();
function refreshTimers() {
  if (renderedDay !== today() && (page==='control' || page==='patients') && (!selected || patientTab==='timers')) render();
}
setInterval(refreshTimers, 30000);
document.addEventListener('visibilitychange', refreshTimers);
window.addEventListener('beforeprint',refreshTimers);
function render() {
  renderedDay=today();
  document.querySelectorAll('.nav button').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  if (selected && getPatient(selected)) { show(renderPatient(getPatient(selected))); return; }
  selected = null;
  switch (page) {
    case 'patients': show(renderPatients()); break;
    case 'control': show(clocks.panel()); break;
    case 'calendar': show(renderCalendar()); break;
    case 'library': show(renderLibrary()); break;
    case 'calculators':
      if (!app.querySelector('[data-calculator]')) show(renderCalculators());
      break;
    case 'graphs': show(renderDynamics()); break;
    case 'print': show(renderPrintPlanner()); break;
    default: show(renderPatients()); break;
  }
}
function renderPatients() {
  const cards = state.patients.map(p => `<div class="card"><div class="row between"><div class="grow"><strong>${esc(p.name || 'Новый пациент')}</strong><div class="muted">${esc(p.ward || 'Палата —')} · ${esc(p.diagnosis || 'Диагноз не указан')}</div></div>${btn('Открыть', 'open-patient', { pid:p.id }, 'btn secondary')}</div>${clocks.compact(p)}</div>`).join('');
  return `<div class="row between"><div class="big">Пациенты</div>${btn('+ Добавить', 'new-patient')}</div>${cards || '<div class="card empty">Добавь первого пациента.</div>'}<div class="card"><strong>Недельный лист наблюдения</strong><p class="muted">Одна страница A4 на четырёх пациентов.</p>${btn('Открыть лист A4','open-print',{},'btn secondary')}</div><section class="card" id="sync-panel" aria-label="Синхронизация"></section><div class="card"><strong>Резервное копирование</strong><p class="muted">Чтобы перенести записи со старого адреса, скачай JSON там и открой его здесь через «Восстановить из JSON».</p><div class="inline-actions">${btn('Скачать копию JSON', 'export', {}, 'btn secondary')}${btn('Восстановить из JSON', 'import', {}, 'btn ghost')}</div></div><div class="alert">Демонстрационная версия для обезличенных записей. Не вводите реальные ФИО, диагнозы и другие идентифицирующие медицинские данные.</div>`;
}
function renderPatient(p) {
  ensure(p);
  const tabs=[['walk','Обход'],['timers','Таймеры'],['exam','Осмотр по системам'],['labs','Лаборатория'],['studies','Инструментальные'],['therapy','Назначения'],['documents','Документы']];
  const body=patientTab==='timers'?clocks.panel(p):patientTab==='walk'?clocks.compact(p)+renderRoundsV9(p):patientTab==='exam'?renderExam(p):patientTab==='labs'?renderLabs(p):patientTab==='studies'?renderStudies(p):patientTab==='documents'?renderDocuments(p):renderTherapy(p)+renderPatientTasks(p);
  return `<div class="row between">${btn('← Назад','close-patient',{},'btn ghost')}${btn('Сохранить','save')}</div><div class="card"><label>ФИО / условное обозначение</label><input data-patient-field="name" aria-label="ФИО / условное обозначение" value="${esc(p.name)}" placeholder="Пациент 01"><div class="grid"><div><label>Палата</label><input data-patient-field="ward" aria-label="Палата" value="${esc(p.ward)}"></div><div><label>Дата поступления</label><input data-patient-field="created" aria-label="Дата поступления" type="date" value="${esc(p.created||'')}"></div><div><label for="operation-date">Дата операции</label><input id="operation-date" data-patient-field="operationDate" type="date" value="${esc(operationDate(p))}"></div><div class="postop-summary"><span class="muted">День после операции</span><strong id="postop-day">${postopDay(p)}</strong></div></div><label>Диагноз / операция</label><textarea data-patient-field="diagnosis" aria-label="Диагноз / операция">${esc(p.diagnosis)}</textarea><details><summary class="muted">Данные для расчёта рСКФ (по желанию)</summary><div class="grid"><div><label>Дата рождения</label><input data-patient-field="dob" type="date" value="${esc(p.dob||'')}"></div><div><label>Пол для формулы CKD-EPI</label><select data-patient-field="sex"><option value="">Не указан</option><option value="female" ${p.sex==='female'?'selected':''}>Женский</option><option value="male" ${p.sex==='male'?'selected':''}>Мужской</option></select></div></div><label class="checkline"><input type="checkbox" data-patient-check="creatinineIdms" ${p.creatinineIdms===true?'checked':''}> Подтверждено: креатинин сыворотки стандартизирован по IDMS</label></details></div><div class="tabchips">${tabs.map(([key,label])=>`<button type="button" class="chip ${patientTab===key?'active':''}" data-action="patient-tab" data-tab="${key}">${esc(label)}</button>`).join('')}</div>${body}<div class="sectionTitle">Общие замечания / план</div><textarea data-patient-field="notes">${esc(p.notes)}</textarea><div class="inline-actions">${btn('Сохранить карту','save')}${btn('Удалить пациента','delete-patient',{pid:p.id},'btn danger')}</div><div class="alert" style="margin-top:14px">Демонстрационная версия для обезличенных записей.</div>`;
}
function renderExam(p) {
  return `<div class="sectionTitle">Осмотр и параметры</div><label>Дата и время осмотра</label><input type="datetime-local" data-patient-field="examDate" value="${esc(p.examDate || localDateTime())}"><p class="muted">Редактируемые поля сохраняются автоматически при вводе.</p>${examFields.map(s => `<div class="syscard"><div class="syshead">${esc(s.name)}</div>${s.items.map(item => `<label>${esc(item.label)}</label><textarea data-exam-system="${esc(s.id)}" data-exam-key="${esc(item.key)}" placeholder="${esc(item.placeholder)}">${esc((p.exam[s.id] || {})[item.key] ?? '')}</textarea>`).join('')}</div>`).join('')}<div class="inline-actions">${btn('Сохранить осмотр на дату','save-exam',{pid:p.id},'btn secondary')}</div><p class="muted">Сохраняет датированный снимок заполненных показателей для графиков. Повторное сохранение за то же время обновляет эту запись.</p><details class="card"><summary>Сохранённые осмотры (${p.examHistory.length})</summary>${p.examHistory.slice().reverse().map(r=>`<div class="resultrow"><strong>${esc(formatDateTime(r.date))}</strong><div class="muted">${esc(JSON.stringify(r.exam))}</div>${btn('Удалить','delete-exam',{pid:p.id,rid:r.id},'btn danger small')}</div>`).join('')}</details>`;
}
function parseNumeric(value) {
  const source = String(value ?? '').trim().replace(',', '.');
  // Игнорируем 120/70, диапазоны, заключения и другие нечисловые значения.
  const match = source.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(?:\s+([^\d].*))?$/u);
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n)) return null;
  return { n, unit:(match[2] || '').trim() };
}
function patientChoices() {
  return [['','Общее'], ...state.patients.map(p => [String(p.id),p.name || 'Пациент без имени'])];
}
function renderCalendar() {
  const y = calendarMonth.getFullYear(), m = calendarMonth.getMonth();
  const first = new Date(y,m,1), start = new Date(y,m,1-(first.getDay()+6)%7);
  const months = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
  const names = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс'];
  let cells='';
  for (let i=0; i<42; i++) {
    const date = new Date(start.getFullYear(),start.getMonth(),start.getDate()+i);
    const key = dateKey(date);
    const has = state.tasks.some(t=>t.date===key) || state.events.some(e=>e.date===key);
    cells += `<button type="button" data-action="calendar-select" data-date="${key}" class="calendar-day ${date.getMonth()!==m?'outside':''} ${key===selectedCalendarDate?'selected':''} ${key===today()?'today':''}" aria-label="${ruDate(key)}">${date.getDate()}${has?'<span class="dot"></span>':''}</button>`;
  }
  const tasks=state.tasks.filter(t=>t.date===selectedCalendarDate).map(t=>({...t,kind:'task'}));
  const events=state.events.filter(t=>t.date===selectedCalendarDate).map(t=>({...t,kind:'event'}));
  const entries=[...tasks,...events].sort((a,b)=>Number(!!a.done)-Number(!!b.done));
  const scope='event';
  return `<div class="big">Календарь</div><p class="muted">Нажми на дату, чтобы увидеть задачи и события.</p><div class="card"><div class="row between">${btn('‹','calendar-month',{delta:-1},'btn secondary small')}<strong>${months[m]} ${y}</strong>${btn('›','calendar-month',{delta:1},'btn secondary small')}</div><div class="calendar-grid" style="margin-top:10px">${names.map(n=>`<div class="calendar-dayname">${n}</div>`).join('')}${cells}</div><div class="muted">● Есть задачи или события</div></div><div class="card"><strong>${ruDate(selectedCalendarDate)}</strong>${entries.map(item=>`<div class="resultrow"><div class="checkline">${item.kind==='task'?`<input type="checkbox" data-toggle-task="${esc(item.id)}" ${item.done?'checked':''} aria-label="Выполнить задачу">`:'<span>🗓️</span>'}<div class="grow"><strong>${esc(item.title)}</strong><div class="muted">${esc(getPatient(item.pid)?.name||'Общее')} · ${item.kind==='task'?'Задача':'Событие'}</div></div>${btn('Удалить','delete-item',{kind:item.kind,rid:item.id},'btn small danger')}</div></div>`).join('')||'<p class="muted">На эту дату задач и событий нет.</p>'}</div>${renderBulkLabs()}<details class="card"><summary>Добавить событие</summary><div data-draft-scope="${scope}"><strong>Событие</strong>${input(scope,'date','Дата',{type:'date',value:selectedCalendarDate})}${select(scope,'pid','Пациент',patientChoices())}${input(scope,'title','Событие / исследование',{placeholder:'Например, ОАК, ЭхоКГ, консультация'})}<div class="inline-actions">${btn('Добавить в календарь','add-event')}</div></details>${renderTaskComposer()}`;
}
function renderBulkLabs(){
 if(!state.patients.length)return '<div class="card">Для ввода лаборатории сначала добавьте пациента.</div>';
 const p=getPatient(bulkPatient)||state.patients[0];bulkPatient=p.id;
 const date=validDate(bulkDate)?bulkDate:selectedCalendarDate;
 const scope=`bulk:${p.id}:${date}`;const drafts=state.drafts[scope]||{};
 const rows=LAB_GROUPS.map(g=>{
   const metrics=g.metrics.map(mid=>{
     const m=LAB_BY_ID[mid],recs=p.results.filter(r=>r.type==='lab'&&legacyMetricId(r)===mid&&r.date===date);
     const older=recs.length===1?recs[0]:null;const locked=recs.length>1||Boolean(older?.time);
     const value=drafts[mid]!==undefined?drafts[mid]:(older?.numericValue??(older?numeric(older.value):null)??'');
     return `<tr><td>${esc(m.name)}</td><td><input type="number" step="any" ${m.allowNegative?'':'min="0"'} inputmode="decimal" data-bulk-mid="${esc(mid)}" data-bulk-scope="${esc(scope)}" value="${esc(value)}" ${locked?'disabled':''} placeholder="—" aria-label="${esc(m.name)}"></td><td>${esc(m.unit||'не задана')}${locked?'<div class="danger-text">Несколько проб или указано время — редактируйте в карточке</div>':''}</td></tr>`;
   }).join('');
   return `<tbody><tr class="bulk-group"><th colspan="3">${esc(g.name)}</th></tr>${metrics}</tbody>`;
 }).join('');
 return `<section class="card"><div class="row between"><strong>Лаборатория за одну дату</strong><span class="pill">Массовый ввод</span></div><p class="muted">Введите только числовые результаты. Пустые поля не сохраняются и не удаляют прежние данные. Референсы, методы и комментарии — в карточке пациента.</p>
 <div class="grid"><div><label>Дата исследования</label><input type="date" id="bulk-date" value="${esc(date)}"></div><div><label>Пациент</label><select id="bulk-patient">${state.patients.map(x=>`<option value="${esc(x.id)}" ${x.id===p.id?'selected':''}>${esc(x.name||'Пациент без имени')}</option>`).join('')}</select></div></div>
 <div class="scroll-table"><table class="bulk-table"><thead><tr><th>Показатель</th><th>Значение</th><th>Ед.</th></tr></thead>${rows}</table></div>
 <div class="inline-actions">${btn('Сохранить введённые значения','bulk-save',{pid:p.id},'btn')}</div>
 <p class="muted">Если за один день есть несколько измерений одного анализа, значения сохраняйте в карточке пациента, чтобы не перезаписать другую пробу.</p></section>`;
}
function renderTaskComposer(){
 const scope='task';return `<details class="card"><summary>Задачи из прежних версий (${state.tasks.length})</summary><p class="muted">Вкладка «Задачи» скрыта, но существующие задачи сохранены и доступны в календаре.</p><div data-draft-scope="${scope}">${input(scope,'title','Задача')}${input(scope,'date','Срок',{type:'date',value:selectedCalendarDate})}${select(scope,'pid','Пациент',patientChoices())}${btn('Добавить задачу','add-task')}</div></details>`;
}
function saveBulk(){
 const p=getPatient(bulkPatient);if(!p||!validDate(bulkDate))return msg('Выберите пациента и дату');
 const scope=`bulk:${p.id}:${bulkDate}`,fields=[...app.querySelectorAll('[data-bulk-mid]')];
 let added=0,updated=0,skipped=0;
 // Сначала валидируем ВСЮ таблицу; частичного сохранения при ошибке нет.
 for(const f of fields){if(f.disabled)continue;const raw=f.value.trim(),def=LAB_BY_ID[f.dataset.bulkMid];if(raw!==''&&(numeric(raw)===null||(!def.allowNegative&&numeric(raw)<0))){f.reportValidity();return msg('Недопустимое значение: '+def.name);}}
 for(const f of fields){const mid=f.dataset.bulkMid,raw=f.value.trim(),val=numeric(raw),def=LAB_BY_ID[mid];if(f.disabled||raw==='')continue;
 const matches=p.results.filter(r=>r.type==='lab'&&legacyMetricId(r)===mid&&r.date===bulkDate);
 if(matches.length>1){skipped++;continue;}
 if(matches.length===1){const old=matches[0];const before=numeric(old.numericValue??old.value);if(before===val)continue;
 // Нельзя менять измерение из другой пробы / с указанным временем без подтверждения.
 if(old.time){skipped++;continue;}
 Object.assign(old,{numericValue:val,value:String(val),updatedAt:new Date().toISOString()});updated++;
 } else {p.results.push({id:id('r'),type:'lab',metricId:mid,system:LAB_GROUPS.find(g=>g.metrics.includes(mid))?.id||'other',name:def.name,date:bulkDate,time:'',numericValue:val,value:String(val),unit:def.unit||'',method:'',specimen:def.specimen||'',comment:'',referenceSnapshot:null,source:'calendar',createdAt:new Date().toISOString()});added++;}
 }
 delete state.drafts[scope];changed();persist();render();msg(`Лаборатория: добавлено ${added}, обновлено ${updated}${skipped?', пропущено '+skipped:''}`);
}
function isGrlsUrl(raw){try{const u=new URL(raw);return u.protocol==='https:'&&['grls.rosminzdrav.ru','grls.minzdrav.gov.ru'].includes(u.hostname.toLowerCase());}catch{return false;}}
function renderLibrary(){
 const scope='libadd';const matches=state.libraryDrugs.filter(d=>[d.generic,d.trade].some(n=>String(n||'').toLocaleLowerCase('ru').includes(librarySearch.toLocaleLowerCase('ru'))));
 const cards=matches.map(d=>`<div class="card library-card"><div class="row between"><div class="grow"><strong>${esc(d.trade||d.generic)}</strong><p class="muted">МНН: ${esc(d.generic||'не указано')} · ${esc(d.form||'форма не указана')}</p></div>${btn('В терапию','library-to-therapy',{rid:d.id},'btn secondary small')}</div>
 <p class="muted">Группа: ${esc(d.category||'не указана')} · ГРЛС: ${esc(d.regNumber||'номер не указан')}</p>
 <div class="muted">${d.pdfName?'PDF: '+esc(d.pdfName):'PDF пока не прикреплён'} · ${d.verified?'Источник ГРЛС указан пользователем':'Происхождение PDF не подтверждено'}</div>
 ${isGrlsUrl(d.sourceUrl)?`<p><a href="${esc(d.sourceUrl)}" target="_blank" rel="noopener noreferrer">Источник документа (ГРЛС)</a></p>`:''}
 <div class="inline-actions">${d.pdfName?btn('Открыть PDF','library-open',{rid:d.id},'btn secondary small'):''}${btn('Редактировать','library-edit',{rid:d.id},'btn ghost small')}${btn('Удалить','library-delete',{rid:d.id},'btn danger small')}</div>
 ${d.sections&&Object.values(d.sections).some(Boolean)?`<details><summary>Извлечённые сведения (проверить по PDF)</summary>${Object.entries(d.sections).filter(([,v])=>v).map(([k,v])=>`<details class="metric"><summary>${esc({indications:'Показания',contra:'Противопоказания',dose:'Способ применения',side:'Побочные действия'}[k]||k)}</summary><p class="pdf-extract">${esc(v)}</p></details>`).join('')}</details>`:''}</div>`).join('');
 const d=state.libraryDrugs.find(d=>d.id===libraryEditing);
 const sourceUrl=String(state.drafts[scope]?.sourceUrl??d?.sourceUrl??'').trim();
 return `<div class="big">Библиотека препаратов</div>${renderDraftCatalog()}<p class="muted">К карточке можно прикрепить официальную инструкцию PDF, скачанную вручную с ГРЛС, и перенести МНН/торговое название/группу в терапию. Дозы не назначаются автоматически.</p>
 <p><a href="https://grls.rosminzdrav.ru/" target="_blank" rel="noopener noreferrer">Открыть официальный ГРЛС</a></p>
 <div class="card"><strong>${d?'Редактировать препарат':'Новый препарат'}</strong><p class="muted">Для сохранения достаточно указать МНН или торговое наименование. Ссылку на ГРЛС и PDF можно добавить позже.</p><div data-draft-scope="${scope}">
 ${input(scope,'generic','МНН',{value:d?.generic||''})}${input(scope,'trade','Торговое наименование',{value:d?.trade||''})}
 ${input(scope,'form','Лекарственная форма',{value:d?.form||''})}
 ${select(scope,'category','Группа',[['','Не указана'],...THERAPY_GROUPS.map(x=>[x,x])],d?.category||'')}
 ${input(scope,'regNumber','Регистрационный номер из ГРЛС',{value:d?.regNumber||''})}
 ${input(scope,'sourceUrl','Ссылка на ГРЛС (необязательно)',{value:d?.sourceUrl||'',placeholder:'https://grls.rosminzdrav.ru/...'})}
 <label>PDF инструкции (файл из ГРЛС)</label><input type="file" id="library-file" accept=".pdf,application/pdf">
 <label class="checkline"><input type="checkbox" id="library-source-confirm" ${isGrlsUrl(sourceUrl)?'':'disabled'}> Подтверждаю, что документ получен из указанной записи ГРЛС и соответствует выбранному препарату</label>
 <div class="inline-actions">${btn(d?'Сохранить изменения':'Добавить карточку','library-save')}${d?btn('Отменить','library-cancel',{},'btn ghost'):''}</div><p class="muted">PDF хранится в браузере (IndexedDB), а метаданные — в localStorage. JSON-копия не содержит сам PDF. Извлечение текста требует интернета и может не работать для сканов: сверяйте поля с оригиналом.</p></div></div>
 <label>Пациент для переноса препарата в терапию</label><select id="library-patient"><option value="">Сначала выберите пациента</option>${state.patients.map(x=>`<option value="${esc(x.id)}" ${x.id===libraryPatient?'selected':''}>${esc(x.name||'Пациент без имени')}</option>`).join('')}</select><label>Поиск по библиотеке</label><input id="library-search" value="${esc(librarySearch)}" placeholder="МНН или торговое название"><p class="muted">Карточек: ${state.libraryDrugs.length}</p>${cards||'<div class="card empty">В библиотеке пока нет препаратов.</div>'}`;
}
async function saveLibrary(){
 const d=draftValues('libadd',['generic','trade','form','category','regNumber','sourceUrl']);if(!d)return;
 if(!d.generic&&!d.trade)return msg('Нужно МНН или торговое название');
 const file=app.querySelector('#library-file')?.files?.[0];const check=app.querySelector('#library-source-confirm')?.checked;
 const validSource=isGrlsUrl(d.sourceUrl);
 if(d.sourceUrl&&!validSource)return msg('Укажите HTTPS-ссылку на ГРЛС или оставьте поле пустым');
 if(file&&(!file.name.toLowerCase().endsWith('.pdf')||file.size>25*1024*1024))return msg('Требуется PDF размером до 25 МБ');
 const old=state.libraryDrugs.find(x=>x.id===libraryEditing),rid=old?.id||id('drug');
 let metadata={...(old||{}),...d,id:rid,verified:validSource&&!!check,pdfName:old?.pdfName||'',updatedAt:new Date().toISOString()};
 if(file){try{await putPdf(rid,file);metadata.pdfName=file.name;try{const text=await pdfText(file);metadata.sections=pdfSections(text);metadata.extractedLength=text.length;msg(text?'Текст PDF извлечён — сверьте с оригиналом':'PDF сохранён; текстовый слой не обнаружен');}catch(e){metadata.sections={};msg('PDF сохранён. Автоизвлечение недоступно: '+e.message);}}catch(e){return alert('Не удалось сохранить PDF: '+e.message);}}
 if(old)Object.assign(old,metadata);else state.libraryDrugs.push(metadata);
 libraryEditing=null;delete state.drafts.libadd;changed();persist();render();
}
async function openLibraryPdf(rid){try{const file=await getPdf(rid);if(!file)return alert('Файл PDF не найден в этом браузере. Прикрепите его снова.');const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener';a.download=state.libraryDrugs.find(x=>x.id===rid)?.pdfName||'instruction.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}catch(e){alert('Не удалось открыть PDF: '+e.message);}}
function libraryToTherapy(rid){
 const item=state.libraryDrugs.find(d=>d.id===rid);if(!item)return;
 if(!state.patients.length){msg('Добавьте пациента перед назначением');return;}
 // Выбор пациента намеренно остаётся за врачом, как и доза.
 const pid=libraryPatient;if(!getPatient(pid)){msg('Сначала выберите пациента для переноса препарата');return;}
 state.drafts[`therapy:${pid}`]={generic:item.generic||'',trade:item.trade||'',category:item.category||'',form:item.form||'',startDate:today(),changedOn:today(),status:'active',libraryId:item.id};
 selected=pid;patientTab='therapy';page='patients';editingTherapyId=null;changed();render();msg('Данные препарата подставлены в терапию. Заполните дозу и подтвердите назначение.');
}
function renderTasks() {
  const scope='task';
  return `<div class="big">Задачи</div><div class="card" data-draft-scope="${scope}">${input(scope,'title','Задача',{placeholder:'Что нужно сделать'})}${input(scope,'date','Срок',{type:'date',value:today()})}${select(scope,'pid','Пациент',patientChoices())}<div class="inline-actions">${btn('Добавить задачу','add-task')}</div></div>${state.tasks.slice().sort(sortByDateNewest).map(t=>`<div class="card"><div class="checkline"><input type="checkbox" data-toggle-task="${esc(t.id)}" ${t.done?'checked':''} aria-label="Выполнить задачу"><div class="grow"><strong>${esc(t.title)}</strong><div class="muted">${esc(t.date?ruDate(t.date):'Без даты')} · ${esc(getPatient(t.pid)?.name||'Общее')}</div></div>${btn('Удалить','delete-item',{kind:'task',rid:t.id},'btn small danger')}</div></div>`).join('')||'<div class="card empty">Задач пока нет.</div>'}`;
}
// ===== Клинические формы v9. Любой раздел использует тот же state/localStorage. =====
const LAB_NOTE = 'Единицы и референсы зависят от лаборатории, метода и биоматериала; проверь настройки перед клинической оценкой.';
let editingRoundId=null, editingLabId=null, editingStudyId=null, editingTherapyId=null;
let editingDocumentId=null;
let printPatientIds=null;
let weekAnchor=today(), dynamicsGroup='round', dynamicsKey='', importStage=null, importKind='therapy';
let compareA='', compareB='';
function formatDateTime(v){return ruDate(v);}
function validDate(v){return /^\d{4}-\d{2}-\d{2}$/.test(String(v));}
function getLabResults(p,metric){return p.results.filter(r=>r.type==='lab'&&legacyMetricId(r)===metric).slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||String(b.time||'').localeCompare(String(a.time||'')));}
function getPreviousLab(p,metric,date,time='',skip=''){
  return getLabResults(p,metric).filter(r=>String(r.id)!==skip && (String(r.date||'')+(r.time||''))<(date+time))[0]||null;
}
function labReference(metric){return state.labRefs?.[metric]||{};}
function intervalComparison(n,ref){
 if(!ref||(!['',undefined,null].includes(ref.low)&&numeric(ref.low)===null)||(!['',undefined,null].includes(ref.high)&&numeric(ref.high)===null))return 'Референс не настроен';
 const low=numeric(ref.low),high=numeric(ref.high);
 if(low===null&&high===null)return 'Референс не настроен';
 if(n===null)return 'Нет числового значения';
 if(low!==null&&n<low)return '↓ Ниже заданной границы';
 if(high!==null&&n>high)return '↑ Выше заданной границы';
 return 'В пределах заданных границ';
}
function referenceStatus(result){
 const n=numeric(result.numericValue);
 if(result.referenceSnapshot)return intervalComparison(n,result.referenceSnapshot);
 const ref=state.labRefs?.[result.metricId];
 if(!ref)return 'Референс для этой записи не применён';
 const evaluated=intervalComparison(n,ref);
 return evaluated==='Референс не настроен'?evaluated:evaluated+' (по текущей настройке, применимость не подтверждена)';
}
function updateLabRangePreview(scope,mid){
 const form=[...app.querySelectorAll('[data-draft-scope]')].find(x=>x.dataset.draftScope===scope);if(!form)return;
 const node=form.querySelector('.lab-range-preview'),metric=LAB_BY_ID[mid],ref=labReference(mid);
 if(!node||!metric)return;
 const val=numeric(form.querySelector('[data-key=value]')?.value);
 const lo=numeric(ref.low),hi=numeric(ref.high);
 if(val===null){node.textContent='Введите значение, чтобы сравнить с настроенными границами.';return;}
 node.textContent=intervalComparison(val,ref)+' · предварительное сравнение: референс должен соответствовать методу, лаборатории и пациенту.';
}

function renderLabs(p){
  let legacy=[];
  const cards=LAB_GROUPS.map(group=>{
    const blocks=group.metrics.map(mid=>{
      const metric=LAB_BY_ID[mid],scope=`lab:${p.id}:${mid}`;
      const refs=labReference(mid),refScope=`labref:${mid}`;
      const configured=refs&&String(refs.method||'').trim()&&String(refs.specimen||'').trim()&&(String(refs.low??'')!==''||String(refs.high??'')!=='');
      const chosenDate=state.drafts[scope]?.date||today(), chosenTime=state.drafts[scope]?.time||'';
      const prev=getPreviousLab(p,mid,chosenDate,chosenTime,editingLabId||'');
      const arr=getLabResults(p,mid);
      const onDate=arr.filter(r=>r.date===chosenDate);
      const prevText=prev?`${prev.numericValue??prev.value} ${prev.unit||''} — ${ruDate(prev.date)}${prev.time?' '+prev.time:''}`:'Предыдущих результатов нет';
      let calculated='';
      if(mid==='creatinine'){
        const last=arr.find(r=>r.metricId==='creatinine'&&r.unit==='мкмоль/л');
        const calc=last&&p.creatinineIdms===true?egfr2021(numeric(last.numericValue),ageOn(p.dob,last.date),p.sex):null;
        calculated=`<p class="muted">рСКФ CKD-EPI 2021: ${calc!==null?`<strong>${(Math.round(calc*10)/10).toFixed(1)} мл/мин/1,73 м²</strong> — расчёт на ${esc(ruDate(last.date))}`:'не рассчитывается: нужны дата рождения, пол для формулы, взрослый возраст и подтверждённый IDMS-креатинин.'} Формула предназначена для взрослых; интерпретация требует врача.</p>`;
      }
      return `<details class="metric" data-panel="lab-metric:${esc(p.id)}:${esc(mid)}"><summary>${esc(metric.name)} <span class="muted">${arr.length?`· ${arr.length} измер.`:''}</span></summary><div class="metric-body">
        <div class="muted">Единица: <strong>${esc(metric.unit||'не настроена')}</strong>; биоматериал: ${esc(metric.specimen||'уточняется')}. ${esc(LAB_NOTE)}<div>${configured?`Настроенный референс: ${esc(refs.low??'—')}–${esc(refs.high??'—')} ${esc(metric.unit)} (метод: ${esc(refs.method)}, биоматериал: ${esc(refs.specimen)}). Применяется только при совпадении параметров исследования.`:'Референс: не настроен или не подтверждены условия применимости.'}</div></div>
        <div class="previous-result" data-prev-metric="${esc(mid)}" data-prev-pid="${esc(p.id)}">Предыдущий результат: ${esc(prevText)}. На ${esc(ruDate(chosenDate))}: ${onDate.length?esc(onDate.map(r=>`${r.numericValue??r.value} ${r.unit||''}${r.time?' в '+r.time:''}`).join('; ')):'записей нет'}.</div>
        <div data-draft-scope="${esc(scope)}">${input(scope,'date','Дата исследования',{type:'date',value:today()})}${input(scope,'time','Время (если известно)',{type:'time'})}
          ${input(scope,'value','Текущий результат',{type:'number',step:'any',min:metric.allowNegative?'':'0',placeholder:'Число'})}<p class="previous-result lab-range-preview">Введите значение, чтобы сравнить с настроенными границами.</p>
          ${metric.unit?'':input(scope,'unit','Единица измерения (обязательно; метод уточнить)',{placeholder:'Укажи лабораторную единицу'})}
          ${input(scope,'method','Метод / лаборатория',{placeholder:'Для корректного сравнения и референсов'})}
          ${input(scope,'specimen','Биоматериал',{value:metric.specimen||''})}
          ${input(scope,'comment','Комментарий (необязательно)')}
          <div class="inline-actions">${btn(editingLabId && arr.some(r=>r.id===editingLabId)?'Сохранить изменения':'Добавить результат','save-lab',{pid:p.id,mid})}${editingLabId?btn('Отменить правку','cancel-lab-edit',{},'btn ghost'):''}</div>
        </div>${calculated}
        <details open><summary class="muted">Задать референс: ниже / в пределах / выше (настраивает врач)</summary><div data-draft-scope="${esc(refScope)}" class="ref-grid">
        ${input(refScope,'low','Нижняя граница',{type:'number',step:'any',value:refs.low??''})}${input(refScope,'high','Верхняя граница',{type:'number',step:'any',value:refs.high??''})}
        ${input(refScope,'method','Метод / лаборатория',{value:refs.method||''})}${input(refScope,'specimen','Биоматериал',{value:refs.specimen||metric.specimen||''})}${select(refScope,'sex','Применимость по полу',[['','Уточняется / не зависит'],['female','Женский'],['male','Мужской']],refs.sex||'')}
        ${btn('Сохранить референс','save-lab-ref',{mid},'btn secondary small')}</div><p class="muted">Изменение настроек не переписывает старые оценки. Без условий применимости референсы не применяются автоматически.</p></details>
        ${arr.slice(0,25).map(r=>`<div class="resultrow"><div class="row between"><strong>${esc(ruDate(r.date))} ${esc(r.time||'')}</strong><strong>${esc(r.numericValue??r.value)} ${esc(r.unit||'')}</strong></div><div class="muted">${esc(r.metricId?referenceStatus(r):'Старая запись; формат не проверен')}${r.method?' · '+esc(r.method):''}${r.comment?' · '+esc(r.comment):''}</div><div class="inline-actions">${btn('Изменить','edit-lab',{pid:p.id,rid:r.id,mid},'btn secondary small')}${btn('Удалить','delete-result',{pid:p.id,rid:r.id},'btn danger small')}</div></div>`).join('')}
      </div></details>`;
    }).join('');
    return `<details class="syscard collapsible" data-panel="lab-group:${esc(p.id)}:${esc(group.id)}"><summary class="syshead">${esc(group.name)}</summary>${blocks}</details>`;
  }).join('');
  legacy=p.results.filter(r=>r.type==='lab'&&!legacyMetricId(r));
  return `<div class="sectionTitle">Лаборатория</div><p class="muted">Числовые значения сохраняются с датой; предыдущий результат вычисляется из истории. Для показателей без подтверждённой настройки референс не применяется.</p>${cards}
   <details class="syscard"><summary class="syshead">Другие и старые лабораторные записи (${legacy.length})</summary><p class="muted">Несопоставленные старые результаты остаются доступны без потери данных.</p>${legacy.map(r=>`<div class="resultrow"><strong>${esc(r.name)}</strong> · ${esc(ruDate(r.date))}<div>${esc(r.value)}</div>${btn('Удалить','delete-result',{pid:p.id,rid:r.id},'btn danger small')}</div>`).join('')}
   ${renderLegacyResultsForm(p,'lab','other')}</details>`;
}
function renderLegacyResultsForm(p,type,sys){
 const scope=`result:${p.id}:${type}:${sys}`;
 const dictionary=type==='lab'?labBySystem:studyBySystem;
 const choices=[...(dictionary[sys]||[]),'__custom'].map(x=>[x,x==='__custom'?'Другое (ввести вручную)':x]);
 return `<div data-draft-scope="${esc(scope)}"><p class="muted">Дополнительная свободная запись (сохраняется в прежнем формате)</p>${select(scope,'name','Название',choices)}${input(scope,'custom','Если другое — уточни название')}${input(scope,'date','Дата',{type:'date',value:today()})}${textarea(scope,'value','Результат / заключение')}${input(scope,'comment','Комментарий')}${btn('Добавить','add-result',{pid:p.id,type,system:sys})}</div>`;
}
const studyFields={
 ecg:[['rhythm','Ритм','rhythm'],['otherRhythm','Если другой ритм','text'],['hr','ЧСС, уд/мин','number'],['comment','Комментарий','textarea']],
 echo:[['ef','ФВЛЖ, %','number'],['comment','Комментарий','textarea']],kg:[['comment','Комментарий','textarea']],holter:[['comment','Краткий результат / комментарий','textarea']],
 pericardium:[['fluid','Жидкость в перикарде, мл','number'],['comment','Комментарий','textarea']],
 pleura:[['right','Жидкость в правой плевре, мл','number'],['left','Жидкость в левой плевре, мл','number'],['comment','Комментарий','textarea']],
 xray:[['comment','Краткий комментарий','textarea']],ct:[['comment','Краткий комментарий','textarea']],
 drain:[['location','Локализация','location'],['drainLabel','Идентификатор дренажа','text'],['volume','Отделяемое, мл','number'],['periodHours','Период измерения, часов','number'],['comment','Комментарий','textarea']],
 gi:[['comment','Заключение / результат','textarea']],renal:[['comment','Заключение / результат','textarea']]
};
function studyForm(p,type,title){
 const scope=`study:${p.id}:${type}`;
 const fields=studyFields[type].map(([key,label,format])=>{
   if(format==='rhythm')return select(scope,key,label,ECG_RHYTHMS.map(x=>[x,x]),'Синусовый');
   if(format==='location')return select(scope,key,label,DRAIN_LOCATIONS.map(x=>[x,x]));
   if(format==='textarea')return textarea(scope,key,label);
   return input(scope,key,label,{type:format,step:'any',min:format==='number'?'0':'',placeholder:type==='drain'&&format==='text'?'Для разных дренажей одной локализации — разные обозначения':''});
 }).join('');
 const records=(p.studies||[]).filter(r=>r.type===type).slice().sort(sortByDateNewest);
 return `<details class="metric" data-panel="study:${esc(p.id)}:${esc(type)}"><summary>${esc(title)} <span class="muted">${records.length?`· ${records.length} запис.`:''}</span></summary>
 <div class="metric-body"><div data-draft-scope="${esc(scope)}">${input(scope,'date',type==='drain'?'Дата измерения':'Дата исследования',{type:'date',value:today()})}${type==='drain'?input(scope,'time','Время измерения',{type:'time'}):''}${fields}<div class="inline-actions">${btn('Сохранить запись','save-study',{pid:p.id,study:type})}${editingStudyId?btn('Отменить правку','cancel-study-edit',{},'btn ghost'):''}</div></div>
 ${records.map(r=>`<div class="resultrow"><div class="row between"><strong>${esc(ruDate(r.date))} ${esc(r.time||'')}</strong><span class="muted">${esc(title)}</span></div>${Object.entries(r).filter(([k,v])=>!['id','type','date','time','createdAt','updatedAt'].includes(k)&&v!==''&&v!=null).map(([k,v])=>`<div class="muted">${esc(studyFields[type].find(f=>f[0]===k)?.[1]||k)}: <strong>${esc(v)}</strong></div>`).join('')}<div class="inline-actions">${btn('Изменить','edit-study',{pid:p.id,rid:r.id,study:type},'btn secondary small')}${btn('Удалить','delete-study',{pid:p.id,rid:r.id},'btn danger small')}</div></div>`).join('')}
 </div></details>`;
}
function renderStudies(p){
 const old=p.results.filter(r=>r.type==='study');
 return `<div class="sectionTitle">Инструментальные исследования</div><p class="muted">Дата исследования и числовые значения автоматически используются в «Динамике».</p>${STUDY_GROUPS.map(group=>`<details class="syscard collapsible" data-panel="study-group:${esc(p.id)}:${esc(group.id)}"><summary class="syshead">${esc(group.name)}</summary>${group.items.map(([type,title])=>studyForm(p,type,title)).join('')}${['gi','renal'].includes(group.id)?renderLegacyResultsForm(p,'study',group.id):''}</details>`).join('')}
 <details class="syscard"><summary class="syshead">Исследования из прежних версий (${old.length})</summary><p class="muted">Старые записи всех систем, включая удалённые из интерфейса группы, сохранены. Их можно просмотреть и удалить вручную.</p>${old.slice().sort(sortByDateNewest).map(r=>`<div class="resultrow"><strong>${esc(r.name)}</strong> · ${esc(ruDate(r.date))}<div>${esc(r.value)}</div>${r.previous?`<div class="muted">Предыдущий: ${esc(r.previous)}</div>`:''}${r.comment?`<div class="muted">${esc(r.comment)}</div>`:''}${btn('Удалить','delete-result',{pid:p.id,rid:r.id},'btn danger small')}</div>`).join('')}</details>`;
}
const roundKeys=['date','time','periodHours','systolic','diastolic',...roundFields.map(f=>f.key),'therapyChanges'];
const weekColumns=['Дата','День ИБ','АД','ЧСС','SpO₂','T°, °C','Диурез, мл','Баланс +/−, мл','ЭКГ / УЗИ плевры / ЭхоКГ / КГ','Изменения терапии'];
const printedStudies=[['ecg','ЭКГ'],['pleura','УЗИ плевры'],['echo','ЭхоКГ'],['kg','КГ']];
function elapsedDays(from,to){
 if(!validDate(from)||!validDate(to))return null;
 const days=(Date.parse(to)-Date.parse(from))/86400000;
 return Number.isInteger(days)&&days>=0?days:null;
}
function operationDate(p){return p.operationDate??p.surgeryDate??p.opDate??'';}
function postopDay(p){return elapsedDays(operationDate(p),today())??'—';}
function weekDates(){
 const monday=new Date(weekAnchor+'T12:00:00');
 monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
 return Array.from({length:5},(_,i)=>{
   const day=new Date(monday);
   day.setDate(day.getDate()+i);
   return dateKey(day);
 });
}
function pressureParts(bp){
 return String(bp??'').match(/^(\d{1,3})\s*\/\s*(\d{1,3})$/)?.slice(1)??['',''];
}
function displayBalance(round){
 const value=roundBalance(round);
 return value===null?'':value>0?'+'+value:String(value);
}
function dailyStudies(p,day){
 const current=(p.studies||[]).filter(r=>r.date===day);
 const old=(p.results||[]).filter(r=>r.type==='study'&&r.date===day);
 return printedStudies.flatMap(([type,label])=>{
   const modern=current.filter(r=>r.type===type).map(r=>r.comment||
     ({ecg:[r.rhythm==='Другой'?r.otherRhythm:r.rhythm,r.hr!==''&&r.hr!=null?'ЧСС '+r.hr:''].filter(Boolean).join(', '),
       echo:r.ef!==''&&r.ef!=null?`ФВ ${r.ef}%`:'',
       pleura:[r.right!==''&&r.right!=null?'справа '+r.right+' мл':'',r.left!==''&&r.left!=null?'слева '+r.left+' мл':''].filter(Boolean).join(', ')})[type]);
   const legacy=old.filter(r=>String(r.name||'').toLowerCase().startsWith(label.toLowerCase())).map(r=>r.comment||r.value);
   return [...modern,...legacy].map(value=>value?`${label}: ${value}`:label);
 }).join(' · ');
}
function dailyTherapy(p,day,rounds){
 const notes=rounds.map(r=>r.therapyChanges).filter(Boolean);
 const actions={add:'Назначено',update:'Изменено',cancelled:'Отменено',completed:'Курс завершён',active:'Возобновлено'};
 const history=(p.therapyHistory||[]).filter(h=>h.effectiveDate===day).map(h=>{
   const entry=h.after||h.before;
   if(!entry)return '';
   const drug=entry.generic||entry.trade;
   return [actions[h.action]||'Изменено',drug,entry.dose,entry.unit,entry.route,entry.frequency].filter(Boolean).join(' ');
 });
 return [...new Set([...notes,...history].filter(Boolean))].join(' · ');
}
function weekTable(p,printing=false){
 const cols=weekColumns.map(v=>`<th scope="col">${v}</th>`).join('');
 const rows=weekDates().map(day=>{
   const rounds=(p?.rounds||[]).filter(r=>r.date===day).sort((a,b)=>String(a.time||'').localeCompare(String(b.time||'')));
   const study=p?dailyStudies(p,day):'';
   const therapy=p?dailyTherapy(p,day,rounds):'';
   const elapsed=p?elapsedDays(p.created,day):null;
   const hospitalDay=elapsed===null?'':elapsed+1;
   const records=printing?[rounds.find(r=>!r.additional)??rounds.at(-1)]:rounds.length?rounds:[null];
   return records.map((r,i)=>{
     const cells=[hospitalDay,r?.bp,r?.hr,r?.spo2,r?.temp,r?.urine,displayBalance(r),i?'':study,i?'':therapy];
     const values=cells.map(v=>`<td><div>${esc(v??'')||(!printing?'—':'')}</div></td>`).join('');
     const edit=!printing?`<td>${r?btn('Изменить','edit-round',{pid:p.id,rid:r.id},'btn secondary small'):''}</td>`:'';
     return `<tr><th scope="row" class="stick-date">${ruDate(day).slice(0,5)}${!printing&&r?.time?` ${esc(r.time)}`:''}</th>${values}${edit}</tr>`;
   }).join('');
 }).join('');
 return `<table class="${printing?'print-table':'round-table'}"><thead><tr>${cols}${printing?'':'<th scope="col">Действие</th>'}</tr></thead><tbody>${rows}</tbody></table>`;
}
function renderRoundsV9(p){
 const scope=`round:${p.id}`;
 editingRoundId = state.drafts[scope]?.editingId || editingRoundId;
 const [systolic,diastolic]=pressureParts(state.drafts[scope]?.bp);
 return `<div class="sectionTitle">Обход пациента</div><div class="card" data-draft-scope="${esc(scope)}"><div class="row between"><strong>${editingRoundId?'Редактирование обхода':'Ежедневный обход'}</strong>${editingRoundId?btn('Отменить','cancel-round-edit',{},'btn ghost small'):''}</div>
 <div class="grid">${input(scope,'date','Дата',{type:'date',value:today()})}${input(scope,'time','Время (если нужно)',{type:'time'})}${input(scope,'systolic','АД верхнее, мм рт. ст.',{type:'number',min:'0',max:'999',value:systolic,placeholder:'120'})}${input(scope,'diastolic','АД нижнее, мм рт. ст.',{type:'number',min:'0',max:'999',value:diastolic,placeholder:'80'})}${roundFields.filter(f=>!['rr','stool'].includes(f.key)).map(f=>input(scope,f.key,f.label,f)).join('')}</div>
 <details data-panel="round-extra:${esc(p.id)}"><summary class="muted">Дополнительные поля обхода</summary><div class="grid">${input(scope,'periodHours','Период учёта жидкости, часы',{type:'number',min:'0',step:'any'})}${roundFields.filter(f=>['rr','stool'].includes(f.key)).map(f=>input(scope,f.key,f.label,f)).join('')}</div></details>
 ${textarea(scope,'therapyChanges','Изменения терапии','Кратко для недельного листа')}
 <div class="inline-actions">${btn('Сохранить обход','add-round',{pid:p.id})}${editingRoundId?'':btn('Добавить отдельное измерение','add-extra-round',{pid:p.id},'btn secondary')}</div><p class="muted">Основная запись обновляется по дате. Чтобы исправить или очистить отдельные значения, открой запись через «Изменить».</p></div>
 <div class="sectionTitle">Еженедельный обзор</div><div class="card"><div class="row between"><div class="grow"><label for="week-anchor">Неделя, содержащая дату</label><input id="week-anchor" type="date" value="${esc(weekAnchor)}"></div>${btn('Сегодня','week-today',{},'btn ghost small')}</div><div class="scroll-table">${weekTable(p)}</div><div class="inline-actions">${btn('Недельный лист A4','open-print',{},'btn secondary')}</div></div>
 <div class="sectionTitle">Все обходы</div>${p.rounds.slice().sort(sortByDateNewest).map(r=>`<div class="resultrow"><span>${esc(ruDate(r.date))} ${esc(r.time||'')} · АД ${esc(r.bp||'—')} · ЧСС ${esc(r.hr??'—')}${r.intake!==''&&r.intake!=null?` · Поступило ${esc(r.intake)} мл`:''}</span><div class="inline-actions">${btn('Изменить','edit-round',{pid:p.id,rid:r.id},'btn secondary small')}${btn('Удалить','delete-round',{pid:p.id,rid:r.id},'btn danger small')}</div></div>`).join('')||'<div class="muted">Записей нет</div>'}`;
}
function renderPrintPlanner(){
 printPatientIds??=new Set(state.patients.slice(0,4).map(p=>String(p.id)));
 const patients=state.patients.filter(p=>printPatientIds.has(String(p.id)));
 printPatientIds=new Set(patients.map(p=>String(p.id)));
 const days=weekDates();
 const sheet=Array.from({length:4},(_,i)=>{
   const p=patients[i];
   return `<section class="print-patient"><div class="print-patient-title"><strong>${i+1}. ${esc(p?.name||(p?'Пациент без имени':'Пациент ___________________'))}</strong><span>Палата ${esc(p?.ward||'_____')}${p?.diagnosis?` · ${esc(p.diagnosis)}`:''}</span></div>${weekTable(p,true)}</section>`;
 }).join('');
 const choices=state.patients.map(p=>`<label class="checkline"><input type="checkbox" data-print-patient value="${esc(p.id)}" ${printPatientIds.has(String(p.id))?'checked':''}>${esc(p.name||'Пациент без имени')}${p.ward?` · палата ${esc(p.ward)}`:''}</label>`).join('');
 return `<div class="print-controls"><div class="row between"><div class="big">Недельный лист A4</div>${btn('← Пациенты','page',{page:'patients'},'btn ghost')}</div><div class="card"><label for="print-week">Неделя, содержащая дату</label><input id="print-week" type="date" value="${esc(weekAnchor)}"><p class="muted">Понедельник — пятница. Выбери до четырёх пациентов. Свободные блоки можно заполнить от руки. Для показателей берётся основной обход за день, при его отсутствии — последнее дополнительное измерение. Длинные записи на печати сокращаются, полный текст доступен в карточке.</p>${choices}<div class="inline-actions">${btn('Скачать Word (.docx)','word-week')}${btn('Печать / сохранить PDF','print-week',{},'btn secondary')}</div></div></div>
 <div class="sheet-scroll"><article class="print-sheet" aria-label="Предпросмотр листа A4"><h2>Недельный лист наблюдения</h2><p class="print-week">${ruDate(days[0])} – ${ruDate(days[4])}</p>${sheet}</article></div>`;
}
function renderPatientTasks(p){
 const scope=`task:${p.id}`;
 const tasks=state.tasks.filter(t=>String(t.pid)===String(p.id)).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 return `<div class="sectionTitle">Задачи и назначения к выполнению</div><div class="card">
 ${tasks.map(t=>`<div class="resultrow"><label class="checkline"><input type="checkbox" data-toggle-task="${esc(t.id)}" ${t.done?'checked':''}><span>${esc(t.title)} · ${esc(ruDate(t.date))}</span></label></div>`).join('')}
 <div data-draft-scope="${esc(scope)}">${input(scope,'title','Что назначить',{placeholder:'Например, контроль ЭхоКГ'})}${input(scope,'date','Дата',{type:'date',value:today()})}<div class="inline-actions">${btn('Добавить в календарь','add-task',{pid:p.id})}</div></div></div>`;
}
function renderDocuments(p){
 const scope=`document:${p.id}`;
 return `<div class="sectionTitle">Документы</div><div class="card" data-draft-scope="${esc(scope)}">
 <strong>${editingDocumentId?'Редактировать документ':'Новый документ'}</strong>
 ${input(scope,'title','Название',{placeholder:'Например, послеоперационный дневник'})}
 ${input(scope,'date','Дата документа',{type:'date',value:today()})}${textarea(scope,'text','Текст / черновик')}
 <div class="inline-actions">${btn('Сохранить документ','save-document',{pid:p.id})}${editingDocumentId?btn('Отменить','cancel-document',{pid:p.id},'btn ghost'):''}</div></div>
 ${p.documents.slice().sort(sortByDateNewest).map(d=>`<details class="card"><summary><strong>${esc(d.title)}</strong> · ${esc(ruDate(d.date))}</summary><p class="document-text">${esc(d.text)}</p><div class="inline-actions">${btn('Изменить','edit-document',{pid:p.id,rid:d.id},'btn secondary small')}${btn('Удалить','delete-document',{pid:p.id,rid:d.id},'btn danger small')}</div></details>`).join('')||'<p class="muted">Документов пока нет.</p>'}`;
}
function saveDocument(pid){
 const p=getPatient(pid),scope=`document:${pid}`;
 const values=draftValues(scope,['title','date','text']);
 if(!p||!values)return;
 if(!values.title||!validDate(values.date)){msg('Укажи название и дату документа');return;}
 const document=p.documents.find(d=>d.id===editingDocumentId);
 if(document)Object.assign(document,values);
 else p.documents.push({id:id('doc'),...values});
 editingDocumentId=null;
 delete state.drafts[scope];
 const ok=persist();
 render();msg(ok?'Документ сохранён':'Не удалось сохранить документ');
}
function editDocument(pid,rid){
 const document=getPatient(pid)?.documents.find(d=>d.id===rid);
 if(!document)return;
 const scope=`document:${pid}`;
 editingDocumentId=rid;
 state.drafts[scope]={title:document.title,date:document.date,text:document.text};
 render();revealScope(scope);
}
function renderDynamics(){
 const p=getPatient(graphPatient)||state.patients[0];
 if(!p)return '<div class="big">Динамика</div><div class="card empty">Сначала добавь пациента.</div>';
 const groups=seriesForPatient(p), groupLabels=[['round','Обход'],['exam','Осмотр по системам'],['lab','Лаборатория'],['study','Инструментальные исследования']];
 const all=groupLabels.flatMap(([key])=>(groups[key]||[]).map(s=>({...s,source:key,uid:key+'::'+s.key})));
 const active=all.filter(s=>graphSelection.has(s.uid));
 function check(s){return `<label class="graph-choice"><input type="checkbox" data-graph-series="${esc(s.uid)}" ${graphSelection.has(s.uid)?'checked':''}><span>${esc(s.label)} <small>${esc(s.unit||'ед. не указана')} · ${s.points.length}</small></span></label>`;}
 const choices=groupLabels.map(([key,label])=>{
  const list=groups[key]||[];if(!list.length)return '';
  const body=key==='lab'?LAB_GROUPS.map(g=>{
    const records=g.metrics.flatMap(mid=>list.filter(s=>s.key.split('|')[0]===mid));
    return records.length?`<details class="metric" data-panel="plot-lab:${g.id}"><summary>${esc(g.name)} · ${records.length}</summary><div class="graph-options">${records.map(s=>check({...s,uid:key+'::'+s.key})).join('')}</div></details>`:'';
  }).join('')+`<div class="graph-options">${list.filter(s=>!LAB_BY_ID[s.key.split('|')[0]]).map(s=>check({...s,uid:key+'::'+s.key})).join('')}</div>`:
  `<div class="graph-options">${list.map(s=>check({...s,uid:key+'::'+s.key})).join('')}</div>`;
  return `<details class="syscard collapsible" data-panel="plot-source:${key}" ${key==='lab'?'open':''}><summary class="syshead">${esc(label)} (${list.length})</summary>${body}</details>`;
 }).join('');
 return `<div class="big">Динамика</div><p class="muted">Можно отметить несколько показателей, даже из разных разделов. Для лаборатории порядок групп совпадает с вкладкой пациента.</p><label>Пациент</label><select id="graph-patient">${state.patients.map(x=>`<option value="${esc(x.id)}" ${p.id===x.id?'selected':''}>${esc(x.name||'Пациент без имени')}</option>`).join('')}</select>
 <div class="inline-actions">${btn('Снять выделение','graph-clear',{},'btn ghost small')}<span class="muted">Выбрано: ${active.length}</span></div>
 ${choices||'<div class="card empty">Измерений пока нет.</div>'}
 <div class="card"><strong>Совмещённый график</strong>${multiPlot(active)}
 ${active.map(s=>`<details class="metric"><summary>${esc(s.label)} (${s.points.length})</summary>${s.points.map(v=>`<div class="resultrow">${esc(ruDate(v.date))} — <strong>${esc(v.n)} ${esc(s.unit)}</strong>${v.meta?` <span class="muted">${esc(v.meta)}</span>`:''}</div>`).join('')}</details>`).join('')}</div>`;
}

function normalizeDrug(s){return String(s||'').toLocaleLowerCase('ru').replace(/\s+/g,' ').trim();}
function drugChoices(){return [...BUILTIN_DRUGS,...(state.drugCatalog||[]),...state.libraryDrugs];}
function categorizeDrug(name){
 const needle=normalizeDrug(name);if(!needle)return '';
 const matches=drugChoices().filter(d=>[d.generic,d.trade].some(x=>normalizeDrug(x)===needle));
 return matches.length===1?matches[0].category||'':'';
}
const therapyFields=['generic','trade','category','categoryCustom','dose','unit','form','route','frequency','schedule','startDate','endDate','status','comment','reason','changedOn'];
function therapyEvent(p,existing,replacement,action='update',source='manual'){
 p.therapyHistory.push({id:id('th'),appointmentId:replacement?.id||existing?.id,action,effectiveDate:replacement?.changedOn||today(),changedAt:new Date().toISOString(),source,before:existing?structuredClone(existing):null,after:replacement?structuredClone(replacement):null});
}
function therapyAt(p,date){
 // Для старых записей без журнала их актуальное состояние видимо только сегодня.
 const out=new Map();
 const events=p.therapyHistory.slice().sort((a,b)=>String(a.effectiveDate||'').localeCompare(String(b.effectiveDate||''))||String(a.changedAt||'').localeCompare(String(b.changedAt||'')));
 for(const ev of events)if(ev.effectiveDate<=date){if(ev.after)out.set(ev.appointmentId,ev.after);else out.delete(ev.appointmentId);}
 return [...out.values()].filter(x=>x.status==='active'||x.status==='planned_stop');
}
function therapySource(p,token){
 if(token.startsWith('import:'))return p.therapySnapshots.find(s=>s.id===token.slice(7))?.items||[];
 if(token.startsWith('date:'))return therapyAt(p,token.slice(5));
 return [];
}
function compareTherapies(a,b){
 // Безопасное сопоставление только по устойчивому ID или однозначному МНН+путь+форма.
 const seen=new Set(),out=[];
 function matching(x){
  if(x.id){const f=a.find(z=>z.id===x.id);if(f)return f;}
  const key=normalizeDrug(x.generic)+'|'+normalizeDrug(x.form)+'|'+normalizeDrug(x.route);
  if(!normalizeDrug(x.generic)||!normalizeDrug(x.form)||!normalizeDrug(x.route))return null;
  const hits=a.filter(z=>normalizeDrug(z.generic)+'|'+normalizeDrug(z.form)+'|'+normalizeDrug(z.route)===key);
  return hits.length===1?hits[0]:null;
 }
 for(const next of b){const prev=matching(next);if(prev)seen.add(prev);const diff=prev?['dose','unit','route','frequency','schedule','startDate','endDate','status','form'].filter(k=>String(prev[k]||'')!==String(next[k]||'')):[];out.push({name:next.generic||next.trade||'Без названия',status:!prev?'Новое назначение':diff.length?'Изменено: '+diff.join(', '):'Без изменений',uncertain:!next.generic||!next.form||!next.route});}
 for(const prev of a)if(!seen.has(prev))out.push({name:prev.generic||prev.trade||'Без названия',status:'Отсутствует во втором наборе',uncertain:!prev.generic||!prev.form||!prev.route});
 return out;
}
function therapyWarnings(p){
 const warnings=[];
 for(const x of p.therapy.filter(x=>x.status==='active')){
  const missing=[['generic','МНН'],['dose','доза'],['unit','единица'],['route','путь введения'],['frequency','кратность']].filter(([k])=>!String(x[k]||'').trim());
  if(missing.length)warnings.push(`${x.generic||x.trade||'Назначение'}: не заполнены поля ${missing.map(x=>x[1]).join(', ')}.`);
 }
 const indexed=new Map();
 for(const d of p.therapy.filter(x=>x.status==='active'&&normalizeDrug(x.generic))){const k=[normalizeDrug(d.generic),normalizeDrug(d.form),normalizeDrug(d.route)].join('|');const prev=indexed.get(k);if(prev)warnings.push(`Возможный дубль: «${d.generic}» (проверь препараты и назначения вручную).`);else indexed.set(k,d);}
 return warnings;
}
function renderTherapy(p){
 const scope=`therapy:${p.id}`;
 const snapshotOptions=[...p.therapySnapshots.map(x=>[`import:${x.id}`,`Импорт: ${x.label} · ${ruDate(x.date)}`]), ...[...new Set([today(),...p.therapyHistory.map(h=>h.effectiveDate).filter(validDate)])].sort().reverse().map(d=>[`date:${d}`,`История на ${ruDate(d)}`])];
 const a=compareA||snapshotOptions.at(-1)?.[0]||'',b=compareB||snapshotOptions[0]?.[0]||'';
 const report=a&&b?compareTherapies(therapySource(p,a),therapySource(p,b)):[];
 const warnings=therapyWarnings(p);
 return `<div class="sectionTitle">Терапия</div><div class="card"><strong>${editingTherapyId?'Изменить назначение':'Новое назначение'}</strong>
 <div data-draft-scope="${esc(scope)}"><div class="ref-picker"><label>Препарат из библиотеки (необязательно)</label><select id="therapy-library"><option value="">Выберите карточку</option>${state.libraryDrugs.map(x=>`<option value="${esc(x.id)}">${esc(x.trade||x.generic)}${x.generic&&x.trade?' · '+esc(x.generic):''}</option>`).join('')}</select>${btn('Подставить из библиотеки','therapy-pick-library',{},'btn small secondary')}</div><label>МНН или торговое наименование — поиск по справочнику</label><input data-key="generic" list="drug-names" value="${draft(scope,'generic')}" placeholder="МНН"><datalist id="drug-names">${drugChoices().map(x=>`<option value="${esc(x.generic||x.trade)}"></option>`).join('')}</datalist>
 ${input(scope,'trade','Торговое наименование')}
 ${select(scope,'category','Группа',[['','Без группы'],...THERAPY_GROUPS.map(x=>[x,x]),...([...new Set((state.drugCatalog||[]).map(x=>x.category))].filter(x=>x&&!THERAPY_GROUPS.includes(x)).map(x=>[x,x])),['__custom','Своя группа']])}
 ${input(scope,'categoryCustom','Если своя группа — введи название')}${btn('Подсказать группу по точному названию','suggest-category',{},'btn small secondary')}
 <div class="grid">${input(scope,'dose','Доза')}${input(scope,'unit','Единица измерения')}${input(scope,'form','Лекарственная форма')}${input(scope,'route','Путь введения')}${input(scope,'frequency','Кратность')}${input(scope,'schedule','Расписание')}${input(scope,'startDate','Начало',{type:'date',value:today()})}${input(scope,'endDate','Окончание',{type:'date'})}${input(scope,'changedOn','Дата изменения терапии',{type:'date',value:today()})}</div>
 ${select(scope,'status','Статус',THERAPY_STATUSES,'active')}${input(scope,'reason','Причина отмены / завершения (если есть)')}${textarea(scope,'comment','Комментарий')}
 <div class="inline-actions">${btn(editingTherapyId?'Сохранить изменения':'Добавить назначение','save-therapy',{pid:p.id})}${editingTherapyId?btn('Отменить редактирование','cancel-therapy-edit',{},'btn ghost'):''}</div></div></div>
 <div class="sectionTitle">Текущая терапия</div>${[...new Set([...THERAPY_GROUPS,...p.therapy.map(x=>x.category||'Без группы')])].map(cat=>{
  const items=p.therapy.filter(x=>(x.category||'Без группы')===cat&&['active','planned_stop'].includes(x.status));
  if(!items.length)return '';
  return `<details class="syscard collapsible" open><summary class="syshead">${esc(cat)} · ${items.length}</summary>${items.map(x=>`<div class="resultrow"><strong>${esc(x.generic||x.trade||'Без названия')}</strong>${x.trade?`<div class="muted">${esc(x.trade)}</div>`:''}<div>${esc([x.dose,x.unit,x.form,x.route,x.frequency,x.schedule].filter(Boolean).join(' · '))}</div><div class="muted">С ${esc(x.startDate?ruDate(x.startDate):'—')} · ${esc(THERAPY_STATUSES.find(v=>v[0]===x.status)?.[1]||x.status)}</div><div class="inline-actions">${x.libraryId?btn('PDF инструкции','library-open',{rid:x.libraryId},'btn ghost small'):''}${btn('Изменить','edit-therapy',{pid:p.id,rid:x.id},'btn secondary small')}${btn('Отменить','finish-therapy',{pid:p.id,rid:x.id,status:'cancelled'},'btn danger small')}${btn('Завершить курс','finish-therapy',{pid:p.id,rid:x.id,status:'completed'},'btn ghost small')}</div></div>`).join('')}</details>`;
 }).join('')||'<div class="muted">Активных назначений нет.</div>'}
 <details class="card"><summary><strong>Архив и журнал изменений (${p.therapyHistory.length})</strong></summary>${p.therapy.filter(x=>['cancelled','completed'].includes(x.status)).map(x=>`<div class="resultrow"><strong>${esc(x.generic||x.trade)}</strong> · ${esc(x.status)} ${btn('Возобновить','finish-therapy',{pid:p.id,rid:x.id,status:'active'},'btn secondary small')}</div>`).join('')}
 ${p.therapyHistory.slice().reverse().map(h=>`<div class="resultrow"><strong>${esc(formatDateTime(h.changedAt))}</strong> · ${esc(h.action)} · ${esc(h.after?.generic||h.before?.generic||h.after?.trade||h.before?.trade||'Назначение')}<div class="muted">Действует с ${esc(ruDate(h.effectiveDate))} · источник ${esc(h.source||'ручной')}</div><details><summary class="muted">Изменения (старое → новое)</summary><pre class="event-diff">${esc(JSON.stringify(h.before,null,2))}\n→\n${esc(JSON.stringify(h.after,null,2))}</pre></details></div>`).join('')}</details>
 <details class="card" open><summary><strong>Сравнение двух дат / импортов</strong></summary><p class="muted">Сравниваются версии назначений из журнала либо вручную подтверждённые импортированные наборы.</p>
 <label>Первый набор</label><select id="compare-a">${snapshotOptions.map(([k,n])=>`<option value="${esc(k)}" ${k===a?'selected':''}>${esc(n)}</option>`).join('')}</select>
 <label>Второй набор</label><select id="compare-b">${snapshotOptions.map(([k,n])=>`<option value="${esc(k)}" ${k===b?'selected':''}>${esc(n)}</option>`).join('')}</select>
 ${report.map(r=>`<div class="resultrow"><strong>${esc(r.name)}</strong><div class="muted">${esc(r.status)}${r.uncertain?' · требует ручного сопоставления':''}</div></div>`).join('')||'<p class="muted">Недостаточно данных для сравнения.</p>'}</details>
 <details class="card" open><summary><strong>Импорт таблицы Excel или CSV</strong></summary><p class="muted">Импорт выполняется только после предварительного просмотра и подтверждения. Снимок не заменяет действующие назначения.</p>
 <div class="inline-actions">${btn('Импорт назначений','choose-therapy-file',{kind:'therapy'},'btn secondary small')}${btn('Импорт справочника','choose-therapy-file',{kind:'catalog'},'btn ghost small')}</div>${renderImportStage(p)}</details>
 <details class="card"><summary><strong>Предупреждения / проверка заполнения</strong></summary><p class="muted">Проверяются только незаполненные поля и возможные точные дубли. Лекарственные взаимодействия, противопоказания, коррекция доз при нарушениях функции органов и данные ГРЛС не проверяются: отсутствует валидированная база правил.</p>${warnings.map(s=>`<div class="alert">${esc(s)}</div>`).join('')||'<div class="muted">Включённых правил, выявивших проблему, нет. Это не означает, что терапия безопасна.</div>'}</details>`;
}
function renderImportStage(p){
 if(!importStage)return '';
 const sheet=importStage.sheets[importStage.index||0];if(!sheet)return '';
 const row=sheet.rows[0]||[];const scope='importmap';
 const fields=importKind==='catalog'?[['generic','МНН'],['trade','Торговое название'],['category','Группа']]:[['generic','МНН'],['trade','Торговое название'],['dose','Доза'],['unit','Единица'],['form','Форма'],['route','Путь введения'],['frequency','Кратность'],['schedule','Расписание'],['category','Группа']];
 const choices=[['','— не импортировать —'], ...row.map((v,i)=>[i,String(v||'Столбец '+(i+1)).slice(0,70)])];
 return `<div class="resultrow"><strong>${esc(importStage.filename)}</strong>${select('importsheet','sheet','Лист',importStage.sheets.map((s,i)=>[i,s.name]),String(importStage.index||0))}<div data-draft-scope="${scope}">${fields.map(([k,name])=>select(scope,k,name,choices, row.findIndex(v=>String(v).toLowerCase().includes(name.toLowerCase().split(' ')[0]))>=0?row.findIndex(v=>String(v).toLowerCase().includes(name.toLowerCase().split(' ')[0])):'' )).join('')}${importKind==='therapy'?input(scope,'date','Дата набора назначений',{type:'date',value:today()}):''}
 <div class="muted">Предпросмотр: ${sheet.rows.length-1} строк. Первые пять:</div><div class="scroll-table"><table class="round-table"><thead><tr>${row.map(v=>`<th>${esc(v)}</th>`).join('')}</tr></thead><tbody>${sheet.rows.slice(1,6).map(r=>`<tr>${row.map((_,i)=>`<td>${esc(r[i]||'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
 <div class="inline-actions">${btn('Подтвердить импорт набора','confirm-sheet',{pid:p.id},'btn secondary')}${btn('Отменить','cancel-sheet',{},'btn ghost')}</div></div></div>`;
}

function addPatient() {
  const pid=id('p');
  state.patients.push({ id:pid, name:'', ward:'', diagnosis:'', active:true, created:today(), exam:{}, rounds:[], results:[], studies:[], therapy:[], therapyHistory:[], therapySnapshots:[], notes:'', systemNotes:{} });
  selected=pid;graphPatient=pid;patientTab='walk';editingRoundId=null;weekAnchor=today();changed();persist();render();
}
function addRound(pid,additional=false) {
  const p=getPatient(pid);if(!p)return;
  const scope=`round:${pid}`;
  const values=draftValues(scope,roundKeys);if(!values)return;
  if(!validDate(values.date)){msg('Укажи дату обхода');return;}
  if(!roundFields.some(x=>values[x.key])&&!values.systolic&&!values.diastolic&&!values.therapyChanges){
    msg('Заполни показатель или укажи изменение терапии');return;
  }
  values.balance=values.balance.replace(/^−/,'-');
  if(values.balance&&numeric(values.balance)===null){msg('Укажи баланс числом со знаком');return;}
  if(Boolean(values.systolic)!==Boolean(values.diastolic)){msg('Укажи оба значения АД');return;}
  if(values.periodHours&&Number(values.periodHours)<=0){msg('Период должен быть положительным');return;}
  if(additional&&!values.time){msg('Для дополнительного измерения укажи время');return;}
  const {systolic,diastolic,...record}=values;
  record.bp=systolic?`${systolic}/${diastolic}`:'';
  const old=editingRoundId?p.rounds.find(x=>x.id===editingRoundId):(!additional?p.rounds.find(x=>x.date===record.date&&!x.additional):null);
  if(old){
    const update=editingRoundId?record:Object.fromEntries(Object.entries(record).filter(([,value])=>value!==''));
    Object.assign(old,update);
  }else p.rounds.push({id:id('d'),...record,additional});
  weekAnchor=values.date;
  editingRoundId=null;delete state.drafts[`round:${pid}`];changed();const ok=persist();render();msg(ok?'Обход сохранён':'Сохранение не удалось; экспортируй текущие данные');
}
function addResult(pid,type,system) {
  const p=getPatient(pid); if(!p)return;
  const scope=`result:${pid}:${type}:${system}`;
  const data=draftValues(scope,['name','custom','date','value','previous','flag','comment']);
  if(!data)return;
  if(!data.value) { msg('Введи результат или заключение'); return; }
  if(data.name==='__custom'&&!data.custom) { msg('Введи название показателя'); return; }
  p.results.push({id:id('r'),type,system,name:data.name==='__custom'?data.custom:data.name,date:data.date||today(),value:data.value,previous:data.previous,flag:data.flag,comment:data.comment});
  delete state.drafts[scope]; changed(); persist(); render(); msg('Результат добавлен');
}
function revealScope(scope){
 const el=[...app.querySelectorAll('[data-draft-scope]')].find(x=>x.dataset.draftScope===scope);
 if(!el)return;
 let parent=el.closest('details');while(parent){parent.open=true;parent=parent.parentElement?.closest('details');}
 el.scrollIntoView({block:'center',behavior:'instant'});
}
function saveExam(pid){
 const p=getPatient(pid);if(!p)return;
 const time=p.examDate||localDateTime();
 const existing=p.examHistory.find(x=>x.date===time);
 if(existing){existing.exam=structuredClone(p.exam);existing.updatedAt=new Date().toISOString();}
 else p.examHistory.push({id:id('ex'),date:time,exam:structuredClone(p.exam),createdAt:new Date().toISOString()});
 changed();persist();render();msg('Осмотр на дату сохранён');
}
function editRound(pid,rid){
 const p=getPatient(pid),r=p?.rounds.find(x=>x.id===rid);if(!r)return;
 editingRoundId=rid;state.drafts[`round:${pid}`]=Object.fromEntries(roundKeys.map(k=>[k,r[k]??'']));
 const [systolic,diastolic]=pressureParts(r.bp);
 Object.assign(state.drafts[`round:${pid}`],{editingId:rid,systolic,diastolic,balance:roundBalance(r)??''});
 weekAnchor=r.date||today();render();revealScope(`round:${pid}`);
}
function saveLab(pid,mid){
 const p=getPatient(pid),metric=LAB_BY_ID[mid];if(!p||!metric)return;
 const scope=`lab:${pid}:${mid}`;
 const d=draftValues(scope,['date','time','value','unit','method','specimen','comment']);if(!d)return;
 const val=numeric(d.value);
 if(val===null||(!metric.allowNegative&&val<0)){msg('Введите допустимый числовой результат');return;}
 if(!validDate(d.date)){msg('Укажи дату исследования');return;}
 const unit=metric.unit||d.unit;if(!unit&&mid!=='inr'&&mid!=='ph'){msg('Не указана единица измерения');return;}
 const ref=labReference(mid);const hasLimits=ref.low!==''&&ref.low!=null||ref.high!==''&&ref.high!=null;
 // Настройки референса применяются только при точном совпадении метода/биоматериала.
 const matched=hasLimits&&ref.method&&ref.specimen&&ref.method===d.method&&ref.specimen===d.specimen&&(!ref.sex||ref.sex===p.sex);
 const entry={type:'lab',metricId:mid,system:LAB_GROUPS.find(g=>g.metrics.includes(mid))?.id||'other',name:metric.name,
  date:d.date,time:d.time,numericValue:val,value:String(val),unit,method:d.method,specimen:d.specimen,
  comment:d.comment,referenceSnapshot:matched?{low:ref.low,high:ref.high,method:ref.method,specimen:ref.specimen,sex:ref.sex||'',capturedAt:new Date().toISOString()}:null};
 let old=editingLabId?p.results.find(x=>x.id===editingLabId):null;
 if(old&&legacyMetricId(old)!==mid)old=null;
 if(old){Object.assign(old,entry,{updatedAt:new Date().toISOString()});}
 else p.results.push({id:id('r'),createdAt:new Date().toISOString(),...entry});
 editingLabId=null;delete state.drafts[scope];changed();persist();render();msg('Лабораторный результат сохранён');
}
function editLab(pid,rid,mid){
 const p=getPatient(pid),r=p?.results.find(x=>x.id===rid);if(!r)return;
 const scope=`lab:${pid}:${mid}`;const parsed=parseNumeric(r.value);
 state.drafts[scope]={date:r.date||today(),time:r.time||'',value:String(r.numericValue??parsed?.n??''),unit:r.unit||parsed?.unit||'',method:r.method||'',specimen:r.specimen||LAB_BY_ID[mid]?.specimen||'',comment:r.comment||''};
 editingLabId=rid;render();revealScope(scope);
}
function saveLabRef(mid){
 const scope=`labref:${mid}`,d=draftValues(scope,['low','high','method','specimen','sex']);if(!d)return;
 const lo=numeric(d.low),hi=numeric(d.high);
 if((d.low!==''&&lo===null)||(d.high!==''&&hi===null)||(lo!==null&&hi!==null&&lo>hi)){msg('Некорректные границы референса');return;}
 state.labRefs[mid]={...d,updatedAt:new Date().toISOString()};changed();persist();updateLabRangePreview(`lab:${selected}:${mid}`,mid);msg('Референс сохранён для будущих результатов');
}
function saveStudy(pid,type){
 const p=getPatient(pid);if(!p||!studyFields[type])return;
 const scope=`study:${pid}:${type}`,keys=['date','time',...studyFields[type].map(x=>x[0])];
 const d=draftValues(scope,keys);if(!d)return;
 if(!validDate(d.date)){msg('Нужна дата исследования');return;}
 if(type==='drain'&&!d.drainLabel){msg('Назови дренаж для различения нескольких дренажей одной локализации');return;}
 for(const [key,label,format] of studyFields[type])if(format==='number'&&d[key]!==''&&(numeric(d[key])===null||Number(d[key])<0)){msg('Некорректное значение: '+label);return;}
 if(type==='ecg'&&d.rhythm==='Другой'&&!d.otherRhythm){msg('Укажи другой ритм');return;}
 if(!studyFields[type].some(([k])=>String(d[k]||'').trim())&&!['xray','ct','kg'].includes(type)){msg('Заполни хотя бы одно поле');return;}
 const normalized={};for(const [key,,format] of studyFields[type])normalized[key]=format==='number'?(d[key]===''?'':numeric(d[key])):d[key];
 const fields={type,date:d.date,time:d.time||'',...normalized};
 const existing=editingStudyId?p.studies.find(x=>x.id===editingStudyId&&x.type===type):null;
 if(existing){Object.assign(existing,fields,{updatedAt:new Date().toISOString()});}
 else p.studies.push({id:id('s'),createdAt:new Date().toISOString(),...fields});
 editingStudyId=null;delete state.drafts[scope];changed();persist();render();msg('Исследование сохранено');
}
function editStudy(pid,rid,type){
 const p=getPatient(pid),r=p?.studies.find(x=>x.id===rid&&x.type===type);if(!r)return;
 editingStudyId=rid;const scope=`study:${pid}:${type}`;
 state.drafts[scope]=Object.fromEntries(['date','time',...studyFields[type].map(f=>f[0])].map(k=>[k,r[k]??'']));render();revealScope(scope);
}
function saveTherapy(pid){
 const p=getPatient(pid),scope=`therapy:${pid}`,d=draftValues(scope,therapyFields);if(!p||!d)return;
 if(!d.generic&&!d.trade){msg('Укажи препарат');return;}
 if(!validDate(d.changedOn)){msg('Укажи дату изменения');return;}
 if(!THERAPY_STATUSES.some(x=>x[0]===d.status)){msg('Выбери статус');return;}
 if(d.category==='__custom')d.category=d.categoryCustom.trim();
 const prev=editingTherapyId?p.therapy.find(x=>x.id===editingTherapyId):null;
 const next={...(prev||{}),...d,id:prev?.id||id('med'),libraryId:state.drafts[scope]?.libraryId||prev?.libraryId||'',category:d.category||'Без группы',updatedAt:new Date().toISOString(),source:'manual'};
 if(prev){const before=structuredClone(prev);Object.assign(prev,next);therapyEvent(p,before,next,'update');}
 else {p.therapy.push(next);therapyEvent(p,null,next,'add');}
 editingTherapyId=null;delete state.drafts[scope];changed();persist();render();msg('Назначение сохранено');
}
function editTherapy(pid,rid){
 const p=getPatient(pid),r=p?.therapy.find(x=>x.id===rid);if(!r)return;
 editingTherapyId=rid;state.drafts[`therapy:${pid}`]=Object.fromEntries(therapyFields.map(k=>[k,r[k]??'']));render();revealScope(`therapy:${pid}`);
}
function finishTherapy(pid,rid,newStatus){
 const p=getPatient(pid),r=p?.therapy.find(x=>x.id===rid);if(!r)return;
 const name=r.generic||r.trade;
 if(!confirm(`Изменить статус назначения «${name}»?`))return;
 const reason=prompt('Причина (необязательно):','');if(reason===null)return;
 const before=structuredClone(r);
 if(['completed','cancelled'].includes(newStatus))r.endDate=today();
 r.status=newStatus;r.reason=reason;r.changedOn=today();r.updatedAt=new Date().toISOString();
 therapyEvent(p,before,r,newStatus);changed();persist();render();
}
function importMapped(pid){
 const p=getPatient(pid),sheet=importStage?.sheets[importStage.index||0];if(!p||!sheet)return;
 const keys=importKind==='catalog'?['generic','trade','category']:['generic','trade','dose','unit','form','route','frequency','schedule','category'];
 const data=draftValues('importmap',importKind==='catalog'?keys:[...keys,'date']);if(!data)return;
 if(data.generic===''&&data.trade===''){msg('Сопоставь столбец с МНН или торговым наименованием');return;}
 const rows=sheet.rows.slice(1).filter(r=>r.some(x=>String(x||'').trim())).map(r=>Object.fromEntries(keys.map(k=>[k,data[k]!==''?String(r[Number(data[k])]??'').trim():'']))).filter(x=>x.generic||x.trade);
 if(!rows.length){msg('Не обнаружены назначения в сопоставленных столбцах');return;}
 if(!confirm(`Подтвердить импорт ${rows.length} строк из листа «${sheet.name}»? Текущая терапия не будет перезаписана.`))return;
 if(importKind==='catalog'){
   state.drugCatalog=[...(state.drugCatalog||[]),...rows.map((x,i)=>({...x,id:id('drug'),source:'user',importedAt:new Date().toISOString()}))];
 }else{
   if(!validDate(data.date)){msg('Укажи дату набора');return;}
   p.therapySnapshots.push({id:id('snap'),date:data.date,label:`${importStage.filename} — ${sheet.name}`,items:rows.map((x,i)=>({...x,id:id('imp'),status:'active',source:'import'})),importedAt:new Date().toISOString()});
 }
 importStage=null;delete state.drafts.importmap;changed();const ok=persist();render();msg(ok?'Набор импортирован; активная терапия не изменена':'Сохранение не удалось; экспортируй данные');
}

function addTask(pid) {
  const scope=pid?`task:${pid}`:'task';
  const d=draftValues(scope,pid?['title','date']:['title','date','pid']); if(!d)return;
  if(!d.title) { msg('Введи название задачи'); return; }
  state.tasks.push({id:id('t'),title:d.title,date:d.date||today(),pid:pid||d.pid,done:false});
  delete state.drafts[scope]; changed(); persist(); render();
}
function addEvent() {
  const d=draftValues('event',['title','date','pid']); if(!d)return;
  if(!d.title) { msg('Введи название события'); return; }
  const date=d.date||today();
  state.events.push({id:id('e'),title:d.title,date,pid:d.pid});
  selectedCalendarDate=date; calendarMonth=new Date(Number(date.slice(0,4)),Number(date.slice(5,7))-1,1);
  delete state.drafts.event; changed(); persist(); render();
}
function removePatient(pid) {
  const p=getPatient(pid); if(!p)return;
  const linked = state.tasks.filter(t=>String(t.pid)===pid).length + state.events.filter(t=>String(t.pid)===pid).length;
  if(!confirm(`Удалить пациента «${p.name||'Без имени'}», все обходы, результаты и ${linked} связанных задач/событий? Отменить действие нельзя.`))return;
  state.patients=state.patients.filter(x=>String(x.id)!==pid);
  state.tasks=state.tasks.filter(x=>String(x.pid)!==pid);
  state.events=state.events.filter(x=>String(x.pid)!==pid);
  for (const key of Object.keys(state.drafts)) if(key===`round:${pid}`||key===`therapy:${pid}`||key===`document:${pid}`||key===`task:${pid}`||key.startsWith(`result:${pid}:`)||key.startsWith(`lab:${pid}:`)||key.startsWith(`study:${pid}:`))delete state.drafts[key];
  selected=null; changed(); persist(); render();
}
function removeItem(kind,rid) {
  if(!confirm('Удалить эту запись?'))return;
  if(kind==='task') state.tasks=state.tasks.filter(x=>String(x.id)!==rid);
  else if(kind==='event') state.events=state.events.filter(x=>String(x.id)!==rid);
  else return;
  changed(); persist(); render();
}
function download(name,content,contentType) {
  const href=URL.createObjectURL(new Blob([content],{type:contentType}));
  const a=document.createElement('a');a.href=href;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
}
function exportData() { persist(); download(`ordinator-backup-${today()}.json`,createBackup(state),'application/json;charset=utf-8'); }
function rawBackup() {
  let source;
  try { source=localStorage.getItem(STORAGE_KEY); } catch(e) { msg('Невозможно прочитать хранилище'); return; }
  if(source===null) { msg('Старых данных в хранилище нет'); return; }
  download(`ordinator-raw-${today()}.txt`,source,'text/plain;charset=utf-8');
}
async function importData(file) {
  if(!file)return;
  if(file.size>10*1024*1024) { alert('Файл больше 10 МБ — импорт отменён.'); return; }
  try {
    const replacement=readBackup(await file.text());
    const syncNote = syncMeta ? ' Если подключена общая копия, восстановленные данные будут синхронизированы.' : '';
    if(!confirm(`Заменить все текущие данные? В копии: пациентов — ${replacement.patients.length}, задач — ${replacement.tasks.length}, событий — ${replacement.events.length}. Создай резервную копию текущих данных перед продолжением.`+syncNote))return;
    if (syncBusy) throw new Error('Подожди завершения синхронизации и попробуй снова.');
    installSnapshot(replacement, syncMeta && {...syncMeta, dirty: true});
    storageError=null; updateStorageAlert();
    status.textContent='✓ Восстановлено'; msg('Копия восстановлена');
    queueSync();
  } catch(error) { alert('Не удалось импортировать резервную копию: '+error.message); }
}

function installSnapshot(replacement, meta) {
  saveData(replacement, meta);
  clearTimeout(saveTimer);
  saveTimer = null;
  state = replacement;
  printPatientIds = null;
  syncMeta = meta;
  savedSnapshot = JSON.stringify(state);
  if (selected && !getPatient(selected)) selected = null;
  editingLabId = editingStudyId = editingRoundId = editingTherapyId = libraryEditing = null;
  importStage = null;
  render();
}

function updateSyncPanel() {
  const panel = document.getElementById('sync-panel');
  if (!panel) return;
  panel.hidden = false;
  if (panel.hidden) return;
  const messages = {
    unavailable: 'Данные сохраняются только в этом браузере. Откройте сайт напрямую для синхронизации.',
    checking: 'Проверяем общую копию.',
    offer: 'Включи синхронизацию в браузере, где сейчас находятся записи. Затем открой этот же адрес под тем же аккаунтом ChatGPT. Синхронизируй только обезличенные записи. Прикреплённые PDF хранятся в браузере.',
    ready: syncMeta?.dirty ? 'Изменения сохранены в браузере. Ждём синхронизации.' : 'Записи синхронизированы с общей копией.',
    conflict: 'В этом браузере и в общей копии разные записи. Скачай JSON перед выбором. Выбранная копия целиком заменит другую.',
    account: 'Локальные записи связаны с другим аккаунтом ChatGPT. Открой приложение под прежним аккаунтом.',
    error: syncMessage,
  };
  const controls = {
    offer: btn('Включить синхронизацию', 'sync-enable', {}, 'btn secondary'),
    conflict: (syncConflict?.revision ? btn('Взять общую копию', 'sync-pull', {}, 'btn secondary') : '')
      + btn('Использовать копию браузера', 'sync-push', {}, 'btn ghost'),
    error: btn('Повторить', 'sync-retry', {}, 'btn ghost'),
  };
  panel.innerHTML = `<strong>Синхронизация</strong><p class="muted" aria-live="polite">${esc(messages[syncView])}</p><div class="inline-actions">${controls[syncView] || ''}</div>`;
}

function queueSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync(), 800);
}

async function runSync(action = 'auto') {
  if (syncBusy || storageError) return;
  syncBusy = true;
  let retry = false;
  try {
    const expected = syncConflict;
    const remote = await getSharedCopy(action === 'auto' ? syncMeta?.revision : null);
    if (!remote) { syncView = 'unavailable'; return; }
    if (!remote.account) throw new Error('Не удалось подтвердить аккаунт для синхронизации.');
    if (!persist()) return;
    if (syncMeta?.revision && remote.revision !== syncMeta.revision && !remote.snapshot && remote.revision) { retry = true; return; }
    const local = {meta: syncMeta || {}, snapshot: savedSnapshot, hasData: savedSnapshot !== emptySnapshot};
    let next = syncAction(local, remote);

    if (action === 'enable' && next === 'offer') next = 'push';
    if ((action === 'pull' || action === 'push') && next === 'conflict'
      && expected?.account === remote.account && expected.revision === remote.revision) next = action;

    if (next === 'push') {
      const revision = await putSharedCopy(remote, local.snapshot);
      if (!revision) { retry = true; return; }
      if (storageError) return;
      const dirty = JSON.stringify(state) !== local.snapshot;
      saveData(state, {account: remote.account, revision, dirty});
      syncMeta = {account: remote.account, revision, dirty};
      savedSnapshot = JSON.stringify(state);
      retry = dirty;
    } else if (next === 'pull') {
      const replacement = normalizeState(JSON.parse(remote.snapshot));
      installSnapshot(replacement, {account: remote.account, revision: remote.revision, dirty: false});
    } else if (next === 'accept') {
      const meta = {account: remote.account, revision: remote.revision, dirty: false};
      saveData(state, meta);
      syncMeta = meta;
    }
    syncConflict = next === 'conflict' ? remote : null;
    syncView = ['push', 'pull', 'accept'].includes(next) ? 'ready' : next;
  } catch (error) {
    syncView = 'error';
    syncMessage = error instanceof TypeError || error.name === 'TimeoutError' ? 'Синхронизация недоступна. Проверь интернет и вход в ChatGPT. Локальная копия доступна.' : error.message;
  } finally {
    syncBusy = false;
    updateSyncPanel();
    if (retry) queueSync();
  }
}

function confirmSync(action, message) {
  if (syncBusy || !confirm(message)) return;
  runSync(action);
}

document.addEventListener('toggle',event=>{const el=event.target;if(el instanceof HTMLDetailsElement && el.dataset.panel)expandedPanels.set(el.dataset.panel,el.open);},true);
document.addEventListener('input', event => {
  const field=event.target;
  if(!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement))return;
  if(field.matches('input[type=date],input[type=datetime-local]'))refreshDatePreview(field);
  if(field.dataset.bulkMid){state.drafts[field.dataset.bulkScope]??={};state.drafts[field.dataset.bulkScope][field.dataset.bulkMid]=field.value;changed();return;}
  if(field.dataset.patientCheck!==undefined&&selected){const p=getPatient(selected);if(p){p[field.dataset.patientCheck]=field.checked;changed();}return;}
  if(field.dataset.patientField !== undefined && selected) {
    const p=getPatient(selected); if(!p)return;
    p[field.dataset.patientField]=field.value;
    if(field.dataset.patientField==='operationDate')document.getElementById('postop-day').textContent=postopDay(p);
    changed(); return;
  }
  if(field.dataset.examSystem && selected) {
    const p=getPatient(selected); if(!p)return;
    const sys=field.dataset.examSystem, key=field.dataset.examKey;
    if(!p.exam[sys] || typeof p.exam[sys]!=='object')p.exam[sys]={};
    p.exam[sys][key]=field.value; changed(); return;
  }
  const scope=field.closest('[data-draft-scope]')?.dataset.draftScope;
  if(scope && field.dataset.key) {
    state.drafts[scope] ??= {};
    state.drafts[scope][field.dataset.key]=field.value;
    changed();
    if(scope==='libadd'&&field.dataset.key==='sourceUrl'){
      const confirmation=app.querySelector('#library-source-confirm');
      confirmation.disabled=!isGrlsUrl(field.value.trim());
      if(confirmation.disabled)confirmation.checked=false;
    }
    if(scope.startsWith('lab:')&&field.dataset.key==='value'){const [,pid,mid]=scope.split(':');updateLabRangePreview(scope,mid);}
    if(scope.startsWith('lab:')&&(field.dataset.key==='date'||field.dataset.key==='time')){
      const [,pid,mid]=scope.split(':');const p=getPatient(pid),date=state.drafts[scope]?.date||today(),time=state.drafts[scope]?.time||'';
      const prev=p?getPreviousLab(p,mid,date,time,editingLabId||''):null;
      const el=[...app.querySelectorAll('[data-prev-metric]')].find(x=>x.dataset.prevMetric===mid&&x.dataset.prevPid===pid);
      if(el)el.textContent='Предыдущий результат: '+(prev?`${prev.numericValue??prev.value} ${prev.unit||''} — ${ruDate(prev.date)}${prev.time?' '+prev.time:''}`:'Предыдущих результатов нет')+'. На '+ruDate(date)+': '+(p?getLabResults(p,mid).filter(r=>r.date===date).map(r=>`${r.numericValue??r.value} ${r.unit||''}${r.time?' в '+r.time:''}`).join('; ')||'записей нет':'записей нет');
    }
  }
});
// change обязателен для select и выбора даты; input поддерживается браузерами не везде одинаково.
document.addEventListener('change', event => {
  const el=event.target;
  if(el.matches('[data-toggle-task]')) {
    const t=state.tasks.find(t=>String(t.id)===el.dataset.toggleTask);
    if(t) { t.done=el.checked; changed(); persist(); render(); }
    return;
  }
  if(el.id==='graph-patient'){graphPatient=el.value;graphSelection.clear();render();return;}
  if(el.matches('[data-graph-series]')){if(el.checked)graphSelection.add(el.dataset.graphSeries);else graphSelection.delete(el.dataset.graphSeries);const scrollY=window.scrollY;render();window.scrollTo(0,scrollY);return;}
  if(el.id==='bulk-patient'){bulkPatient=el.value;render();return;}
  if(el.id==='library-patient'){libraryPatient=el.value;return;}
  if(el.id==='library-search'){librarySearch=el.value;render();return;}
  if(el.id==='bulk-date'){bulkDate=el.value;selectedCalendarDate=el.value;render();return;}
  if(el.id==='week-anchor'||el.id==='print-week'){if(el.value)weekAnchor=el.value;render();return;}
  if(el.matches('[data-print-patient]')){
    if(el.checked&&printPatientIds.size>=4){el.checked=false;msg('На один лист можно выбрать до четырёх пациентов');return;}
    if(el.checked)printPatientIds.add(el.value);else printPatientIds.delete(el.value);
    render();return;
  }
  if(el.id==='compare-a'){compareA=el.value;render();return;}
  if(el.id==='compare-b'){compareB=el.value;render();return;}
  if(importStage&&el.dataset.key==='sheet'&&el.closest('.resultrow')){importStage.index=Number(el.value);delete state.drafts.importmap;render();return;}
  if(el.matches('[data-patient-check]')){el.dispatchEvent(new Event('input',{bubbles:true}));return;}
  if(el.matches('[data-key],[data-patient-field],[data-exam-system]')) {
    el.dispatchEvent(new Event('input',{bubbles:true}));
  }
});

document.addEventListener('click', event => {
  const target=event.target.closest('button[data-action]');
  if(!target)return;
  const {action,pid,rid,tab,system,type,kind,delta,date}=target.dataset;
  if(!action)return;
  switch(action) {
    case 'page':window.scrollTo(0,0);persist();selected=null;page=target.dataset.page==='walk'?'patients':target.dataset.page;render();break;
    case 'new-patient': addPatient();break;
    case 'open-patient':window.scrollTo(0,0);persist();selected=pid;graphPatient=pid;patientTab=tab||'walk';editingRoundId=null;editingDocumentId=null;weekAnchor=today();render();break;
    case 'close-patient': persist();selected=null;render();break;
    case 'patient-tab':persist();patientTab=tab;editingLabId=null;editingStudyId=null;editingTherapyId=null;editingRoundId=null;editingDocumentId=null;render();break;
    case 'save': {
      const draftRound = state.drafts['round:'+selected];
      if (selected && patientTab==='walk' && draftRound &&
          (editingRoundId || roundKeys.some(key=>!['date','time','periodHours'].includes(key) && String(draftRound[key]??'').trim()))) {
        addRound(selected);
      } else {
        msg(persist()?'Данные сохранены в браузере':'Сохранение не удалось');
      }
      break;
    }
    case 'add-round': addRound(pid);break;
    case 'add-extra-round':addRound(pid,true);break;
    case 'edit-round':editRound(pid,rid);break;
    case 'cancel-round-edit':editingRoundId=null;delete state.drafts[`round:${selected}`];render();break;
    case 'week-today':weekAnchor=today();render();break;
    case 'save-exam':saveExam(pid);break;
    case 'delete-exam':{const p=getPatient(pid);if(p&&confirm('Удалить запись осмотра?')){p.examHistory=p.examHistory.filter(x=>x.id!==rid);changed();persist();render();}break;}
    case 'save-lab':saveLab(pid,target.dataset.mid);break;
    case 'edit-lab':editLab(pid,rid,target.dataset.mid);break;
    case 'cancel-lab-edit':editingLabId=null;render();break;
    case 'save-lab-ref':saveLabRef(target.dataset.mid);break;
    case 'save-study':saveStudy(pid,target.dataset.study);break;
    case 'edit-study':editStudy(pid,rid,target.dataset.study);break;
    case 'cancel-study-edit':editingStudyId=null;render();break;
    case 'delete-study':{const p=getPatient(pid);if(p&&confirm('Удалить исследование?')){p.studies=p.studies.filter(x=>x.id!==rid);changed();persist();render();}break;}
    case 'save-therapy':saveTherapy(pid);break;
    case 'edit-therapy':editTherapy(pid,rid);break;
    case 'cancel-therapy-edit':editingTherapyId=null;delete state.drafts[`therapy:${selected}`];render();break;
    case 'finish-therapy':finishTherapy(pid,rid,target.dataset.status);break;
    case 'suggest-category':{const form=app.querySelector(`[data-draft-scope="therapy:${selected}"]`),name=form?.querySelector('[data-key=generic]')?.value||form?.querySelector('[data-key=trade]')?.value;const cat=categorizeDrug(name);if(!cat){msg('Однозначного совпадения в справочнике нет');break;}const selectEl=form.querySelector('[data-key=category]');if(selectEl){selectEl.value=[...selectEl.options].some(x=>x.value===cat)?cat:'__custom';selectEl.dispatchEvent(new Event('input',{bubbles:true}));if(selectEl.value==='__custom'){const custom=form.querySelector('[data-key=categoryCustom]');custom.value=cat;custom.dispatchEvent(new Event('input',{bubbles:true}));}}msg('Предложена группа: '+cat);break;}
    case 'choose-therapy-file':importKind=target.dataset.kind;document.getElementById('therapy-file').click();break;
    case 'confirm-sheet':importMapped(pid);break;
    case 'cancel-sheet':importStage=null;render();break;
    case 'delete-round': {
      const p=getPatient(pid);if(p&&confirm('Удалить запись обхода?')) {p.rounds=p.rounds.filter(r=>String(r.id)!==rid);changed();persist();render();}
      break;
    }
    case 'add-result': addResult(pid,type,system);break;
    case 'delete-result': {
      const p=getPatient(pid);if(p&&confirm('Удалить результат?')) {p.results=p.results.filter(r=>String(r.id)!==rid);changed();persist();render();}
      break;
    }
    case 'delete-patient': removePatient(pid);break;
    case 'bulk-save':saveBulk();break;
    case 'graph-clear':graphSelection.clear();render();break;
    case 'library-save':saveLibrary();break;
    case 'library-open':openLibraryPdf(rid);break;
    case 'library-edit':{const d=state.libraryDrugs.find(x=>x.id===rid);if(d){libraryEditing=rid;state.drafts.libadd={generic:d.generic,trade:d.trade,form:d.form,category:d.category,regNumber:d.regNumber,sourceUrl:d.sourceUrl};render();app.querySelector('[data-draft-scope=libadd]')?.scrollIntoView({behavior:'smooth'});}break;}
    case 'library-cancel':libraryEditing=null;delete state.drafts.libadd;render();break;
    case 'library-delete':{const d=state.libraryDrugs.find(x=>x.id===rid);if(d&&confirm('Удалить карточку и прикреплённую инструкцию?')){state.libraryDrugs=state.libraryDrugs.filter(x=>x.id!==rid);deletePdf(rid).catch(()=>{});changed();persist();render();}break;}
    case 'therapy-pick-library':{const p=getPatient(selected),rid=app.querySelector('#therapy-library')?.value,drug=state.libraryDrugs.find(x=>x.id===rid);if(!p||!drug){msg('Выберите препарат из библиотеки');break;}
      const scope=`therapy:${p.id}`,form=app.querySelector(`[data-draft-scope="${scope}"]`);
      for(const [key,value] of Object.entries({generic:drug.generic||'',trade:drug.trade||'',form:drug.form||'',category:THERAPY_GROUPS.includes(drug.category)?drug.category:'__custom',categoryCustom:THERAPY_GROUPS.includes(drug.category)?'':drug.category||''})){
        const el=[...form.querySelectorAll('[data-key]')].find(x=>x.dataset.key===key);if(el){el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));}
      }
      state.drafts[scope]??={};state.drafts[scope].libraryId=drug.id;changed();msg('Название, форма и группа перенесены. Дозу необходимо ввести вручную.');break;}
    case 'library-to-therapy':libraryToTherapy(rid);break;
    case 'add-task': addTask(pid);break;
    case 'open-print':
      if (selected && !printPatientIds?.has(selected)) {
        printPatientIds = new Set([selected,...state.patients.map(p=>p.id).filter(pid=>pid!==selected).slice(0,3)]);
      }
      persist();selected=null;page='print';render();break;
    case 'word-week': {
      const file = wordFromSheet(app.querySelector('.print-sheet'));
      download('Обход_'+weekDates()[0]+'.docx', file, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      break;
    }
    case 'print-week':window.print();break;
    case 'save-document':saveDocument(pid);break;
    case 'edit-document':editDocument(pid,rid);break;
    case 'cancel-document':editingDocumentId=null;delete state.drafts[`document:${pid}`];render();break;
    case 'delete-document':{
      const p=getPatient(pid);
      if(p&&confirm('Удалить документ?')){
        p.documents=p.documents.filter(d=>d.id!==rid);
        if(editingDocumentId===rid){editingDocumentId=null;delete state.drafts[`document:${pid}`];}
        changed();persist();render();
      }
      break;
    }
    case 'add-event': addEvent();break;
    case 'delete-item': removeItem(kind,rid);break;
    case 'calendar-month':calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+Number(delta),1);render();break;
    case 'calendar-select':selectedCalendarDate=date;bulkDate=date;state.drafts.event ??= {};state.drafts.event.date=date;changed();render();break;
    case 'sync-enable':confirmSync('enable', 'Подтверди, что в записях и черновиках только обезличенные данные. Записи будут сохранены в общей копии этого аккаунта.');break;
    case 'sync-pull':confirmSync('pull', 'Заменить записи этого браузера общей копией? Перед заменой можно скачать JSON.');break;
    case 'sync-push':confirmSync('push', 'Подтверди, что в записях только обезличенные данные. Использовать записи этого браузера как общую копию?');break;
    case 'sync-retry':runSync();break;
    case 'export':exportData();break;
    case 'raw-backup':rawBackup();break;
    case 'import':backupInput.click();break;
    default:break;
  }
});
document.addEventListener('input',event=>{if(event.target?.id==='library-search'){librarySearch=event.target.value;/* Не перерисовываем текстовое поле при каждом символе. */for(const card of app.querySelectorAll('.library-card'))card.hidden=!card.textContent.toLocaleLowerCase('ru').includes(librarySearch.toLocaleLowerCase('ru'));}});
document.getElementById('therapy-file').addEventListener('change',async function(){
 const f=this.files?.[0];this.value='';if(!f)return;try{importStage={filename:f.name,sheets:await readTables(f),index:0};delete state.drafts.importmap;render();const el=app.querySelector('#compare-a');if(el){}const panel=[...app.querySelectorAll('details')].find(x=>x.textContent.includes('Импорт таблицы Excel'));if(panel)panel.open=true;msg('Выбери лист и сопоставь столбцы');}catch(e){alert('Не удалось прочитать файл: '+e.message);} });
backupInput.addEventListener('change',async () => { await importData(backupInput.files?.[0]); backupInput.value=''; });
window.addEventListener('pagehide',persist);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')persist();});
window.addEventListener('storage',event=>{
  if(event.key!==STORAGE_KEY)return;
  const latest = loadData();
  if (!latest.error && event.newValue !== null) {
    const incoming = JSON.stringify(latest.state);
    if (incoming === savedSnapshot) {
      syncMeta = latest.sync;
      return;
    }
    if (!storageError && !syncBusy && JSON.stringify(state) === savedSnapshot) {
      state = latest.state;
      savedSnapshot = incoming;
      syncMeta = latest.sync;
      editingRoundId = editingLabId = editingStudyId = editingTherapyId = null;
      printPatientIds = null;
      render();
      status.textContent = 'Обновлено из другой вкладки';
      return;
    }
  }
  storageError='Данные были изменены в другой вкладке. Экспортируйте текущую копию и перезагрузите страницу перед продолжением.';
  updateStorageAlert();status.textContent='Конфликт вкладок';
});
if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
updateStorageAlert();render();
if (navigator.onLine) runSync();
else { syncView = 'error'; syncMessage = 'Нет подключения. Локальная копия доступна.'; updateSyncPanel(); }
window.addEventListener('online', () => runSync());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') runSync();
});
setInterval(() => {
  if (document.visibilityState === 'visible' && navigator.onLine) runSync();
}, 30000);
