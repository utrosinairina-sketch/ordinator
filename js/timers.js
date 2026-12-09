import {ruDate} from './dates.js';

const antibiotic = 'Антибактериальная терапия';
const types = ['Катетер', 'Дренаж', 'Временный электрод', 'VAC', 'Антибиотик'];
const closed = item => ['completed', 'cancelled'].includes(item.status);
const dateOK = date => /^\d{4}-\d\d-\d\d$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;
const format = date => dateOK(date) ? ruDate(date) : 'не указана';
const html = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

function catheterFields(item) {
  function options(values, selected) {
    return values.map(value => `<option ${value === selected ? 'selected' : ''}>${value}</option>`).join('');
  }
  return `<div data-catheter hidden>
    <label>Тип катетера<select name="catheterType">
      <option value="">Выбрать тип</option>
      ${options(['ЦВК', 'Рогатка', 'ЭКС', 'Диализный', 'Артериальный', 'Периферический', 'Мочевой', 'Другой'], item.catheterType)}
    </select></label>
    <label>Сторона<select name="side">
      <option value="">Не указана</option>
      ${options(['Справа', 'Слева', 'Не применимо'], item.side)}
    </select></label>
  </div>`;
}

export function timers(patient, today) {
  const drugs = (patient.therapy || []).filter(item => item.category === antibiotic);
  return [...drugs, ...(patient.timers || [])].map(item => {
    const drug = drugs.includes(item);
    const type = drug ? 'Антибиотик' : item.type;
    const name = drug ? item.generic || item.trade : item.name;
    const done = closed(item);
    const end = done ? item.endDate || item.changedOn : today;
    const start = item.startDate;
    const review = item.reviewDate;
    const future = !done && start > today;
    const days = dateOK(start) && dateOK(end) && end >= start ? (Date.parse(end)-Date.parse(start))/86400000+1 : null;
    const duration = future ? 'Начало ' + format(start) : days ? (done ? days+' дн.' : days+'-й день') : 'Уточнить даты';
    let rank = 3;
    if (!done && dateOK(review)) rank = review < today ? 0 : review === today ? 1 : 2;
    const due = ['Просрочен пересмотр','Пересмотр сегодня','Пересмотр','Пересмотр не назначен'][rank];
    const parts = [type];
    if (type === 'Катетер') {
      if (item.catheterType && item.catheterType !== 'Другой') parts.push(item.catheterType);
      if (item.side && item.side !== 'Не применимо') parts.push(item.side.toLowerCase());
    }
    if (name && !parts.some(part => part.toLowerCase() === name.toLowerCase())) parts.push(name);
    const label = parts.join(' · ');
    const note = done && item.replacedAt ? 'Заменено '+format(item.replacedAt) : done ? (item.status === 'cancelled' ? 'Отменено ' : 'Завершено ') + format(end)
      : due + (dateOK(review) ? ' · '+format(review) : '');
    const line = [label, duration, 'Начало '+format(start), item.replacedOn && 'Замена '+format(item.replacedOn),
      item.reviewedOn && 'Пересмотрено '+format(item.reviewedOn), note, item.timerNote].filter(Boolean).join(' — ');
    return {patient,item,drug,done,label,duration,note,rank,line};
  }).sort((a,b)=>a.rank-b.rank);
}

export function timerUI({patients, today, id, persist, render, msg, therapyEvent}) {
  const all = () => patients().flatMap(p=>timers(p,today())).sort((a,b)=>a.rank-b.rank);
  const title = p => [p.ward && 'Пал. '+p.ward,p.name || 'Без имени'].filter(Boolean).join(' · ');
  function button(action,label,p,row) {
    return `<button type="button" class="btn small secondary" data-clock="${action}" data-owner="${html(p?.id)}" data-record="${html(row?.item.id)}" data-drug="${row?.drug || false}">${label}</button>`;
  }
  function badge(row) {
    return `<span class="clock-badge rank-${row.rank}">${html(row.note)}</span>`;
  }
  function compact(p) {
    return timers(p,today()).filter(r=>!r.done).map(r=>`<div class="clock-mini"><strong>${html(r.label)}</strong> · ${r.duration} ${badge(r)}</div>`).join('');
  }
  function panel(p) {
    const rows = p ? timers(p,today()) : all();
    const active = rows.filter(r=>!r.done);
    const history = rows.filter(r=>r.done).reverse();
    const heading = p ? 'Клинические таймеры' : 'Контроль';
    return `<section class="clock-panel">
      ${p?'':`<div class="clock-print"><h2>Клинические таймеры · ${format(today())}</h2>
      <table><thead><tr><th>Пациент</th><th>Мероприятие</th><th>Начало</th><th>Срок</th><th>Пересмотр</th></tr></thead>
      <tbody>${active.map(r=>`<tr><td>${html(title(r.patient))}</td><td>${html(r.label)}${r.item.timerNote?'<br>'+html(r.item.timerNote):''}</td><td>${format(r.item.startDate)}${r.item.replacedOn?'<br>Замена':''}</td><td>${r.duration}</td><td>${html(r.note)}${r.item.reviewedOn?'<br>Проведён '+format(r.item.reviewedOn):''}</td></tr>`).join('')}</tbody></table></div>`}
      <div class="row between"><strong class="big">${heading}</strong>${button('add','+ Таймер',p)}</div>
      <p class="muted">${format(today())} · День начала считается первым. Дату пересмотра задаёт врач.</p>
      ${p?'':`<div class="clock-counts"><b class="rank-0">Просрочено · ${active.filter(r=>r.rank===0).length}</b><b class="rank-1">Сегодня · ${active.filter(r=>r.rank===1).length}</b><b>Всего · ${active.length}</b></div>`}
      <div class="inline-actions">${active.length?button('copy','Копировать для 1С',p):''}${p?'':button('print','Печать сводки')}</div>
      ${active.map(r=>`<article class="card clock-entry">
        ${p?'':`<button class="clock-link" data-action="open-patient" data-tab="timers" data-pid="${html(r.patient.id)}">${html(title(r.patient))}</button>`}
        <div class="row between"><strong>${html(r.label)}</strong><b>${r.duration}</b></div>
        ${badge(r)}
        <div class="muted">Начало ${format(r.item.startDate)}${r.item.replacedOn?' · Замена '+format(r.item.replacedOn):''}${r.item.reviewedOn?' · Пересмотрено '+format(r.item.reviewedOn):''}</div>
        ${r.item.timerNote?`<div>${html(r.item.timerNote)}</div>`:''}
        <div class="inline-actions">${button('edit','Изменить',r.patient,r)}${button('review','Пересмотр',r.patient,r)}${button('replace','Замена',r.patient,r)}${button('finish','Завершить',r.patient,r)}</div>
      </article>`).join('') || '<p class="card empty">Нет активных таймеров</p>'}
      <details class="card clock-history"><summary>Завершённые мероприятия · ${history.length}</summary>
        ${history.map(r=>`<p class="resultrow">${html((p?'':title(r.patient)+' · ')+r.line)}</p>`).join('')}
      </details></section>`;
  }
  const dialog = document.createElement('dialog');
  dialog.className='clock-dialog';
  document.body.append(dialog);
  function open(content) {
    dialog.innerHTML=content;
    dialog.showModal();
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
  }
  async function copy(p) {
    const text = (p?[p]:patients()).map(person=>{
      const lines=timers(person,today()).filter(r=>!r.done).map(r=>r.line);
      return lines.length ? [p?'Клинические таймеры · '+format(today()):title(person),...lines].join('\n') : '';
    }).filter(Boolean).join('\n\n');
    try { await navigator.clipboard.writeText(text); msg('Текст скопирован'); }
    catch {
      open(`<label>Скопируйте выделенный текст для 1С<textarea readonly rows="9">${html(text)}</textarea></label><button class="btn" data-close>Закрыть</button>`);
      dialog.querySelector('textarea').select();
    }
  }
  function editor(action,p,row) {
    const adding=action==='add', replacing=action==='replace', editing=action==='edit';
    const item=row?.item || {};
    const snapshot=JSON.stringify(item);
    const titles={add:'Новый таймер',edit:'Изменить таймер',review:'Пересмотр',replace:'Замена',finish:'Завершение'};
    const date=(label,key,value,required=false)=>`<label>${label}<input type="date" name="${key}" value="${dateOK(value)?value:''}" ${required?'required':''}></label>`;
    if(!patients().length) return msg('Сначала добавьте пациента');
    open(`<form><strong class="big">${titles[action]}</strong>
      ${p?`<p>${html(title(p))} ${html(row?.label)}</p>`:`<label>Пациент<select name="patient" required><option value="">Выбрать</option>${patients().map(x=>`<option value="${html(x.id)}">${html(title(x))}</option>`).join('')}</select></label>`}
      ${adding?`<label>Мероприятие<select name="type">${types.map(t=>`<option>${t}</option>`).join('')}</select></label>`:''}
      ${adding || ((editing || replacing) && item.type === 'Катетер') ? catheterFields(item) : ''}
      ${adding||editing||replacing?`<label><span data-name-label>${replacing?'Новое название / локализация':'Название / локализация'}</span><input name="name" ${editing&&row.drug?'readonly':''} required maxlength="160" value="${html(replacing&&row.drug?'':row?.drug?item.generic||item.trade:item.name)}"></label>`:''}
      ${date(adding||editing?'Дата начала':'Дата события','day',editing?item.startDate:today(),true)}
      ${action==='finish'?'':date('Следующий пересмотр (по решению врача)','review',editing?item.reviewDate:'')}
      <label>Комментарий к таймеру<textarea name="note">${html(replacing?'':item.timerNote)}</textarea></label>
      <p class="muted">${replacing?'Прежняя запись перейдёт в историю. Для новой отсчёт начнётся с даты замены.':action==='finish'?'Подтвердите фактическое завершение мероприятия.':'Антибиотики связаны с разделом «Назначения».'}</p>
      <p role="alert" class="danger-text"></p>
      <div class="inline-actions"><button class="btn">${action==='finish'?'Завершить':'Сохранить'}</button><button type="button" class="btn ghost" data-close>Отмена</button></div></form>`);
    const form = dialog.querySelector('form');
    const group = form.querySelector('[data-catheter]');
    if (group) {
      const fields = form.elements;
      const label = form.querySelector('[data-name-label]');
      function updateFields() {
        const catheter = (fields.namedItem('type')?.value || item.type) === 'Катетер';
        group.hidden = !catheter;
        for (const select of group.querySelectorAll('select')) select.disabled = !catheter;
        const custom = fields.catheterType.value === 'Другой';
        fields.namedItem('name').required = !catheter || custom;
        label.textContent = !catheter ? 'Название / локализация' :
          custom ? 'Укажите тип катетера' : 'Локализация или уточнение (необязательно)';
      }
      form.addEventListener('change', updateFields);
      updateFields();
    }
    form.onsubmit=event=>{
      event.preventDefault();
      const data=Object.fromEntries(new FormData(event.target));
      const fail=message=>dialog.querySelector('[role=alert]').textContent=message;
      const person=patients().find(x=>x.id===(p?.id??data.patient));
      if(!person || (row && (!timers(person,today()).some(r=>r.item===item)||JSON.stringify(item)!==snapshot))) return fail('Запись изменилась. Откройте её заново.');
      const type=data.type || (row?.drug?'Антибиотик':item.type);
      const drug=type==='Антибиотик';
      const name=data.name?.trim();
      const catheter = type === 'Катетер' && data.name !== undefined;
      if (catheter && !data.catheterType && !name) return fail('Выберите тип катетера или введите название.');
      if (data.name !== undefined && !name && (!catheter || data.catheterType === 'Другой')) return fail('Укажите название.');
      if(!dateOK(data.day)||data.day>today()) return fail('Укажите фактическую дату по сегодняшний день.');
      if(!adding&&!editing&&(!dateOK(item.startDate)||data.day<item.startDate||data.day<item.reviewedOn)) return fail('Проверьте начало и дату последнего пересмотра.');
      if(editing && ((item.reviewedOn && data.day>item.reviewedOn) || (item.replacedOn && data.day!==item.replacedOn))) return fail('Проверьте дату замены или пересмотра.');
      if(data.review && (!dateOK(data.review)||data.review<data.day || (editing&&data.review<item.reviewedOn))) return fail('Пересмотр должен быть не раньше начала и последнего пересмотра.');
      if(data.name !== undefined && timers(person,today()).some(r=>!r.done&&r.item!==item&&r.drug===drug&&(drug||r.item.type===type)&&
        (!catheter || ((r.item.catheterType || '') === data.catheterType && (r.item.side || '') === data.side)) &&
        (r.item.generic||r.item.trade||r.item.name||'').trim().toLowerCase()===name.toLowerCase()&&r.item.startDate===data.day)) return fail('Такой таймер уже есть. Уточните название или локализацию.');
      const before=structuredClone(item);
      const fields={reviewDate:data.review||'',timerNote:data.note.trim()};
      if (catheter) {
        fields.catheterType = data.catheterType;
        fields.side = data.side;
      }
      if(!adding) {
        if(replacing||action==='finish') {
          Object.assign(item,{status:'completed',endDate:data.day,changedOn:data.day});
          if(replacing) item.replacedAt=data.day;
          else item.timerNote=fields.timerNote;
        } else {
          Object.assign(item,fields);
          if(editing) {
            item.startDate=data.day;
            if(!drug) item.name=name;
          } else item.reviewedOn=data.day;
        }
        if(drug && action!=='review') {
          if(editing) item.changedOn=today();
          item.updatedAt=new Date().toISOString();
          therapyEvent(person,before,item,item.status==='completed'?'completed':'update');
        }
      }
      if(adding||replacing) {
        const next={...fields,id:id(drug?'med':'timer'),startDate:data.day,status:'active'};
        if(replacing) next.replacedOn=data.day;
        if(drug) {
          Object.assign(next,{generic:name,category:antibiotic,changedOn:data.day,source:'manual',updatedAt:new Date().toISOString()});
          person.therapy.push(next);
          therapyEvent(person,null,next,'add');
        } else {
          person.timers ??= [];
          person.timers.push({...next,type,name});
        }
      }
      dialog.close();
      const saved=persist();
      render();
      if(saved) msg('Таймер сохранён');
    };
  }
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-clock]');
    if(!button) return;
    const {clock,owner,record,drug}=button.dataset;
    const p=patients().find(x=>x.id===owner);
    if(clock==='print') return window.print();
    if(clock==='copy') return copy(p);
    const row=p && timers(p,today()).find(r=>String(r.item.id)===record && r.drug=== (drug==='true'));
    if(clock!=='add' && (!row||row.done)) return msg('Обновите список таймеров');
    editor(clock,p,row);
  });
  return {compact,panel};
}
