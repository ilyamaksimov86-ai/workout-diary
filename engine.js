// Pure domain logic, validation, idempotent import/export, progression rules, and analytics.
// Zero DOM dependencies — 100% unit-testable in Node and browser.

export const SCHEMA_VERSION = '1.0.0';
export const PLANK_IDS = new Set(['plank', 'side_plank_left', 'side_plank_right']);
export const BILATERAL_DUMBBELL_IDS = new Set(['incline_db_press', 'lateral_raise', 'biceps_curl']);

export const LOAD_BASIS_LABELS = {
  barbell_total: 'общий вес штанги',
  per_dumbbell: 'на одну гантель',
  machine_display: 'показание тренажёра',
  external_added: 'доп. отягощение',
  bodyweight_plus_external: 'собственный вес',
  bodyweight: 'собственный вес',
  reported_weight_unspecified: 'вес без уточнения способа учёта',
};

export const INTENSITY_LABELS = {
  light: 'Лёгкая',
  moderate: 'Умеренная',
  increased: 'Повышенная',
};

export const WELLBEING_OPTIONS = [
  'Отлично',
  'Нормально',
  'Усталость',
  'Дискомфорт',
  'Плохое',
];

export const RIR_OPTIONS = [
  { value: '', label: '—' },
  { value: '0', label: '0' },
  { value: '1', label: '1' },
  { value: '2', label: '2' },
  { value: '3', label: '3' },
  { value: '4', label: '4' },
  { value: '4+', label: '4+' },
  { value: '5', label: '5' },
  { value: '6+', label: '6+' },
];

export function createEmptyDataset() {
  return {
    schema_version: SCHEMA_VERSION,
    dataset_id: 'personal-workout-diary',
    source: {
      type: 'local_pwa',
      last_confirmed_date: null,
      export_date: todayMoscowISO(),
      notes: [],
    },
    profile: {
      display_name: 'Пользователь',
      timezone: 'Europe/Moscow',
      locale: 'ru-RU',
      unit: 'kg',
      goals: [],
      excluded_exercises: [],
      preferred_session_minutes: [35, 45],
    },
    cycles: [
      {
        id: 'fullbody-18',
        name: 'Full Body',
        target_sessions: 18,
        started_on: null,
        status: 'active',
        template_ids: ['A', 'B', 'C'],
        count_rule: 'completed_actual_sessions_only',
        checkpoints: [6, 12, 18],
      },
      {
        id: 'plank-10',
        name: 'Планка',
        target_sessions: 10,
        started_on: null,
        status: 'active',
        attach_to: 'fullbody-18',
        count_rule: 'completed_core_sessions_only',
        sets_per_exercise: 2,
        rest_sec: [30, 45],
        original_progression: [
          { session_no: 1, plank_sec: 30, side_per_side_sec: 15 },
          { session_no: 2, plank_sec: 35, side_per_side_sec: 15 },
          { session_no: 3, plank_sec: 35, side_per_side_sec: 20 },
          { session_no: 4, plank_sec: 40, side_per_side_sec: 20 },
          { session_no: 5, plank_sec: 40, side_per_side_sec: 25 },
          { session_no: 6, plank_sec: 45, side_per_side_sec: 25 },
          { session_no: 7, plank_sec: 45, side_per_side_sec: 30 },
          { session_no: 8, plank_sec: 50, side_per_side_sec: 30 },
          { session_no: 9, plank_sec: 55, side_per_side_sec: 35 },
          { session_no: 10, plank_sec: 60, side_per_side_sec: 35 },
        ],
      },
    ],
    exercise_catalog: [],
    templates: [],
    preferences: {
      schedule_weekdays: [1, 3, 5],
      rest_big_sec: 120,
      rest_isolation_sec: 90,
      rir_moderate: [2, 3],
      rir_light: [4, 5],
    },
    sessions: [],
    calendar_events: [],
    imported_datasets: [],
    suggestion_history: [],
  };
}

export function todayMoscowISO(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dateObj);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function isValidISODate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function formatDateRu(iso) {
  if (!isValidISODate(iso)) return 'не указано';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

export function formatShortDateRu(iso) {
  if (!isValidISODate(iso)) return '—';
  const [, m, d] = iso.split('-');
  return `${d}.${m}`;
}

export function formatDecimalRu(num, maxDigits = 2) {
  if (num === null || num === undefined || Number.isNaN(num)) return 'не указано';
  return Number(num).toLocaleString('ru-RU', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDigits,
  });
}

export function parseDecimalInput(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().replace(',', '.');
  if (!s) return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  return Number(s);
}

export function parseIntInput(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (!/^\d+$/.test(s)) return NaN;
  return Number(s);
}

export function parseRirValue(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { rir: null, rir_is_lower_bound: false };
  }
  const s = String(raw).trim();
  if (!s) return { rir: null, rir_is_lower_bound: false };
  const isLower = s.endsWith('+');
  const num = Number(isLower ? s.slice(0, -1) : s);
  if (!Number.isFinite(num) || num < 0) return { rir: null, rir_is_lower_bound: false };
  return { rir: num, rir_is_lower_bound: isLower };
}

export function formatRir(set) {
  if (!set || set.rir === null || set.rir === undefined) return null;
  return `${set.rir}${set.rir_is_lower_bound ? '+' : ''}`;
}

export function isPlankExerciseId(exerciseId) {
  return PLANK_IDS.has(exerciseId);
}

export function isWorkingSet(set) {
  if (!set) return false;
  if (set.is_warmup) return false;
  if (set.status === 'skipped' || set.status === 'planned') return false;
  return (set.reps !== null && set.reps !== undefined && set.reps > 0) ||
    (set.duration_sec !== null && set.duration_sec !== undefined && set.duration_sec > 0);
}

export function isDynamicSet(set, exerciseId) {
  if (!isWorkingSet(set)) return false;
  if (isPlankExerciseId(exerciseId)) return false;
  return set.reps !== null && set.reps !== undefined && set.reps > 0;
}

export function isPlankHoldSet(set, exerciseId) {
  if (!isWorkingSet(set)) return false;
  return isPlankExerciseId(exerciseId) && set.duration_sec !== null && set.duration_sec !== undefined && set.duration_sec > 0;
}

export function getSessionSetCounts(session) {
  let dynamicSets = 0;
  let plankSets = 0;
  let plankSeconds = 0;
  for (const ex of session.exercises || []) {
    for (const s of ex.sets || []) {
      if (isDynamicSet(s, ex.exercise_id)) {
        dynamicSets += 1;
      } else if (isPlankHoldSet(s, ex.exercise_id)) {
        plankSets += 1;
        plankSeconds += Number(s.duration_sec) || 0;
      }
    }
  }
  return { dynamicSets, plankSets, allSets: dynamicSets + plankSets, plankSeconds };
}

// ============================================================
// VALIDATION & IDEMPOTENT IMPORT
// ============================================================
export function validateDataset(raw) {
  const errors = [];
  const warnings = [];
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['Файл не является JSON-объектом'], warnings, stats: null };
  }

  if (!raw.schema_version) {
    errors.push('Отсутствует поле schema_version');
  } else if (String(raw.schema_version) !== SCHEMA_VERSION) {
    warnings.push(`Версия схемы ${raw.schema_version} отличается от ожидаемой ${SCHEMA_VERSION}`);
  }

  if (!raw.dataset_id || typeof raw.dataset_id !== 'string') {
    errors.push('Отсутствует идентификатор набора данных (dataset_id)');
  }

  const catalog = Array.isArray(raw.exercise_catalog) ? raw.exercise_catalog : [];
  const catalogIds = new Set();
  for (const ex of catalog) {
    if (!ex || !ex.id || !ex.name) {
      errors.push('В exercise_catalog есть упражнение без id или name');
      continue;
    }
    if (catalogIds.has(ex.id)) {
      errors.push(`Дублирующийся id упражнения в каталоге: ${ex.id}`);
    }
    catalogIds.add(ex.id);
    if (!['reps', 'duration_sec'].includes(ex.metric)) {
      errors.push(`Неизвестный тип метрики "${ex.metric}" у упражнения ${ex.id}`);
    }
  }

  const sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
  const sessionIds = new Set();
  let dynamicSets = 0;
  let plankSets = 0;
  let missingRirCount = 0;

  for (const s of sessions) {
    if (!s || !s.id) {
      errors.push('Найдена тренировка без id');
      continue;
    }
    if (sessionIds.has(s.id)) {
      errors.push(`Дублирующийся id тренировки: ${s.id}`);
    }
    sessionIds.add(s.id);
    if (!isValidISODate(s.date)) {
      errors.push(`Некорректная дата "${s.date}" в тренировке ${s.id}`);
    }
    if (s.energy_1_10 !== null && s.energy_1_10 !== undefined) {
      if (!Number.isInteger(s.energy_1_10) || s.energy_1_10 < 1 || s.energy_1_10 > 10) {
        errors.push(`Некорректная энергия (${s.energy_1_10}) в тренировке ${s.id}`);
      }
    }
    for (const ex of s.exercises || []) {
      if (catalogIds.size > 0 && !catalogIds.has(ex.exercise_id)) {
        errors.push(`Упражнение "${ex.exercise_id}" в тренировке ${s.id} отсутствует в exercise_catalog`);
      }
      const seenSetNos = new Set();
      for (const st of ex.sets || []) {
        if (!Number.isInteger(st.set_no) || st.set_no < 1) {
          errors.push(`Некорректный set_no в ${s.id}/${ex.exercise_id}`);
        } else if (seenSetNos.has(st.set_no)) {
          errors.push(`Дублирующийся set_no=${st.set_no} в ${s.id}/${ex.exercise_id}`);
        }
        seenSetNos.add(st.set_no);

        if (st.weight_kg !== null && st.weight_kg !== undefined && (typeof st.weight_kg !== 'number' || st.weight_kg < 0)) {
          errors.push(`Отрицательный или некорректный вес в ${s.id}/${ex.exercise_id}#${st.set_no}`);
        }
        if (st.external_weight_kg !== null && st.external_weight_kg !== undefined && (typeof st.external_weight_kg !== 'number' || st.external_weight_kg < 0)) {
          errors.push(`Некорректный доп. вес в ${s.id}/${ex.exercise_id}#${st.set_no}`);
        }
        if (st.assistance_kg !== null && st.assistance_kg !== undefined && (typeof st.assistance_kg !== 'number' || st.assistance_kg < 0)) {
          errors.push(`Некорректная помощь гравитрона в ${s.id}/${ex.exercise_id}#${st.set_no}`);
        }
        if (st.reps !== null && st.reps !== undefined && (!Number.isInteger(st.reps) || st.reps <= 0)) {
          errors.push(`Повторения должны быть положительным целым числом в ${s.id}/${ex.exercise_id}#${st.set_no}`);
        }
        if (st.duration_sec !== null && st.duration_sec !== undefined && (!Number.isInteger(st.duration_sec) || st.duration_sec <= 0)) {
          errors.push(`Секунды должны быть положительным целым числом в ${s.id}/${ex.exercise_id}#${st.set_no}`);
        }
        if (st.rir !== null && st.rir !== undefined && (typeof st.rir !== 'number' || st.rir < 0)) {
          errors.push(`RIR должен быть >= 0 или null в ${s.id}/${ex.exercise_id}#${st.set_no}`);
        }
        if (isDynamicSet(st, ex.exercise_id)) {
          dynamicSets += 1;
          if (st.rir === null || st.rir === undefined) missingRirCount += 1;
        } else if (isPlankHoldSet(st, ex.exercise_id)) {
          plankSets += 1;
        }
      }
    }
  }

  for (const ev of raw.calendar_events || []) {
    if (!isValidISODate(ev.date)) {
      errors.push(`Некорректная дата события календаря: ${ev.date}`);
    }
  }

  if (missingRirCount > 0) {
    warnings.push(`В ${missingRirCount} исторических подходах RIR не указан (будет храниться как пустое значение, не 0).`);
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      sessionsCount: sessions.length,
      exercisesCount: catalog.length,
      dynamicSetsCount: dynamicSets,
      plankSetsCount: plankSets,
      totalSetsCount: dynamicSets + plankSets,
      calendarEventsCount: (raw.calendar_events || []).length,
    },
  };
}

function stableSessionDigest(session) {
  return JSON.stringify({
    id: session.id,
    date: session.date,
    template_id: session.template_id,
    status: session.status,
    planned_intensity: session.planned_intensity,
    energy_1_10: session.energy_1_10 ?? null,
    wellbeing: session.wellbeing ?? '',
    notes: session.notes ?? '',
    plank_cycle_session_no: session.plank_cycle_session_no ?? null,
    exercises: (session.exercises || []).map((ex) => ({
      order: ex.order,
      exercise_id: ex.exercise_id,
      planned_exercise_id: ex.planned_exercise_id,
      equipment_id: ex.equipment_id ?? null,
      load_basis: ex.load_basis,
      note: ex.note ?? '',
      sets: (ex.sets || []).map((st) => ({
        set_no: st.set_no,
        weight_kg: st.weight_kg ?? null,
        external_weight_kg: st.external_weight_kg ?? null,
        assistance_kg: st.assistance_kg ?? null,
        body_mass_kg: st.body_mass_kg ?? null,
        reps: st.reps ?? null,
        duration_sec: st.duration_sec ?? null,
        rir: st.rir ?? null,
        rir_is_lower_bound: Boolean(st.rir_is_lower_bound),
        is_warmup: Boolean(st.is_warmup),
        status: st.status || 'completed',
      })),
    })),
  });
}

export function analyzeImport(currentState, incoming) {
  const validation = validateDataset(incoming);
  if (!validation.ok) {
    return { ...validation, newSessions: 0, identicalSessions: 0, conflicts: [] };
  }

  const existingById = new Map((currentState.sessions || []).map((s) => [s.id, s]));
  let newSessions = 0;
  let identicalSessions = 0;
  const conflicts = [];

  for (const s of incoming.sessions || []) {
    const existing = existingById.get(s.id);
    if (!existing) {
      newSessions += 1;
    } else if (stableSessionDigest(existing) === stableSessionDigest(s)) {
      identicalSessions += 1;
    } else {
      conflicts.push({
        id: s.id,
        date: s.date,
        existingDate: existing.date,
        template_id: s.template_id,
      });
    }
  }

  return {
    ...validation,
    newSessions,
    identicalSessions,
    conflicts,
  };
}

export function mergeDataset(currentState, incoming, { conflictStrategy = 'keep_existing' } = {}) {
  const base = structuredClone(currentState || createEmptyDataset());
  const src = structuredClone(incoming);

  base.schema_version = src.schema_version || SCHEMA_VERSION;
  if (src.dataset_id) base.dataset_id = src.dataset_id;
  if (src.source) base.source = { ...(base.source || {}), ...src.source };
  if (src.profile) base.profile = { ...(base.profile || {}), ...src.profile };
  if (src.preferences) base.preferences = { ...(base.preferences || {}), ...src.preferences };

  // Merge catalog by id
  const catMap = new Map((base.exercise_catalog || []).map((e) => [e.id, e]));
  for (const ex of src.exercise_catalog || []) {
    catMap.set(ex.id, ex);
  }
  base.exercise_catalog = [...catMap.values()];

  // Merge cycles by id
  const cycleMap = new Map((base.cycles || []).map((c) => [c.id, c]));
  for (const cyc of src.cycles || []) {
    cycleMap.set(cyc.id, cyc);
  }
  base.cycles = [...cycleMap.values()];

  // Merge templates by id (only replace if incoming has templates and either empty or replace requested)
  if (Array.isArray(src.templates) && src.templates.length > 0) {
    const tplMap = new Map((base.templates || []).map((t) => [t.id, t]));
    for (const tpl of src.templates) {
      if (!tplMap.has(tpl.id) || conflictStrategy === 'replace_changed') {
        tplMap.set(tpl.id, tpl);
      }
    }
    base.templates = [...tplMap.values()];
  }

  // Merge sessions idempotently
  const sessMap = new Map((base.sessions || []).map((s) => [s.id, s]));
  for (const s of src.sessions || []) {
    const existing = sessMap.get(s.id);
    if (!existing) {
      sessMap.set(s.id, normalizeSession(s));
    } else if (stableSessionDigest(existing) !== stableSessionDigest(s) && conflictStrategy === 'replace_changed') {
      sessMap.set(s.id, normalizeSession(s));
    }
  }
  base.sessions = renumberSessions([...sessMap.values()]);

  // Merge calendar events idempotently by (date + status + actual_session_id)
  const evKey = (e) => `${e.date}|${e.status}|${e.actual_session_id || ''}`;
  const evMap = new Map((base.calendar_events || []).map((e) => [evKey(e), e]));
  for (const ev of src.calendar_events || []) {
    const key = evKey(ev);
    if (!evMap.has(key) || conflictStrategy === 'replace_changed') {
      evMap.set(key, ev);
    }
  }
  base.calendar_events = [...evMap.values()].sort((a, b) => a.date.localeCompare(b.date));

  const importedSet = new Set(base.imported_datasets || []);
  if (src.dataset_id) importedSet.add(src.dataset_id);
  base.imported_datasets = [...importedSet];

  return base;
}

export function normalizeSession(session) {
  const s = structuredClone(session);
  s.status = s.status || 'completed';
  s.energy_1_10 = s.energy_1_10 === undefined ? null : s.energy_1_10;
  s.wellbeing = s.wellbeing ?? '';
  s.notes = s.notes ?? '';
  s.plank_cycle_session_no = s.plank_cycle_session_no === undefined ? null : s.plank_cycle_session_no;
  s.exercises = (s.exercises || []).map((ex, idx) => ({
    order: ex.order ?? idx + 1,
    exercise_id: ex.exercise_id,
    planned_exercise_id: ex.planned_exercise_id || ex.exercise_id,
    equipment_id: ex.equipment_id ?? null,
    equipment_label: ex.equipment_label ?? null,
    load_basis: ex.load_basis || 'machine_display',
    note: ex.note ?? '',
    target_snapshot: ex.target_snapshot ?? null,
    sets: (ex.sets || []).map((st, sIdx) => {
      const clean = {
        set_no: st.set_no ?? sIdx + 1,
        weight_kg: st.weight_kg === undefined ? null : st.weight_kg,
        reps: st.reps === undefined ? null : st.reps,
        duration_sec: st.duration_sec === undefined ? null : st.duration_sec,
        rir: st.rir === undefined ? null : st.rir,
        rir_is_lower_bound: Boolean(st.rir_is_lower_bound),
      };
      if (st.external_weight_kg !== undefined) clean.external_weight_kg = st.external_weight_kg;
      if (st.assistance_kg !== undefined && st.assistance_kg !== null) clean.assistance_kg = st.assistance_kg;
      if (st.body_mass_kg !== undefined) clean.body_mass_kg = st.body_mass_kg;
      if (st.is_warmup) clean.is_warmup = true;
      if (st.status && st.status !== 'completed') clean.status = st.status;
      return clean;
    }),
  }));
  return s;
}

export function renumberSessions(sessions) {
  const sorted = [...sessions].sort((a, b) => {
    const dc = a.date.localeCompare(b.date);
    if (dc !== 0) return dc;
    return String(a.id).localeCompare(String(b.id));
  });

  let strengthCounter = 0;
  let plankCounter = 0;

  return sorted.map((s) => {
    const copy = structuredClone(s);
    if (copy.status !== 'completed') {
      copy.cycle_session_no = null;
      copy.plank_cycle_session_no = null;
      return copy;
    }
    const counts = getSessionSetCounts(copy);
    if (counts.dynamicSets > 0) {
      strengthCounter += 1;
      copy.cycle_session_no = strengthCounter;
    } else {
      copy.cycle_session_no = null;
    }

    const countsForPlankCycle = copy.plank_cycle_session_no !== null && copy.plank_cycle_session_no !== undefined;
    if (countsForPlankCycle && counts.plankSets > 0) {
      plankCounter += 1;
      copy.plank_cycle_session_no = plankCounter;
    } else {
      copy.plank_cycle_session_no = null;
    }
    return copy;
  });
}

// ============================================================
// DERIVED DASHBOARD METRICS
// ============================================================
export function computeDashboardMetrics(state) {
  const sessions = (state.sessions || []).filter((s) => s.status === 'completed');
  const sorted = [...sessions].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const strengthCycle = (state.cycles || []).find((c) => c.id === 'fullbody-18') || { target_sessions: 18, checkpoints: [6, 12, 18] };
  const plankCycle = (state.cycles || []).find((c) => c.id === 'plank-10') || { target_sessions: 10 };

  const strengthSessions = sorted.filter((s) => getSessionSetCounts(s).dynamicSets > 0);
  const plankCycleSessions = sorted.filter((s) => s.plank_cycle_session_no !== null && s.plank_cycle_session_no !== undefined && getSessionSetCounts(s).plankSets > 0);

  let allSetRecords = 0;
  let dynamicSetRecords = 0;
  let plankSetRecords = 0;
  let totalPlankSeconds = 0;

  const energies = [];
  for (const s of sorted) {
    const counts = getSessionSetCounts(s);
    allSetRecords += counts.allSets;
    dynamicSetRecords += counts.dynamicSets;
    plankSetRecords += counts.plankSets;
    totalPlankSeconds += counts.plankSeconds;
    if (s.energy_1_10 !== null && s.energy_1_10 !== undefined) {
      energies.push(Number(s.energy_1_10));
    }
  }

  const completedStrength = strengthSessions.length;
  const strengthTarget = strengthCycle.target_sessions || 18;
  const strengthPct = strengthTarget > 0 ? Math.round((completedStrength / strengthTarget) * 1000) / 10 : 0;

  const completedPlank = plankCycleSessions.length;
  const plankTarget = plankCycle.target_sessions || 10;
  const plankPct = plankTarget > 0 ? Math.round((completedPlank / plankTarget) * 1000) / 10 : 0;

  const meanEnergy = energies.length > 0
    ? Math.round((energies.reduce((a, b) => a + b, 0) / energies.length) * 100) / 100
    : null;

  const lastSession = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  const lastStrengthSession = strengthSessions.length > 0 ? strengthSessions[strengthSessions.length - 1] : null;

  const templateOrder = strengthCycle.template_ids || ['A', 'B', 'C'];
  let suggestedTemplateId = templateOrder[0] || 'A';
  if (lastStrengthSession && templateOrder.includes(lastStrengthSession.template_id)) {
    const idx = templateOrder.indexOf(lastStrengthSession.template_id);
    suggestedTemplateId = templateOrder[(idx + 1) % templateOrder.length];
  }

  const checkpoints = (strengthCycle.checkpoints || [6, 12, 18]).map((cp) => ({
    sessionNo: cp,
    reached: completedStrength >= cp,
  }));
  const nextCheckpoint = checkpoints.find((c) => !c.reached)?.sessionNo || null;

  return {
    completedStrengthSessions: completedStrength,
    strengthTarget,
    strengthPct,
    nextStrengthSessionNo: completedStrength + 1,
    completedPlankSessions: completedPlank,
    plankTarget,
    plankPct,
    nextPlankSessionNo: completedPlank + 1,
    allSetRecords,
    dynamicSetRecords,
    plankSetRecords,
    totalPlankSeconds,
    meanEnergy,
    energySamplesCount: energies.length,
    lastSession,
    lastSessionCounts: lastSession ? getSessionSetCounts(lastSession) : null,
    suggestedTemplateId,
    checkpoints,
    nextCheckpoint,
  };
}

// ============================================================
// COMPARABLE HISTORY & PROGRESSION RULES
// ============================================================
export function getExerciseDef(state, exerciseId) {
  return (state.exercise_catalog || []).find((e) => e.id === exerciseId) || {
    id: exerciseId,
    name: exerciseId,
    primary_group: '',
    default_load_basis: 'machine_display',
    metric: isPlankExerciseId(exerciseId) ? 'duration_sec' : 'reps',
  };
}

export function getLastComparableExercise(state, exerciseId, equipmentId = null, { excludeSessionId = null } = {}) {
  const eqNorm = equipmentId || null;
  const completed = (state.sessions || [])
    .filter((s) => s.status === 'completed' && s.id !== excludeSessionId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

  for (const s of completed) {
    for (const ex of s.exercises || []) {
      if (ex.exercise_id === exerciseId && (ex.equipment_id || null) === eqNorm) {
        const working = (ex.sets || []).filter(isWorkingSet);
        if (working.length > 0) {
          return {
            sessionId: s.id,
            date: s.date,
            template_id: s.template_id,
            energy_1_10: s.energy_1_10,
            wellbeing: s.wellbeing,
            notes: s.notes,
            exercise: ex,
            workingSets: working,
          };
        }
      }
    }
  }
  return null;
}

export function formatExerciseFactSummary(ex, workingSets) {
  const sets = workingSets || (ex.sets || []).filter(isWorkingSet);
  if (!sets.length) return 'нет данных';

  if (isPlankExerciseId(ex.exercise_id)) {
    const secs = sets.map((s) => `${s.duration_sec}с`).join(' / ');
    return secs;
  }

  const basis = ex.load_basis;
  const repsStr = sets.map((s) => s.reps).join('/');
  const rirs = sets.map((s) => formatRir(s));
  const hasRir = rirs.some(Boolean);
  const rirStr = hasRir ? ` · RIR ${rirs.map((r) => r || '—').join('/')}` : '';

  if (basis === 'bodyweight_plus_external') {
    const ext = sets.map((s) => s.external_weight_kg || 0);
    const assist = sets.map((s) => s.assistance_kg || 0);
    const body = sets.find((s) => s.body_mass_kg)?.body_mass_kg;
    let loadLabel = 'собств. вес';
    if (ext.some((v) => v > 0)) {
      loadLabel = `+${formatDecimalRu(Math.max(...ext))} кг`;
    } else if (assist.some((v) => v > 0)) {
      loadLabel = `помощь ${formatDecimalRu(Math.max(...assist))} кг`;
    } else if (body) {
      loadLabel = `собств. вес (${formatDecimalRu(body)} кг)`;
    }
    return `${loadLabel} × ${repsStr}${rirStr}`;
  }

  const weights = [...new Set(sets.map((s) => s.weight_kg).filter((v) => v !== null && v !== undefined))];
  const prefix = basis === 'external_added' ? '+' : '';
  const weightLabel = weights.length === 0
    ? 'вес не указан'
    : weights.length === 1
      ? `${prefix}${formatDecimalRu(weights[0])} кг`
      : sets.map((s) => (s.weight_kg !== null ? `${prefix}${formatDecimalRu(s.weight_kg)}` : '—')).join('/') + ' кг';

  return `${weightLabel} × ${repsStr}${rirStr}`;
}

export function getSuggestedStartWeight(state, exerciseId, equipmentId = null) {
  const def = getExerciseDef(state, exerciseId);
  if (def.metric === 'duration_sec' || def.default_load_basis === 'bodyweight_plus_external' || def.default_load_basis === 'bodyweight') {
    return null;
  }
  const last = getLastComparableExercise(state, exerciseId, equipmentId);
  if (!last) return null;
  const weights = last.workingSets.map((s) => s.weight_kg).filter((v) => v !== null && v !== undefined);
  if (!weights.length) return null;
  // Last working set weight is the most recent working load
  return weights[weights.length - 1];
}

export function evaluateProgressionSuggestion(state, exDef, templateEx, lastComparable) {
  if (!lastComparable) {
    return {
      action: 'explore',
      label: 'Нет прошлых записей',
      detail: 'Подберите комфортный рабочий вес с запасом 2–3 повтора (RIR 2–3).',
      suggestedWeight: null,
    };
  }

  const sets = lastComparable.workingSets;
  const basis = lastComparable.exercise.load_basis || exDef.default_load_basis;

  if (basis === 'bodyweight_plus_external') {
    const minReps = Math.min(...sets.map((s) => s.reps || 0));
    const lastRirs = sets.map((s) => s.rir).filter((r) => r !== null && r !== undefined);
    if (lastRirs.length === 0) {
      return {
        action: 'hold',
        label: 'Ориентир по самочувствию',
        detail: 'В прошлой записи RIR не указан — оцените запас в первом подходе.',
        suggestedWeight: null,
      };
    }
    const minRir = Math.min(...lastRirs);
    if (minRir >= 3 && minReps >= (templateEx?.rep_max || 12)) {
      return {
        action: 'optional_add',
        label: 'Можно добавить вес (по желанию)',
        detail: 'Все подходы уверенно выше диапазона — при комфортной технике можно попробовать небольшое доп. отягощение.',
        suggestedWeight: null,
      };
    }
    return {
      action: 'hold',
      label: 'Закрепить',
      detail: 'Работайте с собственным весом в целевом диапазоне повторов.',
      suggestedWeight: null,
    };
  }

  const weights = sets.map((s) => s.weight_kg).filter((v) => v !== null && v !== undefined);
  const baseWeight = weights.length ? weights[weights.length - 1] : null;
  if (baseWeight === null) {
    return { action: 'explore', label: 'Уточните вес', detail: 'В прошлой тренировке вес не указан.', suggestedWeight: null };
  }

  const repMin = templateEx?.rep_min || 8;
  const repMax = templateEx?.rep_max || 12;
  const rirs = sets.map((s) => s.rir).filter((r) => r !== null && r !== undefined);
  const allMetMax = sets.every((s) => (s.reps || 0) >= repMax);
  const anyBelowMin = sets.some((s) => (s.reps || 0) < repMin);
  const wellbeing = (lastComparable.wellbeing || '').toLowerCase();
  const poorRecovery = wellbeing.includes('устал') || wellbeing.includes('дискомфорт') || wellbeing.includes('плох') ||
    (lastComparable.notes || '').toLowerCase().includes('плохо спал');

  if (wellbeing.includes('дискомфорт') || wellbeing.includes('плох')) {
    return {
      action: 'caution',
      label: `Оставить или снизить (${formatDecimalRu(baseWeight)} кг)`,
      detail: 'В прошлый раз отмечен дискомфорт/плохое самочувствие — не форсируйте нагрузку. При сохранении боли обратитесь к врачу.',
      suggestedWeight: baseWeight,
    };
  }

  if (rirs.length === 0) {
    return {
      action: 'hold',
      label: `Закрепить ${formatDecimalRu(baseWeight)} кг`,
      detail: 'В прошлой записи RIR не указан — уверенный вывод о запасе не делаем, ориентируйтесь по факту.',
      suggestedWeight: baseWeight,
    };
  }

  const minRir = Math.min(...rirs);
  if (minRir <= 1) {
    return {
      action: 'caution',
      label: `Осторожно: ${formatDecimalRu(baseWeight)} кг`,
      detail: 'В прошлый раз запас был минимальный (RIR 0–1) — лучше оставить вес или снизить нагрузку и увеличить отдых.',
      suggestedWeight: baseWeight,
    };
  }

  if (anyBelowMin) {
    return {
      action: 'hold',
      label: `Закрепить ${formatDecimalRu(baseWeight)} кг`,
      detail: `Часть подходов была ниже целевых ${repMin} повторов — сначала стабилизируйте повторы.`,
      suggestedWeight: baseWeight,
    };
  }

  const allSameWeight = new Set(weights).size === 1;
  const allAboveOrEqMax = sets.every((s) => (s.reps || 0) > repMax) || (allMetMax && minRir >= 3);
  if (allSameWeight && allAboveOrEqMax && minRir >= 3 && !poorRecovery) {
    const rawStep = baseWeight <= 12 ? 1 : baseWeight <= 35 ? 2.5 : baseWeight <= 80 ? 2.5 : 5;
    const nextLow = Math.round((baseWeight + rawStep) * 2) / 2;
    const nextHigh = baseWeight >= 100 ? nextLow + 5 : null;
    const rangeLabel = nextHigh ? `${formatDecimalRu(nextLow)}–${formatDecimalRu(nextHigh)} кг` : `${formatDecimalRu(nextLow)} кг`;
    return {
      action: 'progress',
      label: `Можно попробовать ${rangeLabel}`,
      detail: `Все подходы выполнены с хорошим запасом (RIR ≥ ${minRir}). Только на том же оборудовании и при комфортной технике.`,
      suggestedWeight: nextLow,
    };
  }

  return {
    action: 'hold',
    label: `Закрепить ${formatDecimalRu(baseWeight)} кг`,
    detail: poorRecovery
      ? 'Учтите восстановление — спокойно закрепите текущий вес.'
      : 'Стабилизируйте рабочий вес в целевом диапазоне с RIR 2–3.',
    suggestedWeight: baseWeight,
  };
}

export function getNextPlankPlan(state) {
  const metrics = computeDashboardMetrics(state);
  const plankCycle = (state.cycles || []).find((c) => c.id === 'plank-10');
  if (!plankCycle) return null;

  const nextNo = metrics.nextPlankSessionNo;
  const targetSessions = plankCycle.target_sessions || 10;
  if (nextNo > targetSessions) {
    return {
      completedAll: true,
      sessionNo: nextNo,
      targetSessions,
      message: 'Цикл из 10 занятий планки завершён! Рекомендуется сделать обзор прогресса перед новым циклом.',
    };
  }

  const orig = (plankCycle.original_progression || []).find((p) => p.session_no === nextNo) || {
    session_no: nextNo,
    plank_sec: 30,
    side_per_side_sec: 15,
  };
  const confirmedMap = plankCycle.confirmed_overrides || {};
  const confirmed = confirmedMap[String(nextNo)] || null;
  const suggestion = plankCycle.next_session_override_suggestion?.session_no === nextNo
    ? plankCycle.next_session_override_suggestion
    : null;

  return {
    completedAll: false,
    sessionNo: nextNo,
    targetSessions,
    setsPerExercise: plankCycle.sets_per_exercise || 2,
    restSec: plankCycle.rest_sec || [30, 45],
    base: orig,
    confirmed,
    suggestion: confirmed ? null : suggestion,
    activeTarget: confirmed || orig,
  };
}

// ============================================================
// ANALYTICS (STRICTLY COMPARABLE SERIES)
// ============================================================
export function computeUnambiguousTonnage(ex, workingSets) {
  const basis = ex.load_basis;
  if (basis === 'reported_weight_unspecified') return { tonnage: null, reason: 'ранняя запись без уточнения веса одной гантели' };
  if (basis === 'bodyweight') return { tonnage: null, reason: 'упражнение на время (секунды не суммируются с кг)' };
  if (basis === 'bodyweight_plus_external') {
    return { tonnage: null, reason: 'собственный вес: отслеживаем сумму повторений и доп. вес отдельно' };
  }

  let sum = 0;
  for (const s of workingSets) {
    if (s.weight_kg === null || s.weight_kg === undefined || !s.reps) return { tonnage: null, reason: 'неполные данные веса/повторов' };
    const mult = basis === 'per_dumbbell' && BILATERAL_DUMBBELL_IDS.has(ex.exercise_id) ? 2 : 1;
    sum += s.weight_kg * mult * s.reps;
  }
  const label = basis === 'per_dumbbell'
    ? 'тоннаж (×2 гантели)'
    : basis === 'machine_display'
      ? 'тоннаж (по тренажёру)'
      : basis === 'external_added'
        ? 'тоннаж (доп. вес)'
        : 'тоннаж';
  return { tonnage: Math.round(sum * 10) / 10, label, reason: null };
}

export function getAnalyticsExerciseOptions(state) {
  const completed = (state.sessions || []).filter((s) => s.status === 'completed');
  const map = new Map();
  for (const s of completed) {
    for (const ex of s.exercises || []) {
      if (isPlankExerciseId(ex.exercise_id)) continue;
      const working = (ex.sets || []).filter(isWorkingSet);
      if (!working.length) continue;
      const eqKey = ex.equipment_id || '';
      const key = `${ex.exercise_id}::${eqKey}`;
      if (!map.has(key)) {
        const def = getExerciseDef(state, ex.exercise_id);
        map.set(key, {
          key,
          exercise_id: ex.exercise_id,
          equipment_id: ex.equipment_id || null,
          equipment_label: ex.equipment_label || null,
          name: def.name + (ex.equipment_label ? ` (${ex.equipment_label})` : ''),
          primary_group: def.primary_group,
          count: 0,
        });
      }
      map.get(key).count += 1;
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ru'));
}

export function computeExerciseSeries(state, exerciseId, equipmentId = null) {
  const eqNorm = equipmentId || null;
  const completed = (state.sessions || [])
    .filter((s) => s.status === 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const points = [];
  for (const s of completed) {
    for (const ex of s.exercises || []) {
      if (ex.exercise_id !== exerciseId || (ex.equipment_id || null) !== eqNorm) continue;
      const working = (ex.sets || []).filter(isWorkingSet);
      if (!working.length) continue;
      const weights = working.map((st) => st.weight_kg).filter((v) => v !== null && v !== undefined);
      const maxWeight = weights.length ? Math.max(...weights) : null;
      const repsList = working.map((st) => st.reps || 0);
      const totalReps = repsList.reduce((a, b) => a + b, 0);
      const rirs = working.map((st) => formatRir(st));
      const tonnageInfo = computeUnambiguousTonnage(ex, working);
      const extWeights = working.map((st) => st.external_weight_kg).filter((v) => v !== null && v !== undefined);
      const bodyMass = working.find((st) => st.body_mass_kg)?.body_mass_kg ?? null;
      points.push({
        sessionId: s.id,
        sessionNo: s.cycle_session_no,
        date: s.date,
        template_id: s.template_id,
        load_basis: ex.load_basis,
        maxWeight,
        repsList,
        totalReps,
        rirs,
        tonnage: tonnageInfo.tonnage,
        tonnageLabel: tonnageInfo.label || null,
        tonnageReason: tonnageInfo.reason || null,
        maxExternalWeight: extWeights.length ? Math.max(...extWeights) : null,
        bodyMass,
        summary: formatExerciseFactSummary(ex, working),
      });
    }
  }
  return points;
}

export function computePlankAnalytics(state) {
  const completed = (state.sessions || [])
    .filter((s) => s.status === 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const cycleHistory = [];
  const legacyHistory = [];
  let totalSec = 0;
  let regularSec = 0;
  let leftSec = 0;
  let rightSec = 0;

  for (const s of completed) {
    let reg = 0;
    let left = 0;
    let right = 0;
    let holds = 0;
    for (const ex of s.exercises || []) {
      if (!isPlankExerciseId(ex.exercise_id)) continue;
      for (const st of ex.sets || []) {
        if (!isPlankHoldSet(st, ex.exercise_id)) continue;
        holds += 1;
        const sec = Number(st.duration_sec) || 0;
        if (ex.exercise_id === 'plank') reg += sec;
        else if (ex.exercise_id === 'side_plank_left') left += sec;
        else if (ex.exercise_id === 'side_plank_right') right += sec;
      }
    }
    if (holds === 0) continue;
    const sum = reg + left + right;
    totalSec += sum;
    regularSec += reg;
    leftSec += left;
    rightSec += right;

    const entry = {
      sessionId: s.id,
      date: s.date,
      plankNo: s.plank_cycle_session_no,
      holds,
      regularSec: reg,
      leftSec: left,
      rightSec: right,
      totalSec: sum,
    };
    if (s.plank_cycle_session_no !== null && s.plank_cycle_session_no !== undefined) {
      cycleHistory.push(entry);
    } else {
      legacyHistory.push(entry);
    }
  }

  return { totalSec, regularSec, leftSec, rightSec, cycleHistory, legacyHistory };
}

export function computeEnergyAndFrequency(state) {
  const completed = (state.sessions || [])
    .filter((s) => s.status === 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const byMonth = new Map();
  const byWeek = new Map();
  const energySeries = [];

  for (const s of completed) {
    const counts = getSessionSetCounts(s);
    const mKey = s.date.slice(0, 7);
    byMonth.set(mKey, (byMonth.get(mKey) || 0) + 1);

    const [y, m, d] = s.date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const day = dt.getUTCDay() || 7;
    dt.setUTCDate(dt.getUTCDate() - (day - 1));
    const wKey = dt.toISOString().slice(0, 10);
    byWeek.set(wKey, (byWeek.get(wKey) || 0) + 1);

    energySeries.push({
      sessionId: s.id,
      date: s.date,
      sessionNo: s.cycle_session_no,
      energy: s.energy_1_10,
      wellbeing: s.wellbeing || 'не указано',
      dynamicSets: counts.dynamicSets,
      plankSets: counts.plankSets,
    });
  }

  return {
    energySeries,
    byMonth: [...byMonth.entries()],
    byWeek: [...byWeek.entries()],
  };
}

export function computeCheckpointComparison(state) {
  const completed = (state.sessions || [])
    .filter((s) => s.status === 'completed' && s.cycle_session_no !== null)
    .sort((a, b) => a.cycle_session_no - b.cycle_session_no);

  const buckets = [
    { cp: 6, label: 'Этап 1 (№1–6)', sessions: completed.filter((s) => s.cycle_session_no >= 1 && s.cycle_session_no <= 6) },
    { cp: 12, label: 'Этап 2 (№7–12)', sessions: completed.filter((s) => s.cycle_session_no >= 7 && s.cycle_session_no <= 12) },
    { cp: 18, label: 'Этап 3 (№13–18)', sessions: completed.filter((s) => s.cycle_session_no >= 13 && s.cycle_session_no <= 18) },
  ];

  const keyIds = ['bench_press', 'lat_pulldown', 'leg_press', 'incline_db_press', 'seated_cable_row', 'lateral_raise', 'shoulder_press_machine'];

  return buckets.map((b) => {
    const energies = b.sessions.map((s) => s.energy_1_10).filter((v) => v !== null && v !== undefined);
    const meanEnergy = energies.length ? Math.round((energies.reduce((x, y) => x + y, 0) / energies.length) * 100) / 100 : null;
    const reached = completed.length >= b.cp;

    const latestByEx = {};
    for (const exId of keyIds) {
      for (let i = b.sessions.length - 1; i >= 0; i -= 1) {
        const found = (b.sessions[i].exercises || []).find((e) => e.exercise_id === exId && !e.equipment_id);
        if (found) {
          latestByEx[exId] = formatExerciseFactSummary(found);
          break;
        }
      }
    }

    return {
      cp: b.cp,
      label: b.label,
      reached,
      count: b.sessions.length,
      meanEnergy,
      latestByEx,
    };
  });
}

// ============================================================
// CANONICAL JSON & CSV EXPORT
// ============================================================
export function buildCanonicalExport(state) {
  const completed = (state.sessions || [])
    .filter((s) => s.status === 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const lastDate = completed.length ? completed[completed.length - 1].date : null;

  return {
    schema_version: SCHEMA_VERSION,
    dataset_id: state.dataset_id || 'personal-workout-diary',
    source: {
      ...(state.source || {}),
      last_confirmed_date: lastDate,
      export_date: todayMoscowISO(),
    },
    profile: state.profile,
    cycles: state.cycles,
    exercise_catalog: state.exercise_catalog,
    templates: state.templates,
    preferences: state.preferences,
    sessions: state.sessions,
    calendar_events: state.calendar_events || [],
  };
}

function csvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

export function buildHistoryCsv(state) {
  const header = [
    'session_id', 'session_no', 'date', 'template_id', 'planned_intensity',
    'exercise_order', 'exercise_id', 'exercise_name', 'planned_exercise_id',
    'load_basis', 'set_no', 'weight_kg', 'external_weight_kg', 'body_mass_kg',
    'reps', 'duration_sec', 'rir', 'rir_is_lower_bound',
    'energy_1_10', 'wellbeing', 'session_notes', 'exercise_note', 'plank_cycle_session_no',
  ];
  const rows = [header.join(',')];

  const completed = (state.sessions || [])
    .filter((s) => s.status === 'completed')
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  for (const s of completed) {
    for (const ex of s.exercises || []) {
      const def = getExerciseDef(state, ex.exercise_id);
      for (const st of ex.sets || []) {
        if (!isWorkingSet(st)) continue;
        rows.push([
          s.id,
          s.cycle_session_no ?? '',
          s.date,
          s.template_id ?? '',
          s.planned_intensity ?? '',
          ex.order ?? '',
          ex.exercise_id,
          def.name,
          ex.planned_exercise_id ?? ex.exercise_id,
          ex.load_basis ?? '',
          st.set_no,
          st.weight_kg ?? '',
          st.external_weight_kg ?? '',
          st.body_mass_kg ?? '',
          st.reps ?? '',
          st.duration_sec ?? '',
          st.rir ?? '',
          st.rir_is_lower_bound ? 'True' : 'False',
          s.energy_1_10 ?? '',
          s.wellbeing ?? '',
          s.notes ?? '',
          ex.note ?? '',
          s.plank_cycle_session_no ?? '',
        ].map(csvCell).join(','));
      }
    }
  }
  return '\uFEFF' + rows.join('\r\n');
}
