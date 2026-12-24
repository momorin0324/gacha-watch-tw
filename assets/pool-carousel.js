function isBannerEntry(pool) {
  return !/免費信件|信件補償|修復補償|維護補償|登入獎勵|簽到獎勵|免費特別造型|自選(?:角色|服裝|搭檔|動機|武器|道具)(?:券|箱|道具)|抽卡資源|抽卡券(?:贈送|發放)/.test(pool.label || pool.phase || pool.banner_name || '');
}

function addText(parent, tag, className, value) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = value;
  parent.append(el);
  return el;
}

const lifecycleActivation = Date.parse('2026-12-03T11:18:33+08:00');

function publicPoolCutoff(value) {
  const exact = verifiedTime(value);
  if (exact) return Date.parse(exact);
  const text = String(value || '');
  const clock = text.match(/(20\d\d-\d\d-\d\d)[ T](\d\d:\d\d)(?::(\d\d))?/);
  if (clock) return Date.parse(`${clock[1]}T${clock[2]}:${clock[3] || '59'}+08:00`);
  if (/^20\d\d-\d\d-\d\d$/.test(text)) return Date.parse(`${text}T23:59:59+08:00`);
  return NaN;
}

const renderLegacyCountdown = bannerRemaining;
bannerRemaining = function (end) {
  if (Date.now() < lifecycleActivation) return renderLegacyCountdown(end);
  const target = publicPoolCutoff(end);
  if (!Number.isFinite(target)) return '';
  return `<span class="banner-count live-countdown${target <= Date.now() ? ' ended' : ''}" data-end-ms="${target}" title="台灣時間結束：${e(displayTime(end))}">${countdownText(target - Date.now())}</span>`;
};

const advanceLegacyVersions = advanceWebsiteVersions;
advanceWebsiteVersions = function (now = Date.now()) {
  return now < lifecycleActivation && advanceLegacyVersions(now);
};

function endedArchivePools(entry) {
  const now = Date.now();
  return (entry.phases || []).filter(pool =>
    !pool.time_unverified && publicPoolCutoff(pool.end || pool.end_date || pool.end_note) <= now);
}

function mergeDuplicateBanners(pools, preferReviewed = false) {
  const nameKey = name => name.normalize('NFKC').replace(/[\s·・•･‧]/g, '');
  const timeKey = time => {
    const value = String(time || '').normalize('NFKC');
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(value)
      ? value.replace(' ', 'T') + '+08:00' : value;
    const timestamp = verifiedTime(normalized);
    const minute = timestamp ? Math.floor(Date.parse(timestamp) / 60000) : null;
    const day = String(displayTime(timestamp || value) || '').slice(0, 10);
    return { minute, day, text: value.replace(/\s/g, '') };
  };
  const kind = pool => {
    if (pool.pool_type) return pool.pool_type;
    const label = pool.label || pool.phase || '';
    if (/免費領取|免費獲取|登入領取|登入贈送/.test(label)) return 'free';
    if (/時裝抽取|服裝抽取|造型幸運|尊爵不凡/.test(label)) return 'costume';
    if (/自選|篩選|集錄/.test(label)) return 'selection';
    if (/武器活動|武器池|音擎池|音擎頻道|裝備池|軍備提升|靈子池|羈點觀測/.test(label)) return 'equipment';
    return /step\s*up/i.test(label) ? 'step-up' : 'recruitment';
  };
  const sameTime = (a, b, allowRelative) => {
    if (!a.text || !b.text) return false;
    if (a.minute !== null && b.minute !== null) return a.minute === b.minute;
    if (a.text === b.text) return true;
    const relative = a.minute === null ? a : b;
    return allowRelative && a.day === b.day && /^\d{4}-\d\d-\d\d(?:[（(](?:開服|版本更新|維護(?:結束|更新)?|更新)後[）)])?$/.test(relative.text)
      && (a.minute !== null || b.minute !== null);
  };
  const rows = [];
  for (const pool of pools) {
    const names = [...new Set(poolNames(pool).map(nameKey))].sort();
    const identity = JSON.stringify([kind(pool), names]);
    const region = String(pool.server || pool.region || '').normalize('NFKC').trim();
    const startValue = pool.start || pool.start_note || pool.start_date;
    const start = timeKey(startValue);
    const end = timeKey(pool.end || pool.end_note || pool.end_date);
    const previous = names.length && rows.find(row => row.identity === identity &&
      (!region || !row.region || region === row.region) &&
      sameTime(start, row.start, true) && (!end.text || !row.end.text || sameTime(end, row.end, false)));
    if (!previous) {
      rows.push({ pool, names, identity, region, start, end, exactStart: startValue });
      continue;
    }
    const fields = Object.fromEntries(Object.entries(pool).filter(([, value]) => value != null && value !== ''));
    if (preferReviewed && previous.start.minute !== null && start.minute === null) {
      const reviewed = Object.fromEntries(Object.entries(previous.pool).filter(([, value]) => value != null && value !== ''));
      previous.pool = { ...fields, ...reviewed };
    } else {
      previous.pool = { ...previous.pool, ...fields };
    }
    if (start.minute === null && previous.start.minute !== null) previous.pool.start = previous.exactStart;
    if (start.minute !== null) {
      previous.start = start;
      previous.exactStart = startValue;
      previous.pool.start = startValue;
    }
    if (end.text) previous.end = end;
  }
  return rows.filter(({ pool, names, start, end, region }) => {
    if (preferReviewed && names.length > 1 && !pool.banner_image && !pool.portrait_image && !pool.weapon_pools?.length) {
      // Some older summaries group individual banners and record only the
      // closing date. Drop the summary after its source and details are covered.
      const individuals = names.map(name => rows.find(detail => {
        const individual = detail.pool;
        const named = poolNames(pool).find(value => nameKey(value) === name);
        const sameEnd = sameTime(end, detail.end, false) ||
          (/^\d{4}-\d{2}-\d{2}$/.test(end.text) && detail.end.minute !== null && end.day === detail.end.day);
        const sameStart = sameTime(start, detail.start, true) ||
          (/^\d{4}-\d{2}-\d{2}$/.test(start.text) && start.day === detail.start.day &&
            /(?:開服|版本更新|維護(?:結束|更新)?|更新)後[）)]$/.test(detail.start.text));
        return detail.names.length === 1 && detail.names[0] === name && pool.source &&
          individual.source === pool.source && kind(individual) === kind(pool) &&
          (!region || !detail.region || region === detail.region) &&
          poolIsRerun(individual, poolNames(individual)[0]) === poolIsRerun(pool, named) &&
          sameStart && sameEnd &&
          (!pool.four_star || pool.four_star === individual.four_star);
      }));
      if (individuals.every(Boolean) &&
          (!pool.weapons || individuals.some(detail => detail.pool.weapons === pool.weapons))) return false;
    }
    if (pool.weapons || names.length < 2) return true;
    return !names.every(name => rows.some(detail => detail.names.length === 1 && detail.names[0] === name &&
      detail.pool.weapons && kind(detail.pool) === kind(pool) &&
      poolIsRerun(detail.pool, poolNames(detail.pool)[0]) === poolIsRerun(pool, poolNames(pool)[0]) &&
      sameTime(start, detail.start, true) && sameTime(end, detail.end, false)));
  }).map(row => row.pool);
}

function poolNames(pool) {
  const value = pool.five_star || pool.characters || '';
  return (Array.isArray(value) ? value : value.split('、')).map(name => name.trim()).filter(Boolean);
}

const reviewedHistoryGames = new Set(['genshin', 'starrail', 'zzz', 'wuwa']);

function historyNameKey(name) {
  return name.normalize('NFKC').replace(/[\s·・•･‧]/g, '');
}

function historyPoolKind(pool) {
  const label = pool.phase || pool.label || '';
  const type = (pool.pool_type || '').replaceAll('_', '-');
  if (/免費|登入領取|贈送/.test(label)) return 'free';
  if (/自選|集錄|篩選|憶旅迴響/.test(label)) return 'selection';
  if (/獨立|跨期/.test(label)) return type || 'independent';
  if (/武器池|音擎池|裝備池|軍備提升|靈子池/.test(label)) return 'equipment';
  if (type && !['rerun', 'recruitment'].includes(type)) return type;
  return 'recruitment';
}

function historyTime(value) {
  const text = String(value || '').normalize('NFKC').trim();
  const local = text.match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)(:\d\d)?$/);
  const clock = local ? local[1] + 'T' + local[2] + (local[3] || ':00') + '+08:00' : verifiedTime(text);
  const ms = clock ? Date.parse(clock) : NaN;
  const day = String(clock ? displayTime(clock) : text).match(/^\d{4}-\d\d-\d\d/)?.[0];
  const relative = text.replace(/[\s()]/g, '').match(/^(?:20\d\d-\d\d-\d\d)?((?:版本)?(?:更新|維護)(?:結束|完成)?[前後])$/)?.[1];
  return { text, day, ms, second: /T\d\d:\d\d:\d\d| \d\d:\d\d:\d\d/.test(text),
    rough: relative || text === day, relative };
}

function compatibleHistoryTime(left, right, closing) {
  const a = historyTime(left), b = historyTime(right);
  if (!a.text || !b.text) return false;
  if (a.text === b.text) return true;
  if (Number.isFinite(a.ms) && Number.isFinite(b.ms)) {
    return a.second && b.second ? a.ms === b.ms : Math.floor(a.ms / 60000) === Math.floor(b.ms / 60000);
  }
  if (!a.day || a.day !== b.day || (a.relative && b.relative && a.relative !== b.relative)) return false;
  return (a.rough || b.rough) && (!closing || ![a, b].some(t => t.relative && !t.relative.endsWith('前')));
}

function historyClockRank(value) {
  const t = historyTime(value);
  return Number.isFinite(t.ms) ? (t.second ? 4 : 3) : t.relative ? 2 : t.day ? 1 : 0;
}

function reconcileHistoryPools(pools, version) {
  const records = pools.map(pool => ({
    pool,
    names: new Set(poolNames(pool).map(historyNameKey)),
    region: historyNameKey(pool.server || pool.region || ''),
    version: pool.origin_version || version,
    kind: historyPoolKind(pool),
    start: pool.start || pool.start_date || pool.start_note,
    end: pool.end || pool.end_date || pool.end_note,
    phase: (pool.phase || pool.label || '').match(/上半|下半|上期|下期|第[一二三123]期/)?.[0]
      ?.replace(/上期|第一期|第1期/, '上半').replace(/下期|第二期|第2期/, '下半')
  }));
  const sameWindow = (a, b) => a.version === b.version && a.kind === b.kind &&
    (!a.region || !b.region || a.region === b.region) &&
    (!a.phase || !b.phase || a.phase === b.phase) &&
    compatibleHistoryTime(a.start, b.start, false) && compatibleHistoryTime(a.end, b.end, true);
  const subset = (a, b) => [...a.names].every(name => b.names.has(name));
  // Older imports may have dropped a local Taipei start time. Recover it
  // only from the same announcement, character set, and closing window.
  for (const row of records) {
    if (row.start || !row.pool.source || !row.names.size) continue;
    const matches = records.filter(other => other.start &&
      row.pool.source === other.pool.source && row.version === other.version &&
      row.kind === other.kind && row.region === other.region && row.phase === other.phase &&
      row.names.size === other.names.size && subset(row, other) &&
      compatibleHistoryTime(row.end, other.end, true));
    if (matches.length && matches.every(other => compatibleHistoryTime(matches[0].start, other.start, false))) {
      row.start = matches[0].start;
      row.pool = { ...row.pool, start: row.start };
    }
  }
  // A complete group keeps its equipment and source. Split rows can fill
  // missing artwork and timing if their acquisition method and window match.
  records.sort((a, b) => b.names.size - a.names.size);
  const retained = [];
  for (const record of records) {
    const target = record.names.size && retained.find(row => sameWindow(row, record) &&
      subset(record, row) && (record.names.size === row.names.size || row.kind === 'recruitment'));
    if (!target) {
      retained.push({ ...record, pool: { ...record.pool } });
      continue;
    }
    const a = target.pool, b = record.pool;
    const sameNames = target.names.size === record.names.size;
    for (const [k, v] of Object.entries(b)) {
      if (!sameNames && !['server', 'region', 'timing_source'].includes(k)) continue;
      if ((a[k] == null || a[k] === '' || /^(待核對|待確認|待補)$/.test(a[k])) && v != null && v !== '') a[k] = v;
    }
    if (sameNames && b.weapons && b.weapon_source && !a.weapon_source) {
      a.weapons = b.weapons;
      a.weapon_source = b.weapon_source;
    }
    const sources = [...new Set([...(a.history_sources || []), a.source, b.source, b.weapon_source].filter(Boolean))];
    if (sources.length > 1) a.history_sources = sources;
    a.rerun_characters = poolNames(a).filter(name => [a, b].some(pool =>
      poolNames(pool).some(alias => historyNameKey(alias) === historyNameKey(name) && poolIsRerun(pool, alias))));
    const art = { ...(a.character_art || {}) };
    for (const name of poolNames(a)) {
      const alias = poolNames(b).find(value => historyNameKey(value) === historyNameKey(name));
      if (!alias) continue;
      const { portrait, background } = b.character_art?.[alias] || {};
      art[name] = { portrait: portrait || art[name]?.portrait,
        background: (record.names.size === 1 ? b.banner_image : background) || art[name]?.background };
    }
    a.character_art = art;
    target.region ||= record.region;
    target.phase ||= record.phase;
    for (const field of ['start', 'end']) {
      if (historyClockRank(record[field]) > historyClockRank(target[field])) target[field] = record[field];
      a[field] = target[field];
    }
  }
  return retained.map(row => row.pool);
}

function poolIsRerun(pool, name) {
  return (pool.rerun_characters || []).includes(name) ||
    (pool.is_rerun_banner === true && !pool.new_characters?.includes(name));
}

function poolBadgeClass(label) {
  return 'rerun-tag pool-badge-' + ({ NEW: 'new', 當期PU: 'pickup', 復刻: 'rerun' }[label]);
}

function artForName(entries, gameId, name) {
  if (entries?.[name] || gameId !== 'starrail') return entries?.[name];
  const normalize = value => value.replace(/[\s·・•･‧]/g, '');
  const key = Object.keys(entries || {}).find(candidate => normalize(candidate) === normalize(name));
  return entries?.[key];
}

function poolDuration(rerun) {
  return rerun ? 3500 : 10000;
}

function updateDateOnly(value) {
  const day = String(displayTime(value) || '').match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (!day) return null;
  const instant = new Date(day + 'T00:00:00Z');
  return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === day ? day : null;
}

function nextUpdateDate(game, today) {
  const listed = updateDateOnly(game.date) || updateDateOnly(game.next_version_start);
  if (listed && listed >= today) {
    return { date: listed, basis: /推估|預估/.test(game.status || '') ? '依卡池時程推估' : '' };
  }

  const versionEnd = updateDateOnly(game.version_end);
  if (versionEnd && versionEnd >= today) return { date: versionEnd, basis: '依版本時程推估' };

  const pools = [...(game.phases || []), ...(game.special_banners || [])].filter(pool =>
    (!pool.origin_version || pool.origin_version === game.current) &&
    !/跨期|獨立|特殊|自選|篩選|免費|贈送|集錄|時裝|外觀|造型|武器池|裝備池|音擎池|光錐池|保證|step\s*up/i.test(pool.label || ''));
  const phaseNumber = pool => {
    const label = String(pool.label || pool.phase || '').normalize('NFKC');
    if (pool.is_final_phase === true || /最後一期|末期/.test(label)) return Infinity;
    const numbered = label.match(/第?\s*([0-9]+|[一二三四五])\s*期/);
    if (numbered) return Number(numbered[1]) || '一二三四五'.indexOf(numbered[1]) + 1;
    return /下半/.test(label) ? 2 : /上半/.test(label) ? 1 : 0;
  };
  const finalPhase = Math.max(0, ...pools.map(phaseNumber));
  if (finalPhase < 2) return null;

  const endDate = pool => updateDateOnly(pool.end || pool.end_note);
  const finalPools = pools.filter(pool => phaseNumber(pool) === finalPhase);
  if (finalPools.some(pool => pool.time_unverified || !endDate(pool))) return null;
  const lastEnd = finalPools.map(endDate).sort().at(-1);
  if (pools.some(pool => !phaseNumber(pool) &&
    (updateDateOnly(pool.start || pool.start_note) || '') >= lastEnd)) return null;

  const lastPool = finalPools.find(pool => endDate(pool) === lastEnd &&
    /維護前/.test(pool.end || pool.end_note || ''));
  const nextDay = new Date(Date.parse(lastEnd + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const estimate = lastPool ? lastEnd : nextDay;
  return estimate >= today ? { date: estimate, basis: '依卡池時程推估' } : null;
}

function nextUpdateLabel(game, today) {
  const next = nextUpdateDate(game, today);
  if (!next) return '預計更新日期：待確認';
  return next.basis ? '預計更新日期：' + next.date + '（' + next.basis + '）' : null;
}

(function poolCarousel() {
  const badgeStyles = document.createElement('style');
  badgeStyles.textContent = `
    .pool-slide > .rerun-tag {
      align-self: flex-start;
      width: max-content;
      max-width: 100%;
      font-size: clamp(1rem, 1.7vw, 1.22rem);
      line-height: 1.15;
      padding: 3px 8px;
    }
    .history-character-backdrop img.history-banner-art { object-position: var(--character-focus, center 42%); }
    .history-character-backdrop img.history-nikke-art { object-position: var(--character-focus, right 36%); }
    .history-costume-phase.phasebox { min-height: 0; }
    .history-costume-phase.phasebox:has(img) {
      min-height: clamp(240px, 26vw, 320px) !important;
      display: flex !important;
      align-items: end;
    }
    .history-costume-phase .phase-copy { max-width: 56%; }
    .history-costume-phase .phase-backdrop img { width: 55%; object-fit: scale-down; object-position: center; mask-image: none; }
    .history-costume-phase .phase-backdrop:has(img)::after {
      background: linear-gradient(90deg, #17263e 20%, #17263ec9 40%, transparent 71%);
    }
    @media (max-width: 600px) {
      .history-costume-phase.phasebox:has(img) { min-height: 0 !important; padding-top: 248px !important; }
      .history-costume-phase .phase-copy { max-width: none; }
      .history-costume-phase .phase-backdrop img { width: 100%; height: 240px; object-position: center; mask-image: none; }
      .history-costume-phase .phase-backdrop:has(img)::after {
        background: linear-gradient(180deg, transparent 160px, #17263e 263px);
      }
      .pool-slide img.pool-narrow-art { object-fit: contain; object-position: right center; }
      .history-character-backdrop img.history-banner-art { object-position: var(--character-mobile-focus, var(--character-focus, center 42%)); }
      .history-character-backdrop img.history-nikke-art { object-position: var(--character-mobile-focus, var(--character-focus, right 36%)); }
      .history-character-backdrop img.history-narrow-art { object-fit: contain; object-position: right center; }
    }
    .cards > .card > .overview-heading { display: grid; gap: 9px; }
    .overview-heading > .row { min-width: 0; }
    .overview-heading .logo { flex: 0 0 auto; }
    .overview-heading .name { overflow-wrap: normal; word-break: normal; }
    .overview-heading .countdown-head { justify-content: flex-start; }
    .overview-heading .countdown-head .pill { white-space: normal; max-width: 100%; }
    .overview-estimated-date { margin-top: 5px; color: #b9cff0; font-size: .87rem; }
    .rerun-tag.pool-badge-new { color: #b6ffca; background: #123d2e; border-color: #67d697; }
    .rerun-tag.pool-badge-pickup { color: #bcecff; background: #12374e; border-color: #70c9f0; }
    .rerun-tag.pool-badge-rerun { color: #ffe0a6; background: #4a321c; border-color: #d49a57; }
  `;
  document.head.append(badgeStyles);
  const hero = document.querySelector('.pool-hero');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const catalogs = [{}, {}];
  let currentKey;
  let currentSlide = hero.firstElementChild;
  let preloaded;
  let heroUntil = 0;
  let historyArt = {};
 function instant(value,isStart){
  const str=String(value||'');
  if(/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(str))return Date.parse(str);
  const m=str.match(/^(\d{4}-\d\d-\d\d)(?:\s+(\d\d:\d\d))?(?:[（(].*[）)])?$/);
  if(!m||(!m[2]&&!isStart))return NaN;
  // Date-only starts are safely in the past after their local calendar day.
  return Date.parse(m[1]+'T'+(m[2]||'00:00')+':00+08:00')+(m[2]?0:86400000);
 }

  function activeCharacters(now) {
    const items = new Map();
    for (const game of seed) {
      const phases = [...(game.phases || []), ...(game.special_banners || []), ...(game.next_phases || [])];
      for (const phase of phases) {
        const end = instant(phase.end, false);
        if (phase.time_unverified || !(instant(phase.start, true) <= now && now < end)) continue;
        for (const name of poolNames(phase)) {
          if (poolIsRerun(phase, name)) continue;
          const key = [game.id, name, end].join('|');
          if (!items.has(key)) items.set(key, { key, name, game, phase, end });
        }
      }
    }
    return [...items.values()];
  }

  function sources({ game, name, phase }) {
    return [...new Set([['starrail', 'nikke'].includes(game.id) ? artForName(historyArt[game.id], game.id, name)?.background : null,
      artForName(catalogs[0][game.id], game.id, name), artForName(catalogs[1][game.id], game.id, name),
      artForName(game.character_art, game.id, name), phase.banner_image].filter(Boolean))];
  }

  function remaining(end, now) {
    const minutes = Math.ceil((end - now) / 60000);
    if (minutes < 60) return '剩餘 ' + minutes + ' 分鐘';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return '剩餘 ' + hours + ' 小時';
    return '剩餘 ' + Math.floor(hours / 24) + ' 天 ' + hours % 24 + ' 小時';
  }


  function render(advance = false) {
    const now = Date.now();
    const items = activeCharacters(now);
    const previous = items.findIndex(item => item.key === currentKey);
    const index = previous < 0 ? 0 : (previous + Number(advance)) % items.length;
    const item = items[index];
    const urls = item ? sources(item) : [];
    const key = item?.key || '';
    if (currentKey === key && currentSlide.dataset.src === urls.join('|')) {
      if (item) currentSlide.querySelector('.pool-time').textContent = remaining(item.end, now);
      return;
    }

    const slide = document.createElement('div');
    slide.className = 'pool-slide';
    slide.dataset.src = urls.join('|');
    if (item) {
      slide.style.setProperty('--pool-color', item.game.color);
      if (urls.length) {
        const image = document.createElement('img');
        image.alt = '';
        let urlIndex = 0;
        image.onerror = () => {
          if (++urlIndex < urls.length) image.src = urls[urlIndex];
          else image.remove();
        };
        image.onload = () => {
          image.classList.toggle('pool-narrow-art', image.naturalWidth < image.naturalHeight);
          const art = artForName(historyArt[item.game.id], item.game.id, item.name);
          if (art?.focus && art.background === urls[urlIndex]) image.style.setProperty('--character-focus', art.focus);
        };
        image.src = urls[0];
        slide.append(image);
      }
      addText(slide, 'span', 'pool-game', item.game.name);
      addText(slide, 'span', 'pool-label', item.phase.label || '當期角色卡池');
      addText(slide, 'h1', '', item.name);
      addText(slide, 'span', poolBadgeClass('當期PU'), '當期PU');
      addText(slide, 'strong', 'pool-time', remaining(item.end, now));
    } else {
      addText(slide, 'h1', '', '目前沒有可倒數的卡池');
      addText(slide, 'span', 'pool-label', '等待卡池時間確認');
    }

    const outgoing = currentSlide;
    if (advance && previous >= 0 && item && key !== currentKey && !reducedMotion.matches) {
      outgoing.setAttribute('aria-hidden', 'true');
      outgoing.classList.remove('pool-enter');
      outgoing.classList.add('pool-exit');
      slide.classList.add('pool-enter');
      setTimeout(() => outgoing.remove(), 560);
    } else outgoing.remove();
    hero.append(slide);
    currentKey = key;
    heroUntil = now + poolDuration(item && poolIsRerun(item.phase, item.name));
    currentSlide = slide;
    const next = items.length > 1 && sources(items[(index + 1) % items.length])[0];
    if (next) {
      preloaded = new Image();
      preloaded.src = next;
    }
  }

  const phaseStates = new WeakMap();
  const failedUrls = new Set();

  function paintPhase(layer, advance) {
    let state = phaseStates.get(layer);
    if (!state) {
      state = { names: JSON.parse(layer.dataset.names), current: '', pending: '', until: 0 };
      phaseStates.set(layer, state);
    }
    const game = seed.find(game => game.id === layer.dataset.game);
    const bounds = layer.getBoundingClientRect();
    if (bounds.bottom < -200 || bounds.top > window.innerHeight + 200) return;
    if (!game || state.pending || (state.current && (!advance || Date.now() < state.until))) return;
    const poster = layer.dataset.poster;
    const perName = JSON.parse(layer.dataset.art || '{}');
    const reruns = JSON.parse(layer.dataset.reruns || '[]');
    const entries = state.names.map((name, index) => {
      const art = perName[name];
      const matching = sources({ game, name, phase: {} });
      const candidates = [
        art?.background, ...(game.id === 'starrail' ? matching : []),
        index === 0 ? poster : null, ...matching, art?.portrait
      ];
      const url = candidates.find(value => value && !failedUrls.has(value));
      return { name, url, portrait: url === art?.portrait ||
        (url === poster && layer.classList.contains('history-portrait-backdrop')) };
    }).filter(item => item.url);
    if (!entries.length && poster && !failedUrls.has(poster)) entries.push({ name: '', url: poster });
    if (!entries.length) return;
    const index = entries.findIndex(item => item.name === state.current);
    const item = entries[index < 0 ? 0 : (index + 1) % entries.length];
    if (item.name === state.current && layer.firstElementChild) return;
    state.pending = item.url;
    const img = new Image();
    img.alt = '';
    const namedArt = artForName(historyArt[game.id], game.id, item.name);
    if (namedArt?.focus && namedArt.background === item.url) {
      img.style.setProperty('--character-focus', namedArt.focus);
    }
    if (layer.classList.contains('history-character-backdrop') && game.id !== 'bd2') {
      img.classList.add('history-banner-art');
    }
    if (layer.classList.contains('history-character-backdrop') && !item.portrait) {
      if (item.url.includes('/image/character_portrait/')) {
        const focus = node => ({
          '1213': '56% 50%', '1507': '55% 48%', '1415': '52% 59%', '1401': '54% 49%', '1225': '42% 49%', '1317': '62% 49%'
        })[node] || 'center 53%';
        img.style.width = 'min(60%, 310px)';
        img.style.objectPosition = focus(item.url.split('/').at(-1).split('.')[0]);
        img.style.maskImage = 'linear-gradient(90deg, transparent, black 18%)';
      } else if (game.id === 'nikke') {
        img.classList.add('history-nikke-art');
      }
    }
    if (item.portrait && game.id === 'bd2') {
      img.style.objectFit = 'scale-down';
    } else if (item.portrait) {
      img.style.width = 'min(32%, 135px)';
      img.style.objectFit = 'contain';
      img.style.objectPosition = 'center';
    }
    img.onload = () => {
      state.pending = '';
      if (!layer.isConnected) return;
      if (!item.portrait && img.naturalWidth < img.naturalHeight && game.id !== 'bd2') {
        img.classList.add('history-narrow-art');
      }
      const old = layer.lastElementChild;
      if (old && advance && !reducedMotion.matches) {
        old.classList.remove('pool-enter');
        old.classList.add('pool-exit');
        img.classList.add('pool-enter');
        setTimeout(() => old.remove(), 560);
      } else layer.replaceChildren();
      layer.append(img);
      state.current = item.name;
      state.until = Date.now() + poolDuration(reruns.includes(item.name));
    };
    img.onerror = () => {
      failedUrls.add(item.url);
      state.pending = '';
      if (layer.isConnected) paintPhase(layer, true);
    };
    img.src = item.url;
  }

  function paintPhases(advance = false) {
    document.querySelectorAll('.phase-backdrop').forEach(layer => paintPhase(layer, advance));
  }

  const originalHistoryRelease = isHistoryReleased;
  isHistoryReleased = function (entry) {
    if (entry.mergedIntoVersion) return false;
    if (entry.partial_lifecycle) return endedArchivePools(entry).length > 0;
    if (!originalHistoryRelease(entry)) return false;
    const now = Date.now();
    const game = seed.find(item => item.id === entry.game);
    const scheduled = [...(game?.phases || []), ...(game?.special_banners || []), ...(game?.next_phases || [])];
    return (entry.phases || []).every(phase => {
      const end = instant(phase.end || phase.end_date, true);
      if (Number.isFinite(end) && now < end) return false;
      const matching = scheduled.find(item => historyPhaseKey(item) === historyPhaseKey(phase));
      if (!matching) return true;
      const scheduledEnd = instant(matching.end, true);
      return Number.isFinite(scheduledEnd) && scheduledEnd <= now;
    });
  };

  function historyPhaseKey(phase) {
    const start = displayTime(phase.start || phase.start_date);
    const names = String(phase.characters || phase.five_star || '').split('、').map(name => name.trim()).sort();
    return [String(start || '').slice(0, 10), names.join('、')].join('|');
  }

  function mergeHistoricalBannerDetails() {
    const versions = new Map();
    for (const entry of verifiedHistory) {
      if (entry.game === 'endfield' || !/^\d+\.\d+(?:\.\d+)?$/.test(entry.version)) continue;
      for (const phase of entry.phases || []) {
        versions.set(entry.game + '|' + historyPhaseKey(phase), phase);
      }
    }
    for (const entry of verifiedHistory) {
      if (/^\d+\.\d+(?:\.\d+)?$/.test(entry.version) || !entry.phases?.length) continue;
      const pairs = entry.phases.map(phase => [phase, versions.get(entry.game + '|' + historyPhaseKey(phase))]);
      if (pairs.some(([, canonical]) => !canonical)) continue;
      for (const [earlier, canonical] of pairs) {
        for (const [key, value] of Object.entries(earlier)) {
          if (value != null && (canonical[key] == null || canonical[key] === '')) canonical[key] = value;
        }
        if (earlier.banner_image) canonical.banner_image = earlier.banner_image;
      }
      entry.mergedIntoVersion = true;
    }
  }

  function restoreHistoryPosters() {
    let changed = false;
    for (const entry of verifiedHistory) {
      for (const phase of entry.phases || []) {
        if (phase.banner_image || phase.portrait_image) continue;
        const names = String(phase.five_star || phase.characters || '').split('、');
        const game = seed.find(game => game.id === entry.game);
        const startDay = displayTime(phase.start || phase.start_date)?.slice(0, 10);
        const matchingBanner = startDay && [
          ...(game?.phases || []), ...(game?.special_banners || []), ...(game?.next_phases || [])
        ].find(banner => banner.banner_image && banner.characters === names.join('、') &&
          displayTime(banner.start)?.slice(0, 10) === startDay);
        const sources = names.map(name => name.trim()).flatMap(name => [
          catalogs[0][entry.game]?.[name], catalogs[1][entry.game]?.[name],
          game?.character_art?.[name]
        ]);
        const poster = matchingBanner?.banner_image || sources.find(Boolean);
        if (poster) {
          phase.banner_image = poster;
          changed = true;
        }
      }
    }
    return changed;
  }

  let reviewedHistory = {};
  fetch('./data/history-reviewed.json', { cache: 'no-cache' }).then(async response => {
    if (!response.ok) return;
    const data = await response.json();
    if (data.schema !== 1) return;
    reviewedHistory = data.games;
    if (tab === 'history') window.render();
  }).catch(error => console.warn('Historical banner artwork:', error.message));

  function applyReviewedHistory() {
    for (const entry of verifiedHistory) {
      const fixes = reviewedHistory[entry.game];
      if (!fixes || reviewedHistoryGames.has(entry.game)) continue;
      for (const pool of entry.phases || []) {
        const key = [entry.version, String(pool.start_date || pool.start || '').slice(0, 10),
          pool.five_star || pool.characters || ''].join('|');
        if (fixes[key]) Object.assign(pool, fixes[key]);
      }
    }
  }

  const historyLabels = {
    genshin: ['五星角色', '五星武器'],
    starrail: ['五星角色', '五星光錐'],
    zzz: ['S級代理人', 'S級音擎'],
    wuwa: ['五星共鳴者', '五星武器'],
    endfield: ['六星幹員', '六星武器'],
    nte: ['S級角色', 'S級弧盤'], bd2: ['服裝'], gfl2: ['精英人形'], nikke: ['SSR 角色']
  };

  const endfieldArmory = {
    ...Object.fromEntries([
      ['萊萬汀','2026-01-22','熔火灼痕','熔鑄申領','熔鑄火焰','https://endfield.hypergryph.com/news/9352'],
      ['潔爾佩塔','2026-02-07','輕飄飄的信使','迅行申領','使命必達','https://www.animattoys.com/detail/6Yp9Vdj3/%E6%98%8E%E6%97%A5%E6%96%B9%E8%88%9F%E7%B5%82%E6%9C%AB%E5%9C%B010%E7%89%88%E6%9C%AC%E6%9C%80%E6%96%B0%E6%B6%88%E6%81%AF'],
      ['伊馮','2026-02-24','熱烈色彩','繪塗申領','藝術暴君','https://endfield.hypergryph.com/news/3811'],
      ['湯湯','2026-03-12','河流的女兒','新芽申領','落草','8907'],
      ['洛西','2026-03-29','狼珀','緋珀申領','狼之緋','8907'],
      ['莊方宜','2026-04-17','春雷動，萬物生','行舟申領','孤舟','0751'],
      ['弭弗','2026-06-05','拳出無悔','絳結申領','赤纓','0758'],
      ['卡繆','2026-06-26','逐罪者','染赤申領','鍍紅祝福','0758'],
      ['訣','2026-07-16','臨淵望北','軍列申領','四二式·肅陣','5200'],
      ['小刻','2026-11-25','鍛砧、行囊與蜜糖','恣遊申領','甜美交易','0740']
    ].map(([operator, start, origin, pool, name, source]) => [
      operator + '|' + start, { origin, pool, name, start,
        end: '自「' + origin + '」起，第 3 次特許尋訪結束後',
        source: source.startsWith('https://') ? source : 'https://endfield.gryphline.com/zh-tw/news/' + source }
    ])),
    '伊馮|2026-09-24': {
      origin: '絢麗異彩', pool: '點繪申領（重構）', name: '藝術暴君',
      start: '2026-09-24 12:00', end: '版本更新維護前',
      source: 'https://endfield.gryphline.com/zh-tw/news/5208'
    },
    '梨諾|2026-08-09': {
      origin: '晨星於此閃耀', pool: '明曜申領', name: '曜夜的首演',
      start: '2026-08-09 12:00', end: '自「晨星於此閃耀」起，第 3 次特許尋訪結束後',
      source: 'https://endfield.gryphline.com/zh-tw/news/5200'
    },
    '提弗洛斯|2026-09-02': {
      origin: '冬獵', pool: '幽寒申領', name: '寒夜幽影',
      start: '2026-09-02（版本更新後）', end: '自「冬獵」起，第 3 次特許尋訪結束後',
      source: 'https://endfield.gryphline.com/zh-tw/news/5208'
    },
    '湯湯|2026-10-29': {
      origin: '祖泉的新流', pool: '細枝申領（重構）', name: '落草',
      start: '2026-10-29 12:00', end: '2026-11-19 11:59',
      source: 'https://endfield.gryphline.com/zh-tw/news/6179'
    },
    '祀|2026-10-15': {
      origin: '萬物更新', pool: '篆玉申領', name: '玉中身', start: '2026-10-15 12:00',
      end: '自「萬物更新」起，第 3 次特許尋訪結束後',
      source: 'https://endfield.gryphline.com/zh-tw/news/2652'
    },
    '明河|2026-11-05': {
      origin: '煙火邀星河', pool: '月映申領', name: '喚月', start: '2026-11-05 12:00',
      end: '自「煙火邀星河」起，第 3 次特許尋訪結束後',
      source: 'https://endfield.gryphline.com/zh-tw/news/6178'
    }
  };

  function historicalArmory(pool) {
    const key = [pool.five_star || pool.characters, String(displayTime(pool.start || pool.start_date) || '').slice(0, 10)].join('|');
    const correction = endfieldArmory[key];
    const records = (pool.weapon_pools || []).map(item => {
      const verified = Object.values(endfieldArmory).find(value =>
        value.pool === item.pool || value.origin === item.origin);
      return verified ? { ...item, ...verified } : item;
    });
    if (correction && !records.some(item => item.pool === correction.pool)) records.push(correction);
    if (key === '萊萬汀、潔爾佩塔|2026-05-14') {
      records.push(...[['熔灼申領','熔鑄火焰'], ['疾行申領','使命必達']].map(([pool, name]) => ({
        pool, name, start: '2026-05-14 12:00', end: '「輝光慶典」特殊尋訪結束後',
        source: 'https://endfield.gryphline.com/zh-tw/news/0751'
      })));
    }
    return [...new Map(records.map(item => [[item.pool, item.name, item.start].join('|'), item])).values()];
  }

  const endfieldVersions = [
    ['2026-11-25', '1.7'], ['2026-10-15', '1.6'], ['2026-09-02', '1.5'],
    ['2026-07-16', '1.4'], ['2026-06-05', '1.3'], ['2026-04-17', '1.2'],
    ['2026-03-12', '1.1'], ['2026-01-22', '1.0']
  ];

  const endfieldMergedPools = new WeakMap();

  function prepareEndfieldHistory() {
    const entries = verifiedHistory.filter(entry => entry.game === 'endfield');
    const named = new Map();
    const numbered = [];
    for (const entry of entries) {
      if (/^\d+\.\d+$/.test(entry.version)) {
        numbered.push(entry);
        continue;
      }
      entry.version_number = endfieldVersions.find(([start]) => entry.date >= start)?.[1];
      for (const pool of entry.phases || []) {
        named.set(entry.version_number + '|' + historyPhaseKey(pool), pool);
      }
    }
    for (const entry of numbered) {
      const merged = new Set();
      for (const source of entry.phases || []) {
        const target = named.get(entry.version + '|' + historyPhaseKey(source));
        if (!target || historyPoolKind(source) !== historyPoolKind(target) ||
          !compatibleHistoryTime(source.start || source.start_date, target.start || target.start_date, false) ||
          !compatibleHistoryTime(source.end || source.end_date, target.end || target.end_date, true)) continue;
        const server = pool => historyNameKey(pool.server || pool.region || '').replace(/伺服器$|服$/, '');
        if (server(source) && server(target) && server(source) !== server(target)) continue;
        if (source.start) target.start = source.start;
        if (source.end) target.end = source.end;
        if (source.server) target.server ||= source.server;
        if (source.banner_image) target.banner_image ||= source.banner_image;
        if (source.source && source.source !== target.source) {
          target.history_sources = [...new Set([...(target.history_sources || []), target.source, source.source].filter(Boolean))];
          target.source = source.source;
        }
        target.weapon_pools = historicalArmory({ ...target,
          weapon_pools: [...(target.weapon_pools || []), ...(source.weapon_pools || [])] });
        merged.add(source);
      }
      endfieldMergedPools.set(entry, merged);
      entry.mergedIntoVersion = merged.size > 0 && merged.size === entry.phases.length;
    }
  }

  function archivedPools(entry) {
    const groups = new Map();
    const pools = entry.partial_lifecycle ? endedArchivePools(entry) : entry.phases || [];
    const merged = endfieldMergedPools.get(entry);
    for (const original of pools.filter(pool => isBannerEntry(pool) && !merged?.has(pool))) {
      const canonical = reviewedHistoryGames.has(entry.game);
      const key = [entry.version, String(displayTime(original.start || original.start_date) || '').slice(0, 10),
        original.five_star || original.characters || ''].join('|');
      const reviewed = canonical ? reviewedHistory[entry.game]?.[key] : null;
      const pool = { ...original, ...reviewed };
      if (reviewed && canonical) {
        for (const field of ['start', 'end']) {
          const checked = reviewed[field] || reviewed[field + '_date'];
          if (checked && (reviewed[field] || historyClockRank(checked) >= historyClockRank(pool[field]))) {
            pool[field] = checked;
          }
        }
      }
      const start = String(displayTime(pool.start || pool.start_date || pool.start_note) || '');
      const end = String(displayTime(pool.end || pool.end_date || pool.end_note) || '');
      const label = String(pool.phase || pool.label || '');
      const exceptional = entry.partial_lifecycle || entry.game === 'endfield' || pool.pool_type ||
        /自選|集錄|獨立|免費領取|免費獲取|贈送|特殊|時裝抽取|服裝抽取|武器池|音擎池|裝備池|軍備提升|靈子池/.test(label);
      const groupKey = start && end && !exceptional && !canonical ? [start, end].join('|') : pool;
      const previous = groups.get(groupKey);
      const names = poolNames(pool);
      const portraitList = pool.portraits || [];
      const image = {};
      names.forEach((name, index) => {
        const art = artForName(historyArt[entry.game], entry.game, name);
        const portrait = portraitList.length === names.length ? portraitList[index] : null;
        image[name] = {
          background: art?.byVersion?.[entry.version] || art?.background || (entry.game !== 'starrail' && entry.game !== 'wuwa' && names.length === 1 ? pool.banner_image : null),
          portrait: art?.portrait || portrait || (names.length === 1 ? pool.portrait_image : null)
        };
      });
      const reruns = names.filter(name => poolIsRerun(pool, name));
      if (previous) {
        const merged = [...new Set([...poolNames(previous), ...names])];
        previous.five_star = merged.join('、');
        previous.rerun_characters = [...new Set([...previous.rerun_characters, ...reruns])];
        previous.character_art = { ...previous.character_art, ...image };
        previous.weapons = [...new Set([previous.weapons, pool.weapons].filter(Boolean))].join('、');
      } else {
        groups.set(groupKey, { ...pool, five_star: names.join('、'), rerun_characters: reruns, character_art: image });
      }
    }
    const grouped = [...groups.values()];
    if (entry.game === 'endfield') return grouped;
    if (reviewedHistoryGames.has(entry.game)) return reconcileHistoryPools(grouped, entry.version);
    // The archived feed can describe an opening as "after the update" while
    // the reviewed record gives the exact time for the same period.
    return mergeDuplicateBanners(grouped.map(pool => ({
      ...pool,
      start: pool.start || pool.start_date || pool.start_note,
      end: pool.end || pool.end_date || pool.end_note,
      weapons: /^(待核對|待確認|待補)$/.test(pool.weapons || '') ? undefined : pool.weapons
    })), true);
  }

  function renderHistoryDetails() {
    const labels = historyLabels[gameFilter];
    if (!labels) return;
    const records = verifiedHistory.filter(entry =>
      entry.game === gameFilter && isHistoryReleased(entry) &&
      JSON.stringify(entry).toLowerCase().includes(q.toLowerCase())
    ).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const cards = app.querySelectorAll('article[data-history-game]');
    if (cards.length !== records.length) return;

    cards.forEach((card, index) => {
      const entry = records[index];
      if (entry.game === 'endfield' && entry.version_number) {
        const heading = card.querySelector(':scope > .row strong');
        if (heading) heading.textContent += '（' + entry.version_number + '）';
      }
      const boxes = card.querySelector('.phasehistory');
      if (!boxes) return;
      boxes.replaceChildren();
      const pools = archivedPools(entry);
      if (pools.length && (entry.game === 'endfield' || reviewedHistoryGames.has(entry.game))) {
        const names = new Map(pools.flatMap(poolNames).map(name => [historyNameKey(name), name]));
        const summary = card.querySelector(':scope > p');
        if (summary && names.size) summary.textContent = [...names.values()].join('、');
      }
      for (const pool of pools) {
        const box = document.createElement('div');
        box.className = 'phasebox history-phase illustrated-phase';
        const names = poolNames(pool);
        if (entry.game === 'bd2') box.classList.add('history-costume-phase');
        if (names.length || pool.banner_image) {
          const layer = document.createElement('div');
          layer.className = 'phase-backdrop history-character-backdrop';
          layer.dataset.game = entry.game;
          layer.dataset.names = JSON.stringify(names);
          layer.dataset.art = JSON.stringify(pool.character_art || {});
          layer.dataset.reruns = JSON.stringify(names.filter(name => poolIsRerun(pool, name)));
          // Wuthering Waves multi-character pool art must come from the named
          // resonator's announcement, never a shared phase image.
          layer.dataset.poster = entry.game === 'wuwa' ? '' : pool.banner_image || pool.portrait_image || '';
          if (!pool.banner_image && pool.portrait_image) layer.classList.add('history-portrait-backdrop');
          layer.setAttribute('aria-hidden', 'true');
          if (entry.game !== 'bd2') box.style.minHeight = entry.game === 'starrail' ? '160px' : '128px';
          box.append(layer);
        }
        const copy = document.createElement('div');
        copy.className = 'history-phase-copy phase-copy';
        addText(copy, 'b', '', pool.banner_name || pool.phase || pool.label || '限定卡池');
        const start = displayTime(pool.start || pool.start_date) || '待核對';
        const end = displayTime(pool.end || pool.end_date) || '待核對';
        addText(copy, 'div', 'small', start + ' ～ ' + end);
        const characters = document.createElement('div');
        characters.append(labels[0] + '：');
        names.forEach((value, i) => {
          if (i) characters.append('、');
          characters.append(value);
          const label = poolIsRerun(pool, value) ? '復刻' : '當期PU';
          addText(characters, 'span', poolBadgeClass(label), label);
        });
        if (!names.length) characters.append('待核對');
        copy.append(characters);
        if (entry.game === 'endfield') {
          const armory = historicalArmory(pool);
          if (!armory.length) addText(copy, 'div', '', labels[1] + '：' + (pool.weapons || '申領資料待核對'));
          for (const weapon of armory) {
            const line = document.createElement('div');
            line.className = 'weapon-line';
            const text = document.createElement('strong');
            text.append((weapon.pool || '武器申領') + '：' + (weapon.name || '待核對'));
            const date = String(start).slice(0, 10);
            const own = endfieldArmory[names.join('、') + '|' + date];
            if ((own && weapon.pool === own.pool && weapon.name === own.name) ||
                (entry.version === '輝光慶典' && ['熔灼申領','疾行申領'].includes(weapon.pool))) {
              addText(text, 'span', poolBadgeClass('當期PU'), '當期PU');
            }
            line.append(text);
            addText(line, 'div', 'small', (weapon.start || '開始待核對') + ' ～ ' + (weapon.end || '結束待核對'));
            if (officialURL(weapon.source)) {
              const link = document.createElement('a');
              link.href = weapon.source;
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
              link.textContent = '武器申領公告';
              line.append(link);
            }
            copy.append(line);
          }
        } else {
          if (labels[1]) addText(copy, 'div', '', labels[1] + '：' + (pool.weapons || '待核對'));
          if (pool.weapon_banner_name) addText(copy, 'div', 'small', pool.weapon_banner_name);
          if (officialURL(pool.weapon_source)) {
            const link = document.createElement('a');
            link.href = pool.weapon_source;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = labels[1] + '資料來源';
            copy.append(link);
          }
        }
        box.append(copy);
        boxes.append(box);
      }
      const slug = { starrail: 'hsr', gfl2: 'gf2' }[entry.game] || entry.game;
      const reference = document.createElement('a');
      reference.href = 'https://bannerhistory.app/tw/' + slug + '-pickup-history';
      reference.target = '_blank';
      reference.rel = 'noopener noreferrer';
      reference.textContent = '繁中卡池比對';
      reference.style.marginInlineStart = '12px';
      card.append(reference);
    });
  }

  const sortKnownDates = sortGames;
  sortGames = function (a, b) {
    const today = taiwanTodayISO();
    return sortKnownDates(
      { date: nextUpdateDate(a, today)?.date },
      { date: nextUpdateDate(b, today)?.date }
    );
  };

  function decorateOverview() {
    const today = taiwanTodayISO();
    for (const button of app.querySelectorAll('[data-open]')) {
      const card = button.closest('article');
      const game = seed.find(item => item.id === button.dataset.open);
      if (!card || !game) continue;
      card.querySelector(':scope > .row')?.classList.add('overview-heading');
      const date = card.querySelector('.summaryline .date');
      if (!date) continue;
      const label = nextUpdateLabel(game, today);
      if (label) addText(date.parentElement, 'div', 'overview-estimated-date', label);
    }
  }

  const renderSite = window.render;
  window.render = function () {
    if (tab === 'history' || tab === 'quality') {
      applyReviewedHistory();
      mergeHistoricalBannerDetails();
      prepareEndfieldHistory();
    }
    if (tab === 'history') restoreHistoryPosters();
    const result = renderSite();
    if (tab === 'history') renderHistoryDetails();
    if (tab === 'timeline') decorateOverview();
    if (tab === 'games') {
      const game = seed.find(item => item.id === chosen) || seed[0];
      const heading = app.querySelector('.game-detail .card.wide > h2');
      const label = game && nextUpdateLabel(game, taiwanTodayISO());
      if (heading && label) {
        const date = document.createElement('p');
        date.className = 'overview-estimated-date';
        date.textContent = label;
        heading.after(date);
      }
    }
    return result;
  };

  new MutationObserver(() => paintPhases()).observe(document.getElementById('app'), { childList: true });

  ['character-art', 'discovered-art'].forEach(async (catalog, i) => {
    try {
      const response = await fetch('./data/' + catalog + '.json?v=phase2', { cache: 'no-cache' });
      if (response.ok) catalogs[i] = await response.json();
      render();
      if (tab === 'history' && restoreHistoryPosters()) window.render();
      paintPhases();
    } catch { /* Existing card data remains available offline. */ }
  });
  fetch('./data/history-character-art.json', { cache: 'no-cache' }).then(async response => {
    if (!response.ok) return;
    historyArt = await response.json();
    if (tab === 'history') window.render();
  }).catch(error => console.warn('Historical character images:', error.message));

  let timer;
  function resume() {
    clearInterval(timer);
    if (document.hidden) return;
    render();
    paintPhases();
    timer = setInterval(() => { render(Date.now() >= heroUntil); paintPhases(true); }, 250);
  }
  document.addEventListener('visibilitychange', resume);
  resume();
})();

// Official records may have a confirmed opening time and a pending closing time.
{
  function mergeArchivedPools(record) {
    const aliases = { hsr: 'starrail', azurpromilia: 'promilia', silverpalace: 'silver', nter: 'nte' };
    const game = aliases[record.game] || record.game;
    const index = verifiedHistory.findIndex(entry => entry.game === game && entry.version === record.version);
    const previous = verifiedHistory[index];
    const incoming = endedArchivePools(record).map(pool => ({
      ...pool, phase: pool.label || pool.phase, five_star: pool.characters,
      start_date: displayTime(pool.start), end_date: displayTime(pool.end)
    }));
    const earlier = previous ? endedArchivePools(previous) : [];
    const phases = reviewedHistoryGames.has(game)
      ? [...new Map([...earlier, ...incoming].map(pool => [JSON.stringify(pool), pool])).values()]
      : mergeDuplicateBanners([...earlier, ...incoming], true);
    const entry = { ...previous, ...record, game, phases, record_type: 'banner_history',
      source_type: 'official', verification: '已結束卡池',
      characters: phases.map(pool => poolNames(pool).join('、')).join('、') };
    if (index === -1) verifiedHistory.push(entry);
    else verifiedHistory[index] = entry;
  }

  const parseDatedVersion = syncedVersion;
  syncedVersion = function (record) {
    if (record?.partial_lifecycle) {
      mergeArchivedPools(record);
      return null;
    }
    let parsed = parseDatedVersion(record);
    if (!parsed && record?.end === null) {
      const start = verifiedTime(record.start);
      if (!start) return null;
      const temporaryEnd = new Date(Date.parse(start) + 60000).toISOString();
      parsed = parseDatedVersion({ ...record, end: temporaryEnd });
    }
    if (!parsed) return null;
    return { ...parsed, end: record.end, phases: parsed.phases.map(p => ({
      ...p, start: p.start || p.start_note || null, end: p.end || p.end_note || null
    })) };
  };

  const applyOfficialFeed = applyVersionFeed;
  applyVersionFeed = function (game, patch) {
    const incoming = syncedVersion(patch.current_version);
    if (incoming && incoming.version !== game.current && game.version_start) {
      const localStart = verifiedTime(game.version_start) ||
        verifiedTime(game.version_start.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}).*$/, '$1T$2:00+08:00'));
      if (localStart && Date.parse(localStart) > Date.parse(incoming.start)) return true;
      Object.assign(game, {
        next: incoming.version,
        next_version_start: incoming.start,
        next_version_end: incoming.end,
        next_version_source: incoming.source,
        next_phases: incoming.phases
      });
      advanceWebsiteVersions();
    }
    const displayedPhases = game.phases || [];
    // A rejected record cannot replace a previously displayed version.
    const { current_version, ...otherFields } = patch;
    const accepted = !current_version || incoming ? patch : otherFields;
    const applied = applyOfficialFeed(game, accepted);
    if (incoming) game.phases = game.phases.map(p => ({ ...p, end: p.end || p.end_note || null }));
    if (applied && incoming?.version === game.current) {
      game.source_status = '官方版本公告';
      if (incoming.start_display) game.version_start = incoming.start_display;
      game.phases = mergeDuplicateBanners([...displayedPhases, ...game.phases]);
      game.banner = game.phases.map(p => p.characters).join('、') || '待官方公布';
    }
    if (!game.preview_date && patch.upcoming_preview) {
      const previewStart = verifiedTime(patch.upcoming_preview.start);
      game.preview_date = previewStart && Date.parse(previewStart) >= Date.now() ? displayTime(previewStart) : null;
      game.preview_url = game.preview_date ? officialURL(patch.upcoming_preview?.url) : null;
    }
    return applied || Boolean(game.preview_date && patch.upcoming_preview);
  };
}

// Field-level editorial updates remain available while official feeds catch up.
{
  let snapshot = {};
  const applyFeed = applyVersionFeed;
  const renderPhase = phase;
  const confirmedDebuts = {
    starrail: { '4.7': ['星神★阿哈'] },
    endfield: { '1.6': ['祀', '明河'], '1.7': ['小刻'] },
    promilia: { '1.0 公測': ['塗山小玉', '源千代'] },
    nikke: { 'SKY ON THE ROCK': ['思凱'] },
    zzz: { '3.4': ['挽晝', '知更鳥', '卡芙卡'] },
    gfl2: { '伊利昂之圍・中篇': ['亞斯特莉亞'] }
  };
  phase = function (game, pool) {
    const names = poolNames(pool);
    const reruns = names.filter(name => poolIsRerun(pool, name));
    const version = game.next_phases?.includes(pool) ? game.next : game.current;
    const known = confirmedDebuts[game.id]?.[version] || [];
    const explicit = Array.isArray(pool.rerun_characters);
    const displayPool = pool.weapon_pools?.length ? { ...pool, weapons: undefined } : pool;
    const markup = renderPhase(game, explicit ? {
      ...displayPool,
      disable_inferred_rerun: false,
      new_characters: names.filter(name => !reruns.includes(name))
    } : displayPool);
    const template = document.createElement('template');
    template.innerHTML = markup;
    const schedule = template.content.querySelector('.phase-copy p');
    for (const weapon of [...(pool.weapon_pools || [])].reverse()) {
      const line = document.createElement('div');
      line.className = 'weapon-line';
      addText(line, 'strong', '', (weapon.pool || '武器池') + '：' + weapon.name);
      addText(line, 'div', 'small', `開始：${displayTime(weapon.start) || '待公布'} · 結束：${displayTime(weapon.end) || '待公布'}`);
      if (officialURL(weapon.source)) {
        const link = addText(line, 'a', '', '武器池公告 ↗');
        link.href = weapon.source;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      schedule?.after(line);
    }
    const layer = template.content.querySelector('.phase-backdrop');
    if (layer) layer.dataset.reruns = JSON.stringify(reruns);
    if (pool.origin_version) {
      const note = document.createElement('small');
      note.textContent = '原版本 ' + pool.origin_version;
      template.content.querySelector('.phase-copy')?.append(note);
    }
    const heading = template.content.querySelector('.phase-heading strong');
    if (heading && names.length) {
      heading.textContent = pool.label + ' · ';
      names.forEach((name, index) => {
        if (index) heading.append('、');
        heading.append(name);
        const rerun = reruns.includes(name);
        if (rerun || known.includes(name) || pool.new_characters?.includes(name) || (explicit && !/待|預告/.test(name))) {
          const badge = document.createElement('span');
          badge.textContent = rerun ? '復刻' : 'NEW';
          badge.className = poolBadgeClass(badge.textContent);
          heading.append(badge);
        }
      });
    }
    return template.innerHTML;
  };

  function arrangeBanners(game) {
    const isRerun = pool => {
      const names = String(pool.characters || '').split('、').map(name => name.trim()).filter(Boolean);
      return names.length > 0 && names.every(name => pool.rerun_characters?.includes(name));
    };
    const row = snapshot[game.id];
    const matchesVersion = row && (game.current === row.for_version || game.current === row.current ||
      (game.id === 'promilia' && game.current === row.next));
    const snapshotArt = matchesVersion && !game.public_lifecycle ? row.phase_art || {} : {};
    for (const pool of [...game.phases, ...(game.special_banners || []), ...(game.next_phases || [])]) {
      const detail = snapshotArt[pool.characters];
      if (detail) Object.assign(pool, detail);
    }
    game.phases = mergeDuplicateBanners(game.phases.filter(isBannerEntry));
    game.special_banners = mergeDuplicateBanners((game.special_banners || []).filter(isBannerEntry));
    const currentReruns = game.phases.filter(isRerun);
    if (currentReruns.length) {
      const special = [...(game.special_banners || []), ...currentReruns];
      game.special_banners = mergeDuplicateBanners(special);
      game.phases = game.phases.filter(pool => !isRerun(pool));
    }
    if (game.next_phases) {
      const upcoming = mergeDuplicateBanners(game.next_phases.filter(isBannerEntry));
      game.next_phases = [...upcoming.filter(pool => !isRerun(pool)), ...upcoming.filter(isRerun)];
    }
  }

  function applySnapshot(game) {
    if (game.public_lifecycle) return false;
    const row = snapshot[game.id];
    if (!row || (game.current !== row.for_version && game.current !== row.current)) return false;
    const { for_version, replace_phases, phase_art, next, date, status, next_phases, next_version_start,
      next_version_source, preview_date, preview_url, ...current } = row;
    if (current.phases) {
      if (replace_phases) {
        current.phases = current.phases.map(pool => {
          const previous = game.phases.find(item => item.characters === pool.characters && item.start === pool.start);
          return { ...previous, ...pool, banner_image: pool.banner_image || previous?.banner_image };
        });
      } else {
        current.phases = current.phases.length ? mergeDuplicateBanners([...game.phases, ...current.phases]) : [];
      }
    }
    Object.assign(game, current);
    if (!game.next_version_start || game.next_version_start === next_version_start) {
      Object.assign(game, { next, date, status });
      if (next_phases) game.next_phases = next_phases;
      if (next_version_start) Object.assign(game, { next_version_start, next_version_source });
      if (preview_date && !game.preview_date) game.preview_date = preview_date;
      if (preview_url) game.preview_url = preview_url;
    }
    return true;
  }

  applyVersionFeed = function (game, patch) {
    if (patch.public_lifecycle && Date.now() >= lifecycleActivation) {
      const published = patch.public_lifecycle;
      Object.assign(game, published, {
        public_lifecycle: true,
        version_start: published.version_handoff ?
          [displayTime(published.version_start), `改版維護 ${displayTime(published.version_handoff.start)}（${published.version_handoff.status}）`]
            .filter(Boolean).join(' · ') : displayTime(published.version_start),
        version_end: displayTime(published.version_end),
        preview_date: displayTime(published.preview_date),
        banner: published.phases.map(pool => pool.characters).join('、') || '待官方公布'
      });
      arrangeBanners(game);
      return true;
    }
    const applied = applyFeed(game, patch);
    const refreshed = applySnapshot(game);
    arrangeBanners(game);
    return refreshed || applied;
  };

  const renderSite = window.render;
  window.render = function () {
    seed.forEach(arrangeBanners);
    const result = renderSite();
    for (const option of app.querySelectorAll('#filter option')) {
      const game = seed.find(entry => entry.id === option.value);
      if (game) option.textContent = game.name;
    }
    return result;
  };

  fetch('./data/site-snapshot.json', { cache: 'no-cache' }).then(async response => {
    if (!response.ok) return;
    const payload = await response.json();
    if (payload.schema !== 1) return;
    snapshot = payload.games;
    seed.forEach(applySnapshot);
    advanceWebsiteVersions();
    seed.forEach(arrangeBanners);
    window.render();
  }).catch(error => console.warn('Gacha snapshot:', error.message));
}

// Search results rebuild the page, so keep the input in place until IME commits.
(function bindCompositionSafeSearch() {
  const isSearch = el => el?.id === 'search' || el?.id === 'history-search';
  let composing = null;
  let pendingRender = false;
  let commitTimer;
  const renderPage = window.render;

  window.render = function () {
    if (composing?.isConnected) {
      pendingRender = true;
      return;
    }
    pendingRender = false;
    const field = document.activeElement;
    const selection = isSearch(field) && [field.selectionStart, field.selectionEnd, field.selectionDirection];
    renderPage();
    if (!selection) return;
    const replacement = document.getElementById(field.id);
    if (!replacement || replacement === field) return;
    replacement.focus({ preventScroll: true });
    replacement.setSelectionRange(...selection);
  };

  function applySearch(field) {
    if (field.value === q && !pendingRender) return;
    q = field.value;
    window.render();
  }

  app.addEventListener('compositionstart', event => {
    if (!isSearch(event.target)) return;
    clearTimeout(commitTimer);
    composing = event.target;
  });

  app.addEventListener('compositionend', event => {
    const field = event.target;
    if (composing !== field) return;
    // Allow the final input event to update the value before reading it.
    commitTimer = setTimeout(() => {
      composing = null;
      if (field.isConnected) applySearch(field);
      else if (pendingRender) window.render();
    }, 0);
  });

  app.addEventListener('input', event => {
    const field = event.target;
    if (!isSearch(field)) return;
    event.stopImmediatePropagation();
    if (event.isComposing || composing === field) return;
    applySearch(field);
  }, true);
})();

// A cached feed can finish before this script installs the open-ended version parser.
gachaSyncV132();
