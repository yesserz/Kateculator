(() => {
  'use strict';

  /* ========================================================================
     Constants, Defaults & Palette
     ======================================================================== */

  const STORAGE_KEY = 'kateculator-state-v1';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CX = 160;
  const CY = 184;

  const STEP_COLORS = [
    { hex: '#E8B23F', name: 'Шампань' },
    { hex: '#DE7A54', name: 'Имбирный' },
    { hex: '#9B7EC4', name: 'Морозная слива' },
    { hex: '#D96E88', name: 'Зимняя роза' },
    { hex: '#4E9A7A', name: 'Хвойный' },
    { hex: '#5A93C7', name: 'Ледяной синий' },
    { hex: '#48A5A8', name: 'Морозная мята' },
    { hex: '#CF4A4E', name: 'Клюквенный' },
  ];

  const QUICK_ADD_POOL = [
    { title: 'Душ', minutes: 15, color: '#48A5A8', isTransit: false },
    { title: 'Макияж', minutes: 15, color: '#D96E88', isTransit: false },
    { title: 'Позалипать в телефон', minutes: 10, color: '#9B7EC4', isTransit: false },
    { title: 'Поискать ключи', minutes: 5, color: '#E8B23F', isTransit: false },
    { title: 'Выбрать наряд', minutes: 10, color: '#DE7A54', isTransit: false },
  ];

  function createDefaultState() {
    return {
      targetMinutes: 8 * 60 + 50, // 08:50
      bufferMinutes: 0,
      steps: [
        { id: 'wake', title: 'Проснуться', minutes: 5, color: '#E8B23F', enabled: true, isTransit: false },
        { id: 'breakfast', title: 'Завтрак', minutes: 15, color: '#DE7A54', enabled: true, isTransit: false },
        { id: 'bangs', title: 'Уложить чёлку', minutes: 5, color: '#9B7EC4', enabled: true, isTransit: false },
        { id: 'dress', title: 'Одеться', minutes: 5, color: '#D96E88', enabled: true, isTransit: false },
        { id: 'pack', title: 'Собраться', minutes: 5, color: '#4E9A7A', enabled: true, isTransit: false },
        { id: 'road', title: 'Дорога', minutes: 30, color: '#5A93C7', enabled: true, isTransit: true },
      ],
    };
  }

  /* ========================================================================
     State & Persistence
     ======================================================================== */

  let state = loadState();
  let dialMode = 'classic'; // 'classic' | 'zoom'
  let inspectedStepId = null;
  let toastTimer = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.steps) && typeof parsed.targetMinutes === 'number') {
          return {
            targetMinutes: mod(parsed.targetMinutes, 1440),
            bufferMinutes: [0, 10, 20].includes(parsed.bufferMinutes) ? parsed.bufferMinutes : 0,
            steps: parsed.steps.map((s, idx) => ({
              id: String(s.id || `step-${idx}`),
              title: String(s.title || 'Пункт').slice(0, 48),
              minutes: Math.max(1, Math.min(360, Number(s.minutes) || 5)),
              color: typeof s.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.color)
                ? s.color
                : STEP_COLORS[idx % STEP_COLORS.length].hex,
              enabled: s.enabled !== false,
              isTransit: Boolean(s.isTransit),
            })),
          };
        }
      }
    } catch {
      // Ignore storage errors
    }

    return createDefaultState();
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage errors
    }
  }

  /* ========================================================================
     Time Math Helpers
     ======================================================================== */

  function mod(n, m) {
    return ((n % m) + m) % m;
  }

  function formatTime(totalMinutes) {
    const wrapped = mod(Math.round(totalMinutes), 1440);
    const h = Math.floor(wrapped / 60);
    const m = wrapped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function parseTimeString(str) {
    if (!str || !str.includes(':')) return null;
    const [hStr, mStr] = str.split(':');
    const h = Number(hStr);
    const m = Number(mStr);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    return mod(h * 60 + m, 1440);
  }

  function formatDuration(minutes) {
    const total = Math.max(0, Math.round(minutes));
    const h = Math.floor(total / 60);
    const m = total % 60;
    if (h === 0) return `${m} мин`;
    if (m === 0) return `${h} ч`;
    return `${h} ч ${String(m).padStart(2, '0')} мин`;
  }

  function getDaypartLabel(totalMinutes) {
    const h = Math.floor(mod(totalMinutes, 1440) / 60);
    if (h >= 5 && h < 12) return 'УТРО';
    if (h >= 12 && h < 17) return 'ДЕНЬ';
    if (h >= 17 && h < 22) return 'ВЕЧЕР';
    return 'НОЧЬ';
  }

  function computeSchedule() {
    const enabledSteps = state.steps.filter((s) => s.enabled && s.minutes > 0);
    const bufferMinutes = Number(state.bufferMinutes) || 0;
    const stepsSum = enabledSteps.reduce((acc, s) => acc + s.minutes, 0);
    const totalPrep = stepsSum + bufferMinutes;
    const targetMinutes = mod(state.targetMinutes, 1440);
    const rawAlarmMinutes = targetMinutes - totalPrep;
    const alarmMinutes = mod(rawAlarmMinutes, 1440);
    const crossesMidnight = rawAlarmMinutes < 0;

    const segments = [];
    let cursor = rawAlarmMinutes;

    if (bufferMinutes > 0) {
      const label =
        bufferMinutes >= 20
          ? 'Запас «чёлка не легла»'
          : 'Запас на реальность';
      segments.push({
        id: '__buffer__',
        title: label,
        minutes: bufferMinutes,
        color: 'url(#bufferStripe)',
        solidColor: '#D84F30',
        isBuffer: true,
        isTransit: false,
        startRaw: cursor,
        endRaw: cursor + bufferMinutes,
        startFormatted: formatTime(cursor),
        endFormatted: formatTime(cursor + bufferMinutes),
      });
      cursor += bufferMinutes;
    }

    for (const step of enabledSteps) {
      const startRaw = cursor;
      const endRaw = cursor + step.minutes;
      segments.push({
        id: step.id,
        title: step.title,
        minutes: step.minutes,
        color: step.color,
        solidColor: step.color,
        isBuffer: false,
        isTransit: Boolean(step.isTransit),
        startRaw,
        endRaw,
        startFormatted: formatTime(startRaw),
        endFormatted: formatTime(endRaw),
      });
      cursor = endRaw;
    }

    let leaveHomeMinutes = null;
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      if (segments[i].isTransit) {
        leaveHomeMinutes = mod(segments[i].startRaw, 1440);
      } else if (leaveHomeMinutes !== null) {
        break;
      }
    }
    if (leaveHomeMinutes === null) {
      const firstTransit = segments.find((seg) => seg.isTransit);
      if (firstTransit) leaveHomeMinutes = mod(firstTransit.startRaw, 1440);
    }

    return {
      targetMinutes,
      rawAlarmMinutes,
      alarmMinutes,
      totalPrep,
      bufferMinutes,
      crossesMidnight,
      leaveHomeMinutes,
      segments,
    };
  }

  /* ========================================================================
     DOM References
     ======================================================================== */

  const el = {
    clockWrap: document.getElementById('clockWrap'),
    analogClock: document.getElementById('analogClock'),
    clockArcsLayer: document.getElementById('clockArcsLayer'),
    clockTicksLayer: document.getElementById('clockTicksLayer'),
    clockNumeralsLayer: document.getElementById('clockNumeralsLayer'),
    clockDaypart: document.getElementById('clockDaypart'),
    clockDaypartText: document.getElementById('clockDaypartText'),
    clockTargetGroup: document.getElementById('clockTargetGroup'),
    targetHourHand: document.getElementById('targetHourHand'),
    targetMinTick: document.getElementById('targetMinTick'),
    targetDragHandle: document.getElementById('targetDragHandle'),
    clockHandsGroup: document.getElementById('clockHandsGroup'),
    alarmHourHand: document.getElementById('alarmHourHand'),
    alarmMinuteHand: document.getElementById('alarmMinuteHand'),
    liveSecondHand: document.getElementById('liveSecondHand'),
    zoomCenterGroup: document.getElementById('zoomCenterGroup'),
    zoomCenterLabel: document.getElementById('zoomCenterLabel'),
    zoomCenterTime: document.getElementById('zoomCenterTime'),
    zoomCenterSpan: document.getElementById('zoomCenterSpan'),

    alarmTimeOutput: document.getElementById('alarmTimeOutput'),
    dayShiftBadge: document.getElementById('dayShiftBadge'),
    totalPrepOutput: document.getElementById('totalPrepOutput'),
    leaveHomeChip: document.getElementById('leaveHomeChip'),
    leaveHomeOutput: document.getElementById('leaveHomeOutput'),
    sleepPill: document.getElementById('sleepPill'),
    sleepText: document.getElementById('sleepText'),

    targetTimeInput: document.getElementById('targetTimeInput'),
    bufferControl: document.getElementById('bufferControl'),
    bufferBadge: document.getElementById('bufferBadge'),
    timelineStartLabel: document.getElementById('timelineStartLabel'),
    timelineEndLabel: document.getElementById('timelineEndLabel'),
    timelineBar: document.getElementById('timelineBar'),
    stepsList: document.getElementById('stepsList'),
    quickAddBox: document.getElementById('quickAddBox'),
    quickAddChips: document.getElementById('quickAddChips'),
    addStepBtn: document.getElementById('addStepBtn'),

    taskDialog: document.getElementById('taskDialog'),
    taskDialogTitle: document.getElementById('taskDialogTitle'),
    taskForm: document.getElementById('taskForm'),
    taskEditId: document.getElementById('taskEditId'),
    taskTitleInput: document.getElementById('taskTitleInput'),
    taskMinutesInput: document.getElementById('taskMinutesInput'),
    taskIsTransitInput: document.getElementById('taskIsTransitInput'),
    colorPickerGrid: document.getElementById('colorPickerGrid'),
    deleteTaskBtn: document.getElementById('deleteTaskBtn'),

    snowCanvas: document.getElementById('snowCanvas'),
    snowToggleBtn: document.getElementById('snowToggleBtn'),
    toastBanner: document.getElementById('toastBanner'),
  };

  /* ========================================================================
     SVG Geometry & Clock Rendering
     ======================================================================== */

  function polarToXY(cx, cy, radius, angleDeg) {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return {
      x: cx + radius * Math.cos(rad),
      y: cy + radius * Math.sin(rad),
    };
  }

  function describeAnnularSector(cx, cy, rInner, rOuter, startDeg, endDeg) {
    const sweep = endDeg - startDeg;
    if (sweep <= 0.05) return '';

    if (sweep >= 359.8) {
      const p1 = polarToXY(cx, cy, rOuter, startDeg);
      const p2 = polarToXY(cx, cy, rOuter, startDeg + 180);
      const p3 = polarToXY(cx, cy, rInner, startDeg + 180);
      const p4 = polarToXY(cx, cy, rInner, startDeg);
      return [
        `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
        `A ${rOuter} ${rOuter} 0 1 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
        `A ${rOuter} ${rOuter} 0 1 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
        `M ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
        `A ${rInner} ${rInner} 0 1 0 ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
        `A ${rInner} ${rInner} 0 1 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
        'Z',
      ].join(' ');
    }

    const largeArc = sweep > 180 ? 1 : 0;
    const outerStart = polarToXY(cx, cy, rOuter, startDeg);
    const outerEnd = polarToXY(cx, cy, rOuter, endDeg);
    const innerEnd = polarToXY(cx, cy, rInner, endDeg);
    const innerStart = polarToXY(cx, cy, rInner, startDeg);

    return [
      `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
      `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
      `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
      `A ${rInner} ${rInner} 0 ${largeArc} 0 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
      'Z',
    ].join(' ');
  }

  function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function initClockStaticDial() {
    el.clockTicksLayer.innerHTML = '';
    el.clockNumeralsLayer.innerHTML = '';

    for (let i = 0; i < 60; i += 1) {
      const deg = i * 6;
      const isHour = i % 5 === 0;
      const r1 = isHour ? 105.5 : 109.5;
      const r2 = 114.5;
      const p1 = polarToXY(CX, CY, r1, deg);
      const p2 = polarToXY(CX, CY, r2, deg);
      el.clockTicksLayer.appendChild(
        svgEl('line', {
          x1: p1.x.toFixed(2),
          y1: p1.y.toFixed(2),
          x2: p2.x.toFixed(2),
          y2: p2.y.toFixed(2),
          stroke: isHour ? 'var(--ink)' : 'var(--dial-hairline)',
          'stroke-width': isHour ? (i % 15 === 0 ? '2.8' : '2') : '1.2',
          'stroke-linecap': 'round',
        }),
      );
    }

    for (let h = 1; h <= 12; h += 1) {
      const deg = h * 30;
      const pos = polarToXY(CX, CY, 90, deg);
      const isQuarter = h % 3 === 0;
      const text = svgEl('text', {
        x: pos.x.toFixed(2),
        y: (pos.y + 4.8).toFixed(2),
        'text-anchor': 'middle',
        'font-size': isQuarter ? '14.5' : '11.5',
        'font-weight': isQuarter ? '900' : '700',
        fill: isQuarter ? 'var(--ink)' : 'var(--ink-muted)',
      });
      text.textContent = String(h);
      el.clockNumeralsLayer.appendChild(text);
    }
  }

  function renderClock(schedule) {
    el.clockArcsLayer.innerHTML = '';

    const isZoom = dialMode === 'zoom';
    el.clockNumeralsLayer.toggleAttribute('hidden', isZoom);
    el.clockDaypart.toggleAttribute('hidden', isZoom);
    el.clockHandsGroup.toggleAttribute('hidden', isZoom);
    el.clockTargetGroup.toggleAttribute('hidden', isZoom);
    el.zoomCenterGroup.toggleAttribute('hidden', !isZoom);

    const { alarmMinutes, targetMinutes, totalPrep, segments } = schedule;

    const inspectedSeg = inspectedStepId
      ? segments.find((s) => s.id === inspectedStepId)
      : null;

    if (inspectedSeg) {
      const shortTitle =
        inspectedSeg.title.length > 13
          ? `${inspectedSeg.title.slice(0, 12)}…`
          : inspectedSeg.title;
      el.zoomCenterLabel.textContent = shortTitle.toUpperCase();
      el.zoomCenterTime.textContent = `${inspectedSeg.minutes}м`;
      el.zoomCenterSpan.textContent = `${inspectedSeg.startFormatted}–${inspectedSeg.endFormatted}`;
    } else {
      el.zoomCenterLabel.textContent = 'БУДИЛЬНИК';
      el.zoomCenterTime.textContent = formatTime(alarmMinutes);
      el.zoomCenterSpan.textContent = totalPrep > 0 ? formatDuration(totalPrep) : '0 мин';
    }

    if (!isZoom) {
      const startBaseDeg = (mod(alarmMinutes, 720) / 720) * 360;
      const totalSweepDeg = totalPrep > 0 ? Math.min((totalPrep / 720) * 360, 356) : 0;
      const degPerMin = totalPrep > 0 ? totalSweepDeg / totalPrep : 0;

      let curDeg = startBaseDeg;
      for (const seg of segments) {
        const segSweep = Math.max(seg.minutes * degPerMin, 1.8);
        const endDeg = curDeg + segSweep;
        const isSelected = inspectedStepId === seg.id;
        const isDimmed = inspectedStepId !== null && !isSelected;

        const rInner = isSelected ? 46 : 50;
        const rOuter = isSelected ? 80 : 76;
        const pathD = describeAnnularSector(CX, CY, rInner, rOuter, curDeg, endDeg);

        const slice = svgEl('path', {
          d: pathD,
          fill: seg.color,
          stroke: 'var(--dial-bg-top)',
          'stroke-width': segments.length > 1 ? '1.3' : '0',
          class: `arc-slice${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`,
          tabindex: '0',
          role: 'button',
          'aria-label': `${seg.title}: ${seg.startFormatted}–${seg.endFormatted} (${seg.minutes} мин)`,
          'data-seg-id': seg.id,
        });
        el.clockArcsLayer.appendChild(slice);
        curDeg = endDeg;
      }

      // Position alarm hands
      const alarmHourDeg = (mod(alarmMinutes, 720) / 720) * 360;
      const alarmMinDeg = ((alarmMinutes % 60) / 60) * 360;

      const hEnd = polarToXY(CX, CY, 54, alarmHourDeg);
      el.alarmHourHand.setAttribute('x2', hEnd.x.toFixed(2));
      el.alarmHourHand.setAttribute('y2', hEnd.y.toFixed(2));

      const mEnd = polarToXY(CX, CY, 82, alarmMinDeg);
      el.alarmMinuteHand.setAttribute('x2', mEnd.x.toFixed(2));
      el.alarmMinuteHand.setAttribute('y2', mEnd.y.toFixed(2));

      // Position target gold dashed hand & draggable handle
      const targetHourDeg = (mod(targetMinutes, 720) / 720) * 360;
      const targetMinDeg = ((targetMinutes % 60) / 60) * 360;

      const thEnd = polarToXY(CX, CY, 72, targetHourDeg);
      el.targetHourHand.setAttribute('x2', thEnd.x.toFixed(2));
      el.targetHourHand.setAttribute('y2', thEnd.y.toFixed(2));

      const tm1 = polarToXY(CX, CY, 102, targetMinDeg);
      const tm2 = polarToXY(CX, CY, 114, targetMinDeg);
      el.targetMinTick.setAttribute('x1', tm1.x.toFixed(2));
      el.targetMinTick.setAttribute('y1', tm1.y.toFixed(2));
      el.targetMinTick.setAttribute('x2', tm2.x.toFixed(2));
      el.targetMinTick.setAttribute('y2', tm2.y.toFixed(2));

      const pinPos = polarToXY(CX, CY, 115, targetHourDeg);
      const halo = el.targetDragHandle.querySelector('.drag-halo');
      const pin = el.targetDragHandle.querySelector('.drag-pin');
      const dot = el.targetDragHandle.querySelector('.drag-dot');
      halo.setAttribute('cx', pinPos.x.toFixed(2));
      halo.setAttribute('cy', pinPos.y.toFixed(2));
      pin.setAttribute('cx', pinPos.x.toFixed(2));
      pin.setAttribute('cy', pinPos.y.toFixed(2));
      dot.setAttribute('cx', pinPos.x.toFixed(2));
      dot.setAttribute('cy', pinPos.y.toFixed(2));
      el.targetDragHandle.setAttribute('aria-valuenow', String(targetMinutes));
      el.targetDragHandle.setAttribute('aria-valuetext', `Прибыть к ${formatTime(targetMinutes)}`);

      el.clockDaypartText.textContent = getDaypartLabel(alarmMinutes);
    } else {
      if (totalPrep === 0) {
        el.clockArcsLayer.appendChild(
          svgEl('circle', {
            cx: CX,
            cy: CY,
            r: 82,
            fill: 'none',
            stroke: 'var(--dial-hairline)',
            'stroke-width': 26,
            'stroke-dasharray': '6 6',
          }),
        );
      } else {
        let curDeg = 0;
        for (const seg of segments) {
          const segSweep = (seg.minutes / totalPrep) * 360;
          const endDeg = curDeg + segSweep;
          const isSelected = inspectedStepId === seg.id;
          const isDimmed = inspectedStepId !== null && !isSelected;

          const rInner = isSelected ? 54 : 58;
          const rOuter = isSelected ? 105 : 100;
          const pathD = describeAnnularSector(CX, CY, rInner, rOuter, curDeg, endDeg);

          const slice = svgEl('path', {
            d: pathD,
            fill: seg.color,
            stroke: 'var(--dial-bg-top)',
            'stroke-width': segments.length > 1 ? '2' : '0',
            class: `arc-slice${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`,
            tabindex: '0',
            role: 'button',
            'aria-label': `${seg.title}: ${seg.startFormatted}–${seg.endFormatted} (${seg.minutes} мин)`,
            'data-seg-id': seg.id,
          });
          el.clockArcsLayer.appendChild(slice);

          if (segSweep >= 22) {
            const midDeg = curDeg + segSweep / 2;
            const labelPos = polarToXY(CX, CY, 79, midDeg);
            const minLabel = svgEl('text', {
              x: labelPos.x.toFixed(2),
              y: (labelPos.y + 4).toFixed(2),
              'text-anchor': 'middle',
              'font-size': segSweep >= 38 ? '11.5' : '9.5',
              'font-weight': '800',
              'font-family': 'var(--font-mono)',
              fill: seg.isBuffer ? 'var(--ink)' : '#FFFFFF',
              'pointer-events': 'none',
            });
            minLabel.textContent = `${seg.minutes}м`;
            el.clockArcsLayer.appendChild(minLabel);
          }

          curDeg = endDeg;
        }
      }
    }
  }

  function updateLiveSecondHand() {
    const now = new Date();
    const secDeg = now.getSeconds() * 6;
    const tip = polarToXY(CX, CY, 94, secDeg);
    const tail = polarToXY(CX, CY, 16, secDeg + 180);
    el.liveSecondHand.setAttribute('x1', tail.x.toFixed(2));
    el.liveSecondHand.setAttribute('y1', tail.y.toFixed(2));
    el.liveSecondHand.setAttribute('x2', tip.x.toFixed(2));
    el.liveSecondHand.setAttribute('y2', tip.y.toFixed(2));
  }

  /* ========================================================================
     Bedtime Sleep Calculator
     ======================================================================== */

  function updateSleepEstimate(schedule) {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    let diff = mod(schedule.alarmMinutes - nowMin, 1440);
    if (diff === 0) diff = 1440;

    let level = 'good';
    let text = '';

    if (diff < 330) {
      level = 'low';
      text = `Если уснуть прямо сейчас — поспишь ${formatDuration(diff)}. Пора спать`;
    } else if (diff < 435) {
      level = 'mid';
      text = `Если уснуть сейчас — поспишь ${formatDuration(diff)} (лучше лечь пораньше)`;
    } else if (diff <= 660) {
      level = 'good';
      text = `Если уснуть сейчас — поспишь ${formatDuration(diff)}`;
    } else {
      level = 'good';
      text = `До будильника ещё ${formatDuration(diff)}`;
    }

    el.sleepPill.setAttribute('data-level', level);
    el.sleepText.textContent = text;
  }

  /* ========================================================================
     Full UI Render
     ======================================================================== */

  function renderAll() {
    const schedule = computeSchedule();

    if (inspectedStepId && !schedule.segments.some((s) => s.id === inspectedStepId)) {
      inspectedStepId = null;
    }

    renderClock(schedule);

    const alarmStr = formatTime(schedule.alarmMinutes);
    const targetStr = formatTime(schedule.targetMinutes);
    el.alarmTimeOutput.textContent = alarmStr;
    el.dayShiftBadge.hidden = !schedule.crossesMidnight;
    el.totalPrepOutput.textContent = formatDuration(schedule.totalPrep);

    if (schedule.leaveHomeMinutes !== null) {
      el.leaveHomeChip.hidden = false;
      el.leaveHomeOutput.textContent = formatTime(schedule.leaveHomeMinutes);
    } else {
      el.leaveHomeChip.hidden = true;
    }

    updateSleepEstimate(schedule);

    if (el.targetTimeInput.value !== targetStr) {
      el.targetTimeInput.value = targetStr;
    }
    document.querySelectorAll('[data-set-time]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.setTime === targetStr);
    });

    el.bufferBadge.textContent = `+${schedule.bufferMinutes} мин`;
    el.bufferControl.querySelectorAll('[data-buffer]').forEach((btn) => {
      const active = Number(btn.dataset.buffer) === schedule.bufferMinutes;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    el.timelineStartLabel.textContent = alarmStr;
    el.timelineEndLabel.textContent = targetStr;
    renderTimelineBar(schedule);
    renderStepsList(schedule);
    renderQuickAddChips();
  }

  function renderTimelineBar(schedule) {
    el.timelineBar.innerHTML = '';
    if (schedule.totalPrep <= 0) return;

    for (const seg of schedule.segments) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = inspectedStepId === seg.id;
      const isDimmed = inspectedStepId !== null && !isSelected;
      btn.className = `timeline-seg${isSelected ? ' is-selected' : ''}${isDimmed ? ' is-dimmed' : ''}`;
      btn.style.flexGrow = String(seg.minutes);
      btn.style.background = seg.isBuffer
        ? 'repeating-linear-gradient(45deg, var(--accent), var(--accent) 4px, var(--accent-soft) 4px, var(--accent-soft) 8px)'
        : seg.solidColor;
      btn.title = `${seg.title}: ${seg.startFormatted}–${seg.endFormatted} (${seg.minutes} мин)`;
      btn.setAttribute('aria-label', `${seg.title}: ${seg.startFormatted}–${seg.endFormatted}, ${seg.minutes} мин`);
      btn.dataset.segId = seg.id;
      el.timelineBar.appendChild(btn);
    }
  }

  function renderStepsList(schedule) {
    el.stepsList.innerHTML = '';

    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();

    const slotById = new Map();
    for (const seg of schedule.segments) {
      slotById.set(seg.id, seg);
    }

    const bufferSeg = slotById.get('__buffer__');
    if (bufferSeg) {
      const li = document.createElement('li');
      li.className = `step-item step-item-buffer${inspectedStepId === '__buffer__' ? ' is-selected' : ''}`;
      li.style.setProperty('--step-color', 'var(--accent)');
      li.innerHTML = `
        <div class="step-main" data-inspect-id="__buffer__">
          <div class="step-title-row">
            <span class="step-name">${bufferSeg.title}</span>
          </div>
          <span class="step-slot">${bufferSeg.startFormatted} → ${bufferSeg.endFormatted} · +${bufferSeg.minutes} мин</span>
        </div>
        <button type="button" class="mini-act-btn" data-clear-buffer aria-label="Убрать запас времени" title="Убрать запас">✕</button>
      `;
      el.stepsList.appendChild(li);
    }

    if (state.steps.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'steps-empty';
      empty.textContent = 'Список пуст — добавь этапы ниже или нажми «Свой пункт»';
      el.stepsList.appendChild(empty);
      return;
    }

    state.steps.forEach((step, idx) => {
      const seg = slotById.get(step.id);
      const isSelected = inspectedStepId === step.id;
      const isNow = seg ? isMinuteInsideSegment(nowMin, seg) : false;

      const li = document.createElement('li');
      li.className = `step-item${!step.enabled ? ' is-disabled' : ''}${isSelected ? ' is-selected' : ''}${isNow ? ' is-now' : ''}`;
      li.style.setProperty('--step-color', step.color);
      li.dataset.stepId = step.id;

      const checkLabel = document.createElement('label');
      checkLabel.className = 'step-check-label';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = step.enabled;
      checkbox.setAttribute('aria-label', `Учитывать пункт «${step.title}»`);
      checkbox.dataset.action = 'toggle';
      checkbox.dataset.stepId = step.id;
      checkLabel.appendChild(checkbox);

      const main = document.createElement('div');
      main.className = 'step-main';
      main.dataset.inspectId = step.id;

      const titleRow = document.createElement('div');
      titleRow.className = 'step-title-row';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'step-name';
      titleSpan.textContent = step.title;
      titleRow.appendChild(titleSpan);

      if (step.isTransit && !/дорог/i.test(step.title)) {
        const tag = document.createElement('span');
        tag.className = 'step-transit-tag';
        tag.textContent = 'дорога';
        titleRow.appendChild(tag);
      }
      if (isNow) {
        const nowTag = document.createElement('span');
        nowTag.className = 'step-now-tag';
        nowTag.textContent = 'сейчас';
        titleRow.appendChild(nowTag);
      }

      const slot = document.createElement('span');
      slot.className = 'step-slot';
      slot.textContent = seg
        ? `${seg.startFormatted} → ${seg.endFormatted}`
        : 'пропущено';

      main.append(titleRow, slot);

      const right = document.createElement('div');
      right.className = 'step-right';

      const stepper = document.createElement('div');
      stepper.className = 'stepper';

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'stepper-btn';
      decBtn.textContent = '−';
      decBtn.setAttribute('aria-label', `Уменьшить время пункта «${step.title}»`);
      decBtn.dataset.action = 'dec';
      decBtn.dataset.stepId = step.id;

      const valBtn = document.createElement('button');
      valBtn.type = 'button';
      valBtn.className = 'stepper-val';
      valBtn.textContent = `${step.minutes} м`;
      valBtn.setAttribute('aria-label', `Редактировать «${step.title}» (${step.minutes} мин)`);
      valBtn.dataset.action = 'edit';
      valBtn.dataset.stepId = step.id;

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'stepper-btn';
      incBtn.textContent = '+';
      incBtn.setAttribute('aria-label', `Увеличить время пункта «${step.title}»`);
      incBtn.dataset.action = 'inc';
      incBtn.dataset.stepId = step.id;

      stepper.append(decBtn, valBtn, incBtn);

      const miniActions = document.createElement('div');
      miniActions.className = 'step-mini-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'mini-act-btn';
      upBtn.textContent = '↑';
      upBtn.disabled = idx === 0;
      upBtn.setAttribute('aria-label', `Поднять «${step.title}» выше`);
      upBtn.dataset.action = 'up';
      upBtn.dataset.stepId = step.id;

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'mini-act-btn';
      downBtn.textContent = '↓';
      downBtn.disabled = idx === state.steps.length - 1;
      downBtn.setAttribute('aria-label', `Опустить «${step.title}» ниже`);
      downBtn.dataset.action = 'down';
      downBtn.dataset.stepId = step.id;

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'mini-act-btn';
      editBtn.textContent = '✎';
      editBtn.setAttribute('aria-label', `Изменить «${step.title}»`);
      editBtn.dataset.action = 'edit';
      editBtn.dataset.stepId = step.id;

      miniActions.append(upBtn, downBtn, editBtn);
      right.append(stepper, miniActions);

      li.append(checkLabel, main, right);
      el.stepsList.appendChild(li);
    });
  }

  function isMinuteInsideSegment(nowMin, seg) {
    const s = mod(seg.startRaw, 1440);
    const e = mod(seg.endRaw, 1440);
    if (s < e) return nowMin >= s && nowMin < e;
    if (s > e) return nowMin >= s || nowMin < e;
    return false;
  }

  function renderQuickAddChips() {
    const existingNames = new Set(state.steps.map((s) => s.title.toLowerCase()));
    const available = QUICK_ADD_POOL.filter((item) => !existingNames.has(item.title.toLowerCase()));

    el.quickAddBox.hidden = available.length === 0;
    el.quickAddChips.innerHTML = '';

    for (const item of available) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quick-chip';
      btn.dataset.quickTitle = item.title;
      btn.innerHTML = `<span>${item.title}</span><span class="qc-min">+${item.minutes}м</span>`;
      el.quickAddChips.appendChild(btn);
    }
  }

  /* ========================================================================
     Interactive Analog Clock Target Dragging
     ======================================================================== */

  function setupClockDrag() {
    let dragging = false;
    let lastAngleDeg = 0;
    let accumulatedDeltaMin = 0;
    let baseTargetMin = 0;

    function getPointerAngleDeg(clientX, clientY) {
      const ctm = el.analogClock.getScreenCTM();
      if (!ctm) return 0;
      const pt = el.analogClock.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const svgPt = pt.matrixTransform(ctm.inverse());
      const rad = Math.atan2(svgPt.y - CY, svgPt.x - CX);
      return mod((rad * 180) / Math.PI + 90, 360);
    }

    el.targetDragHandle.addEventListener('pointerdown', (e) => {
      if (dialMode !== 'classic') return;
      e.preventDefault();
      dragging = true;
      el.clockWrap.classList.add('is-dragging');
      el.targetDragHandle.setPointerCapture(e.pointerId);
      lastAngleDeg = getPointerAngleDeg(e.clientX, e.clientY);
      accumulatedDeltaMin = 0;
      baseTargetMin = state.targetMinutes;
    });

    el.targetDragHandle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const currentDeg = getPointerAngleDeg(e.clientX, e.clientY);
      let deltaDeg = currentDeg - lastAngleDeg;
      if (deltaDeg > 180) deltaDeg -= 360;
      if (deltaDeg < -180) deltaDeg += 360;
      lastAngleDeg = currentDeg;

      accumulatedDeltaMin += deltaDeg * 2;
      const snappedDelta = Math.round(accumulatedDeltaMin / 5) * 5;
      const nextTarget = mod(baseTargetMin + snappedDelta, 1440);
      if (nextTarget !== state.targetMinutes) {
        state.targetMinutes = nextTarget;
        renderAll();
      }
    });

    function finishDrag(e) {
      if (!dragging) return;
      dragging = false;
      el.clockWrap.classList.remove('is-dragging');
      if (el.targetDragHandle.hasPointerCapture(e.pointerId)) {
        el.targetDragHandle.releasePointerCapture(e.pointerId);
      }
      saveState();
    }

    el.targetDragHandle.addEventListener('pointerup', finishDrag);
    el.targetDragHandle.addEventListener('pointercancel', finishDrag);

    el.targetDragHandle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        e.preventDefault();
        state.targetMinutes = mod(state.targetMinutes + 5, 1440);
        saveState();
        renderAll();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        e.preventDefault();
        state.targetMinutes = mod(state.targetMinutes - 5, 1440);
        saveState();
        renderAll();
      }
    });
  }

  /* ========================================================================
     Native Modal Dialog — Top-Layer Exit & Safari closedby Fallbacks
     ======================================================================== */

  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
      return false;
    }
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay();
  }

  async function closeTopLayer(dialog) {
    if (!dialog.open) return;
    if (!supportsTopLayerExit()) {
      dialog.setAttribute('data-closing', '');
      const animations = dialog.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 1200)),
        ]);
      }
      if (!dialog.hasAttribute('data-closing')) return;
      dialog.removeAttribute('data-closing');
    }
    dialog.close();
  }

  function setupDialogFallbacks() {
    const dialogs = document.querySelectorAll('dialog[closedby="any"]');
    const needsClosedByFallback = !('closedBy' in HTMLDialogElement.prototype);

    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    for (const dialog of dialogs) {
      dialog.addEventListener('cancel', (event) => {
        if (!supportsTopLayerExit()) {
          event.preventDefault();
          closeTopLayer(dialog);
        }
      });

      if (needsClosedByFallback) {
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', (e) => {
          pressedOutside = outside(e, dialog);
        });
        dialog.addEventListener('pointerup', (e) => {
          if (pressedOutside && outside(e, dialog)) {
            closeTopLayer(dialog);
          }
          pressedOutside = false;
        });
      }
    }

    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dlg = document.getElementById(btn.dataset.closeDialog);
        if (dlg) closeTopLayer(dlg);
      });
    });
  }

  /* ========================================================================
     Task Modal Logic (Add / Edit / Delete)
     ======================================================================== */

  let selectedColor = STEP_COLORS[0].hex;

  function initTaskDialogPickers() {
    el.colorPickerGrid.innerHTML = '';
    for (const col of STEP_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-choice';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.setAttribute('aria-label', `Цвет ${col.name}`);
      btn.style.setProperty('--swatch', col.hex);
      btn.dataset.color = col.hex;
      el.colorPickerGrid.appendChild(btn);
    }

    el.colorPickerGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('.color-choice');
      if (!btn) return;
      selectColor(btn.dataset.color);
    });

    el.taskDialog.querySelectorAll('[data-pick-min]').forEach((btn) => {
      btn.addEventListener('click', () => {
        el.taskMinutesInput.value = btn.dataset.pickMin;
      });
    });
  }

  function selectColor(hex) {
    selectedColor = hex;
    el.colorPickerGrid.querySelectorAll('.color-choice').forEach((btn) => {
      const active = btn.dataset.color === hex;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-checked', String(active));
    });
  }

  function openTaskDialog(stepId = null) {
    if (stepId) {
      const step = state.steps.find((s) => s.id === stepId);
      if (!step) return;
      el.taskDialogTitle.textContent = 'Редактировать пункт';
      el.taskEditId.value = step.id;
      el.taskTitleInput.value = step.title;
      el.taskMinutesInput.value = String(step.minutes);
      el.taskIsTransitInput.checked = Boolean(step.isTransit);
      selectColor(STEP_COLORS.some((c) => c.hex === step.color) ? step.color : STEP_COLORS[0].hex);
      el.deleteTaskBtn.hidden = false;
    } else {
      el.taskDialogTitle.textContent = 'Новый пункт сборов';
      el.taskEditId.value = '';
      el.taskTitleInput.value = '';
      el.taskMinutesInput.value = '10';
      el.taskIsTransitInput.checked = false;
      const nextColor = STEP_COLORS[state.steps.length % STEP_COLORS.length].hex;
      selectColor(nextColor);
      el.deleteTaskBtn.hidden = true;
    }

    el.taskDialog.showModal();
  }

  /* ========================================================================
     Toast Helper
     ======================================================================== */

  function showToast(msg) {
    clearTimeout(toastTimer);
    el.toastBanner.textContent = msg;
    el.toastBanner.classList.add('is-visible');
    toastTimer = setTimeout(() => {
      el.toastBanner.classList.remove('is-visible');
    }, 2200);
  }

  /* ========================================================================
     Event Wiring
     ======================================================================== */

  function bindEvents() {
    document.querySelectorAll('[data-dial-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dialMode = btn.dataset.dialMode;
        document.querySelectorAll('[data-dial-mode]').forEach((b) => {
          const active = b.dataset.dialMode === dialMode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        renderClock(computeSchedule());
      });
    });

    el.clockArcsLayer.addEventListener('click', (e) => {
      const slice = e.target.closest('[data-seg-id]');
      if (!slice) return;
      const segId = slice.getAttribute('data-seg-id');
      inspectedStepId = inspectedStepId === segId ? null : segId;
      renderAll();
    });

    el.clockArcsLayer.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const slice = e.target.closest('[data-seg-id]');
      if (!slice) return;
      e.preventDefault();
      const segId = slice.getAttribute('data-seg-id');
      inspectedStepId = inspectedStepId === segId ? null : segId;
      renderAll();
    });

    el.timelineBar.addEventListener('click', (e) => {
      const seg = e.target.closest('[data-seg-id]');
      if (!seg) return;
      const segId = seg.dataset.segId;
      inspectedStepId = inspectedStepId === segId ? null : segId;
      renderAll();
    });

    el.targetTimeInput.addEventListener('input', () => {
      const mins = parseTimeString(el.targetTimeInput.value);
      if (mins === null) return;
      state.targetMinutes = mins;
      saveState();
      renderAll();
    });

    document.querySelectorAll('[data-nudge]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.nudge);
        state.targetMinutes = mod(state.targetMinutes + delta, 1440);
        saveState();
        renderAll();
      });
    });

    document.querySelectorAll('[data-set-time]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mins = parseTimeString(btn.dataset.setTime);
        if (mins === null) return;
        state.targetMinutes = mins;
        saveState();
        renderAll();
      });
    });

    el.bufferControl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-buffer]');
      if (!btn) return;
      state.bufferMinutes = Number(btn.dataset.buffer) || 0;
      saveState();
      renderAll();
    });

    el.stepsList.addEventListener('change', (e) => {
      const checkbox = e.target.closest('input[data-action="toggle"]');
      if (!checkbox) return;
      const step = state.steps.find((s) => s.id === checkbox.dataset.stepId);
      if (!step) return;
      step.enabled = checkbox.checked;
      saveState();
      renderAll();
    });

    el.stepsList.addEventListener('click', (e) => {
      const clearBuf = e.target.closest('[data-clear-buffer]');
      if (clearBuf) {
        state.bufferMinutes = 0;
        saveState();
        renderAll();
        return;
      }

      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        const { action, stepId } = actionBtn.dataset;
        const idx = state.steps.findIndex((s) => s.id === stepId);
        if (idx === -1) return;
        const step = state.steps[idx];

        if (action === 'dec') {
          const delta = step.minutes > 5 ? 5 : 1;
          step.minutes = Math.max(1, step.minutes - delta);
          saveState();
          renderAll();
        } else if (action === 'inc') {
          const delta = step.minutes < 5 ? 1 : 5;
          step.minutes = Math.min(360, step.minutes + delta);
          saveState();
          renderAll();
        } else if (action === 'up' && idx > 0) {
          [state.steps[idx - 1], state.steps[idx]] = [state.steps[idx], state.steps[idx - 1]];
          saveState();
          renderAll();
        } else if (action === 'down' && idx < state.steps.length - 1) {
          [state.steps[idx + 1], state.steps[idx]] = [state.steps[idx], state.steps[idx + 1]];
          saveState();
          renderAll();
        } else if (action === 'edit') {
          openTaskDialog(stepId);
        }
        return;
      }

      const inspectTarget = e.target.closest('[data-inspect-id]');
      if (inspectTarget) {
        const id = inspectTarget.dataset.inspectId;
        inspectedStepId = inspectedStepId === id ? null : id;
        renderAll();
      }
    });

    el.quickAddChips.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-quick-title]');
      if (!chip) return;
      const tmpl = QUICK_ADD_POOL.find((q) => q.title === chip.dataset.quickTitle);
      if (!tmpl) return;
      const transitIdx = state.steps.findIndex((s) => s.isTransit);
      const newStep = {
        id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: tmpl.title,
        minutes: tmpl.minutes,
        color: tmpl.color,
        enabled: true,
        isTransit: tmpl.isTransit,
      };
      if (transitIdx !== -1 && !tmpl.isTransit) {
        state.steps.splice(transitIdx, 0, newStep);
      } else {
        state.steps.push(newStep);
      }
      inspectedStepId = newStep.id;
      saveState();
      renderAll();
      showToast(`Добавили «${tmpl.title}» (+${tmpl.minutes} мин)`);
    });

    el.addStepBtn.addEventListener('click', () => openTaskDialog(null));

    el.taskForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = el.taskTitleInput.value.trim();
      const minutes = Math.max(1, Math.min(360, parseInt(el.taskMinutesInput.value, 10) || 5));
      if (!title) return;

      const editId = el.taskEditId.value;

      if (editId) {
        const step = state.steps.find((s) => s.id === editId);
        if (step) {
          step.title = title;
          step.minutes = minutes;
          step.color = selectedColor;
          step.isTransit = el.taskIsTransitInput.checked;
        }
      } else {
        const newStep = {
          id: `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title,
          minutes,
          color: selectedColor,
          enabled: true,
          isTransit: el.taskIsTransitInput.checked,
        };
        const transitIdx = state.steps.findIndex((s) => s.isTransit);
        if (transitIdx !== -1 && !newStep.isTransit) {
          state.steps.splice(transitIdx, 0, newStep);
        } else {
          state.steps.push(newStep);
        }
        inspectedStepId = newStep.id;
      }

      saveState();
      renderAll();
      closeTopLayer(el.taskDialog);
    });

    el.deleteTaskBtn.addEventListener('click', () => {
      const editId = el.taskEditId.value;
      if (!editId) return;
      state.steps = state.steps.filter((s) => s.id !== editId);
      if (inspectedStepId === editId) inspectedStepId = null;
      saveState();
      renderAll();
      closeTopLayer(el.taskDialog);
      showToast('Пункт удалён');
    });
  }

  /* ========================================================================
     Gentle Winter Snowfall Canvas (Adaptive Light/Dark + Pause/Reduced Motion)
     ======================================================================== */

  function setupWinterSnow() {
    const canvas = el.snowCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    let isDark = darkQuery.matches;
    let prefersReduced = reducedMotionQuery.matches;
    let userPaused = prefersReduced;
    let rafId = 0;
    let lastTime = 0;
    let width = 0;
    let height = 0;
    let flakes = [];

    function syncPauseUi() {
      const paused = userPaused || prefersReduced;
      document.documentElement.classList.toggle('motion-paused', paused);
      if (el.snowToggleBtn) {
        const label = paused ? 'Включить снег' : 'Остановить снег';
        el.snowToggleBtn.setAttribute('aria-label', label);
        el.snowToggleBtn.setAttribute('title', label);
      }
    }

    function createFlake(randomY = true) {
      const isStar = Math.random() < 0.22;
      const depth = 0.45 + Math.random() * 0.85;
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -12 - Math.random() * 30,
        r: isStar ? 2.6 + depth * 2.2 : 1.1 + depth * 2.1,
        vy: 14 + depth * 22,
        vx: -6 + Math.random() * 12,
        swayAmp: 10 + Math.random() * 18,
        swayFreq: 0.4 + Math.random() * 0.7,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.28 + depth * 0.46,
        isStar,
        rot: Math.random() * Math.PI,
        rotSpeed: (Math.random() - 0.5) * 0.55,
      };
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetCount = width < 640 ? 36 : 54;
      if (flakes.length === 0) {
        flakes = Array.from({ length: targetCount }, () => createFlake(true));
      } else if (flakes.length < targetCount) {
        while (flakes.length < targetCount) flakes.push(createFlake(true));
      } else if (flakes.length > targetCount) {
        flakes.length = targetCount;
      }

      if (userPaused || prefersReduced) {
        drawFrame(0, false);
      }
    }

    function drawStarFlake(x, y, r, rot, strokeStyle) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1.1;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < 3; i += 1) {
        const a = (i * Math.PI) / 3;
        const dx = Math.cos(a) * r;
        const dy = Math.sin(a) * r;
        ctx.moveTo(-dx, -dy);
        ctx.lineTo(dx, dy);
      }
      ctx.stroke();
      ctx.restore();
    }

    function drawFrame(dt, advance) {
      ctx.clearRect(0, 0, width, height);
      if (userPaused) return;

      const rgb = isDark ? '232, 244, 255' : '118, 160, 200';
      const starRgb = isDark ? '255, 240, 200' : '120, 158, 198';

      for (const f of flakes) {
        if (advance) {
          f.phase += f.swayFreq * dt;
          f.y += f.vy * dt;
          f.x += (f.vx + Math.sin(f.phase) * f.swayAmp) * dt;
          f.rot += f.rotSpeed * dt;

          if (f.y > height + 16) {
            f.y = -12;
            f.x = Math.random() * width;
          }
          if (f.x < -20) f.x = width + 20;
          if (f.x > width + 20) f.x = -20;
        }

        const alpha = isDark ? f.alpha : f.alpha * 0.72;
        if (f.isStar) {
          drawStarFlake(f.x, f.y, f.r, f.rot, `rgba(${starRgb}, ${alpha.toFixed(3)})`);
        } else {
          ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function loop(ts) {
      if (userPaused || prefersReduced || document.hidden) {
        rafId = 0;
        return;
      }
      const dt = lastTime ? Math.min((ts - lastTime) / 1000, 0.05) : 0.016;
      lastTime = ts;
      drawFrame(dt, true);
      rafId = requestAnimationFrame(loop);
    }

    function startOrStop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      lastTime = 0;
      syncPauseUi();
      if (userPaused) {
        ctx.clearRect(0, 0, width, height);
        return;
      }
      if (prefersReduced) {
        drawFrame(0, false);
        return;
      }
      if (!document.hidden) {
        rafId = requestAnimationFrame(loop);
      }
    }

    if (el.snowToggleBtn) {
      el.snowToggleBtn.addEventListener('click', () => {
        if (prefersReduced && !userPaused) {
          userPaused = true;
        } else {
          userPaused = !userPaused;
          if (!userPaused && prefersReduced) {
            prefersReduced = false;
          }
        }
        startOrStop();
      });
    }

    darkQuery.addEventListener('change', (e) => {
      isDark = e.matches;
      if (userPaused || prefersReduced) drawFrame(0, false);
    });

    reducedMotionQuery.addEventListener('change', (e) => {
      prefersReduced = e.matches;
      if (prefersReduced) userPaused = true;
      startOrStop();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (!document.hidden && !userPaused && !prefersReduced && !rafId) {
        lastTime = 0;
        rafId = requestAnimationFrame(loop);
      }
    });

    window.addEventListener('resize', resize, { passive: true });
    resize();
    startOrStop();
  }

  /* ========================================================================
     Service Worker Registration
     ======================================================================== */

  function registerPwa() {
    if (
      'serviceWorker' in navigator &&
      (window.location.protocol === 'https:' ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1')
    ) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
      });
    }
  }

  /* ========================================================================
     Bootstrap
     ======================================================================== */

  initClockStaticDial();
  initTaskDialogPickers();
  setupDialogFallbacks();
  setupClockDrag();
  bindEvents();
  renderAll();
  updateLiveSecondHand();
  setupWinterSnow();
  registerPwa();

  setInterval(updateLiveSecondHand, 1000);
  setInterval(() => {
    updateSleepEstimate(computeSchedule());
  }, 30000);
})();
