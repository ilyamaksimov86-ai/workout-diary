import {
  analyzeImport,
  mergeDataset,
  buildCanonicalExport,
  buildHistoryCsv,
  createEmptyDataset,
  formatDateRu,
  todayMoscowISO,
} from './engine.js';
import { isGitHubConfigured } from './sync.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openImportPreviewSheet(ctx, rawJson, fileName = 'workout_diary_seed.json') {
  const { dataset, openSheet, closeSheet, replaceDataset, showToast, rerender } = ctx;
  const report = analyzeImport(dataset, rawJson);

  if (!report.ok) {
    openSheet({
      title: 'Ошибка импорта JSON',
      body: `
        <div class="status-pill danger" style="width:fit-content;">✕ Файл не прошёл валидацию</div>
        <div class="ex-hint-box">
          ${report.errors.map((e) => `<div>• ${esc(e)}</div>`).join('')}
        </div>
        <p class="muted" style="margin:0;">Текущие данные не изменены.</p>
      `,
      foot: `<button type="button" class="btn btn-primary btn-full" id="impErrClose">Понятно</button>`,
      onMount: (root) => root.querySelector('#impErrClose').addEventListener('click', closeSheet),
    });
    return;
  }

  const st = report.stats;
  const hasConflicts = report.conflicts.length > 0;

  openSheet({
    title: 'Превью импорта',
    body: `
      <div class="muted">${esc(fileName)} · schema ${esc(rawJson.schema_version)}</div>
      <div class="ex-hint-box num">
        <div>Тренировок в файле: <strong>${st.sessionsCount}</strong> (новых: <strong>${report.newSessions}</strong>, без изменений: <strong>${report.identicalSessions}</strong>)</div>
        <div>Упражнений в каталоге: <strong>${st.exercisesCount}</strong></div>
        <div>Подходов: <strong>${st.totalSetsCount}</strong> (${st.dynamicSetsCount} динамических + ${st.plankSetsCount} удержаний)</div>
        <div>Событий календаря: <strong>${st.calendarEventsCount}</strong></div>
      </div>
      ${report.warnings.length ? `
        <div class="ex-hint-box">
          <strong>Примечания:</strong>
          ${report.warnings.map((w) => `<div class="muted">• ${esc(w)}</div>`).join('')}
        </div>
      ` : ''}
      ${hasConflicts ? `
        <div class="ex-hint-box" style="border-color:var(--warn);">
          <strong>Обнаружены отличия в ${report.conflicts.length} уже сохранённых тренировках:</strong>
          ${report.conflicts.map((c) => `<div class="muted num">• ${esc(c.id)} (${formatDateRu(c.date)})</div>`).join('')}
          <div style="margin-top:8px;">
            <label class="field-label" for="impConflictMode">Как поступить с совпадающими ID?</label>
            <select class="select" id="impConflictMode">
              <option value="keep_existing">Сохранить текущие записи (не перезаписывать)</option>
              <option value="replace_changed">Заменить изменённые записи из файла</option>
            </select>
          </div>
        </div>
      ` : ''}
    `,
    foot: `
      <button type="button" class="btn btn-glass" id="impCancelBtn">Отмена</button>
      <button type="button" class="btn btn-primary" style="flex:1;" id="impConfirmBtn">Импортировать</button>
    `,
    onMount: (root) => {
      root.querySelector('#impCancelBtn').addEventListener('click', closeSheet);
      root.querySelector('#impConfirmBtn').addEventListener('click', async () => {
        const strategy = root.querySelector('#impConflictMode')?.value || 'keep_existing';
        const merged = mergeDataset(dataset, rawJson, { conflictStrategy: strategy });
        await replaceDataset(merged);
        closeSheet();
        showToast(
          report.newSessions > 0
            ? `Импортировано тренировок: ${report.newSessions}`
            : hasConflicts && strategy === 'replace_changed'
              ? `Обновлено записей: ${report.conflicts.length}`
              : 'Дубликатов нет — история уже актуальна'
        );
        rerender();
      });
    },
  });
}

export function openProfileSettingsSheet(ctx) {
  const {
    dataset,
    settings,
    syncState,
    openSheet,
    closeSheet,
    persistDataset,
    replaceDataset,
    updateSetting,
    applyTheme,
    syncPull,
    syncPush,
    clearAllDataAndDraft,
    showToast,
    rerender,
  } = ctx;

  const ghConnected = isGitHubConfigured(settings);
  const lastSyncStr = settings.ghLastSyncAt
    ? new Date(settings.ghLastSyncAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : 'ещё не было';

  openSheet({
    title: 'Профиль и настройки',
    body: `
      <div class="stack">
        <div>
          <label class="field-label" for="profNameInput">Имя профиля</label>
          <input type="text" class="input" id="profNameInput" value="${esc(dataset.profile?.display_name || '')}" maxlength="40" placeholder="Ваше имя">
        </div>

        <div>
          <div class="field-label">Тема оформления</div>
          <div class="segmented segmented-full">
            ${[['dark', 'Тёмная'], ['light', 'Светлая'], ['system', 'Система']].map(([v, lbl]) => `
              <button type="button" class="seg-btn ${settings.theme === v ? 'active' : ''}" data-set-theme="${v}">${lbl}</button>
            `).join('')}
          </div>
        </div>

        <div class="ex-hint-box stack-sm">
          <strong>Время отдыха</strong>
          <label class="field-label" for="restStrengthSec">Силовые подходы · секунды</label>
          <input type="number" min="15" max="600" step="5" class="input" id="restStrengthSec" inputmode="numeric" placeholder="По программе" value="${esc(settings.restStrengthSec || '')}">
          <label class="field-label" for="restCoreSec">Планка · секунды</label>
          <input type="number" min="15" max="600" step="5" class="input" id="restCoreSec" inputmode="numeric" placeholder="По программе" value="${esc(settings.restCoreSec || '')}">
          <span class="muted">Оставьте пустым, чтобы использовать время из программы.</span>
        </div>
        <div class="ex-hint-box stack-sm">
          <div class="row-between">
            <strong>Приватная синхронизация GitHub</strong>
            <span class="status-pill ${ghConnected ? (syncState.status === 'error' ? 'danger' : 'ok') : ''}">
              ${ghConnected ? (syncState.status === 'error' ? '✕ Ошибка' : syncState.status === 'syncing' ? 'Обмен…' : !navigator.onLine ? 'Офлайн' : Number(settings.localUpdatedAt) > Number(settings.ghLastSyncAt || 0) ? 'Ожидает синхр.' : '✓ Подключено') : 'Локально'}
            </span>
          </div>
          <div class="muted" style="font-size:12.5px;">
            ${ghConnected
              ? `Репозиторий: <strong>${esc(settings.ghRepo)}</strong> · обмен: ${esc(lastSyncStr)}${syncState.error ? ` · ${esc(syncState.error)}` : ''}`
              : 'Данные хранятся локально в IndexedDB. Для синхронизации телефона и ПК подключите свой приватный GitHub-репозиторий и Fine-grained token.'}
          </div>
          <input type="text" class="input" id="ghRepoInput" placeholder="owner/repo" value="${esc(settings.ghRepo || '')}" autocomplete="off" autocapitalize="none" spellcheck="false">
          <input type="password" class="input" id="ghTokenInput" placeholder="${ghConnected ? 'Токен сохранён (вставьте новый для замены)' : 'GitHub Fine-grained token (github_pat_...)'}" value="" autocomplete="off">
          <div class="row-wrap">
            <button type="button" class="btn btn-primary btn-sm" id="ghSaveBtn">${ghConnected ? 'Сохранить и синхр.' : 'Подключить'}</button>
            ${ghConnected ? `
              <button type="button" class="btn btn-glass btn-sm" id="ghPullBtn">Загрузить</button>
              <button type="button" class="btn btn-glass btn-sm" id="ghPushBtn">Выгрузить</button>
              <button type="button" class="btn btn-danger btn-sm" id="ghDisconnectBtn">Отключить</button>
            ` : ''}
          </div>
        </div>

        <div class="ex-hint-box stack-sm">
          <strong>Импорт и экспорт (приватные данные)</strong>
          <div class="muted" style="font-size:12.5px;">Поддерживается канонический JSON (schema 1.0.0) с превью и защитой от дублей, а также плоская выгрузка подходов в CSV.</div>
          <div class="row-wrap">
            <button type="button" class="btn btn-primary btn-sm" id="importJsonBtn">Импортировать JSON</button>
            <button type="button" class="btn btn-glass btn-sm" id="exportJsonBtn">Экспорт JSON</button>
            <button type="button" class="btn btn-glass btn-sm" id="exportCsvBtn">Экспорт CSV</button>
          </div>
          <input type="file" id="seedJsonFileInput" accept=".json,application/json" hidden>
        </div>

        <div class="ex-hint-box stack-sm">
          <strong>Опасная зона</strong>
          <div class="muted" style="font-size:12.5px;">Перед очисткой рекомендуется сохранить резервную копию JSON.</div>
          <div>
            <button type="button" class="btn btn-danger btn-sm" id="clearLocalBtn">Очистить локальные данные</button>
          </div>
        </div>
      </div>
    `,
    foot: `
      <button type="button" class="btn btn-primary btn-full" id="profCloseBtn">Готово</button>
    `,
    onMount: (root) => {
      root.querySelector('#profCloseBtn').addEventListener('click', async () => {
        for (const key of ['restStrengthSec', 'restCoreSec']) {
          const field = root.querySelector('#' + key);
          const val = field.value === '' ? null : Number(field.value);
          if (val !== null && (!Number.isInteger(val) || val < 15 || val > 600)) {
            showToast('Время отдыха: от 15 до 600 секунд или пустое поле');
            return;
          }
        }
        for (const key of ['restStrengthSec', 'restCoreSec']) {
          const val = root.querySelector('#' + key).value;
          await updateSetting(key, val === '' ? null : Number(val));
        }
        const nameVal = root.querySelector('#profNameInput').value.trim();
        if (nameVal && nameVal !== dataset.profile?.display_name) {
          dataset.profile = { ...(dataset.profile || {}), display_name: nameVal };
          await persistDataset();
        }
        closeSheet();
        rerender();
      });

      root.querySelectorAll('[data-set-theme]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await updateSetting('theme', btn.dataset.setTheme);
          applyTheme();
          openProfileSettingsSheet(ctx);
        });
      });

      const fileInp = root.querySelector('#seedJsonFileInput');
      root.querySelector('#importJsonBtn').addEventListener('click', () => fileInp.click());
      fileInp.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          openImportPreviewSheet(ctx, parsed, file.name);
        } catch {
          showToast('Не удалось прочитать JSON-файл');
        }
      });

      root.querySelector('#exportJsonBtn').addEventListener('click', () => {
        const payload = buildCanonicalExport(dataset);
        downloadFile(`workout-diary-${todayMoscowISO()}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
        showToast('JSON экспортирован');
      });

      root.querySelector('#exportCsvBtn').addEventListener('click', () => {
        const csv = buildHistoryCsv(dataset);
        downloadFile(`workout-history-${todayMoscowISO()}.csv`, csv, 'text/csv;charset=utf-8');
        showToast('CSV экспортирован');
      });

      root.querySelector('#ghSaveBtn').addEventListener('click', async () => {
        const repo = root.querySelector('#ghRepoInput').value.trim();
        const tokenInput = root.querySelector('#ghTokenInput').value.trim();
        const token = tokenInput || settings.ghToken || '';
        if (!repo || !repo.includes('/')) { showToast('Укажите репозиторий в формате owner/repo'); return; }
        if (!token) { showToast('Вставьте GitHub token'); return; }
        await updateSetting('ghRepo', repo);
        await updateSetting('ghToken', token);
        showToast('Подключаю GitHub...');
        await syncPull({ silent: false });
        openProfileSettingsSheet(ctx);
      });

      root.querySelector('#ghPullBtn')?.addEventListener('click', async () => {
        await syncPull({ force: true, silent: false });
        openProfileSettingsSheet(ctx);
      });

      root.querySelector('#ghPushBtn')?.addEventListener('click', async () => {
        await syncPush({ silent: false });
        openProfileSettingsSheet(ctx);
      });

      root.querySelector('#ghDisconnectBtn')?.addEventListener('click', async () => {
        await updateSetting('ghToken', '');
        await updateSetting('ghRemoteSha', '');
        syncState.status = 'idle';
        syncState.error = '';
        showToast('Синхронизация отключена');
        openProfileSettingsSheet(ctx);
      });

      root.querySelector('#clearLocalBtn').addEventListener('click', () => {
        openSheet({
          title: 'Очистить все локальные данные?',
          body: `<p class="secondary" style="margin:0;">Все локальные тренировки, шаблоны и черновик будут удалены из этого браузера. Если подключён GitHub, облачный файл не затрагивается.</p>`,
          foot: `
            <button type="button" class="btn btn-glass" id="clrCancel">Отмена</button>
            <button type="button" class="btn btn-danger" style="flex:1;" id="clrConfirm">Удалить всё</button>
          `,
          onMount: (r2) => {
            r2.querySelector('#clrCancel').addEventListener('click', () => openProfileSettingsSheet(ctx));
            r2.querySelector('#clrConfirm').addEventListener('click', async () => {
              await clearAllDataAndDraft();
              await replaceDataset(createEmptyDataset(), { skipSync: true });
              closeSheet();
              showToast('Локальные данные очищены');
              rerender();
            });
          },
        });
      });
    },
  });
}
