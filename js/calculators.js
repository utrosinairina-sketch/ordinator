import {egfr2021, numeric} from './clinical.js';

const gfrFormatter = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 1});
const formatter = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 3});
const scientific = new Intl.NumberFormat('ru-RU', {notation: 'scientific', maximumSignificantDigits: 4});

function displayNumber(value) {
  if (value > 0 && (value < 0.001 || value >= 1e6)) return scientific.format(value);
  return formatter.format(value);
}

export function infusion({weight, amount, volume, value, mode}) {
  if (![weight, amount, volume, value].every(Number.isFinite) ||
      weight <= 0 || amount <= 0 || volume <= 0 || value < 0 ||
      !['rate', 'dose'].includes(mode)) return null;
  const concentration = amount * 1000 / volume;
  const factor = weight * 60 / concentration;
  const result = mode === 'rate' ? value * factor : value / factor;
  if (!Number.isFinite(concentration) || concentration <= 0 ||
      !Number.isFinite(factor) || factor <= 0 || !Number.isFinite(result) ||
      (value > 0 && result === 0)) return null;
  return {concentration, result};
}


const riskDefinitions = [
  {
    "id": "chads",
    "title": "CHA₂DS₂-VA · риск тромбоэмболии при ФП",
    "fields": [
      [
        "age",
        "Возраст",
        [
          [
            "0",
            "18–64 года"
          ],
          [
            "1",
            "65–74 года"
          ],
          [
            "2",
            "75 лет и старше"
          ]
        ]
      ],
      [
        "hf",
        "ХСН с симптомами/признаками или бессимптомная ФВ ЛЖ ≤40%",
        1
      ],
      [
        "htn",
        "АГ: САД >140 и/или ДАД >90 при ≥2 измерениях в покое или антигипертензивная терапия",
        1
      ],
      [
        "dm",
        "Сахарный диабет (установленный диагноз или сахароснижающая терапия)",
        1
      ],
      [
        "stroke",
        "Инсульт, ТИА или артериальная тромбоэмболия в анамнезе",
        2
      ],
      [
        "vascular",
        "ИБС (ИМ, стенокардия, реваскуляризация или значимое поражение), заболевание периферических артерий, вмешательство на брюшной аорте или сложная бляшка аорты (подвижная, изъязвлённая, на ножке или ≥4 мм)",
        1
      ]
    ],
    "max": 8,
    "note": "Версия ESC 2024. Для взрослых с ФП. Сумма баллов не является точным индивидуальным процентом риска. Протезы клапанов, митральный стеноз, послеоперационная ФП и другие особые ситуации требуют отдельной оценки. Не определяет назначение антикоагулянтов автоматически.",
    "url": "https://academic.oup.com/eurheartj/article/45/36/3314/7738779",
    "source": "ESC 2024, таблица 10"
  },
  {
    "id": "hit",
    "title": "4Ts · претестовая вероятность ГИТ",
    "fields": [
      [
        "platelets",
        "Снижение тромбоцитов (надир, ×10⁹/л)",
        [
          [
            "0",
            "Падение <30% или надир <10"
          ],
          [
            "1",
            "Не соответствует 0 или 2 баллам: падение 30–50% или надир 10–19"
          ],
          [
            "2",
            "Падение >50% и надир ≥20"
          ]
        ]
      ],
      [
        "timing",
        "Срок начала снижения после гепарина",
        [
          ["uncertain", "Срок неоднозначен или нет подходящего варианта — уточнить данные"],
          [
            "0",
            "<4 суток без недавней экспозиции гепарина"
          ],
          [
            "1",
            "Вероятно на 5–10-е сутки, но неясно; после 10-х суток; или ≤1 суток при экспозиции 31–100 суток назад"
          ],
          [
            "2",
            "Явно на 5–10-е сутки; или ≤1 суток при экспозиции в предшествующие 30 суток"
          ]
        ]
      ],
      [
        "thrombosis",
        "Тромбоз / клинические проявления",
        [
          [
            "0",
            "Нет"
          ],
          [
            "1",
            "Прогрессирующий, повторный или подозреваемый тромбоз; кожные реакции без некроза"
          ],
          [
            "2",
            "Новый подтверждённый тромбоз, некроз кожи или острая системная реакция на в/в болюс НФГ"
          ]
        ]
      ],
      [
        "other",
        "Другие причины снижения тромбоцитов",
        [
          [
            "0",
            "Определённая другая причина"
          ],
          [
            "1",
            "Возможна другая причина"
          ],
          [
            "2",
            "Других явных причин нет"
          ]
        ]
      ]
    ],
    "max": 8,
    "note": "Сроки по May и Cuker (2024), таблица 1. Если снижение началось на 4-е сутки без недавней экспозиции или срок не укладывается в варианты, выберите «Срок неоднозначен» и уточните оценку с врачом. После ИК характерно двухфазное снижение: раннее падение, восстановление, затем повторное падение. Процент рассчитывают от максимума непосредственно перед предполагаемым ГИТ-падением. Учитывают новый или прогрессирующий тромбоз после экспозиции гепарина, незадолго до падения тромбоцитов или во время него. После ИК и при ЭКМО необходима особая осторожность. При неполных данных пересмотрите оценку; баллы не заменяют лабораторную диагностику.",
    "url": "https://pmc.ncbi.nlm.nih.gov/articles/PMC11665626/",
    "source": "May & Cuker, Practical guide, 2024"
  },
  {
    "id": "spesi",
    "title": "sPESI · прогноз при острой ТЭЛА",
    "fields": [
      [
        "age",
        "Возраст >80 лет",
        1
      ],
      [
        "cancer",
        "Онкологическое заболевание в анамнезе",
        1
      ],
      [
        "cardiopulmonary",
        "Хроническая СН или хроническое заболевание лёгких",
        1
      ],
      [
        "pulse",
        "ЧСС ≥110/мин",
        1
      ],
      [
        "sbp",
        "САД <100 мм рт. ст.",
        1
      ],
      [
        "oxygen",
        "Артериальная сатурация <90%",
        1
      ]
    ],
    "max": 6,
    "note": "Для прогноза 30-дневной летальности при подтверждённой острой симптомной ТЭЛА у взрослых. Не диагностирует ТЭЛА. При гемодинамической нестабильности оценка тяжести проводится независимо от sPESI; 0 баллов не является самостоятельным основанием для выписки.",
    "url": "https://jamanetwork.com/journals/jamainternalmedicine/fullarticle/775646",
    "source": "Jiménez et al., 2010, таблица 1"
  }
];
riskDefinitions.push(...[
  {
    "id": "thakar",
    "title": "Cleveland Clinic / Thakar 2005 · риск диализа после кардиохирургии",
    "fields": [
      [
        "sex",
        "Женский пол",
        1
      ],
      [
        "hf",
        "Застойная сердечная недостаточность",
        1
      ],
      [
        "ef",
        "ФВ ЛЖ <35%",
        1
      ],
      [
        "iabp",
        "ВАБК до операции",
        2
      ],
      [
        "copd",
        "ХОБЛ",
        1
      ],
      [
        "diabetes",
        "СД, требующий инсулина",
        1
      ],
      [
        "prior",
        "Предыдущая операция на сердце",
        1
      ],
      [
        "emergency",
        "Экстренная операция",
        2
      ],
      [
        "surgery",
        "Тип операции",
        [
          [
            "0",
            "Изолированное АКШ"
          ],
          [
            "1",
            "Изолированная клапанная операция"
          ],
          [
            "2",
            "АКШ + клапанная операция / другая операция на сердце"
          ]
        ]
      ],
      [
        "cr",
        "Исходный креатинин до операции",
        [
          [
            "0",
            "<1,2 мг/дл"
          ],
          [
            "2",
            "1,2–<2,1 мг/дл"
          ],
          [
            "5",
            "≥2,1 мг/дл"
          ]
        ]
      ]
    ],
    "max": 17,
    "note": "Для предоперационной стратификации риска ОПП, требующего диализа, а не любого ОПП. Не для больных на диализе до операции или после трансплантации почки. Категории исходной выборки: 0–2, 3–5, 6–8, 9–13. Для 14–17 нет оценок в исходных группах. Абсолютный риск зависит от популяции; не используйте как показание к диализу.",
    "url": "https://pubmed.ncbi.nlm.nih.gov/15563569/",
    "source": "Thakar et al., JASN 2005"
  },
  {
    "id": "wellspe",
    "title": "Wells (ТЭЛА) · двухуровневая оценка",
    "fields": [
      [
        "dvt",
        "Клинические признаки ТГВ (отёк ноги и болезненность по ходу глубоких вен)",
        3
      ],
      [
        "likely",
        "Альтернативный диагноз менее вероятен, чем ТЭЛА",
        3
      ],
      [
        "hr",
        "ЧСС >100/мин",
        1.5
      ],
      [
        "immob",
        "Иммобилизация >3 суток или операция в последние 4 недели (NICE NG158)",
        1.5
      ],
      [
        "history",
        "ТГВ/ТЭЛА в анамнезе",
        1.5
      ],
      [
        "blood",
        "Кровохарканье",
        1
      ],
      [
        "cancer",
        "Злокачественная опухоль: лечение сейчас, в последние 6 месяцев или паллиативное лечение",
        1
      ]
    ],
    "max": 12.5,
    "note": "Претестовая оценка при подозрении на ТЭЛА. Не шкала профилактики и не подтверждение диагноза. У послеоперационных и госпитализированных пациентов применимость ограничена; не задерживать диагностику при клиническом подозрении.",
    "url": "https://www.nice.org.uk/guidance/ng158/chapter/recommendations",
    "source": "NICE NG158, таблица 2"
  },
  {
    "id": "padua",
    "title": "Padua 2010 · риск ВТЭО у терапевтических пациентов",
    "fields": [
      [
        "cancer",
        "Активный рак: метастазы и/или химио- или лучевая терапия в предыдущие 6 месяцев",
        3
      ],
      [
        "vte",
        "ВТЭО в анамнезе (кроме поверхностного тромбоза)",
        3
      ],
      [
        "immob",
        "Постельный режим с разрешением посещать туалет, ожидаемый ≥3 суток",
        3
      ],
      [
        "thromb",
        "Известная тромбофилия",
        3
      ],
      [
        "surgery",
        "Травма или операция в последний месяц",
        2
      ],
      [
        "age",
        "Возраст ≥70 лет",
        1
      ],
      [
        "hf",
        "Сердечная и/или дыхательная недостаточность",
        1
      ],
      [
        "mi",
        "Острый ИМ или ишемический инсульт",
        1
      ],
      [
        "infection",
        "Острая инфекция или ревматологическое заболевание",
        1
      ],
      [
        "bmi",
        "ИМТ ≥30 кг/м²",
        1
      ],
      [
        "hormone",
        "Текущая гормональная терапия",
        1
      ]
    ],
    "max": 20,
    "note": "Разработана для острых терапевтических стационарных больных, не для рутинной оценки после кардиохирургии. Не учитывает риск кровотечения. Не формирует назначение профилактики.",
    "url": "https://pubmed.ncbi.nlm.nih.gov/20738765/",
    "source": "Barbar et al., 2010"
  }
]);

function scoreRisk(def,data){
  let sum=0;
  for(const [name,label,options] of def.fields){
    const choices=Array.isArray(options)?options.map(x=>x[0]):["0",String(options)];
    const value=data.get(name);
    if(def.id==='hit' && name==='timing' && value==='uncertain')
      return ['Уточните день начала устойчивого снижения и даты предыдущих введений гепарина. При неоднозначном сроке автоматическая оценка 4Ts недоступна.'];
    if(!choices.includes(value))return ["Заполните все пункты; неизвестное значение нельзя считать отсутствием признака."];
    sum+=Number(value);
  }
  let interpretation="";
  if(def.id==="hit")interpretation=sum<=3?"низкая претестовая вероятность":sum<=5?"промежуточная претестовая вероятность":"высокая претестовая вероятность";
  if(def.id==="spesi")interpretation=sum===0?"низкий риск по sPESI":"повышенный риск по sPESI";
  if(def.id==="wellspe")interpretation=sum>4?"ТЭЛА вероятна по Wells":"ТЭЛА маловероятна по Wells";
  if(def.id==="padua")interpretation=sum>=4?"высокий риск по Padua":"низкий риск по Padua";
  if(def.id==="thakar")interpretation=sum>13?"вне опубликованных групп абсолютного риска":sum>=9?"группа 9–13":sum>=6?"группа 6–8":sum>=3?"группа 3–5":"группа 0–2";
  return ["",def.title.split(" · ")[0]+" · "+sum+" / "+def.max+" баллов"+(interpretation?" — "+interpretation:"")];
}
function renderRiskCards(){
  return riskDefinitions.map(def=>`<section class="card"><h2 class="syshead">${def.title}</h2><form data-calculator="${def.id}"><div>${def.fields.map(([name,label,options])=>`<label for="risk-${def.id}-${name}">${label}</label><select id="risk-${def.id}-${name}" name="${name}" required><option value="">Не выбрано</option>${(Array.isArray(options)?options:[["0","Нет (0)"],[String(options),"Да (+"+options+")"]]).map(([value,label])=>`<option value="${value}">${label}</option>`).join("")}</select>`).join("")}</div><div class="inline-actions"><button type="submit" class="btn">Рассчитать</button><button type="reset" class="btn secondary">Очистить</button></div><output class="calc-result" aria-live="polite"></output></form><p class="muted">${def.note}</p><p class="muted"><a href="${def.url}" target="_blank" rel="noopener noreferrer">${def.source}</a></p></section>`).join("");
}

const formulaDefinitions = [
  {
    "id": "cg",
    "title": "Cockcroft–Gault · расчётный клиренс креатинина",
    "fields": [
      [
        "age",
        "Возраст, лет"
      ],
      [
        "sex",
        "Пол для формулы",
        [
          [
            "male",
            "Мужской"
          ],
          [
            "female",
            "Женский"
          ]
        ]
      ],
      [
        "weight",
        "Масса, выбранная врачом для формулы, кг"
      ],
      [
        "creatinine",
        "Креатинин сыворотки, мкмоль/л"
      ]
    ],
    "note": "CrCl = (140 − возраст) × масса / (72 × креатинин в мг/дл); для женщин ×0,85. Пересчёт мкмоль/л в мг/дл: ÷88,4. Для взрослых со стабильным креатинином. При ожирении, отёках, крайних значениях массы и ОПП результат ненадёжен; выбор массы зависит от клинической задачи и локального протокола. Не равно рСКФ на 1,73 м².",
    "url": "https://www.kidney.org/professionals/kdoqi/cockcroft-gault-equation-estimating-creatinine-clearance",
    "source": "National Kidney Foundation"
  },
  {
    "id": "winter",
    "title": "Формула Уинтера · компенсация метаболического ацидоза",
    "fields": [
      [
        "hco3",
        "HCO₃⁻, ммоль/л"
      ],
      [
        "pco2",
        "Артериальное PaCO₂, мм рт. ст."
      ]
    ],
    "note": "Применять только при установленном первичном метаболическом ацидозе. Ожидаемое PaCO₂ = 1,5 × HCO₃⁻ + 8 ±2. При ИВЛ интерпретация зависит от настроек и клинического контекста.",
    "url": "https://www.merckmanuals.com/professional/nephrology/acid-base-regulation-and-disorders/acid-base-disorders",
    "source": "Merck Manual Professional"
  },
  {
    "id": "pvr",
    "title": "Лёгочная гемодинамика · PVR и TPG",
    "fields": [
      [
        "mpap",
        "Среднее ДЛА (mPAP), мм рт. ст."
      ],
      [
        "pawp",
        "ДЗЛА (PAWP), мм рт. ст."
      ],
      [
        "co",
        "Сердечный выброс, л/мин"
      ]
    ],
    "note": "TPG = mPAP − PAWP; PVR = TPG / CO; 1 ед. Вуда = 80 дин·с·см⁻⁵. Измерения должны быть одновременными и корректными; при шунтах используйте лёгочный кровоток, а не системный выброс. Не классифицирует лёгочную гипертензию самостоятельно.",
    "url": "https://academic.oup.com/eurheartj/article/43/38/3618/6673929",
    "source": "ESC/ERS 2022"
  },
  {
    "id": "svr",
    "title": "Системная гемодинамика · SVR",
    "fields": [
      [
        "map",
        "Среднее АД, мм рт. ст."
      ],
      [
        "rap",
        "Среднее давление в ПП (ЦВД), мм рт. ст."
      ],
      [
        "co",
        "Сердечный выброс, л/мин"
      ]
    ],
    "note": "SVR = 80 × (MAP − RAP) / CO. Используйте сопоставимые инвазивные измерения; не заменяет оценку перфузии.",
    "url": "https://www.jacc.org/doi/full/10.1016/j.jchf.2024.03.020",
    "source": "JACC Heart Failure 2024"
  },
  {
    "id": "ci",
    "title": "Сердечный индекс (CI)",
    "fields": [
      [
        "co",
        "Сердечный выброс, л/мин"
      ],
      [
        "bsa",
        "Площадь поверхности тела, м²"
      ]
    ],
    "note": "CI = CO / BSA. Вводится уже рассчитанная площадь поверхности тела.",
    "url": "https://academic.oup.com/eurheartj/article/43/38/3618/6673929",
    "source": "ESC/ERS 2022"
  }
];
function formulaResult(type,data){
 const n=k=>numeric(data.get(k))??NaN;
 const valid=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
 const err=["Заполните все поля и проверьте единицы, диапазон и исходные данные."];
 const fmt=v=>new Intl.NumberFormat("ru-RU",{maximumSignificantDigits:5,maximumFractionDigits:2}).format(v);
 if(type==="cg"){
 const a=n("age"),w=n("weight"),cr=n("creatinine"),sex=data.get("sex");
 if(!Number.isInteger(a)||!valid(a,18,120)||!valid(w,10,500)||!valid(cr,1,10000)||!["male","female"].includes(sex))return err;
 return ["","CrCl = "+fmt((140-a)*w/(72*cr/88.4)*(sex==="female"?0.85:1))+" мл/мин"];
 }
 if(type==="winter"){
 const h=n("hco3"),p=n("pco2");
 if(!valid(h,0.1,30)||!valid(p,1,250))return err;
 // Покрывает погрешность двоичной арифметики на включённых границах.
 const e=1.5*h+8,lo=e-2,hi=e+2,epsilon=1e-10;
 return ["","Ожидаемое PaCO₂: "+fmt(lo)+"–"+fmt(hi)+" мм рт. ст. · "+(p>hi+epsilon?"возможен сопутствующий респираторный ацидоз":p<lo-epsilon?"возможен сопутствующий респираторный алкалоз":"в пределах ожидаемой компенсации")];
 }
 const co=n("co");if(!valid(co,0.1,30))return err;
 if(type==="pvr"||type==="svr"){
 const p1=n(type==="pvr"?"mpap":"map"),p2=n(type==="pvr"?"pawp":"rap");
 if(!valid(p1,0,250)||!valid(p2,-20,100)||p1<p2)return err;
 const grad=p1-p2,wu=grad/co;
 return ["",type==="pvr"?"TPG = "+fmt(grad)+" мм рт. ст. · PVR = "+fmt(wu)+" ед. Вуда ("+fmt(wu*80)+" дин·с·см⁻⁵)":"SVR = "+fmt(wu*80)+" дин·с·см⁻⁵"];
 }
 if(type==="ci"){
 const bsa=n("bsa");if(!valid(bsa,0.2,5))return err;
 return ["","CI = "+fmt(co/bsa)+" л/мин/м²"];
 }
 return err;
}
function renderFormulaCards(){
 return formulaDefinitions.map(d=>`<section class="card"><h2 class="syshead">${d.title}</h2><form data-calculator="${d.id}"><div class="grid">${d.fields.map(([name,label,opts])=>`<div><label for="formula-${d.id}-${name}">${label}</label>${opts?`<select name="${name}" id="formula-${d.id}-${name}" required><option value="">Не выбрано</option>${opts.map(([v,l])=>`<option value="${v}">${l}</option>`).join("")}</select>`:`<input id="formula-${d.id}-${name}" name="${name}" inputmode="decimal" autocomplete="off" required>`}</div>`).join("")}</div><div class="inline-actions"><button type="submit" class="btn">Рассчитать</button><button type="reset" class="btn secondary">Очистить</button></div><output class="calc-result" aria-live="polite"></output></form><p class="muted">${d.note}</p><p class="muted"><a href="${d.url}" target="_blank" rel="noopener noreferrer">${d.source}</a></p></section>`).join("");
}

const CALC_FAVORITES_KEY = "ordinator-calculator-favorites-v1";
function loadCalcFavorites(){
 try {const ids=JSON.parse(localStorage.getItem(CALC_FAVORITES_KEY)||"[]");return new Set(Array.isArray(ids)?ids.filter(x=>typeof x==="string"):[]);}
 catch{return new Set();}
}
function filterCalcCards(app){
 const query=app.querySelector("[data-calc-search]")?.value.trim().toLocaleLowerCase("ru")||"";
 const only=app.querySelector("[data-calc-favorites-only]")?.checked;
 const favorites=loadCalcFavorites();
 let count=0;
 for(const form of app.querySelectorAll("form[data-calculator]")){
   const card=form.closest("section.card");
   if(!card)continue;
   const title=(card.querySelector("h2")?.textContent||"").toLocaleLowerCase("ru");
   const id=form.dataset.calculator;
   const shown=(!only||favorites.has(id))&&(!query||title.includes(query)||id.includes(query));
   card.style.display=shown?"":"none";
   if(shown)count++;
 }
 const status=app.querySelector("[data-calc-count]");
 if(status)status.textContent="Найдено: "+count;
}
export function renderCalculators() {
  const markup = `<div class="big">Клинические калькуляторы</div>
    <section class="card"><label for="calc-search">Найти калькулятор</label><input id="calc-search" data-calc-search type="search" placeholder="Например, ГИТ, СКФ, PVR" autocomplete="off"><label><input type="checkbox" data-calc-favorites-only style="width:auto"> Только избранные</label><p class="muted" data-calc-count role="status"></p></section>
    <p class="alert">Новые шкалы — проверочная версия. Не используйте без независимой клинической проверки. Введённые в новые шкалы данные не сохраняются и не отправляются на сервер.</p>
    <section class="card"><h2 class="syshead">Операционные риски · онлайн</h2>
    <p class="muted">Официальные калькуляторы; для их работы нужен интернет. Данные не переносятся автоматически. Не вводите идентификаторы пациента.</p>
    <p><a href="https://riskcalc.sts.org/" target="_blank" rel="noopener noreferrer">STS ACSD Operative Risk Calculator</a></p>
    <p><a href="https://www.euroscore.org/index.php?id=17" target="_blank" rel="noopener noreferrer">EuroSCORE II</a></p>
    </section>
    <h2 class="sectionTitle">Шкалы риска · офлайн</h2>
    ${renderRiskCards()}
    <h2 class="sectionTitle">КЩС, почки и гемодинамика · офлайн</h2>
    ${renderFormulaCards()}
    <h2 class="sectionTitle">Почки и инфузии</h2>
    <section class="card" aria-labelledby="gfr-title">
      <h2 class="syshead" id="gfr-title">рСКФ по CKD-EPI 2021</h2>
      <form data-calculator="gfr">
        <div class="grid">
          <div><label for="calc-age">Возраст, лет</label><input id="calc-age" name="age" inputmode="numeric" autocomplete="off" required></div>
          <div><label for="calc-sex">Пол для формулы</label><select id="calc-sex" name="sex" required><option value="">Выбрать</option><option value="female">Женский</option><option value="male">Мужской</option></select></div>
          <div><label for="calc-creatinine">Креатинин сыворотки (IDMS)</label><input id="calc-creatinine" name="creatinine" inputmode="decimal" autocomplete="off" required></div>
          <div><label for="calc-creatinine-unit">Единица креатинина</label><select id="calc-creatinine-unit" name="unit"><option value="umol">мкмоль/л</option><option value="mgdl">мг/дл</option></select></div>
        </div>
        <div class="inline-actions"><button type="submit" class="btn">Рассчитать рСКФ</button><button type="reset" class="btn secondary">Очистить</button></div>
        <output class="calc-result" aria-live="polite"></output>
      </form>
      <p class="muted">Для взрослых со стабильным креатинином. При его быстром изменении, в том числе при ОПП, оценка может быть недостоверной.</p>
      <details>
        <summary>Формула CKD-EPI 2021</summary>
        <p>рСКФ = 142 × min(SCr/κ, 1)<sup>α</sup> × max(SCr/κ, 1)<sup>−1,200</sup> × 0,9938<sup>возраст</sup> × F</p>
        <ul class="muted">
          <li>Для женщин κ = 0,7, α = −0,241, F = 1,012.</li>
          <li>Для мужчин κ = 0,9, α = −0,302, F = 1.</li>
        </ul>
        <p class="muted">SCr — креатинин сыворотки в мг/дл. Значение в мкмоль/л делится на 88,4. Возраст в годах, результат в мл/мин/1,73 м².</p>
        <p class="muted"><a href="https://www.niddk.nih.gov/research-funding/research-programs/kidney-clinical-research-epidemiology/laboratory/glomerular-filtration-rate-equations/adults" target="_blank" rel="noopener noreferrer">Источник формулы · NIDDK</a></p>
      </details>
    </section>
    <section class="card" aria-labelledby="infusion-title">
      <h2 class="syshead" id="infusion-title">Дофамин и добутамин</h2>
      <form data-calculator="infusion">
        <div class="grid">
          <div><label for="calc-drug">Препарат</label><select id="calc-drug" name="drug" required><option value="">Выбрать</option><option value="Дофамин">Дофамин</option><option value="Добутамин">Добутамин</option></select></div>
          <div><label for="calc-mode">Что рассчитать</label><select id="calc-mode" name="mode"><option value="rate">Скорость, мл/ч</option><option value="dose">Дозу, мкг/кг/мин</option></select></div>
          <div><label for="calc-weight">Масса, кг</label><input id="calc-weight" name="weight" inputmode="decimal" autocomplete="off" required></div>
          <div><label for="calc-value" data-infusion-value-label>Назначенная доза, мкг/кг/мин</label><input id="calc-value" name="value" inputmode="decimal" autocomplete="off" required></div>
          <div><label for="calc-amount">Всего препарата, мг</label><input id="calc-amount" name="amount" inputmode="decimal" autocomplete="off" required></div>
          <div><label for="calc-volume">Итоговый объём раствора, мл</label><input id="calc-volume" name="volume" inputmode="decimal" autocomplete="off" required></div>
        </div>
        <div class="inline-actions"><button type="submit" class="btn">Рассчитать инфузию</button><button type="reset" class="btn secondary">Очистить</button></div>
        <output class="calc-result" aria-live="polite"></output>
      </form>
      <p class="alert">Калькулятор пересчитывает дозу и скорость инфузии. Перед настройкой инфузомата сверь назначение, массу и концентрацию на этикетке готового раствора.</p>
      <p class="muted">Формулы в инструкциях FDA для <a href="https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/018826s051lbl.pdf" target="_blank" rel="noopener noreferrer">дофамина</a> и <a href="https://www.accessdata.fda.gov/drugsatfda_docs/label/2026/020201Orig1s047lbl.pdf" target="_blank" rel="noopener noreferrer">добутамина</a>.</p>
    </section>`;
  const favorites = loadCalcFavorites();
  return markup.replace(/<form data-calculator="([a-z0-9]+)">/g, (tag,id)=>tag+`<button type="button" class="btn secondary" data-calc-favorite="${id}" aria-pressed="${favorites.has(id)}">${favorites.has(id)?'★ В избранном':'☆ В избранное'}</button>`).replaceAll('</output>', '</output><div class="inline-actions"><button type="button" class="btn secondary" data-calc-copy disabled>Копировать результат</button></div>');
}

function gfrResult(data) {
  const age = numeric(data.get('age'));
  if (!Number.isInteger(age) || age < 18 || age > 120) return ['Введите возраст целым числом от 18 до 120 лет.'];
  if (!['umol','mgdl'].includes(data.get('unit'))) return ['Выберите единицу измерения креатинина.'];
  const creatinine = numeric(data.get('creatinine'));
  if (creatinine === null || creatinine <= 0) return ['Введите положительное значение креатинина.'];
  const creatinineUmol = data.get('unit') === 'mgdl' ? creatinine * 88.4 : creatinine;
  const result = egfr2021(creatinineUmol, age, data.get('sex'));
  if (!Number.isFinite(result) || result <= 0) return ['Проверьте исходные данные для расчёта.'];
  return ['', `рСКФ · ${(result < 0.1 ? displayNumber(result) : gfrFormatter.format(result))} мл/мин/1,73 м²`];
}

function infusionResult(data) {
  if (!['Дофамин','Добутамин'].includes(data.get('drug'))) return ['Выберите препарат.'];
  const mode = data.get('mode');
  const calculation = infusion({
    mode,
    weight: numeric(data.get('weight')),
    amount: numeric(data.get('amount')),
    volume: numeric(data.get('volume')),
    value: numeric(data.get('value')),
  });
  if (!calculation) return ['Проверьте ввод. Масса, количество препарата и объём должны быть больше нуля, а доза или скорость — неотрицательной.'];
  const unit = mode === 'rate' ? 'мл/ч' : 'мкг/кг/мин';
  const {concentration, result} = calculation;
  return ['', `${data.get('drug')} · ${displayNumber(result)} ${unit}\nКонцентрация · ${displayNumber(concentration)} мкг/мл`];
}

function reviewInputs(form) {
  const type=form.dataset.calculator;
  const data=new FormData(form);
  const get=key=>data.get(key);
  if(type==='infusion'){
    const unit=get('mode')==='rate'?'мкг/кг/мин':'мл/ч';
    return [get('drug'),get('weight')+' кг',get('amount')+' мг в '+get('volume')+' мл',get('value')+' '+unit].join(' · ');
  }
  if(type==='cg'||type==='gfr'){
    const unit=get('unit')==='mgdl'?'мг/дл':'мкмоль/л';
    const weight=type==='cg'?' · '+get('weight')+' кг':'';
    return get('age')+' лет · '+(get('sex')==='female'?'Ж':'М')+weight+' · креатинин '+get('creatinine')+' '+unit;
  }
  return '';
}

export function bindCalculators(app) {
  const clearResult = event => {
    const form = event.target.closest('form[data-calculator]');
    if (form) {form.querySelector('[data-review]')?.remove();const output=form.querySelector('output'); output.textContent = ''; output.classList.remove('danger-text'); const copy=form.querySelector('[data-calc-copy]'); if(copy){copy.disabled=true;copy.textContent='Копировать результат';}}
  };
  app.addEventListener('input', clearResult);
  app.addEventListener('input',event=>{if(event.target.matches('[data-calc-search]'))filterCalcCards(app);});
  app.addEventListener('change',event=>{if(event.target.matches('[data-calc-favorites-only]'))filterCalcCards(app);});
  app.addEventListener('click',async event=>{
    const favorite=event.target.closest('[data-calc-favorite]');
    if(favorite){
      const ids=loadCalcFavorites(),id=favorite.dataset.calcFavorite;
      if(ids.has(id))ids.delete(id);else ids.add(id);
      try{localStorage.setItem(CALC_FAVORITES_KEY,JSON.stringify([...ids]));}
      catch{favorite.textContent='Не удалось сохранить';return;}
      favorite.setAttribute('aria-pressed',String(ids.has(id)));
      favorite.textContent=ids.has(id)?'★ В избранном':'☆ В избранное';
      filterCalcCards(app);return;
    }
    const copy=event.target.closest('[data-calc-copy]');
    if(!copy||copy.disabled)return;
    const result=copy.closest('form[data-calculator]')?.querySelector('output')?.textContent;
    if(!result)return;
    const review=copy.closest('form').querySelector('[data-review]');
    if(review && !window.confirm(review.textContent+'\nДанные и единицы проверены? Скопировать результат?'))return;
    const title=copy.closest('section')?.querySelector('h2')?.textContent||'Расчёт';
    try{await navigator.clipboard.writeText(title+'\n'+result+'\nПроверочная версия — результат требует клинической проверки.');copy.textContent='Скопировано';}
    catch{copy.textContent='Копирование недоступно — выделите результат вручную';}
  });
  app.addEventListener('reset', event => {
    clearResult(event);
    const label=event.target.querySelector('[data-infusion-value-label]');
    if(label) label.textContent='Назначенная доза, мкг/кг/мин';
  });
  app.addEventListener('change', event => {
    if (!event.target.matches('select')) return;
    const form = event.target.closest('form[data-calculator]');
    if (!form) return;
    clearResult(event);
    if (event.target.name === 'mode') {
      form.elements.namedItem('value').value = '';
      form.querySelector('[data-infusion-value-label]').textContent =
        event.target.value === 'rate' ? 'Назначенная доза, мкг/кг/мин' : 'Текущая скорость, мл/ч';
    }
    if (event.target.name === 'unit') form.elements.namedItem('creatinine').value = '';
  });
  app.addEventListener('submit', event => {
    const form = event.target;
    if (!form.matches('form[data-calculator]')) return;
    event.preventDefault();
    const data = new FormData(form);
    const type = form.dataset.calculator;
    const def = riskDefinitions.find(item => item.id === type);
    const [error, result] = def ? scoreRisk(def, data) : formulaDefinitions.some(d=>d.id===type) ? formulaResult(type,data) : type === 'gfr' ? gfrResult(data) : infusionResult(data);
    const output = form.querySelector('output');
    output.classList.toggle('danger-text', Boolean(error));
    output.textContent = error || result;
    form.querySelector('[data-review]')?.remove();
    const inputs=error?'':reviewInputs(form);
    if(inputs){
      const warning=document.createElement('p');
      warning.dataset.review='';
      warning.className='alert';
      warning.setAttribute('role','status');
      warning.textContent='Проверьте значения и единицы. Расчёт не гарантирует клиническую правдоподобность данных. '+inputs;
      output.after(warning);
    }
    const copy=form.querySelector('[data-calc-copy]');if(copy){copy.disabled=Boolean(error)||!result;copy.textContent='Копировать результат';}
  });
}
