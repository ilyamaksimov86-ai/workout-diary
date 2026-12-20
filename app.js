import {
  LOAD_BASIS_LABELS,
  INTENSITY_LABELS,
  WELLBEING_OPTIONS,
  RIR_OPTIONS,
  createEmptyDataset,
  todayMoscowISO,
  isValidISODate,
  formatDateRu,
  formatDecimalRu,
  formatRir,
  parseDecimalInput,
  parseIntInput,
  parseRirValue,
  isPlankExerciseId,
  isWorkingSet,
  getExerciseDef,
  getSessionSetCounts,
  computeDashboardMetrics,
  getLastComparableExercise,
  formatExerciseFactSummary,
  getSuggestedStartWeight,
  evaluateProgressionSuggestion,
  getNextPlankPlan,
  renumberSessions,
  normalizeSession,
  buildCanonicalExport,
  mergeDataset,
} from './engine.js';
import {
  openDB,
  requestPersistence,
  loadDataset,
  saveDataset,
  loadDraft,
  saveDraft,
  getSettings,
  setSetting,
  clearAllLocalData,
} from './db.js';
import { isGitHubConfigured, pullRemoteDataset, pushRemoteDataset } from './sync.js';
import { renderHistoryView, renderAnalyticsView, renderProgramView, openSessionDetailSheet } from './views-secondary.js';
import { openProfileSettingsSheet, openImportPreviewSheet } from './views-settings.js';

const NAV_ICONS = {
  home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/>',
  workout: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
  history: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M8 2v4M16 2v4M3 10h18"/>',
  analytics: '<path d="M4 19h16"/><path d="M7 15l3.5-4 3 2.5L18 8"/>',
  program: '<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/>',
};

const TAB_TITLES = {
  home: 'Главная',
  workout: 'Тренировка',
  history: 'История',
  analytics: 'Аналитика',
  program: 'Программа',
};

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================
// APP STATE
// ============================================================
let dataset = createEmptyDataset();
let settings = {};
let draft = null;
let autoSyncTimer = null;
let restInterval = null;
let holdStopwatch = null; // { ei, si, startedAtMs, timerId }
let isFinishing = false;
let workoutClock = null;

const syncState = { status: 'idle', error: '' };
const ui = {
  tab: 'home',
  preStartTemplate: null,
  preStartIntensity: 'moderate',
  preStartDate: todayMoscowISO(),
  preStartRecovery: '',
  preStartIncludePlank: true,
  preStartUsePlankSuggestion: false,
  historyMonth: null,
  historyTemplate: 'all',
  historyExercise: 'all',
  analyticsKey: '',
  analyticsPeriod: 'cycle',
  programTab: 'A',
  historyCalendarOpen: false,
  activeExercise: null,
  activeDraftId: null,
};

const mainEl = document.getElementById('mainContent');
const restTimerDock = document.getElementById('restTimerDock');
const sheetBackdrop = document.getElementById('sheetBackdrop');
const sheetContainer = document.getElementById('sheetContainer');
const toastHost = document.getElementById('toastHost');
const offlineBadge = document.getElementById('offlineBadge');
const mobileHeaderTitle = document.getElementById('mobileHeaderTitle');
const themeColorMeta = document.getElementById('themeColorMeta');

// ============================================================
// HELPERS: TOAST, SHEET, THEME, SYNC
// ============================================================
function showToast(message, duration = 3200) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  toastHost.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

function openSheet({ title, body, foot = '', onMount = null }) {
  sheetContainer.innerHTML = `
    <div class="sheet-head">
      <h3 class="sheet-title">${esc(title)}</h3>
      <button type="button" class="icon-btn" id="sheetXBtn" aria-label="Закрыть">✕</button>
    </div>
    <div class="sheet-body">${body}</div>
    ${foot ? `<div class="sheet-foot">${foot}</div>` : ''}
  `;
  sheetBackdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  sheetContainer.querySelector('#sheetXBtn')?.addEventListener('click', closeSheet);
  if (onMount) onMount(sheetContainer);
}

function closeSheet() {
  sheetBackdrop.hidden = true;
  document.body.style.overflow = '';
  sheetContainer.innerHTML = '';
}

function applyTheme() {
  const pref = settings.theme || 'dark';
  const resolved = pref === 'system'
    ? (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : pref;
  document.documentElement.dataset.theme = resolved;
  if (themeColorMeta) {
    themeColorMeta.content = resolved === 'light' ? '#e9eff6' : '#06090f';
  }
}

function syncLabelText() {
  if (!isGitHubConfigured(settings)) return 'Только на устройстве';
  if (!navigator.onLine) return 'Офлайн · локально';
  if (syncState.status === 'syncing') return 'Синхронизация…';
  if (syncState.status === 'error') return 'Ошибка синхронизации';
  if (Number(settings.localUpdatedAt) > Number(settings.ghLastSyncAt || 0)) return 'Ожидает синхронизации';
  if (!settings.ghLastSyncAt) return 'Не синхронизировано';
  return 'GitHub · ' + new Date(settings.ghLastSyncAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}
function updateProfileChrome() {
  const name = dataset.profile?.display_name || 'Профиль';
  const initial = (name.trim()[0] || 'П').toUpperCase();
  document.querySelectorAll('[data-profile-name]').forEach((el) => { el.textContent = name; });
  document.querySelectorAll('[data-profile-initial]').forEach((el) => { el.textContent = initial; });
  document.querySelectorAll('[data-draft-dot]').forEach((el) => { el.hidden = !draft; });
  document.querySelectorAll('[data-sync-dot]').forEach((el) => {
    const configured = isGitHubConfigured(settings);
    const pending = configured && (!navigator.onLine || Number(settings.localUpdatedAt) > Number(settings.ghLastSyncAt || 0));
    el.className = `sync-dot ${configured ? (syncState.status === 'error' ? 'error' : syncState.status === 'syncing' ? 'syncing' : pending ? 'pending' : syncState.status) : ''}`;
  });
  const syncLabel = syncLabelText();
  document.querySelectorAll('[data-sync-label], [data-save-status]').forEach((el) => { el.textContent = syncLabel; });
  document.querySelectorAll('[data-sync-dot]').forEach((el) => { el.title = syncLabel; });
}

async function updateSetting(key, value) {
  settings[key] = value;
  await setSetting(key, value);
  updateProfileChrome();
}

async function persistDataset({ skipSync = false } = {}) {
  await saveDataset(dataset);
  await updateSetting('localUpdatedAt', Date.now());
  updateProfileChrome();
  if (!skipSync && isGitHubConfigured(settings) && navigator.onLine) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => { syncPush({ silent: true }); }, 1400);
  }
}

async function replaceDataset(newDataset, { skipSync = false } = {}) {
  dataset = newDataset;
  await persistDataset({ skipSync });
}

async function persistDraft() {
  if (draft) draft.last_saved_at = Date.now();
  await saveDraft(draft);
  updateProfileChrome();
}

async function syncPull({ force = false, silent = true } = {}) {
  if (!isGitHubConfigured(settings) || !navigator.onLine) return false;
  syncState.status = 'syncing';
  syncState.error = '';
  updateProfileChrome();
  try {
    const res = await pullRemoteDataset(settings);
    if (res.status === 'not_found') {
      return await syncPush({ silent });
    }
    const remoteUpdated = Number(res.payload?._sync?.updated_at) || 0;
    const localUpdated = Number(settings.localUpdatedAt) || 0;
    const isEmptyLocal = (dataset.sessions || []).length === 0 && (dataset.templates || []).length === 0;

    if (force || isEmptyLocal || remoteUpdated > localUpdated || (res.sha && res.sha !== settings.ghRemoteSha)) {
      const merged = mergeDataset(dataset, res.payload, { conflictStrategy: force ? 'replace_changed' : 'keep_existing' });
      dataset = merged;
      await saveDataset(dataset);
      await updateSetting('ghRemoteSha', res.sha);
      await updateSetting('localUpdatedAt', Math.max(localUpdated, remoteUpdated, Date.now()));
      await updateSetting('ghLastSyncAt', Date.now());
      syncState.status = 'synced';
      updateProfileChrome();
      render();
      if (!silent) showToast(`Синхронизировано (${dataset.sessions.length} трен.)`);
      return true;
    }
    await updateSetting('ghRemoteSha', res.sha);
    await updateSetting('ghLastSyncAt', Date.now());
    syncState.status = 'synced';
    updateProfileChrome();
    if (!silent) showToast('Данные актуальны');
    return true;
  } catch (err) {
    syncState.status = 'error';
    syncState.error = err.message || 'Ошибка сети';
    updateProfileChrome();
    if (!silent) showToast(`Ошибка GitHub: ${syncState.error}`);
    return false;
  }
}

async function syncPush({ silent = true, forceOverwrite = false } = {}) {
  if (!isGitHubConfigured(settings) || !navigator.onLine) return false;
  syncState.status = 'syncing';
  syncState.error = '';
  updateProfileChrome();
  try {
    const payload = buildCanonicalExport(dataset);
    const res = await pushRemoteDataset(settings, payload, { forceOverwrite });
    if (res.status === 'conflict') {
      // Safe non-destructive merge on conflict, then push merged result
      if (res.remotePayload) {
        dataset = mergeDataset(dataset, res.remotePayload, { conflictStrategy: 'keep_existing' });
        await saveDataset(dataset);
        await updateSetting('ghRemoteSha', res.sha);
        const retry = await pushRemoteDataset(settings, buildCanonicalExport(dataset), { forceOverwrite: true });
        if (retry.status === 'ok') {
          await updateSetting('ghRemoteSha', retry.sha);
          await updateSetting('ghLastSyncAt', Date.now());
          syncState.status = 'synced';
          updateProfileChrome();
          if (!silent) showToast('Объединено и сохранено в GitHub');
          return true;
        }
      }
      syncState.status = 'error';
      syncState.error = 'Конфликт версий в облаке';
      updateProfileChrome();
      if (!silent) showToast('Обнаружены изменения с другого устройства — выполните «Загрузить»');
      return false;
    }
    await updateSetting('ghRemoteSha', res.sha);
    await updateSetting('ghLastSyncAt', Date.now());
    syncState.status = 'synced';
    updateProfileChrome();
    if (!silent) showToast('Сохранено в GitHub');
    return true;
  } catch (err) {
    syncState.status = 'error';
    syncState.error = err.message || 'Ошибка сети';
    updateProfileChrome();
    if (!silent) showToast(`Ошибка GitHub: ${syncState.error}`);
    return false;
  }
}

function getCtx() {
  return {
    mainEl,
    dataset,
    settings,
    syncState,
    ui,
    openSheet,
    closeSheet,
    persistDataset,
    replaceDataset,
    updateSetting,
    applyTheme,
    syncPull,
    syncPush,
    clearAllDataAndDraft: async () => {
      draft = null;
      await saveDraft(null);
      await clearAllLocalData();
    },
    showToast,
    rerender: render,
  };
}

// ============================================================
// REST TIMER (Target Timestamp — survives tab switches & reloads)
// ============================================================
function playSoftChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) throw new Error('Audio unavailable');
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.46);
  } catch {
    // ignore audio restrictions
  }
  try { navigator.vibrate?.([80, 50, 80]); } catch {}
}

function getTimerState() {
  return draft?.restTimer || null;
}

async function startRestTimer(seconds, label = 'Отдых') {
  const sec = Math.max(5, Math.round(Number(seconds) || 90));
  if (!draft) return;
  draft.restTimer = {
    label,
    totalSec: sec,
    targetEndMs: Date.now() + sec * 1000,
    pausedRemainingSec: null,
    notified: false,
  };
  await persistDraft();
  renderRestTimerDock();
  ensureRestTicker();
}

function ensureRestTicker() {
  if (restInterval) clearInterval(restInterval);
  const t = getTimerState();
  if (!t || t.pausedRemainingSec !== null) return;
  restInterval = setInterval(() => {
    const cur = getTimerState();
    if (!cur || cur.pausedRemainingSec !== null) {
      clearInterval(restInterval);
      restInterval = null;
      return;
    }
    const rem = Math.ceil((cur.targetEndMs - Date.now()) / 1000);
    if (rem <= 0 && !cur.notified) {
      cur.notified = true;
      playSoftChime();
      showToast('Отдых завершён — можно делать следующий подход');
      persistDraft();
    }
    renderRestTimerDock();
  }, 400);
}

function renderRestTimerDock() {
  const t = getTimerState();
  if (!t) {
    restTimerDock.hidden = true;
    restTimerDock.innerHTML = '';
    return;
  }
  const paused = t.pausedRemainingSec !== null;
  const remSec = paused ? t.pausedRemainingSec : Math.max(0, Math.ceil((t.targetEndMs - Date.now()) / 1000));
  const done = !paused && remSec === 0;
  const mm = String(Math.floor(remSec / 60)).padStart(2, '0');
  const ss = String(remSec % 60).padStart(2, '0');

  restTimerDock.hidden = false;
  const timerKey = [t.label, t.targetEndMs, t.pausedRemainingSec, done].join('|');
  if (restTimerDock.dataset.timerKey === timerKey && restTimerDock.querySelector('.rest-timer-clock')) {
    restTimerDock.querySelector('.rest-timer-clock').textContent = mm + ':' + ss;
    return;
  }
  restTimerDock.dataset.timerKey = timerKey;
  restTimerDock.innerHTML = `
    <div class="rest-timer-pill ${done ? 'done' : ''}">
      <div class="timer-info">
        <span class="rest-timer-clock num">${mm}:${ss}</span>
        <div class="timer-label">
          <strong>${done ? 'Готово' : 'Отдых'}</strong>
          <span class="muted">${paused ? 'На паузе' : esc(t.label)}</span>
        </div>
      </div>
      <div class="timer-actions">
        <button type="button" class="btn btn-glass btn-sm" id="rtToggleBtn" aria-label="${paused ? 'Продолжить' : 'Пауза'}">${paused ? '▶' : 'Ⅱ'}</button>
        <button type="button" class="btn btn-glass btn-sm" id="rtPlus15">+15с</button>
        <button type="button" class="btn btn-glass btn-sm timer-extra" id="rtPlus30">+30с</button>
        <button type="button" class="btn btn-glass btn-sm timer-extra" id="rtReset" aria-label="Сбросить таймер">↺</button>
        <button type="button" class="btn btn-glass btn-sm" id="rtClose">${done ? 'Готово' : 'Пропустить'}</button>
      </div>
    </div>
  `;

  restTimerDock.querySelector('#rtToggleBtn').addEventListener('click', async () => {
    if (t.pausedRemainingSec !== null) {
      t.targetEndMs = Date.now() + t.pausedRemainingSec * 1000;
      t.pausedRemainingSec = null;
      t.notified = false;
      await persistDraft();
      ensureRestTicker();
    } else {
      t.pausedRemainingSec = Math.max(0, Math.ceil((t.targetEndMs - Date.now()) / 1000));
      await persistDraft();
    }
    renderRestTimerDock();
  });

  restTimerDock.querySelector('#rtPlus15').addEventListener('click', async () => {
    if (t.pausedRemainingSec !== null) t.pausedRemainingSec += 15;
    else t.targetEndMs = Math.max(Date.now(), t.targetEndMs) + 15000;
    t.notified = false;
    await persistDraft();
    ensureRestTicker();
    renderRestTimerDock();
  });

  restTimerDock.querySelector('#rtPlus30').addEventListener('click', async () => {
    if (t.pausedRemainingSec !== null) t.pausedRemainingSec += 30;
    else t.targetEndMs = Math.max(Date.now(), t.targetEndMs) + 30000;
    t.notified = false;
    await persistDraft();
    ensureRestTicker();
    renderRestTimerDock();
  });

  restTimerDock.querySelector('#rtReset').addEventListener('click', async () => {
    t.targetEndMs = Date.now() + (t.totalSec || 90) * 1000;
    t.pausedRemainingSec = null;
    t.notified = false;
    await persistDraft();
    ensureRestTicker();
    renderRestTimerDock();
  });

  restTimerDock.querySelector('#rtClose').addEventListener('click', async () => {
    if (draft) draft.restTimer = null;
    clearInterval(restInterval); restInterval = null;
    await persistDraft();
    renderRestTimerDock();
  });
}

// ============================================================
// HOME VIEW
// ============================================================
function intensityGuide(value) {
  if (value === 'light') return { rir: '4–5', note: 'Оставьте запас 4–5 повторений, при необходимости уменьшите вес.' };
  if (value === 'moderate') return { rir: '2–3', note: 'Оставьте 2–3 повторения в запасе.' };
  return { rir: '2–3', note: 'Повышайте вес только при комфортной технике; без отказа.' };
}
function weekOverview() {
  const today = todayMoscowISO();
  const day = new Date(today + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  const cells = names.map((name, i) => {
    const d = new Date(day); d.setUTCDate(d.getUTCDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const list = (dataset.sessions || []).filter(x => x.date === iso && x.status === 'completed');
    const strength = list.some(x => getSessionSetCounts(x).dynamicSets > 0);
    const core = list.some(x => getSessionSetCounts(x).plankSets > 0);
    return `<div class="week-day ${iso === today ? 'today' : ''} ${strength || core ? 'trained' : ''}" aria-label="${name} ${formatDateRu(iso)}: ${strength ? 'Силовая' : core ? 'Планка' : 'Нет тренировки'}"><span>${name}</span><strong>${d.getUTCDate()}</strong><span>${strength ? '✓' : core ? 'К' : '·'}</span></div>`;
  }).join('');
  return `<section class="glass-panel stack-sm"><div class="row-between"><h2 class="section-title">Эта неделя</h2><button class="btn btn-glass btn-sm" id="homeHistoryBtn" type="button">История →</button></div><div class="week-grid">${cells}</div></section>`;
}
function renderHomeView() {
  const m = computeDashboardMetrics(dataset);
  const templates = dataset.templates || [];
  const hasData = (dataset.sessions || []).length > 0 || templates.length > 0;

  if (!hasData) {
    mainEl.innerHTML = `
      <div class="stack-lg">
        <div class="page-head">
          <h1 class="page-title">Дневник тренировок</h1>
        </div>
        <section class="glass-panel stack" style="padding:26px;">
          <h2 class="section-title">Добавьте свою историю</h2>
          <p class="secondary" style="margin:0;">
            Импортируйте файл с тренировками или подключите приватное хранилище GitHub. Данные не появятся в публичном приложении.
          </p>
          <div class="row-wrap" style="margin-top:6px;">
            <button type="button" class="btn btn-primary" id="homeImportBtn">Импортировать историю (JSON)</button>
            <button type="button" class="btn btn-glass" id="homeConnectGhBtn">Подключить GitHub Sync</button>
          </div>
          <input type="file" id="homeSeedFileInput" accept=".json,application/json" hidden>
        </section>
      </div>
    `;
    const fileInp = mainEl.querySelector('#homeSeedFileInput');
    mainEl.querySelector('#homeImportBtn').addEventListener('click', () => fileInp.click());
    fileInp.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (!f) return;
      try {
        openImportPreviewSheet(getCtx(), JSON.parse(await f.text()), f.name);
      } catch {
        showToast('Некорректный JSON-файл');
      }
    });
    mainEl.querySelector('#homeConnectGhBtn').addEventListener('click', () => openProfileSettingsSheet(getCtx()));
    return;
  }

  if (!ui.preStartTemplate || !templates.some((t) => t.id === ui.preStartTemplate)) {
    ui.preStartTemplate = m.suggestedTemplateId;
  }

  const chosenTpl = templates.find((t) => t.id === ui.preStartTemplate) || templates[0];
  const plankPlan = getNextPlankPlan(dataset);

  mainEl.innerHTML = `
    <div class="stack-lg">
      <div class="page-head home-heading">
        <h1 class="page-title">${esc(dataset.profile?.display_name || 'Главная')}</h1>
        <div class="row-wrap home-meta">
          ${m.meanEnergy !== null ? `<span class="status-pill num">Ср. энергия ${formatDecimalRu(m.meanEnergy, 2)}/10</span>` : ''}
          ${m.nextCheckpoint ? `<span class="status-pill accent num">Контрольная точка: №${m.nextCheckpoint}</span>` : '<span class="status-pill ok">✓ Все точки цикла пройдены</span>'}
        </div>
      </div>

      <!-- Next Workout Quick Start / Continue Draft -->
      <section class="glass-panel stack home-hero">
        <div class="row-between">
          <div>
            <h2 class="section-title">${draft ? 'Незавершённая тренировка' : `Следующая тренировка — №${m.nextStrengthSessionNo}/${m.strengthTarget}`}</h2>
            <div class="muted">${draft ? `Черновик от ${formatDateRu(draft.date)} · День ${draft.template_id || 'Планка'}` : `По порядку после ${m.lastSession?.template_id || '—'} предлагается день ${m.suggestedTemplateId}. Можно выбрать любой шаблон.`}</div>
          </div>
        </div>

        ${!draft ? `
          <div class="row-wrap" style="justify-content:space-between;">
            <div class="segmented segmented-full" role="group" aria-label="Выбор шаблона дня">
              ${templates.map((t) => {
                const shortDay = t.name === 'Понедельник' ? 'Пн' : t.name === 'Среда' ? 'Ср' : t.name === 'Пятница' ? 'Пт' : t.name;
                return `<button type="button" class="seg-btn ${ui.preStartTemplate === t.id ? 'active' : ''}" data-home-tpl="${esc(t.id)}">${esc(t.id)} · ${esc(shortDay)}</button>`;
              }).join('')}
            </div>
            <div class="segmented segmented-full" role="group" aria-label="Интенсивность">
              ${Object.entries(INTENSITY_LABELS).map(([k, lbl]) => `
                <button type="button" class="seg-btn ${ui.preStartIntensity === k ? 'active' : ''}" data-home-int="${k}">${lbl}</button>
              `).join('')}
            </div>
          </div>
          <div class="muted intensity-guide">RIR ${intensityGuide(ui.preStartIntensity).rir} · ${esc(intensityGuide(ui.preStartIntensity).note)}</div>
          ${chosenTpl ? `<details class="quick-preview"><summary>Упражнения дня</summary><ul>${(chosenTpl.exercises || []).map(e => `<li>${esc(getExerciseDef(dataset, e.exercise_id).name)}</li>`).join('')}</ul></details>` : ''}
          <label class="row compact-checkbox"><input type="checkbox" id="homePlankToggle" ${ui.preStartIncludePlank && !plankPlan?.completedAll ? 'checked' : ''}> Добавить планку${plankPlan?.completedAll ? ' (вне завершённого цикла)' : ''}</label>
        ` : ''}

        <div class="home-actions">
          <button type="button" class="btn btn-primary btn-full" id="homeStartBtn">
            ${draft ? 'Продолжить тренировку' : 'Начать тренировку'}
          </button>
          ${!draft ? `<button type="button" class="btn btn-glass" id="homeStartPlankOnlyBtn">Только планка</button>` : ''}
        </div>
      </section>

      <!-- Two independent cycle indicators -->
      <div class="cycle-grid">
        <section class="glass-panel stack-sm">
          <div class="row-between">
            <h2 class="section-title">Full Body</h2>
            <span class="cycle-pct num">${formatDecimalRu(m.strengthPct, 1)}%</span>
          </div>
          <div class="cycle-stat-row">
            <div class="cycle-big-num num">${m.completedStrengthSessions}<span class="cycle-denom"> / ${m.strengthTarget}</span></div>
            <span class="muted num">Следующее: №${m.nextStrengthSessionNo}</span>
          </div>
          <div class="progress-track" role="progressbar" aria-valuenow="${m.strengthPct}" aria-valuemin="0" aria-valuemax="100">
            <div class="progress-fill" style="width:${Math.min(100, m.strengthPct)}%"></div>
          </div>
          <div class="row-wrap" style="margin-top:4px;">
            ${m.checkpoints.map((c) => `
              <span class="status-pill ${c.reached ? 'ok' : ''}" style="font-size:11.5px;">${c.reached ? '✓' : '○'} Точка ${c.sessionNo}</span>
            `).join('')}
          </div>
        </section>

        <section class="glass-panel stack-sm">
          <div class="row-between">
            <h2 class="section-title">Цикл планки</h2>
            <span class="cycle-pct num">${formatDecimalRu(m.plankPct, 1)}%</span>
          </div>
          <div class="cycle-stat-row">
            <div class="cycle-big-num num">${m.completedPlankSessions}<span class="cycle-denom"> / ${m.plankTarget}</span></div>
            <span class="muted num">${plankPlan?.completedAll ? 'Цикл завершён' : `Следующая: №${m.nextPlankSessionNo}`}</span>
          </div>
          <div class="progress-track" role="progressbar" aria-valuenow="${m.plankPct}" aria-valuemin="0" aria-valuemax="100">
            <div class="progress-fill ok" style="width:${Math.min(100, m.plankPct)}%"></div>
          </div>
          <div class="muted" style="font-size:12.5px;">
            ${plankPlan && !plankPlan.completedAll
              ? `Ориентир №${plankPlan.sessionNo}: обычная 2×${plankPlan.activeTarget.plank_sec}с, боковая 2×${plankPlan.activeTarget.side_per_side_sec}с${plankPlan.suggestion ? ` (или боковая ${plankPlan.suggestion.side_per_side_sec}с по комфорту)` : ''}`
              : 'Рекомендуется обзор прогресса после 10 занятий.'}
          </div>
        </section>
      </div>

      <!-- Last Workout Summary -->
      ${m.lastSession ? `
        <section class="glass-panel stack-sm">
          <div class="row-between">
            <h2 class="section-title">Последняя тренировка</h2>
            <button type="button" class="btn btn-glass btn-sm" id="homeOpenLastBtn">Подробнее</button>
          </div>
          <div class="row-wrap secondary">
            <strong class="num">${formatDateRu(m.lastSession.date)}</strong>
            ${m.lastSession.template_id ? `<span class="status-pill accent">День ${esc(m.lastSession.template_id)}</span>` : ''}
            <span class="num">${m.lastSessionCounts.dynamicSets} динам. подходов${m.lastSessionCounts.plankSets ? ` + ${m.lastSessionCounts.plankSets} удержаний` : ''}</span>
          </div>
          <div class="row-wrap muted" style="font-size:13.5px;">
            <span class="num">Энергия: <strong>${m.lastSession.energy_1_10 !== null && m.lastSession.energy_1_10 !== undefined ? `${m.lastSession.energy_1_10}/10` : 'не указано'}</strong></span>
            <span>· Самочувствие: <strong>${m.lastSession.wellbeing ? esc(m.lastSession.wellbeing) : 'не указано'}</strong></span>
          </div>
        </section>
      ` : ''}
      ${weekOverview()}
      <div class="muted home-sync" data-save-status>${esc(syncLabelText())}</div>
    </div>
  `;

  mainEl.querySelectorAll('[data-home-tpl]').forEach((b) => {
    b.addEventListener('click', () => {
      ui.preStartTemplate = b.dataset.homeTpl;
      renderHomeView();
    });
  });
  mainEl.querySelectorAll('[data-home-int]').forEach((b) => {
    b.addEventListener('click', () => {
      ui.preStartIntensity = b.dataset.homeInt;
      renderHomeView();
    });
  });
  mainEl.querySelector('#homeHistoryBtn')?.addEventListener('click', () => setTab('history'));
  mainEl.querySelector('#homePlankToggle')?.addEventListener('change', e => { ui.preStartIncludePlank = e.target.checked; });
  mainEl.querySelector('#homeStartBtn')?.addEventListener('click', async () => {
    if (!draft) {
      mainEl.querySelector('#homeStartBtn').disabled = true;
      await createWorkoutDraft({
        date: todayMoscowISO(),
        templateId: ui.preStartTemplate || m.suggestedTemplateId,
        intensity: ui.preStartIntensity || 'moderate',
        includePlank: Boolean(mainEl.querySelector('#homePlankToggle')?.checked),
        usePlankSuggestion: false,
      });
    }
    setTab('workout');
  });
  mainEl.querySelector('#homeStartPlankOnlyBtn')?.addEventListener('click', async () => {
    mainEl.querySelector('#homeStartPlankOnlyBtn').disabled = true;
    await createWorkoutDraft({
      date: todayMoscowISO(),
      templateId: null,
      intensity: 'light',
      includePlank: true,
      usePlankSuggestion: false,
    });
    setTab('workout');
  });
  mainEl.querySelector('#homeOpenLastBtn')?.addEventListener('click', () => {
    if (m.lastSession) openSessionDetailSheet(getCtx(), m.lastSession);
  });
}

// ============================================================
// ACTIVE WORKOUT: DRAFT CREATION & RENDERING
// ============================================================
function buildExerciseDraftEntry(exerciseId, { plannedExerciseId = null, targetSets = 3, repMin = 8, repMax = 12, restSec = 90, alternatives = [], defaultDurationSec = null } = {}, order = 1) {
  const def = getExerciseDef(dataset, exerciseId);
  const isPlank = isPlankExerciseId(exerciseId);
  const isBw = def.default_load_basis === 'bodyweight_plus_external';
  const suggestedWeight = (!isPlank && !isBw) ? getSuggestedStartWeight(dataset, exerciseId) : null;

  const sets = [];
  for (let i = 1; i <= targetSets; i += 1) {
    sets.push({
      set_no: i,
      weight_kg: suggestedWeight,
      external_weight_kg: isBw ? 0 : undefined,
      assistance_kg: isBw ? null : undefined,
      body_mass_kg: isBw ? null : undefined,
      reps: null, // ALWAYS empty initially per spec §3.2
      duration_sec: isPlank ? null : null, // empty until performed (placeholder shows target sec)
      target_duration_sec: isPlank ? defaultDurationSec : null,
      rir: null, // ALWAYS empty initially per spec §3.2
      rir_is_lower_bound: false,
      is_warmup: false,
      done: false,
    });
  }

  return {
    order,
    exercise_id: exerciseId,
    planned_exercise_id: plannedExerciseId || exerciseId,
    equipment_id: null,
    equipment_label: null,
    load_basis: def.default_load_basis,
    note: '',
    skipped: false,
    target_snapshot: {
      sets: targetSets,
      rep_min: repMin,
      rep_max: repMax,
      rest_sec: restSec,
      alternatives: alternatives || [],
    },
    sets,
  };
}

async function createWorkoutDraft({ date, templateId, intensity, recoveryNote = '', includePlank = true, usePlankSuggestion = false }) {
  const exercises = [];
  let order = 1;

  if (templateId) {
    const tpl = (dataset.templates || []).find((t) => t.id === templateId);
    for (const tex of tpl?.exercises || []) {
      exercises.push(buildExerciseDraftEntry(tex.exercise_id, {
        plannedExerciseId: tex.exercise_id,
        targetSets: tex.sets,
        repMin: tex.rep_min,
        repMax: tex.rep_max,
        restSec: tex.rest_sec,
        alternatives: tex.alternatives || [],
      }, order));
      order += 1;
    }
  }

  const plankPlan = getNextPlankPlan(dataset);
  if (includePlank && plankPlan) {
    const target = (usePlankSuggestion && plankPlan.suggestion) ? plankPlan.suggestion : (plankPlan.activeTarget || { plank_sec: 35, side_per_side_sec: 15 });
    const setsCount = plankPlan.setsPerExercise || 2;
    exercises.push(buildExerciseDraftEntry('plank', { targetSets: setsCount, restSec: 35, defaultDurationSec: target.plank_sec }, order++));
    exercises.push(buildExerciseDraftEntry('side_plank_left', { targetSets: setsCount, restSec: 35, defaultDurationSec: target.side_per_side_sec }, order++));
    exercises.push(buildExerciseDraftEntry('side_plank_right', { targetSets: setsCount, restSec: 35, defaultDurationSec: target.side_per_side_sec }, order++));
  }

  draft = {
    draft_id: `draft-${Date.now()}`,
    started_at_ms: Date.now(),
    last_saved_at: Date.now(),
    date: isValidISODate(date) ? date : todayMoscowISO(),
    template_id: templateId,
    planned_intensity: intensity || 'moderate',
    recovery_note: recoveryNote,
    include_plank: includePlank,
    restTimer: null,
    exercises,
  };
  await persistDraft();
}

function exerciseComplete(ex) {
  const sets = ex.sets.filter(s => !s.is_warmup);
  return Boolean(ex.skipped || (sets.length && sets.every(s => s.done)));
}
function currentExerciseIndex() {
  if (!draft) return -1;
  if (ui.activeDraftId !== draft.draft_id) {
    ui.activeDraftId = draft.draft_id;
    ui.activeExercise = null;
  }
  if (ui.activeExercise === null || (ui.activeExercise !== -1 && !draft.exercises[ui.activeExercise])) {
    ui.activeExercise = draft.exercises.findIndex(ex => !exerciseComplete(ex));
  }
  return ui.activeExercise;
}
function effectiveRest(ex) {
  return isPlankExerciseId(ex.exercise_id) ? (Number(settings.restCoreSec) || ex.target_snapshot?.rest_sec || 35)
    : (Number(settings.restStrengthSec) || ex.target_snapshot?.rest_sec || 90);
}
function focusExercise(index) {
  ui.activeExercise = index;
  renderWorkoutView();
  if (index >= 0) requestAnimationFrame(() => mainEl.querySelector('[data-ex-idx="' + index + '"]')?.scrollIntoView({ block: 'start', behavior: 'instant' }));
}
function advanceExercise(index) {
  const next = draft.exercises.findIndex((ex, i) => i > index && !exerciseComplete(ex));
  const fallback = draft.exercises.findIndex(ex => !exerciseComplete(ex));
  focusExercise(next >= 0 ? next : fallback);
}
function updateWorkoutClock() {
  clearInterval(workoutClock);
  workoutClock = null;
  if (!draft || ui.tab !== 'workout') return;
  const update = () => {
    const seconds = Math.max(0, Math.floor((Date.now() - (draft?.started_at_ms || Date.now())) / 1000));
    const el = document.getElementById('workoutElapsed');
    if (el) el.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  };
  update();
  workoutClock = setInterval(update, 1000);
}
function renderWorkoutView() {
  document.body.classList.toggle('workout-active', Boolean(draft));
  if (!draft) { clearInterval(workoutClock); workoutClock = null; }
  const m = computeDashboardMetrics(dataset);
  const templates = dataset.templates || [];
  const plankPlan = getNextPlankPlan(dataset);

  if (!draft) {
    if (!ui.preStartTemplate || !templates.some((t) => t.id === ui.preStartTemplate)) {
      ui.preStartTemplate = m.suggestedTemplateId;
    }
    mainEl.innerHTML = `
      <div class="stack-lg">
        <div class="page-head">
          <h1 class="page-title">Новая тренировка</h1>
        </div>
        <section class="glass-panel stack">
          <div class="grid-2">
            <div>
              <label class="field-label" for="preDate">Дата</label>
              <input type="date" class="input" id="preDate" value="${esc(ui.preStartDate)}">
            </div>
            <div>
              <label class="field-label" for="preTpl">Шаблон дня</label>
              <select class="select" id="preTpl">
                ${templates.map((t) => `<option value="${esc(t.id)}" ${ui.preStartTemplate === t.id ? 'selected' : ''}>День ${esc(t.id)} — ${esc(t.name)}</option>`).join('')}
                <option value="" ${ui.preStartTemplate === '' ? 'selected' : ''}>Только блок планки (без силовых)</option>
              </select>
            </div>
          </div>

          <div>
            <div class="field-label">Плановая интенсивность</div>
            <div class="segmented segmented-full">
              ${Object.entries(INTENSITY_LABELS).map(([k, lbl]) => `
                <button type="button" class="seg-btn ${ui.preStartIntensity === k ? 'active' : ''}" data-pre-int="${k}">${lbl}</button>
              `).join('')}
            </div>
          </div>

          <div>
            <label class="field-label" for="preRec">Восстановление и сон (необязательно)</label>
            <input type="text" class="input" id="preRec" value="${esc(ui.preStartRecovery)}" placeholder="Например: выспался хорошо / лёгкая усталость">
          </div>

          <div class="ex-hint-box">
            <label class="row" style="cursor:pointer;">
              <input type="checkbox" id="prePlankChk" ${ui.preStartIncludePlank ? 'checked' : ''} style="width:20px;height:20px;">
              <span><strong>Включить блок планки</strong> ${plankPlan && !plankPlan.completedAll ? `(занятие №${plankPlan.sessionNo}/10)` : ''}</span>
            </label>
            ${plankPlan?.suggestion ? `
              <label class="row muted" style="cursor:pointer;font-size:13px;margin-top:4px;">
                <input type="checkbox" id="prePlankSugChk" ${ui.preStartUsePlankSuggestion ? 'checked' : ''} style="width:18px;height:18px;">
                <span>Использовать предложение №${plankPlan.suggestion.session_no}: боковая ${plankPlan.suggestion.side_per_side_sec}с вместо ${plankPlan.base.side_per_side_sec}с (${esc(plankPlan.suggestion.condition)})</span>
              </label>
            ` : ''}
          </div>

          <button type="button" class="btn btn-primary btn-full" id="startWorkoutNowBtn">Начать тренировку</button>
        </section>
      </div>
    `;

    mainEl.querySelector('#preDate').addEventListener('change', (e) => { ui.preStartDate = e.target.value; });
    mainEl.querySelector('#preTpl').addEventListener('change', (e) => { ui.preStartTemplate = e.target.value; });
    mainEl.querySelectorAll('[data-pre-int]').forEach((b) => {
      b.addEventListener('click', () => { ui.preStartIntensity = b.dataset.preInt; renderWorkoutView(); });
    });
    mainEl.querySelector('#preRec').addEventListener('input', (e) => { ui.preStartRecovery = e.target.value; });
    mainEl.querySelector('#prePlankChk').addEventListener('change', (e) => { ui.preStartIncludePlank = e.target.checked; });
    mainEl.querySelector('#prePlankSugChk')?.addEventListener('change', (e) => { ui.preStartUsePlankSuggestion = e.target.checked; });
    mainEl.querySelector('#startWorkoutNowBtn').addEventListener('click', async () => {
      await createWorkoutDraft({
        date: ui.preStartDate,
        templateId: ui.preStartTemplate || null,
        intensity: ui.preStartIntensity,
        recoveryNote: ui.preStartRecovery,
        includePlank: ui.preStartIncludePlank || !ui.preStartTemplate,
        usePlankSuggestion: ui.preStartUsePlankSuggestion,
      });
      renderWorkoutView();
    });
    return;
  }

  // Render active workout draft
  const activeIdx = currentExerciseIndex();
  let plannedWorking = 0;
  let completedWorking = 0;
  for (const ex of draft.exercises) {
    if (ex.skipped) continue;
    for (const s of ex.sets) {
      if (s.is_warmup) continue;
      plannedWorking += 1;
      if (s.done) completedWorking += 1;
    }
  }

  const exercisesHtml = draft.exercises.map((ex, ei) => {
    const def = getExerciseDef(dataset, ex.exercise_id);
    const isPlank = isPlankExerciseId(ex.exercise_id);
    const isBw = ex.load_basis === 'bodyweight_plus_external';
    const lastComp = getLastComparableExercise(dataset, ex.exercise_id, ex.equipment_id);
    const suggestion = !isPlank ? evaluateProgressionSuggestion(dataset, def, ex.target_snapshot, lastComp) : null;
    const plannedDef = ex.planned_exercise_id !== ex.exercise_id ? getExerciseDef(dataset, ex.planned_exercise_id) : null;
    const doneCnt = ex.sets.filter((s) => !s.is_warmup && s.done).length;
    const totalCnt = ex.sets.filter((s) => !s.is_warmup).length;
    const expanded = activeIdx === ei;
    const complete = exerciseComplete(ex);

    return `
      <section class="glass-panel ex-panel ${ex.skipped ? 'is-skipped' : ''} ${expanded ? 'is-expanded' : 'is-collapsed'} ${complete ? 'is-complete' : ''}" data-ex-idx="${ei}">
        <button type="button" class="exercise-toggle" data-expand-ex="${ei}" aria-expanded="${expanded}">
          <span class="ex-index">${complete ? '✓' : ei + 1}</span>
          <span class="ex-heading">
            <span class="ex-title">${esc(def.name)}</span>
            <span class="ex-meta-line num">${ex.skipped ? 'Пропущено' : isPlank ? `Удержание · ${doneCnt}/${totalCnt}` : `${totalCnt} × ${ex.target_snapshot?.rep_min || 8}–${ex.target_snapshot?.rep_max || 12} · ${doneCnt}/${totalCnt}`}</span>
          </span>
          <span class="exercise-chevron">${expanded ? '⌃' : '⌄'}</span>
        </button>
        <div class="ex-content stack" ${expanded ? '' : 'hidden'}>
          <div class="row-between exercise-meta">
            <span class="muted">${isPlank ? 'Удержание' : esc(LOAD_BASIS_LABELS[ex.load_basis] || '')} · отдых ${effectiveRest(ex)}с</span>
            <details class="exercise-menu"><summary aria-label="Действия упражнения">⋯</summary>
              <div class="exercise-menu-items">
                ${!isPlank ? `<button type="button" class="btn btn-glass" data-swap-ex="${ei}">Заменить</button>` : ''}
                <button type="button" class="btn btn-glass" data-skip-ex="${ei}">${ex.skipped ? 'Вернуть' : 'Пропустить'}</button>
                ${!isPlank && !ex.skipped ? `<button type="button" class="btn btn-glass" data-add-warmup="${ei}">+ Разминка</button>` : ''}
                ${!isPlank && !isBw && !ex.skipped ? `<button type="button" class="btn btn-glass" data-copy-w="${ei}">Копировать вес</button>` : ''}
              </div>
            </details>
          </div>
          ${plannedDef ? `<div class="muted">Замена: ${esc(plannedDef.name)}</div>` : ''}
          ${!ex.skipped ? `
          <div class="ex-hint-box">
            <div><strong>Прошлый раз:</strong> <span class="num">${lastComp ? esc(formatExerciseFactSummary(lastComp.exercise, lastComp.workingSets)) : 'нет сопоставимых записей'}</span></div>
            ${!isPlank ? `<div class="muted"><strong>Цель: RIR ${intensityGuide(draft.planned_intensity).rir}</strong>${draft.planned_intensity !== 'light' && suggestion ? ` · ${esc(suggestion.label)}` : ' · снизьте вес при необходимости'}</div>` : `<div class="muted">План: ${ex.sets[0]?.target_duration_sec || '—'} сек · запишите факт</div>`}
          </div>

          ${isBw ? `
            <div class="bw-extra-grid">
              <div>
                <label class="field-label" style="font-size:11.5px;">Вес тела (необяз.)</label>
                <input type="text" inputmode="decimal" class="set-input" data-bw-mass="${ei}" value="${ex.sets[0]?.body_mass_kg ?? ''}" placeholder="кг">
              </div>
              <div>
                <label class="field-label" style="font-size:11.5px;">Доп. вес (+кг)</label>
                <input type="text" inputmode="decimal" class="set-input" data-bw-ext="${ei}" value="${ex.sets[0]?.external_weight_kg ?? 0}" placeholder="0">
              </div>
              <div>
                <label class="field-label" style="font-size:11.5px;">Помощь грав. (кг)</label>
                <input type="text" inputmode="decimal" class="set-input" data-bw-assist="${ei}" value="${ex.sets[0]?.assistance_kg ?? ''}" placeholder="—">
              </div>
            </div>
          ` : ''}

          <div class="sets-table">
            <div class="sets-head ${isPlank ? 'plank-cols' : ''}">
              <span style="text-align:center;">#</span>
              ${isPlank
                ? `<span>Секунды</span><span>Таймер</span><span style="text-align:center;">Готово</span>`
                : `<span>${isBw ? 'Доп. кг' : 'Вес (кг)'}</span><span>Повторы</span><span>RIR</span><span style="text-align:center;">✓</span>`}
            </div>
            ${ex.sets.map((st, si) => {
              const curRir = formatRir(st) || '';
              const isHolding = holdStopwatch && holdStopwatch.ei === ei && holdStopwatch.si === si;
              if (isPlank) {
                return `
                  <div class="set-row plank-cols ${st.done ? 'done' : ''}">
                    <span class="set-num num">${st.set_no}</span>
                    <input type="text" inputmode="numeric" class="set-input num" data-set-sec="${ei}:${si}" value="${st.duration_sec ?? ''}" placeholder="${st.target_duration_sec ? `${st.target_duration_sec}с` : 'сек'}" aria-label="Секунды подхода ${st.set_no}">
                    <button type="button" class="btn btn-glass btn-sm" style="min-height:40px;padding:0 8px;" data-hold-sw="${ei}:${si}">${isHolding ? '■ Стоп' : '▶ Старт'}</button>
                    <button type="button" class="set-check-btn ${st.done ? 'done' : ''}" data-toggle-done="${ei}:${si}" aria-label="Отметить подход ${st.set_no} выполненным">${st.done ? '✓' : '○'}</button>
                  </div>
                `;
              }
              return `
                <div class="set-row ${st.done ? 'done' : ''} ${st.is_warmup ? 'warmup' : ''}">
                  <span class="set-num num">${st.is_warmup ? 'Р' : st.set_no}</span>
                  <input type="text" inputmode="decimal" class="set-input num" data-set-w="${ei}:${si}" value="${isBw ? (st.external_weight_kg ?? 0) : (st.weight_kg ?? '')}" placeholder="${isBw ? '0' : 'кг'}" aria-label="Вес подхода ${st.set_no}">
                  <input type="text" inputmode="numeric" class="set-input num" data-set-r="${ei}:${si}" value="${st.reps ?? ''}" placeholder="повт" aria-label="Повторения подхода ${st.set_no}">
                  <select class="set-select num" data-set-rir="${ei}:${si}" aria-label="RIR подхода ${st.set_no}">
                    ${RIR_OPTIONS.map((o) => `<option value="${o.value}" ${curRir === o.value ? 'selected' : ''}>${o.label}</option>`).join('')}
                  </select>
                  <button type="button" class="set-check-btn ${st.done ? 'done' : ''}" data-toggle-done="${ei}:${si}" aria-label="Подтвердить подход ${st.set_no}">${st.done ? '✓' : '○'}</button>
                </div>
              `;
            }).join('')}
          </div>

          <div class="exercise-actions">
            <button type="button" class="btn btn-glass" data-add-set="${ei}">+ Подход</button>
            ${!isPlank ? `<button type="button" class="btn btn-glass" data-repeat-set="${ei}">Как прошлый</button>` : ''}
            <button type="button" class="btn btn-glass" data-manual-rest="${ei}">Отдых ${effectiveRest(ex)}с</button>
          </div>
          ` : `<div class="muted">Упражнение пропущено.</div>`}
        </div>
      </section>
    `;
  }).join('');

  mainEl.innerHTML = `
    <div class="stack workout-stack">
      <div class="workout-progress">
        <div class="row-between"><strong>${draft.template_id ? `День ${esc(draft.template_id)}` : 'Планка'} · ${formatDateRu(draft.date)}</strong><span class="num elapsed" id="workoutElapsed">0:00</span></div>
        <div class="row-between muted"><span>${completedWorking}/${plannedWorking} подходов · ${esc(INTENSITY_LABELS[draft.planned_intensity] || 'Умеренная')}</span><span>Автосохранение</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${plannedWorking ? completedWorking / plannedWorking * 100 : 0}%"></div></div>
      </div>
      <div class="workout-finish-bar">
        <button type="button" class="btn btn-glass" id="discardDraftBtn">Отменить</button>
        <button type="button" class="btn btn-primary" id="finishWorkoutBtn">Завершить</button>
      </div>
      ${exercisesHtml}

      <div class="row-wrap" style="justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-full" id="finishWorkoutBottomBtn">Завершить тренировку</button>
      </div>
    </div>
  `;

  updateWorkoutClock();
  mainEl.querySelectorAll('[data-expand-ex]').forEach(btn => btn.addEventListener('click', () => {
    const i = Number(btn.dataset.expandEx);
    if (ui.activeExercise === i) { ui.activeExercise = -1; renderWorkoutView(); }
    else focusExercise(i);
  }));
  mainEl.querySelectorAll('[data-repeat-set]').forEach(btn => btn.addEventListener('click', async () => {
    const ei = Number(btn.dataset.repeatSet), ex = draft.exercises[ei];
    const si = ex.sets.findIndex(st => !st.is_warmup && !st.done);
    if (si < 0) { showToast('Все рабочие подходы отмечены'); return; }
    const previous = ex.sets.slice(0, si).reverse().find(st => !st.is_warmup && st.done);
    const last = getLastComparableExercise(dataset, ex.exercise_id, ex.equipment_id);
    const source = previous || last?.workingSets?.[Math.min(ex.sets.slice(0, si).filter(st => !st.is_warmup).length, (last?.workingSets?.length || 1) - 1)];
    if (!source || !(source.reps > 0)) { showToast('Пока нет прошлого подхода'); return; }
    const target = ex.sets[si];
    if (ex.load_basis === 'bodyweight_plus_external') {
      target.external_weight_kg = source.external_weight_kg ?? 0;
      target.assistance_kg = source.assistance_kg ?? null;
    } else target.weight_kg = source.weight_kg ?? target.weight_kg;
    target.reps = source.reps;
    await persistDraft();
    renderWorkoutView();
    showToast('Заполнено по прошлому подходу. Проверьте и подтвердите факт.');
  }));

  // Bind weight/reps/sec/RIR inputs with instant autosave
  mainEl.querySelectorAll('[data-set-w]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [ei, si] = inp.dataset.setW.split(':').map(Number);
      const val = parseDecimalInput(inp.value);
      if (Number.isNaN(val)) return;
      const ex = draft.exercises[ei];
      if (ex.load_basis === 'bodyweight_plus_external') ex.sets[si].external_weight_kg = val ?? 0;
      else ex.sets[si].weight_kg = val;
      persistDraft();
    });
  });

  mainEl.querySelectorAll('[data-set-r]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [ei, si] = inp.dataset.setR.split(':').map(Number);
      const val = parseIntInput(inp.value);
      if (Number.isNaN(val)) return;
      draft.exercises[ei].sets[si].reps = val;
      persistDraft();
    });
  });

  mainEl.querySelectorAll('[data-set-sec]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [ei, si] = inp.dataset.setSec.split(':').map(Number);
      const val = parseIntInput(inp.value);
      if (Number.isNaN(val)) return;
      draft.exercises[ei].sets[si].duration_sec = val;
      persistDraft();
    });
  });

  mainEl.querySelectorAll('[data-set-rir]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const [ei, si] = sel.dataset.setRir.split(':').map(Number);
      const parsed = parseRirValue(sel.value);
      draft.exercises[ei].sets[si].rir = parsed.rir;
      draft.exercises[ei].sets[si].rir_is_lower_bound = parsed.rir_is_lower_bound;
      persistDraft();
    });
  });

  mainEl.querySelectorAll('[data-bw-mass]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const ei = Number(inp.dataset.bwMass);
      const val = parseDecimalInput(inp.value);
      if (Number.isNaN(val)) return;
      draft.exercises[ei].sets.forEach((s) => { s.body_mass_kg = val; });
      persistDraft();
    });
  });

  mainEl.querySelectorAll('[data-bw-ext]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const ei = Number(inp.dataset.bwExt);
      const val = parseDecimalInput(inp.value);
      if (Number.isNaN(val)) return;
      draft.exercises[ei].sets.forEach((s) => { if (!s.done) s.external_weight_kg = val ?? 0; });
      persistDraft();
    });
  });

  mainEl.querySelectorAll('[data-bw-assist]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const ei = Number(inp.dataset.bwAssist);
      const val = parseDecimalInput(inp.value);
      if (Number.isNaN(val)) return;
      draft.exercises[ei].sets.forEach((s) => { s.assistance_kg = val; });
      persistDraft();
    });
  });

  mainEl.querySelectorAll('[data-toggle-done]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [ei, si] = btn.dataset.toggleDone.split(':').map(Number);
      const ex = draft.exercises[ei];
      const st = ex.sets[si];
      if (btn.disabled) return;
      const isPlank = isPlankExerciseId(ex.exercise_id);
      if (!st.done) {
        if (isPlank) {
          if (!st.duration_sec || st.duration_sec <= 0) { showToast('Укажите секунды удержания'); return; }
        } else {
          if (!st.reps || st.reps <= 0) { showToast('Введите выполненные повторения'); return; }
        }
        btn.disabled = true;
        st.done = true;
        await persistDraft();
        await startRestTimer(effectiveRest(ex), getExerciseDef(dataset, ex.exercise_id).name);
      } else {
        btn.disabled = true;
        st.done = false;
        await persistDraft();
      }
      if (exerciseComplete(ex) && st.done) advanceExercise(ei);
      else renderWorkoutView();
    });
  });

  mainEl.querySelectorAll('[data-hold-sw]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [ei, si] = btn.dataset.holdSw.split(':').map(Number);
      if (holdStopwatch && holdStopwatch.ei === ei && holdStopwatch.si === si) {
        clearInterval(holdStopwatch.timerId);
        const sec = Math.max(1, Math.round((Date.now() - holdStopwatch.startedAtMs) / 1000));
        draft.exercises[ei].sets[si].duration_sec = sec;
        holdStopwatch = null;
        await persistDraft();
        renderWorkoutView();
      } else {
        if (holdStopwatch) clearInterval(holdStopwatch.timerId);
        const startedAtMs = Date.now();
        holdStopwatch = {
          ei,
          si,
          startedAtMs,
          timerId: setInterval(() => {
            const inp = mainEl.querySelector(`[data-set-sec="${ei}:${si}"]`);
            if (inp) inp.value = String(Math.max(1, Math.floor((Date.now() - startedAtMs) / 1000)));
          }, 250),
        };
        renderWorkoutView();
      }
    });
  });

  mainEl.querySelectorAll('[data-copy-w]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ei = Number(btn.dataset.copyW);
      const ex = draft.exercises[ei];
      const source = ex.sets.find((s) => !s.is_warmup && s.weight_kg !== null && s.weight_kg !== undefined);
      if (!source) { showToast('Сначала введите вес в подходе'); return; }
      let changed = 0;
      for (const s of ex.sets) {
        if (!s.done && !s.is_warmup) {
          s.weight_kg = source.weight_kg;
          changed += 1;
        }
      }
      await persistDraft();
      showToast(`Вес ${formatDecimalRu(source.weight_kg)} кг скопирован в незаполненные подходы (${changed})`);
      renderWorkoutView();
    });
  });

  mainEl.querySelectorAll('[data-add-set]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ei = Number(btn.dataset.addSet);
      const ex = draft.exercises[ei];
      const workingSets = ex.sets.filter((s) => !s.is_warmup);
      const last = workingSets[workingSets.length - 1];
      ex.sets.push({
        set_no: workingSets.length + 1,
        weight_kg: last ? last.weight_kg : null,
        external_weight_kg: last?.external_weight_kg,
        assistance_kg: last?.assistance_kg,
        body_mass_kg: last?.body_mass_kg,
        reps: null,
        duration_sec: null,
        target_duration_sec: last?.target_duration_sec || null,
        rir: null,
        rir_is_lower_bound: false,
        is_warmup: false,
        done: false,
      });
      await persistDraft();
      renderWorkoutView();
    });
  });

  mainEl.querySelectorAll('[data-add-warmup]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ei = Number(btn.dataset.addWarmup);
      const ex = draft.exercises[ei];
      ex.sets.unshift({
        set_no: 0,
        weight_kg: null,
        reps: null,
        duration_sec: null,
        rir: null,
        rir_is_lower_bound: false,
        is_warmup: true,
        done: false,
      });
      await persistDraft();
      renderWorkoutView();
    });
  });

  mainEl.querySelectorAll('[data-skip-ex]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ei = Number(btn.dataset.skipEx);
      const ex = draft.exercises[ei];
      if (!ex.skipped && ex.sets.some(st => st.done)) { showToast('Сначала снимите отметки выполненных подходов'); return; }
      ex.skipped = !ex.skipped;
      await persistDraft();
      if (ex.skipped) advanceExercise(ei);
      else renderWorkoutView();
    });
  });

  mainEl.querySelectorAll('[data-swap-ex]').forEach((btn) => {
    btn.addEventListener('click', () => openSwapExerciseSheet(Number(btn.dataset.swapEx)));
  });

  mainEl.querySelectorAll('[data-manual-rest]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ei = Number(btn.dataset.manualRest);
      const ex = draft.exercises[ei];
      startRestTimer(effectiveRest(ex), getExerciseDef(dataset, ex.exercise_id).name);
    });
  });

  mainEl.querySelector('#discardDraftBtn')?.addEventListener('click', () => {
    openSheet({
      title: 'Отменить незавершённую тренировку?',
      body: `<p class="secondary" style="margin:0;">Черновик будет удалён, статистика не изменится.</p>`,
      foot: `
        <button type="button" class="btn btn-glass" id="keepDrBtn">Вернуться</button>
        <button type="button" class="btn btn-danger" style="flex:1;" id="delDrBtn">Удалить черновик</button>
      `,
      onMount: (r) => {
        r.querySelector('#keepDrBtn').addEventListener('click', closeSheet);
        r.querySelector('#delDrBtn').addEventListener('click', async () => {
          draft = null;
          await saveDraft(null);
          renderRestTimerDock();
          closeSheet();
          updateProfileChrome();
          renderWorkoutView();
        });
      },
    });
  });

  mainEl.querySelector('#finishWorkoutBtn')?.addEventListener('click', openFinishWorkoutSheet);
  mainEl.querySelector('#finishWorkoutBottomBtn')?.addEventListener('click', openFinishWorkoutSheet);
}

function openSwapExerciseSheet(exIndex) {
  const ex = draft.exercises[exIndex];
  if (ex.sets.some(st => st.done)) { showToast('Нельзя заменить упражнение с записанными подходами.'); return; }
  const alts = ex.target_snapshot?.alternatives || [];
  const allNonPlank = (dataset.exercise_catalog || []).filter((e) => !isPlankExerciseId(e.id) && e.id !== ex.exercise_id);

  openSheet({
    title: 'Заменить упражнение',
    body: `
      <p class="muted" style="margin:0;">Исходное плановое упражнение сохранится в истории. Вес со старого тренажёра автоматически НЕ переносится.</p>
      ${alts.length ? `
        <div class="stack-sm">
          <div class="field-label">Рекомендованные альтернативы</div>
          ${alts.map((id) => {
            const def = getExerciseDef(dataset, id);
            const last = getLastComparableExercise(dataset, id);
            return `
              <button type="button" class="session-row-btn" data-pick-swap="${esc(id)}">
                <strong>${esc(def.name)}</strong>
                <span class="muted num">${last ? `Последний факт: ${esc(formatExerciseFactSummary(last.exercise, last.workingSets))}` : 'Нет прошлых записей — вес останется пустым'}</span>
              </button>
            `;
          }).join('')}
        </div>
      ` : ''}
      <div>
        <label class="field-label" for="swapAnySelect">Или выберите любое из каталога</label>
        <select class="select" id="swapAnySelect">
          <option value="">Выберите упражнение...</option>
          ${allNonPlank.map((e) => `<option value="${esc(e.id)}">${esc(e.name)} (${esc(e.primary_group)})</option>`).join('')}
        </select>
      </div>
    `,
    foot: `
      <button type="button" class="btn btn-glass" id="swapCancel">Отмена</button>
      <button type="button" class="btn btn-primary" style="flex:1;" id="swapApply">Заменить</button>
    `,
    onMount: (root) => {
      const doSwap = async (newId) => {
        if (!newId) { showToast('Выберите упражнение'); return; }
        const replacement = buildExerciseDraftEntry(newId, {
          plannedExerciseId: ex.planned_exercise_id,
          targetSets: ex.target_snapshot?.sets || 3,
          repMin: ex.target_snapshot?.rep_min || 8,
          repMax: ex.target_snapshot?.rep_max || 12,
          restSec: ex.target_snapshot?.rest_sec || 90,
          alternatives: ex.target_snapshot?.alternatives || [],
        }, ex.order);
        draft.exercises[exIndex] = replacement;
        await persistDraft();
        closeSheet();
        showToast(`Заменено на: ${getExerciseDef(dataset, newId).name}`);
        renderWorkoutView();
      };

      root.querySelector('#swapCancel').addEventListener('click', closeSheet);
      root.querySelectorAll('[data-pick-swap]').forEach((b) => {
        b.addEventListener('click', () => doSwap(b.dataset.pickSwap));
      });
      root.querySelector('#swapApply').addEventListener('click', () => {
        doSwap(root.querySelector('#swapAnySelect').value);
      });
    },
  });
}

function openFinishWorkoutSheet() {
  if (!draft) return;

  let doneDynamic = 0;
  let plannedDynamic = 0;
  let donePlank = 0;
  let plannedPlank = 0;

  for (const ex of draft.exercises) {
    if (ex.skipped) continue;
    const isPlank = isPlankExerciseId(ex.exercise_id);
    for (const s of ex.sets) {
      if (s.is_warmup) continue;
      if (isPlank) {
        plannedPlank += 1;
        if (s.done && s.duration_sec > 0) donePlank += 1;
      } else {
        plannedDynamic += 1;
        if (s.done && s.reps > 0) doneDynamic += 1;
      }
    }
  }

  const hasSkippedSets = (doneDynamic < plannedDynamic) || (donePlank < plannedPlank);
  const partialPlank = donePlank > 0 && donePlank < 6;
  const plankCycleOpen = !getNextPlankPlan(dataset)?.completedAll;

  openSheet({
    title: 'Завершить тренировку',
    body: `
      <div class="ex-hint-box num">
        <div>Выполнено силовых подходов: <strong>${doneDynamic} / ${plannedDynamic}</strong></div>
        <div>Выполнено удержаний планки: <strong>${donePlank} / ${plannedPlank}</strong></div>
        ${doneDynamic === 0 ? '<div class="status-pill warn" style="margin-top:4px;width:fit-content;">⚠ Силовых подходов нет — счётчик Full Body не увеличится</div>' : ''}
      </div>

      ${hasSkippedSets ? `
        <div class="ex-hint-box" style="border-color:var(--warn);">
          <strong>Часть запланированных подходов не отмечена</strong>
          <div class="muted">Сохранятся только фактически выполненные подходы.</div>
        </div>
      ` : ''}

      ${donePlank > 0 && plankCycleOpen ? `
        <label class="ex-hint-box row" style="cursor:pointer;">
          <input type="checkbox" id="finCountPlank" ${partialPlank ? '' : 'checked'} style="width:20px;height:20px;">
          <span><strong>Засчитать блок планки в цикл 10 занятий</strong>${partialPlank ? ' (сокращённый блок — требуется явное подтверждение)' : ''}</span>
        </label>
      ` : ''}

      <div class="stack-sm">
        <div class="field-label">Энергия (необязательно)</div>
        <div class="energy-scale" role="group" aria-label="Энергия 1–10">
          ${Array.from({ length: 10 }, (_, i) => `<button type="button" class="choice-btn" data-energy="${i+1}" aria-pressed="false">${i+1}</button>`).join('')}
        </div>
        <input type="hidden" id="finEnergy" value="">
        <div class="row-between muted"><span>Мало сил</span><span>Много сил</span></div>
        <div class="field-label">Самочувствие</div>
        <div class="wellbeing-grid" role="group" aria-label="Самочувствие">
          ${WELLBEING_OPTIONS.map(w => `<button type="button" class="choice-btn" data-wellbeing="${esc(w)}" aria-pressed="false">${esc(w)}</button>`).join('')}
        </div>
        <input type="hidden" id="finWellbeing" value="">
      </div>

      <div id="finSafetyNotice" class="ex-hint-box" style="border-color:var(--danger);" hidden>
        При боли или недомогании остановите провоцирующее упражнение и не форсируйте нагрузку. Если симптомы выражены или сохраняются, обратитесь к врачу.
      </div>

      <div>
        <label class="field-label" for="finNotes">Комментарий</label>
        <textarea class="textarea" id="finNotes" placeholder="Сон, техника, ощущения...">${esc(draft.recovery_note || '')}</textarea>
      </div>
    `,
    foot: `
      <button type="button" class="btn btn-glass" id="finCancel">Назад</button>
      <button type="button" class="btn btn-primary" style="flex:1;" id="finConfirmBtn">Сохранить тренировку</button>
    `,
    onMount: (root) => {
      const wbSel = root.querySelector('#finWellbeing');
      const notice = root.querySelector('#finSafetyNotice');
      for (const [selector, field, key] of [['[data-energy]', root.querySelector('#finEnergy'), 'energy'], ['[data-wellbeing]', wbSel, 'wellbeing']]) {
        root.querySelectorAll(selector).forEach(btn => btn.addEventListener('click', () => {
          field.value = field.value === btn.dataset[key] ? '' : btn.dataset[key];
          root.querySelectorAll(selector).forEach(b => b.setAttribute('aria-pressed', String(b.dataset[key] === field.value)));
          const v = wbSel.value.toLowerCase();
          notice.hidden = !(v.includes('дискомфорт') || v.includes('плох'));
        }));
      }
      root.querySelector('#finCancel').addEventListener('click', closeSheet);
      root.querySelector('#finConfirmBtn').addEventListener('click', async () => {
        if (isFinishing || !draft) return;
        if (doneDynamic === 0 && donePlank === 0) {
          showToast('Отметьте хотя бы один выполненный подход или отмените черновик');
          return;
        }
        const enRaw = parseIntInput(root.querySelector('#finEnergy').value);
        if (Number.isNaN(enRaw) || (enRaw !== null && (enRaw < 1 || enRaw > 10))) {
          showToast('Энергия должна быть от 1 до 10 или пусто');
          return;
        }

        isFinishing = true;
        const btn = root.querySelector('#finConfirmBtn');
        btn.disabled = true;

        try {
          const countPlank = donePlank > 0 && Boolean(root.querySelector('#finCountPlank')?.checked);
          const builtExercises = [];
          let ord = 1;
          for (const ex of draft.exercises) {
            if (ex.skipped) continue;
            const completedSets = ex.sets
              .filter((s) => !s.is_warmup && s.done && (isPlankExerciseId(ex.exercise_id) ? s.duration_sec > 0 : s.reps > 0))
              .map((s, idx) => {
                const out = {
                  set_no: idx + 1,
                  weight_kg: isPlankExerciseId(ex.exercise_id) || ex.load_basis === 'bodyweight_plus_external' ? null : s.weight_kg,
                  reps: isPlankExerciseId(ex.exercise_id) ? null : s.reps,
                  duration_sec: isPlankExerciseId(ex.exercise_id) ? s.duration_sec : null,
                  rir: isPlankExerciseId(ex.exercise_id) ? null : s.rir,
                  rir_is_lower_bound: isPlankExerciseId(ex.exercise_id) ? false : Boolean(s.rir_is_lower_bound),
                };
                if (ex.load_basis === 'bodyweight_plus_external' || isPlankExerciseId(ex.exercise_id)) {
                  out.external_weight_kg = s.external_weight_kg ?? 0;
                  out.body_mass_kg = s.body_mass_kg ?? null;
                  if (s.assistance_kg) out.assistance_kg = s.assistance_kg;
                }
                return out;
              });
            if (completedSets.length === 0) continue;
            builtExercises.push({
              order: ord++,
              exercise_id: ex.exercise_id,
              planned_exercise_id: ex.planned_exercise_id,
              equipment_id: ex.equipment_id,
              load_basis: ex.load_basis,
              note: ex.note || '',
              sets: completedSets,
            });
          }

          const elapsedMin = draft.started_at_ms ? Math.max(1, Math.round((Date.now() - draft.started_at_ms) / 60000)) : null;
          const newSession = normalizeSession({
            id: `session-${draft.date}-${draft.started_at_ms || draft.draft_id}`,
            date: draft.date,
            template_id: doneDynamic > 0 ? draft.template_id : null,
            status: 'completed',
            planned_intensity: draft.planned_intensity,
            energy_1_10: enRaw,
            wellbeing: wbSel.value,
            notes: root.querySelector('#finNotes').value.trim(),
            duration_min: elapsedMin,
            plank_cycle_session_no: countPlank ? 999 : null,
            exercises: builtExercises,
          });

          dataset.sessions = renumberSessions([...(dataset.sessions || []).filter(s => s.id !== newSession.id), newSession]);
          const savedSession = dataset.sessions.find((s) => s.id === newSession.id) || newSession;

          await persistDataset();
          draft = null;
          await saveDraft(null);
          renderRestTimerDock();
          closeSheet();
          ui.tab = 'home';
          ui.preStartTemplate = null;
          render();
          openPostWorkoutSummary(savedSession);
        } catch (error) {
          showToast('Не удалось сохранить тренировку. Проверьте и повторите.');
          btn.disabled = false;
          console.error(error);
        } finally {
          isFinishing = false;
        }
      });
    },
  });
}

function openPostWorkoutSummary(session) {
  const counts = getSessionSetCounts(session);
  const comparisons = (session.exercises || [])
    .filter((ex) => !isPlankExerciseId(ex.exercise_id))
    .map((ex) => {
      const def = getExerciseDef(dataset, ex.exercise_id);
      const prev = getLastComparableExercise(dataset, ex.exercise_id, ex.equipment_id, { excludeSessionId: session.id });
      const tpl = (dataset.templates || []).find((t) => t.id === session.template_id);
      const tplEx = tpl?.exercises?.find((e) => e.exercise_id === ex.exercise_id);
      const sug = evaluateProgressionSuggestion(dataset, def, tplEx, {
        ...session,
        exercise: ex,
        workingSets: ex.sets.filter(isWorkingSet),
      });
      return `
        <div class="ex-hint-box">
          <strong>${esc(def.name)}</strong>
          <div class="num secondary">Сегодня: <strong>${esc(formatExerciseFactSummary(ex))}</strong></div>
          <div class="num muted">Прошлый раз: ${prev ? `${formatDateRu(prev.date)} · ${esc(formatExerciseFactSummary(prev.exercise, prev.workingSets))}` : 'первая запись'}</div>
          <div class="muted" style="font-size:12.5px;">На следующую (необязательно): ${esc(sug.label)}</div>
        </div>
      `;
    }).join('');

  const m = computeDashboardMetrics(dataset);
  openSheet({
    title: 'Тренировка сохранена',
    body: `
      <div class="row-wrap">
        <span class="status-pill ok">✓ Full Body: ${m.completedStrengthSessions}/${m.strengthTarget}</span>
        <span class="status-pill accent">Планка: ${m.completedPlankSessions}/${m.plankTarget}</span>
        ${session.duration_min ? `<span class="status-pill num">${session.duration_min} мин</span>` : ''}
      </div>
      <div class="secondary">Энергия: ${session.energy_1_10 ?? "—"}/10 · ${esc(session.wellbeing || "самочувствие не указано")}</div>
      <div class="muted" data-save-status>${esc(syncLabelText())}</div>
      <div class="muted num">Подходов: ${counts.dynamicSets} динамических${counts.plankSets ? ` + ${counts.plankSets} удержаний (${counts.plankSeconds}с)` : ''}</div>
      <div class="stack-sm">${comparisons}</div>
    `,
    foot: `<button type="button" class="btn btn-primary btn-full" id="sumOkBtn">На главную</button>`,
    onMount: (r) => r.querySelector('#sumOkBtn').addEventListener('click', closeSheet),
  });
}

// ============================================================
// ROUTER & BOOTSTRAP
// ============================================================
function setTab(tab) {
  ui.tab = TAB_TITLES[tab] ? tab : 'home';
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function render() {
  document.body.classList.toggle('workout-active', ui.tab === 'workout' && Boolean(draft));
  if (ui.tab !== 'workout' || !draft) { clearInterval(workoutClock); workoutClock = null; }
  document.querySelectorAll('[data-tab]').forEach((el) => {
    el.classList.toggle('active', el.dataset.tab === ui.tab);
  });
  if (mobileHeaderTitle) mobileHeaderTitle.textContent = TAB_TITLES[ui.tab] || 'Тренировки';
  updateProfileChrome();

  const ctx = getCtx();
  if (ui.tab === 'home') renderHomeView();
  else if (ui.tab === 'workout') renderWorkoutView();
  else if (ui.tab === 'history') renderHistoryView(ctx);
  else if (ui.tab === 'analytics') renderAnalyticsView(ctx);
  else if (ui.tab === 'program') renderProgramView(ctx);
}

async function bootstrap() {
  document.querySelectorAll('[data-nav-icon]').forEach((el) => {
    const key = el.dataset.navIcon;
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${NAV_ICONS[key] || ''}</svg>`;
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });
  document.getElementById('sideBrandBtn')?.addEventListener('click', () => setTab('home'));
  document.getElementById('mobileProfileBtn')?.addEventListener('click', () => openProfileSettingsSheet(getCtx()));
  document.getElementById('desktopProfileBtn')?.addEventListener('click', () => openProfileSettingsSheet(getCtx()));

  sheetBackdrop.addEventListener('click', (e) => {
    if (e.target === sheetBackdrop) closeSheet();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !sheetBackdrop.hidden) closeSheet();
  });

  const updateOnline = () => {
    if (offlineBadge) offlineBadge.hidden = navigator.onLine;
    updateProfileChrome();
    if (navigator.onLine && isGitHubConfigured(settings)) syncPush({ silent: true });
  };
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
  updateOnline();

  await openDB();
  requestPersistence();
  settings = await getSettings();
  applyTheme();
  dataset = await loadDataset();
  draft = await loadDraft();

  if (draft?.restTimer) {
    renderRestTimerDock();
    ensureRestTicker();
  }

  render();

  if (isGitHubConfigured(settings) && navigator.onLine) {
    syncPull({ silent: true });
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
}

bootstrap();
