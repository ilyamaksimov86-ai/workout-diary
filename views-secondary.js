import {
  LOAD_BASIS_LABELS,
  INTENSITY_LABELS,
  WELLBEING_OPTIONS,
  RIR_OPTIONS,
  formatDateRu,
  formatShortDateRu,
  formatDecimalRu,
  formatRir,
  parseDecimalInput,
  parseIntInput,
  parseRirValue,
  isValidISODate,
  isPlankExerciseId,
  isWorkingSet,
  getExerciseDef,
  getSessionSetCounts,
  formatExerciseFactSummary,
  getAnalyticsExerciseOptions,
  computeExerciseSeries,
  computePlankAnalytics,
  computeEnergyAndFrequency,
  computeCheckpointComparison,
  getNextPlankPlan,
  renumberSessions,
  todayMoscowISO,
} from './engine.js';
import { renderLineChartSVG, renderBarChartSVG } from './charts.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const WEEKDAY_NAMES = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

function shiftMonthKey(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthTitle(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTH_NAMES[m - 1] || ''} ${y}`;
}

// ============================================================
// HISTORY VIEW (Calendar + Filters + Detail/Edit/Delete + Skips)
// ============================================================
export function renderHistoryView(ctx) {
  const { mainEl, dataset, ui, openSheet, closeSheet, persistDataset, showToast, rerender } = ctx;
  const completed = (dataset.sessions || [])
    .filter((s) => s.status === 'completed')
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

  if (!ui.historyMonth) {
    ui.historyMonth = completed[0]?.date.slice(0, 7) || todayMoscowISO().slice(0, 7);
  }

  // Build calendar cells for ui.historyMonth
  const [cy, cm] = ui.historyMonth.split('-').map(Number);
  const firstDay = new Date(Date.UTC(cy, cm - 1, 1));
  const daysInMonth = new Date(Date.UTC(cy, cm, 0)).getUTCDate();
  const startOffset = (firstDay.getUTCDay() + 6) % 7; // Mon=0

  const sessByDate = new Map();
  for (const s of completed) {
    if (!sessByDate.has(s.date)) sessByDate.set(s.date, []);
    sessByDate.get(s.date).push(s);
  }
  const eventByDate = new Map();
  for (const ev of dataset.calendar_events || []) {
    eventByDate.set(ev.date, ev);
  }

  const calCells = [];
  for (let i = 0; i < startOffset; i += 1) calCells.push('<div class="cal-cell empty"></div>');
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = `${cy}-${String(cm).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const list = sessByDate.get(iso) || [];
    const ev = eventByDate.get(iso);
    if (list.length > 0) {
      const s = list[0];
      calCells.push(`
        <button type="button" class="cal-cell has-workout" data-open-session="${esc(s.id)}" title="${esc(formatDateRu(iso))} · День ${esc(s.template_id)}">
          <span class="num">${d}</span>
          <span class="cal-tag">${esc(s.template_id || '✓')}</span>
        </button>
      `);
    } else if (ev?.status === 'skipped') {
      calCells.push(`
        <button type="button" class="cal-cell has-skip" data-cal-event="${esc(iso)}" title="Пропуск: ${esc(ev.reason || '')}">
          <span class="num">${d}</span>
          <span class="cal-tag">⊘</span>
        </button>
      `);
    } else if (ev?.status === 'rescheduled') {
      calCells.push(`
        <button type="button" class="cal-cell has-reschedule" data-cal-event="${esc(iso)}" title="Перенос: ${esc(ev.reason || '')}">
          <span class="num">${d}</span>
          <span class="cal-tag">⇄</span>
        </button>
      `);
    } else {
      calCells.push(`<div class="cal-cell num">${d}</div>`);
    }
  }

  // Filters
  const filtered = completed.filter((s) => {
    if (ui.historyTemplate !== 'all' && s.template_id !== ui.historyTemplate) return false;
    if (ui.historyMonthFilter && !s.date.startsWith(ui.historyMonthFilter)) return false;
    if (ui.historyExercise !== 'all') {
      const hasEx = (s.exercises || []).some((e) => e.exercise_id === ui.historyExercise);
      if (!hasEx) return false;
    }
    return true;
  });

  const exOptions = (dataset.exercise_catalog || [])
    .map((e) => `<option value="${esc(e.id)}" ${ui.historyExercise === e.id ? 'selected' : ''}>${esc(e.name)}</option>`)
    .join('');

  const monthEvents = (dataset.calendar_events || []).filter((e) => e.date.startsWith(ui.historyMonth));

  mainEl.innerHTML = `
    <div class="stack-lg">
      <div class="page-head">
        <h1 class="page-title">История</h1>
        <button type="button" class="btn btn-glass btn-sm" id="addCalEventBtn">+ Пропуск / перенос</button>
      </div>

      <details class="glass-panel calendar-box" id="historyCalendar" ${ui.historyCalendarOpen ? 'open' : ''}>
        <summary class="calendar-summary">Календарь · ${esc(monthTitle(ui.historyMonth))}</summary>
        <div class="stack">
        <div class="row-between">
          <button type="button" class="icon-btn" id="calPrevBtn" aria-label="Предыдущий месяц">‹</button>
          <h2 class="section-title">${esc(monthTitle(ui.historyMonth))}</h2>
          <button type="button" class="icon-btn" id="calNextBtn" aria-label="Следующий месяц">›</button>
        </div>
        <div class="cal-grid">
          ${WEEKDAY_NAMES.map((w) => `<div class="cal-dow">${w}</div>`).join('')}
          ${calCells.join('')}
        </div>
        <div class="row-wrap muted" style="font-size:12px;">
          <span class="status-pill accent">A/B/C Тренировка</span>
          <span class="status-pill warn">⊘ Пропуск</span>
          <span class="status-pill">⇄ Перенос</span>
        </div>
        ${monthEvents.length ? `
          <div class="divider-list">
            ${monthEvents.map((ev) => `
              <div class="divider-row">
                <div>
                  <strong class="num">${formatDateRu(ev.date)}</strong> · ${ev.status === 'skipped' ? '⊘ Пропуск' : '⇄ Перенос'}
                  ${ev.reason ? `<div class="muted">${esc(ev.reason)}</div>` : ''}
                </div>
                <button type="button" class="btn btn-glass btn-sm" data-del-cal="${esc(ev.date)}|${esc(ev.status)}">Убрать</button>
              </div>
            `).join('')}
          </div>
        ` : ''}
        </div>
      </details>

      <section class="stack">
        <div class="row-wrap">
          <div class="segmented" role="group" aria-label="Фильтр по дню">
            ${['all', 'A', 'B', 'C'].map((t) => `
              <button type="button" class="seg-btn ${ui.historyTemplate === t ? 'active' : ''}" data-hist-tpl="${t}">${t === 'all' ? 'Все' : `День ${t}`}</button>
            `).join('')}
          </div>
          <select class="select" id="histMonthFilter" aria-label="Месяц тренировок">
            <option value="">Все даты</option>
            ${[...new Set(completed.map(s => s.date.slice(0,7)))].map(ym => `<option value="${ym}" ${ui.historyMonthFilter === ym ? 'selected' : ''}>${esc(monthTitle(ym))}</option>`).join('')}
          </select>
          <select class="select" id="histExFilter" style="max-width:260px;" aria-label="Фильтр по упражнению">
            <option value="all">Все упражнения</option>
            ${exOptions}
          </select>
        </div>

        ${filtered.length === 0
          ? `<div class="glass-panel muted" style="text-align:center;padding:28px;">Завершённых тренировок по выбранному фильтру пока нет.</div>`
          : `<div class="stack">${filtered.map((s) => {
              const counts = getSessionSetCounts(s);
              const subs = (s.exercises || []).filter((e) => e.planned_exercise_id && e.planned_exercise_id !== e.exercise_id);
              return `
                <button type="button" class="session-row-btn" data-open-session="${esc(s.id)}">
                  <div class="row-between">
                    <div class="row">
                      <span class="status-pill accent">${s.cycle_session_no ? `№${s.cycle_session_no}` : 'Корпус'} · ${esc(s.template_id || 'Планка')}</span>
                      <strong class="num">${formatDateRu(s.date)}</strong>
                    </div>
                    <span class="muted num">${s.energy_1_10 !== null && s.energy_1_10 !== undefined ? `Энергия ${s.energy_1_10}/10` : 'Энергия: не указано'}</span>
                  </div>
                  <div class="row-wrap secondary" style="font-size:13px;">
                    <span class="num">${counts.dynamicSets} динам. подх.${counts.plankSets ? ` + ${counts.plankSets} удерж.` : ''}</span>
                    ${s.plank_cycle_session_no ? `<span class="status-pill ok">✓ Планка ${s.plank_cycle_session_no}/10</span>` : ''}
                    ${s.wellbeing ? `<span>· ${esc(s.wellbeing)}</span>` : ''}
                    ${subs.length ? `<span class="status-pill">⇄ Замен: ${subs.length}</span>` : ''}
                  </div>
                  ${s.notes ? `<div class="muted">${esc(s.notes)}</div>` : ''}
                </button>
              `;
            }).join('')}</div>`
        }
      </section>
    </div>
  `;

  mainEl.querySelector('#historyCalendar')?.addEventListener('toggle', e => { ui.historyCalendarOpen = e.target.open; });
  mainEl.querySelector('#calPrevBtn')?.addEventListener('click', () => {
    ui.historyMonth = shiftMonthKey(ui.historyMonth, -1);
    rerender();
  });
  mainEl.querySelector('#calNextBtn')?.addEventListener('click', () => {
    ui.historyMonth = shiftMonthKey(ui.historyMonth, 1);
    rerender();
  });
  mainEl.querySelectorAll('[data-hist-tpl]').forEach((b) => {
    b.addEventListener('click', () => {
      ui.historyTemplate = b.dataset.histTpl;
      rerender();
    });
  });
  mainEl.querySelector('#histMonthFilter')?.addEventListener('change', e => { ui.historyMonthFilter = e.target.value; rerender(); });
  mainEl.querySelector('#histExFilter')?.addEventListener('change', (e) => {
    ui.historyExercise = e.target.value;
    rerender();
  });
  mainEl.querySelectorAll('[data-open-session]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const session = (dataset.sessions || []).find((s) => s.id === btn.dataset.openSession);
      if (session) openSessionDetailSheet(ctx, session);
    });
  });
  mainEl.querySelector('#addCalEventBtn')?.addEventListener('click', () => openCalendarEventSheet(ctx));
  mainEl.querySelectorAll('[data-del-cal]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [date, status] = btn.dataset.delCal.split('|');
      dataset.calendar_events = (dataset.calendar_events || []).filter((e) => !(e.date === date && e.status === status));
      await persistDataset();
      showToast('Отметка удалена');
      rerender();
    });
  });
}

function openCalendarEventSheet(ctx) {
  const { dataset, openSheet, closeSheet, persistDataset, showToast, rerender } = ctx;
  const sessionsOpts = (dataset.sessions || [])
    .filter((s) => s.status === 'completed')
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((s) => `<option value="${esc(s.id)}">${formatDateRu(s.date)} · День ${esc(s.template_id)}</option>`)
    .join('');

  openSheet({
    title: 'Пропуск или перенос',
    body: `
      <p class="muted" style="margin:0;">Пропуски не увеличивают счётчики цикла и не требуют «отрабатывать» объём.</p>
      <div>
        <label class="field-label" for="calEvDate">Дата</label>
        <input type="date" class="input" id="calEvDate" value="${todayMoscowISO()}">
      </div>
      <div>
        <label class="field-label" for="calEvStatus">Тип события</label>
        <select class="select" id="calEvStatus">
          <option value="skipped">Пропуск тренировки</option>
          <option value="rescheduled">Перенос на другую дату</option>
        </select>
      </div>
      <div id="calEvLinkedWrap" hidden>
        <label class="field-label" for="calEvLinked">Фактическая тренировка (если уже выполнена)</label>
        <select class="select" id="calEvLinked">
          <option value="">Не привязывать</option>
          ${sessionsOpts}
        </select>
      </div>
      <div>
        <label class="field-label" for="calEvReason">Причина / комментарий</label>
        <input type="text" class="input" id="calEvReason" placeholder="Например: плохое самочувствие или командировка" maxlength="140">
      </div>
    `,
    foot: `
      <button type="button" class="btn btn-glass" id="calCancelBtn">Отмена</button>
      <button type="button" class="btn btn-primary" style="flex:1;" id="calSaveBtn">Сохранить</button>
    `,
    onMount: (root) => {
      const statusSel = root.querySelector('#calEvStatus');
      const linkedWrap = root.querySelector('#calEvLinkedWrap');
      statusSel.addEventListener('change', () => {
        linkedWrap.hidden = statusSel.value !== 'rescheduled';
      });
      root.querySelector('#calCancelBtn').addEventListener('click', closeSheet);
      root.querySelector('#calSaveBtn').addEventListener('click', async () => {
        const date = root.querySelector('#calEvDate').value;
        if (!isValidISODate(date)) { showToast('Укажите корректную дату'); return; }
        const status = statusSel.value;
        const reason = root.querySelector('#calEvReason').value.trim();
        const actualId = status === 'rescheduled' ? (root.querySelector('#calEvLinked').value || null) : null;
        dataset.calendar_events = dataset.calendar_events || [];
        dataset.calendar_events.push({
          date,
          status,
          reason,
          ...(actualId ? { actual_session_id: actualId } : {}),
        });
        await persistDataset();
        closeSheet();
        showToast(status === 'skipped' ? 'Пропуск отмечен' : 'Перенос отмечен');
        rerender();
      });
    },
  });
}

export function openSessionDetailSheet(ctx, session) {
  const { dataset, openSheet, closeSheet, persistDataset, showToast, rerender } = ctx;
  const counts = getSessionSetCounts(session);

  const exHtml = (session.exercises || []).map((ex) => {
    const def = getExerciseDef(dataset, ex.exercise_id);
    const plannedDef = ex.planned_exercise_id && ex.planned_exercise_id !== ex.exercise_id
      ? getExerciseDef(dataset, ex.planned_exercise_id)
      : null;
    const isPlank = isPlankExerciseId(ex.exercise_id);
    const basisLabel = LOAD_BASIS_LABELS[ex.load_basis] || ex.load_basis || '';
    const setsHtml = (ex.sets || []).map((st) => {
      const rirStr = formatRir(st);
      if (isPlank) {
        return `<div class="divider-row" style="padding:6px 0;"><span class="num muted">Подход ${st.set_no}</span><strong class="num">${st.duration_sec !== null && st.duration_sec !== undefined ? `${st.duration_sec} сек` : 'не указано'}</strong></div>`;
      }
      let loadStr = '';
      if (ex.load_basis === 'bodyweight_plus_external') {
        const parts = ['Собств. вес'];
        if (st.body_mass_kg) parts.push(`${formatDecimalRu(st.body_mass_kg)} кг`);
        if (st.external_weight_kg > 0) parts.push(`+${formatDecimalRu(st.external_weight_kg)} кг`);
        if (st.assistance_kg > 0) parts.push(`помощь ${formatDecimalRu(st.assistance_kg)} кг`);
        loadStr = parts.join(' · ');
      } else {
        const pref = ex.load_basis === 'external_added' ? '+' : '';
        loadStr = st.weight_kg !== null && st.weight_kg !== undefined ? `${pref}${formatDecimalRu(st.weight_kg)} кг` : 'вес: не указано';
      }
      return `
        <div class="divider-row" style="padding:6px 0;">
          <span class="num muted">#${st.set_no}${st.is_warmup ? ' (разм.)' : ''}</span>
          <span class="num"><strong>${loadStr}</strong> × <strong>${st.reps ?? 'не указано'}</strong></span>
          <span class="num muted">RIR: ${rirStr ?? 'не указано'}</span>
        </div>
      `;
    }).join('');

    return `
      <div class="ex-hint-box">
        <div class="row-between">
          <strong>${esc(def.name)}</strong>
          <span class="muted" style="font-size:12px;">${esc(basisLabel)}</span>
        </div>
        ${plannedDef ? `<div class="status-pill" style="width:fit-content;">⇄ Вместо: ${esc(plannedDef.name)}</div>` : ''}
        ${ex.note ? `<div class="muted">${esc(ex.note)}</div>` : ''}
        <div class="divider-list">${setsHtml}</div>
      </div>
    `;
  }).join('');

  openSheet({
    title: `${session.cycle_session_no ? `Тренировка №${session.cycle_session_no}` : 'Занятие (корпус)'} · ${formatDateRu(session.date)}`,
    body: `
      <div class="row-wrap">
        ${session.template_id ? `<span class="status-pill accent">День ${esc(session.template_id)}</span>` : ''}
        ${session.planned_intensity ? `<span class="status-pill">${esc(INTENSITY_LABELS[session.planned_intensity] || session.planned_intensity)}</span>` : ''}
        ${session.plank_cycle_session_no ? `<span class="status-pill ok">✓ Планка ${session.plank_cycle_session_no}/10</span>` : ''}
      </div>
      <div class="ex-hint-box">
        <div><strong>Подходы:</strong> <span class="num">${counts.dynamicSets} динамических${counts.plankSets ? ` + ${counts.plankSets} удержаний (${counts.plankSeconds} сек)` : ''}</span></div>
        <div><strong>Энергия:</strong> <span class="num">${session.energy_1_10 !== null && session.energy_1_10 !== undefined ? `${session.energy_1_10}/10` : 'не указано'}</span></div>
        <div><strong>Самочувствие:</strong> ${session.wellbeing ? esc(session.wellbeing) : 'не указано'}</div>
        ${session.duration_min ? `<div><strong>Длительность:</strong> <span class="num">${session.duration_min} мин</span></div>` : ''}
        <div><strong>Заметки:</strong> ${session.notes ? esc(session.notes) : 'не указано'}</div>
      </div>
      <div class="stack-sm">${exHtml}</div>
    `,
    foot: `
      <button type="button" class="btn btn-danger btn-sm" id="delSessionBtn">Удалить</button>
      <button type="button" class="btn btn-glass btn-sm" id="editSessionBtn">Редактировать</button>
      <button type="button" class="btn btn-primary btn-sm" style="margin-left:auto;" id="closeDetailBtn">Закрыть</button>
    `,
    onMount: (root) => {
      root.querySelector('#closeDetailBtn').addEventListener('click', closeSheet);
      root.querySelector('#editSessionBtn').addEventListener('click', () => openEditSessionSheet(ctx, session));
      root.querySelector('#delSessionBtn').addEventListener('click', () => {
        openSheet({
          title: 'Аннулировать запись?',
          body: `<p class="secondary" style="margin:0;">Тренировка от <strong>${formatDateRu(session.date)}</strong> будет удалена из истории, а все счётчики и номера занятий пересчитаются автоматически.</p>`,
          foot: `
            <button type="button" class="btn btn-glass" id="cancelDelSess">Отмена</button>
            <button type="button" class="btn btn-danger" style="flex:1;" id="confirmDelSess">Удалить запись</button>
          `,
          onMount: (r2) => {
            r2.querySelector('#cancelDelSess').addEventListener('click', () => openSessionDetailSheet(ctx, session));
            r2.querySelector('#confirmDelSess').addEventListener('click', async () => {
              dataset.sessions = renumberSessions((dataset.sessions || []).filter((s) => s.id !== session.id));
              await persistDataset();
              closeSheet();
              showToast('Запись удалена, показатели пересчитаны');
              rerender();
            });
          },
        });
      });
    },
  });
}

function openEditSessionSheet(ctx, session) {
  const { dataset, openSheet, closeSheet, persistDataset, showToast, rerender } = ctx;
  const clone = structuredClone(session);

  const renderForm = () => {
    const setsBlocks = (clone.exercises || []).map((ex, ei) => {
      const def = getExerciseDef(dataset, ex.exercise_id);
      const isPlank = isPlankExerciseId(ex.exercise_id);
      return `
        <div class="ex-hint-box">
          <strong>${esc(def.name)}</strong>
          ${(ex.sets || []).map((st, si) => {
            const curRir = formatRir(st) || '';
            if (isPlank) {
              return `
                <div class="row" style="gap:8px;">
                  <span class="num muted">#${st.set_no}</span>
                  <input type="text" inputmode="numeric" class="set-input" data-ed-sec="${ei}:${si}" value="${st.duration_sec ?? ''}" placeholder="сек">
                </div>
              `;
            }
            return `
              <div class="row" style="gap:6px;">
                <span class="num muted">#${st.set_no}</span>
                <input type="text" inputmode="decimal" class="set-input" data-ed-w="${ei}:${si}" value="${st.weight_kg ?? ''}" placeholder="кг">
                <input type="text" inputmode="numeric" class="set-input" data-ed-r="${ei}:${si}" value="${st.reps ?? ''}" placeholder="повт">
                <select class="set-select" data-ed-rir="${ei}:${si}">
                  ${RIR_OPTIONS.map((o) => `<option value="${o.value}" ${curRir === o.value ? 'selected' : ''}>${o.label}</option>`).join('')}
                </select>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }).join('');

    openSheet({
      title: 'Редактировать тренировку',
      body: `
        <div class="grid-2">
          <div>
            <label class="field-label" for="edDate">Дата</label>
            <input type="date" class="input" id="edDate" value="${esc(clone.date)}">
          </div>
          <div>
            <label class="field-label" for="edEnergy">Энергия (1–10)</label>
            <input type="text" inputmode="numeric" class="input" id="edEnergy" value="${clone.energy_1_10 ?? ''}" placeholder="не указано">
          </div>
        </div>
        <div>
          <label class="field-label" for="edWellbeing">Самочувствие</label>
          <select class="select" id="edWellbeing">
            <option value="">Не указано</option>
            ${WELLBEING_OPTIONS.map((w) => `<option value="${esc(w)}" ${clone.wellbeing === w ? 'selected' : ''}>${esc(w)}</option>`).join('')}
            ${clone.wellbeing && !WELLBEING_OPTIONS.includes(clone.wellbeing) ? `<option value="${esc(clone.wellbeing)}" selected>${esc(clone.wellbeing)}</option>` : ''}
          </select>
        </div>
        <div>
          <label class="field-label" for="edNotes">Заметки</label>
          <textarea class="textarea" id="edNotes">${esc(clone.notes || '')}</textarea>
        </div>
        <div class="stack-sm">${setsBlocks}</div>
      `,
      foot: `
        <button type="button" class="btn btn-glass" id="edCancel">Отмена</button>
        <button type="button" class="btn btn-primary" style="flex:1;" id="edSave">Сохранить изменения</button>
      `,
      onMount: (root) => {
        root.querySelector('#edCancel').addEventListener('click', () => openSessionDetailSheet(ctx, session));
        root.querySelector('#edSave').addEventListener('click', async () => {
          const newDate = root.querySelector('#edDate').value;
          if (!isValidISODate(newDate)) { showToast('Некорректная дата'); return; }
          const enRaw = parseIntInput(root.querySelector('#edEnergy').value);
          if (Number.isNaN(enRaw) || (enRaw !== null && (enRaw < 1 || enRaw > 10))) {
            showToast('Энергия должна быть от 1 до 10 или пусто');
            return;
          }
          clone.date = newDate;
          clone.energy_1_10 = enRaw;
          clone.wellbeing = root.querySelector('#edWellbeing').value;
          clone.notes = root.querySelector('#edNotes').value.trim();

          for (const inp of root.querySelectorAll('[data-ed-w]')) {
            const [ei, si] = inp.dataset.edW.split(':').map(Number);
            const v = parseDecimalInput(inp.value);
            if (Number.isNaN(v)) { showToast('Проверьте формат веса'); return; }
            clone.exercises[ei].sets[si].weight_kg = v;
          }
          for (const inp of root.querySelectorAll('[data-ed-r]')) {
            const [ei, si] = inp.dataset.edR.split(':').map(Number);
            const v = parseIntInput(inp.value);
            if (Number.isNaN(v)) { showToast('Проверьте повторения'); return; }
            clone.exercises[ei].sets[si].reps = v;
          }
          for (const inp of root.querySelectorAll('[data-ed-sec]')) {
            const [ei, si] = inp.dataset.edSec.split(':').map(Number);
            const v = parseIntInput(inp.value);
            if (Number.isNaN(v)) { showToast('Проверьте секунды'); return; }
            clone.exercises[ei].sets[si].duration_sec = v;
          }
          for (const sel of root.querySelectorAll('[data-ed-rir]')) {
            const [ei, si] = sel.dataset.edRir.split(':').map(Number);
            const parsed = parseRirValue(sel.value);
            clone.exercises[ei].sets[si].rir = parsed.rir;
            clone.exercises[ei].sets[si].rir_is_lower_bound = parsed.rir_is_lower_bound;
          }

          const idx = dataset.sessions.findIndex((s) => s.id === clone.id);
          if (idx >= 0) dataset.sessions[idx] = clone;
          dataset.sessions = renumberSessions(dataset.sessions);
          await persistDataset();
          closeSheet();
          showToast('Тренировка обновлена, показатели пересчитаны');
          rerender();
        });
      },
    });
  };
  renderForm();
}

// ============================================================
// ANALYTICS VIEW
// ============================================================
export function renderAnalyticsView(ctx) {
  const { mainEl, dataset, ui, rerender } = ctx;
  const period = ui.analyticsPeriod || 'cycle';
  const today = todayMoscowISO();
  const day = new Date(today + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  const weekStart = day.toISOString().slice(0,10);
  const cycleStart = dataset.cycles?.find(c => c.id === 'fullbody-18')?.started_on
    || (dataset.sessions || []).filter(s => s.cycle_session_no === 1).map(s => s.date).sort()[0];
  const scoped = { ...dataset, sessions: (dataset.sessions || []).filter(s => {
    if (s.status !== 'completed') return false;
    if (period === 'week') return s.date >= weekStart && s.date <= today;
    if (period === 'month') return s.date.slice(0,7) === today.slice(0,7);
    if (period === 'cycle') return !cycleStart || s.date >= cycleStart;
    return true;
  }) };
  const strengthCount = scoped.sessions.filter(s => getSessionSetCounts(s).dynamicSets > 0).length;
  const totalCount = scoped.sessions.length;
  const energies = scoped.sessions.map(s => s.energy_1_10).filter(v => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
  const rirs = [];
  const weeklyGroups = new Map();
  const wellbeing = new Map();
  for (const sess of scoped.sessions) {
    if (sess.wellbeing) wellbeing.set(sess.wellbeing, (wellbeing.get(sess.wellbeing) || 0) + 1);
    for (const ex of sess.exercises || []) {
      if (isPlankExerciseId(ex.exercise_id)) continue;
      const sets = (ex.sets || []).filter(isWorkingSet).filter(st => Number(st.reps) > 0);
      for (const st of sets) if (st.rir !== null && st.rir !== undefined && !st.rir_is_lower_bound && Number.isFinite(Number(st.rir))) rirs.push(Number(st.rir));
    }
  }
  for (const sess of (dataset.sessions || []).filter(s => s.status === 'completed' && s.date >= weekStart && s.date <= today)) {
    for (const ex of sess.exercises || []) {
      if (isPlankExerciseId(ex.exercise_id)) continue;
      let group = getExerciseDef(dataset, ex.exercise_id).primary_group || 'Другое';
      if (group === 'ноги / квадрицепсы') group = 'квадрицепсы';
      if (group === 'ягодицы / задняя цепь') group = 'ягодицы / задняя цепь';
      const sets = (ex.sets || []).filter(isWorkingSet).filter(st => Number(st.reps) > 0);
      weeklyGroups.set(group, (weeklyGroups.get(group) || 0) + sets.length);
    }
  }
  const groupLabels = { chest:'Грудь', back:'Спина', quadriceps:'Квадрицепсы', hamstrings:'Задняя поверхность бедра', shoulders:'Плечи', biceps:'Бицепс', triceps:'Трицепс', glutes:'Ягодицы', core:'Корпус' };
  const avg = values => values.length ? formatDecimalRu(values.reduce((a,b) => a+b,0)/values.length,1) : '—';
  const exOptions = getAnalyticsExerciseOptions(scoped);
  if (!ui.analyticsKey || !exOptions.some((o) => o.key === ui.analyticsKey)) {
    ui.analyticsKey = exOptions[0]?.key || '';
  }

  const selectedOpt = exOptions.find((o) => o.key === ui.analyticsKey) || null;
  const series = selectedOpt ? computeExerciseSeries(scoped, selectedOpt.exercise_id, selectedOpt.equipment_id) : [];
  const exDef = selectedOpt ? getExerciseDef(dataset, selectedOpt.exercise_id) : null;
  const isBodyweight = exDef?.default_load_basis === 'bodyweight_plus_external';

  const plankStats = computePlankAnalytics(scoped);
  const ef = computeEnergyAndFrequency(scoped);
  const checkpoints = computeCheckpointComparison(dataset);

  const chartPoints = series.map((p) => ({
    date: p.date,
    value: isBodyweight ? p.totalReps : p.maxWeight,
  }));

  mainEl.innerHTML = `
    <div class="stack-lg">
      <div class="page-head">
        <h1 class="page-title">Аналитика</h1>
      </div>

      <div class="segmented period-tabs" role="group" aria-label="Период аналитики">
        ${[['week','Неделя'],['month','Месяц'],['cycle','Цикл'],['all','Всё время']].map(([key,label]) => `<button type="button" class="seg-btn ${period === key ? 'active' : ''}" data-analytics-period="${key}" aria-pressed="${period === key}">${label}</button>`).join('')}
      </div>
      <section class="glass-panel stack">
        <h2 class="section-title">Регулярность и самочувствие</h2>
        <div class="analytics-kpis">
          <div class="kpi"><span class="muted">Силовые</span><strong>${strengthCount}</strong></div>
          <div class="kpi"><span class="muted">Все занятия</span><strong>${totalCount}</strong></div>
          <div class="kpi"><span class="muted">Средняя энергия</span><strong>${avg(energies)}${energies.length ? '/10' : ''}</strong></div>
          <div class="kpi"><span class="muted">Средний RIR</span><strong>${avg(rirs)}</strong><small class="muted">Точные оценки: ${rirs.length}</small></div>
        </div>
        <div class="row-wrap">${[...wellbeing.entries()].map(([label,count]) => `<span class="status-pill">${esc(label)} · ${count}</span>`).join('') || '<span class="muted">Самочувствие не указано</span>'}</div>
        ${renderBarChartSVG(ef.energySeries.slice(-12).map(e => ({label:formatShortDateRu(e.date), value:e.energy})), {maxVal:10})}
        <div class="row-wrap secondary">${ef.byWeek.map(([ym,cnt]) => `<span class="status-pill num">с ${formatShortDateRu(ym)}: ${cnt} зан.</span>`).join('')}</div>
      </section>
      <section class="glass-panel stack">
        <h2 class="section-title">Подходы по группам · текущая неделя</h2>
        <div class="muted">Только выполненные рабочие подходы, по основной группе упражнения.</div>
        ${[...weeklyGroups.entries()].sort((a,b) => b[1]-a[1]).map(([group,count]) => `<div class="group-bar"><span>${esc(groupLabels[group] || group)}</span><strong class="num">${count}</strong><div class="progress-track"><div class="progress-fill" style="width:${count / Math.max(1,...weeklyGroups.values())*100}%"></div></div></div>`).join('') || '<div class="muted">На этой неделе нет силовых подходов.</div>'}
      </section>
      <section class="glass-panel stack">
        <div class="row-between" style="flex-wrap:wrap;">
          <h2 class="section-title">Прогрессия по упражнению</h2>
          ${exOptions.length ? `
            <select class="select" id="anExSelect" style="max-width:300px;" aria-label="Выберите упражнение">
              ${exOptions.map((o) => `<option value="${esc(o.key)}" ${o.key === ui.analyticsKey ? 'selected' : ''}>${esc(o.name)} (${o.count})</option>`).join('')}
            </select>
          ` : ''}
        </div>
        ${selectedOpt ? `
          <div class="muted" style="font-size:13px;">
            Учёт нагрузки: <strong>${esc(LOAD_BASIS_LABELS[exDef.default_load_basis] || exDef.default_load_basis)}</strong> · сравниваются только одинаковые варианты оборудования.
          </div>
          ${renderLineChartSVG(chartPoints, { unit: isBodyweight ? 'повт.' : 'кг' })}
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Дата</th>
                  <th>Факт (вес × повт.)</th>
                  <th>Всего повт.</th>
                  <th>RIR</th>
                  <th>Тоннаж</th>
                </tr>
              </thead>
              <tbody>
                ${[...series].reverse().map((p) => `
                  <tr>
                    <td class="num">${formatDateRu(p.date)}</td>
                    <td class="num">${esc(p.summary.split(' · RIR')[0])}</td>
                    <td class="num">${p.totalReps}</td>
                    <td class="num">${p.rirs.some(Boolean) ? p.rirs.map((r) => r || '—').join('/') : 'не указано'}</td>
                    <td class="num">${p.tonnage !== null ? `${formatDecimalRu(p.tonnage, 0)} кг` : `<span class="muted" title="${esc(p.tonnageReason || '')}">—</span>`}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        ` : `<div class="muted">Импортируйте историю или завершите тренировку, чтобы увидеть графики.</div>`}
      </section>

      <section class="glass-panel stack">
        <h2 class="section-title">Планка (секунды отдельно от силового тоннажа)</h2>
        <div class="grid-2">
          <div class="ex-hint-box">
            <span class="muted">Всего удержаний</span>
            <strong class="cycle-big-num num">${plankStats.totalSec} <span class="cycle-denom">сек</span></strong>
            <span class="muted num">Обычная: ${plankStats.regularSec}с · Левая: ${plankStats.leftSec}с · Правая: ${plankStats.rightSec}с</span>
          </div>
          <div class="ex-hint-box">
            <span class="muted">Разделение истории</span>
            <div class="secondary num">Активный цикл (с 07.12): <strong>${plankStats.cycleHistory.length}</strong> зан.</div>
            <div class="secondary num">Ранние планки (до цикла): <strong>${plankStats.legacyHistory.length}</strong> зан.</div>
          </div>
        </div>
        ${plankStats.cycleHistory.length ? `
          <div class="divider-list">
            ${plankStats.cycleHistory.map((h) => `
              <div class="divider-row">
                <div><strong class="num">Планка №${h.plankNo}/10</strong> · ${formatDateRu(h.date)}</div>
                <div class="num secondary">Обычн. ${h.regularSec}с · Лев. ${h.leftSec}с · Прав. ${h.rightSec}с</div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </section>

      <section class="glass-panel stack">
        <h2 class="section-title">Контрольные точки (6 / 12 / 18)</h2>
        <p class="muted" style="margin:0;">Сравнение фактических весов, повторений, RIR и энергии по этапам цикла.</p>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Этап</th>
                <th>Занятий</th>
                <th>Ср. энергия</th>
                <th>Жим лёжа</th>
                <th>Верх. блок</th>
                <th>Жим ногами</th>
              </tr>
            </thead>
            <tbody>
              ${checkpoints.map((cp) => `
                <tr>
                  <td><strong>${esc(cp.label)}</strong> ${cp.reached ? '<span class="status-pill ok">✓</span>' : '<span class="status-pill">○</span>'}</td>
                  <td class="num">${cp.count}</td>
                  <td class="num">${cp.meanEnergy !== null ? `${formatDecimalRu(cp.meanEnergy, 2)}/10` : '—'}</td>
                  <td class="num">${esc(cp.latestByEx.bench_press || '—')}</td>
                  <td class="num">${esc(cp.latestByEx.lat_pulldown || '—')}</td>
                  <td class="num">${esc(cp.latestByEx.leg_press || '—')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  `;

  mainEl.querySelectorAll('[data-analytics-period]').forEach(btn => btn.addEventListener('click', () => { ui.analyticsPeriod = btn.dataset.analyticsPeriod; rerender(); }));
  mainEl.querySelector('#anExSelect')?.addEventListener('change', (e) => {
    ui.analyticsKey = e.target.value;
    rerender();
  });
}

// ============================================================
// PROGRAM VIEW (Editable Templates A/B/C + Plank 10-session table)
// ============================================================
export function renderProgramView(ctx) {
  const { mainEl, dataset, ui, openSheet, closeSheet, persistDataset, showToast, rerender } = ctx;
  const templates = dataset.templates || [];
  const selectedTab = ui.programTab === 'plank' ? 'plank' : templates.some(t => t.id === ui.programTab) ? ui.programTab : templates[0]?.id || 'plank';
  const plankCycle = (dataset.cycles || []).find((c) => c.id === 'plank-10');
  const plankPlan = getNextPlankPlan(dataset);

  mainEl.innerHTML = `
    <div class="stack-lg">
      <div class="page-head">
        <h1 class="page-title">Программа</h1>
      </div>

      <div class="segmented segmented-full" role="group" aria-label="День программы">
        ${[...templates.map(t => [t.id, 'День ' + t.id]), ['plank', 'Планка']].map(([id,label]) => `<button type="button" class="seg-btn ${selectedTab === id ? 'active' : ''}" data-program-tab="${esc(id)}" aria-pressed="${selectedTab === id}">${esc(label)}</button>`).join('')}
      </div>
      ${templates.filter(t => t.id === selectedTab).map((tpl) => {
        const totalSets = (tpl.exercises || []).reduce((acc, e) => acc + (Number(e.sets) || 0), 0);
        return `
          <section class="glass-panel stack">
            <div class="row-between">
              <div>
                <h2 class="section-title">День ${esc(tpl.id)} — ${esc(tpl.name)}</h2>
                <div class="muted num">${totalSets} рабочих подходов · изменения не перезаписывают историю</div>
              </div>
              <button type="button" class="btn btn-glass btn-sm" data-add-tpl-ex="${esc(tpl.id)}">+ Упражнение</button>
            </div>
            <div class="divider-list">
              ${(tpl.exercises || []).map((ex, idx) => {
                const def = getExerciseDef(dataset, ex.exercise_id);
                const alts = (ex.alternatives || []).map((id) => getExerciseDef(dataset, id).name).join(', ');
                return `
                  <div class="divider-row">
                    <div style="min-width:0;">
                      <strong>${esc(def.name)}</strong>
                      <div class="muted num">${ex.sets} × ${ex.rep_min}–${ex.rep_max} · отдых ${ex.rest_sec} сек</div>
                      ${alts ? `<div class="muted" style="font-size:12px;">Альтернативы: ${esc(alts)}</div>` : ''}
                    </div>
                    <button type="button" class="btn btn-glass btn-sm" data-edit-tpl-ex="${esc(tpl.id)}:${idx}">Изменить</button>
                  </div>
                `;
              }).join('')}
            </div>
          </section>
        `;
      }).join('')}

      ${plankCycle && selectedTab === 'plank' ? `
        <section class="glass-panel stack">
          <div class="row-between">
            <div>
              <h2 class="section-title">Независимый цикл планки (10 занятий)</h2>
              <div class="muted">Обычная 2 подхода + боковая 2 слева + 2 справа · отдых 30–45 сек</div>
            </div>
            ${plankPlan && !plankPlan.completedAll ? `<span class="status-pill accent">Следующая №${plankPlan.sessionNo}/10</span>` : ''}
          </div>
          ${plankPlan?.suggestion ? `
            <div class="ex-hint-box">
              <strong>Предложение для занятия №${plankPlan.suggestion.session_no}:</strong>
              <div class="secondary">Обычная 2×${plankPlan.suggestion.plank_sec}с, боковая 2×${plankPlan.suggestion.side_per_side_sec}с (${esc(plankPlan.suggestion.condition)})</div>
              <div class="row-wrap" style="margin-top:6px;">
                <button type="button" class="btn btn-primary btn-sm" id="confirmPlankOverrideBtn">Закрепить для №${plankPlan.suggestion.session_no}</button>
                <button type="button" class="btn btn-glass btn-sm" id="keepBasePlankBtn">Оставить базу (${plankPlan.base.plank_sec}с / ${plankPlan.base.side_per_side_sec}с)</button>
              </div>
            </div>
          ` : ''}
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>№</th>
                  <th>Обычная (2 подх.)</th>
                  <th>Боковая (2 на сторону)</th>
                  <th>Статус</th>
                </tr>
              </thead>
              <tbody>
                ${(plankCycle.original_progression || []).map((row) => {
                  const ov = plankCycle.confirmed_overrides?.[String(row.session_no)];
                  const done = plankPlan ? row.session_no < plankPlan.sessionNo : false;
                  const next = plankPlan && !plankPlan.completedAll && row.session_no === plankPlan.sessionNo;
                  return `
                    <tr>
                      <td class="num"><strong>${row.session_no}</strong></td>
                      <td class="num">${ov ? ov.plank_sec : row.plank_sec} сек</td>
                      <td class="num">${ov ? ov.side_per_side_sec : row.side_per_side_sec} сек ${ov ? '<span class="muted">(подтв.)</span>' : ''}</td>
                      <td>${done ? '<span class="status-pill ok">✓ Выполнено</span>' : next ? '<span class="status-pill accent">→ Следующее</span>' : '<span class="muted">В плане</span>'}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>
      ` : ''}
    </div>
  `;

  mainEl.querySelectorAll('[data-program-tab]').forEach(btn => btn.addEventListener('click', () => { ui.programTab = btn.dataset.programTab; rerender(); }));
  mainEl.querySelector('#confirmPlankOverrideBtn')?.addEventListener('click', async () => {
    const s = plankPlan.suggestion;
    plankCycle.confirmed_overrides = plankCycle.confirmed_overrides || {};
    plankCycle.confirmed_overrides[String(s.session_no)] = { plank_sec: s.plank_sec, side_per_side_sec: s.side_per_side_sec };
    await persistDataset();
    showToast(`Занятие планки №${s.session_no} обновлено`);
    rerender();
  });

  mainEl.querySelector('#keepBasePlankBtn')?.addEventListener('click', async () => {
    const b = plankPlan.base;
    plankCycle.confirmed_overrides = plankCycle.confirmed_overrides || {};
    plankCycle.confirmed_overrides[String(b.session_no)] = { plank_sec: b.plank_sec, side_per_side_sec: b.side_per_side_sec };
    await persistDataset();
    showToast(`Оставлен базовый план для №${b.session_no}`);
    rerender();
  });

  mainEl.querySelectorAll('[data-edit-tpl-ex]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [tplId, idxStr] = btn.dataset.editTplEx.split(':');
      const tpl = templates.find((t) => t.id === tplId);
      if (tpl) openEditTemplateExSheet(ctx, tpl, Number(idxStr));
    });
  });

  mainEl.querySelectorAll('[data-add-tpl-ex]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tpl = templates.find((t) => t.id === btn.dataset.addTplEx);
      if (tpl) openEditTemplateExSheet(ctx, tpl, -1);
    });
  });
}

function openEditTemplateExSheet(ctx, tpl, index) {
  const { dataset, openSheet, closeSheet, persistDataset, showToast, rerender } = ctx;
  const isNew = index < 0;
  const cur = isNew
    ? { exercise_id: (dataset.exercise_catalog || [])[0]?.id || '', sets: 3, rep_min: 8, rep_max: 12, rest_sec: 120, alternatives: [] }
    : tpl.exercises[index];

  const nonPlankCatalog = (dataset.exercise_catalog || []).filter((e) => !isPlankExerciseId(e.id));

  openSheet({
    title: isNew ? `Добавить в день ${tpl.id}` : `Настройки упражнения (день ${tpl.id})`,
    body: `
      <div>
        <label class="field-label" for="tplExId">Упражнение</label>
        <select class="select" id="tplExId">
          ${nonPlankCatalog.map((e) => `<option value="${esc(e.id)}" ${e.id === cur.exercise_id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}
        </select>
      </div>
      <div class="grid-2">
        <div>
          <label class="field-label" for="tplSets">Подходы</label>
          <input type="text" inputmode="numeric" class="input" id="tplSets" value="${cur.sets}">
        </div>
        <div>
          <label class="field-label" for="tplRest">Отдых (сек)</label>
          <input type="text" inputmode="numeric" class="input" id="tplRest" value="${cur.rest_sec}">
        </div>
      </div>
      <div class="grid-2">
        <div>
          <label class="field-label" for="tplMin">Повторы от</label>
          <input type="text" inputmode="numeric" class="input" id="tplMin" value="${cur.rep_min}">
        </div>
        <div>
          <label class="field-label" for="tplMax">Повторы до</label>
          <input type="text" inputmode="numeric" class="input" id="tplMax" value="${cur.rep_max}">
        </div>
      </div>
    `,
    foot: `
      ${!isNew ? '<button type="button" class="btn btn-danger btn-sm" id="tplDelBtn">Удалить</button>' : ''}
      <button type="button" class="btn btn-glass btn-sm" id="tplCancelBtn">Отмена</button>
      <button type="button" class="btn btn-primary btn-sm" style="margin-left:auto;" id="tplSaveBtn">Сохранить</button>
    `,
    onMount: (root) => {
      root.querySelector('#tplCancelBtn').addEventListener('click', closeSheet);
      root.querySelector('#tplDelBtn')?.addEventListener('click', async () => {
        tpl.exercises.splice(index, 1);
        await persistDataset();
        closeSheet();
        showToast('Упражнение убрано из шаблона');
        rerender();
      });
      root.querySelector('#tplSaveBtn').addEventListener('click', async () => {
        const sets = parseIntInput(root.querySelector('#tplSets').value);
        const repMin = parseIntInput(root.querySelector('#tplMin').value);
        const repMax = parseIntInput(root.querySelector('#tplMax').value);
        const restSec = parseIntInput(root.querySelector('#tplRest').value);
        if (!sets || !repMin || !repMax || !restSec || repMax < repMin) {
          showToast('Проверьте числа подходов, повторов и отдыха');
          return;
        }
        const updated = {
          ...cur,
          exercise_id: root.querySelector('#tplExId').value,
          sets,
          rep_min: repMin,
          rep_max: repMax,
          rest_sec: restSec,
        };
        if (isNew) tpl.exercises.push(updated);
        else tpl.exercises[index] = updated;
        await persistDataset();
        closeSheet();
        showToast('Шаблон обновлён');
        rerender();
      });
    },
  });
}
