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

export function renderCalculators() {
  return `<div class="big">Расчёты</div>
    <section class="card" aria-labelledby="gfr-title">
      <h2 class="syshead" id="gfr-title">рСКФ по CKD-EPI 2021</h2>
      <form data-calculator="gfr">
        <div class="grid">
          <div><label for="calc-age">Возраст, лет</label><input id="calc-age" name="age" inputmode="numeric" autocomplete="off" required></div>
          <div><label for="calc-sex">Пол для формулы</label><select id="calc-sex" name="sex" required><option value="">Выбрать</option><option value="female">Женский</option><option value="male">Мужской</option></select></div>
          <div><label for="calc-creatinine">Креатинин сыворотки (IDMS)</label><input id="calc-creatinine" name="creatinine" inputmode="decimal" autocomplete="off" required></div>
          <div><label for="calc-creatinine-unit">Единица креатинина</label><select id="calc-creatinine-unit" name="unit"><option value="umol">мкмоль/л</option><option value="mgdl">мг/дл</option></select></div>
        </div>
        <div class="inline-actions"><button type="submit" class="btn">Рассчитать рСКФ</button></div>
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
        <div class="inline-actions"><button type="submit" class="btn">Рассчитать инфузию</button></div>
        <output class="calc-result" aria-live="polite"></output>
      </form>
      <p class="alert">Калькулятор пересчитывает дозу и скорость инфузии. Перед настройкой инфузомата сверь назначение, массу и концентрацию на этикетке готового раствора.</p>
      <p class="muted">Формулы в инструкциях FDA для <a href="https://www.accessdata.fda.gov/drugsatfda_docs/label/2025/018826s051lbl.pdf" target="_blank" rel="noopener noreferrer">дофамина</a> и <a href="https://www.accessdata.fda.gov/drugsatfda_docs/label/2026/020201Orig1s047lbl.pdf" target="_blank" rel="noopener noreferrer">добутамина</a>.</p>
    </section>`;
}

function gfrResult(data) {
  const age = numeric(data.get('age'));
  if (!Number.isInteger(age) || age < 18 || age > 120) return ['Введите возраст целым числом от 18 до 120 лет.'];
  const creatinine = numeric(data.get('creatinine'));
  if (creatinine === null || creatinine <= 0) return ['Введите положительное значение креатинина.'];
  const creatinineUmol = data.get('unit') === 'mgdl' ? creatinine * 88.4 : creatinine;
  const result = egfr2021(creatinineUmol, age, data.get('sex'));
  if (!Number.isFinite(result) || result <= 0) return ['Проверьте исходные данные для расчёта.'];
  return ['', `рСКФ · ${(result < 0.1 ? displayNumber(result) : gfrFormatter.format(result))} мл/мин/1,73 м²`];
}

function infusionResult(data) {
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

export function bindCalculators(app) {
  const clearResult = event => {
    const form = event.target.closest('form[data-calculator]');
    if (form) form.querySelector('output').textContent = '';
  };
  app.addEventListener('input', clearResult);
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
    const [error, result] = form.dataset.calculator === 'gfr' ? gfrResult(data) : infusionResult(data);
    const output = form.querySelector('output');
    output.classList.toggle('danger-text', Boolean(error));
    output.textContent = error || result;
  });
}
