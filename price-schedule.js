function dateMs(value) {
    const parsed = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(parsed)) throw new Error(`invalid_date:${value}`);
    return parsed;
}

function addDays(value, days) {
    return new Date(dateMs(value) + Number(days) * 86400000).toISOString().slice(0, 10);
}

function subtractCoveredPeriods(basePeriods = [], coveredPeriods = []) {
    const covers = (Array.isArray(coveredPeriods) ? coveredPeriods : [])
        .map(period => ({ tarih1: periodStart(period), tarih2: periodEnd(period) }))
        .filter(period => isValidIsoDate(period.tarih1) && isValidIsoDate(period.tarih2) && period.tarih1 <= period.tarih2)
        .sort((left, right) => left.tarih1.localeCompare(right.tarih1));

    return (Array.isArray(basePeriods) ? basePeriods : []).flatMap(basePeriod => {
        const normalizedBase = {
            ...basePeriod,
            tarih1: periodStart(basePeriod),
            tarih2: periodEnd(basePeriod)
        };
        if (!isValidIsoDate(normalizedBase.tarih1) || !isValidIsoDate(normalizedBase.tarih2) || normalizedBase.tarih1 > normalizedBase.tarih2) {
            return [];
        }

        let remaining = [normalizedBase];
        for (const cover of covers) {
            remaining = remaining.flatMap(segment => {
                if (!overlaps(segment, cover)) return [segment];
                const next = [];
                if (segment.tarih1 < cover.tarih1) {
                    next.push({ ...segment, tarih2: addDays(cover.tarih1, -1) });
                }
                if (segment.tarih2 > cover.tarih2) {
                    next.push({ ...segment, tarih1: addDays(cover.tarih2, 1) });
                }
                return next;
            });
            if (!remaining.length) break;
        }
        return remaining;
    }).sort((left, right) => left.tarih1.localeCompare(right.tarih1));
}

function periodStart(period = {}) {
    return String(period.tarih1 || period.baslangic || '');
}

function periodEnd(period = {}) {
    return String(period.tarih2 || period.bitis || '');
}

function normalizeSeasonPeriodGaps(periods = []) {
    const rows = periods.map(period => ({
        ...period,
        tarih1: periodStart(period),
        tarih2: periodEnd(period)
    })).sort((left, right) => left.tarih1.localeCompare(right.tarih1));
    const adjustments = [];
    for (let index = 1; index < rows.length; index += 1) {
        const previous = rows[index - 1];
        const current = rows[index];
        if (!isValidIsoDate(previous.tarih2) || !isValidIsoDate(current.tarih1)) continue;
        const missingDay = addDays(previous.tarih2, 1);
        if (addDays(missingDay, 1) !== current.tarih1) continue;

        if (missingDay.slice(0, 7) === current.tarih1.slice(0, 7)) {
            const oldStart = current.tarih1;
            current.tarih1 = missingDay;
            adjustments.push({ type: 'next_period_started_one_day_early', missingDay, from: oldStart, to: current.tarih1 });
            continue;
        }

        if (missingDay.slice(0, 7) === previous.tarih2.slice(0, 7) && current.tarih1.endsWith('-01')) {
            const oldEnd = previous.tarih2;
            previous.tarih2 = missingDay;
            adjustments.push({ type: 'previous_period_extended_to_month_end', missingDay, from: oldEnd, to: previous.tarih2 });
        }
    }
    return { periods: rows, adjustments };
}

function normalizeSharedBoundaryOverlaps(periods = []) {
    const rows = periods.map(normalizePriceRow)
        .sort((left, right) => left.tarih1.localeCompare(right.tarih1) || left.tarih2.localeCompare(right.tarih2));
    const adjustments = [];
    for (let index = 1; index < rows.length; index += 1) {
        const previous = rows[index - 1];
        const current = rows[index];
        if (!isValidIsoDate(previous.tarih1) || !isValidIsoDate(previous.tarih2)
            || !isValidIsoDate(current.tarih1) || !isValidIsoDate(current.tarih2)) continue;
        if (previous.tarih2 !== current.tarih1) continue;
        const shiftedStart = addDays(current.tarih1, 1);
        if (shiftedStart > current.tarih2) continue;
        const oldStart = current.tarih1;
        current.tarih1 = shiftedStart;
        adjustments.push({
            type: 'shared_boundary_assigned_to_previous_period',
            boundaryDay: oldStart,
            previousId: previous.id || null,
            nextId: current.id || null,
            from: oldStart,
            to: current.tarih1
        });
    }
    return { periods: rows, adjustments };
}

function scopePricePeriodsToCalendarYear(periods, year) {
    const cutoff = /^20\d{2}$/.test(String(year)) ? String(year) + '-01-01' : '';
    const writable = [];
    const historical = [];
    for (const period of periods) {
        if (cutoff && isValidIsoDate(period.tarih1) && isValidIsoDate(period.tarih2)) {
            if (period.tarih2 < cutoff) {
                historical.push(period);
                continue;
            }
            if (period.tarih1 < cutoff) {
                writable.push({ ...period, tarih1: cutoff });
                continue;
            }
        }
        writable.push(period);
    }
    return { writable, historical };
}

function seasonYear(periods = []) {
    const years = [...new Set(periods.flatMap(period => [periodStart(period).slice(0, 4), periodEnd(period).slice(0, 4)]).filter(value => /^20\d{2}$/.test(value)))];
    return years.length === 1 ? Number(years[0]) : null;
}

function resolveCurrentYear(value) {
    const explicit = Number(value);
    if (Number.isInteger(explicit) && explicit >= 2000 && explicit <= 2200) return explicit;
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Istanbul',
        year: 'numeric'
    }).formatToParts(new Date());
    return Number(parts.find(part => part.type === 'year')?.value || new Date().getFullYear());
}

function hasCurrentOrFuturePricePeriod(events = [], currentYear) {
    const cutoff = `${resolveCurrentYear(currentYear)}-01-01`;
    return events.some(event => (event.periods || []).some(period => periodEnd(period) >= cutoff));
}

function pruneHistoricalRowsForSeason(rows = [], effectiveYear) {
    const year = Number(effectiveYear);
    if (!Number.isInteger(year) || year < 2000) return { rows: rows.map(normalizePriceRow), removedRowIds: [], trimmedRowIds: [] };
    const cutoff = `${year}-01-01`;
    const next = [];
    const removedRowIds = [];
    const trimmedRowIds = [];
    for (const rawRow of rows) {
        const row = normalizePriceRow(rawRow);
        if (row.tarih2 < cutoff) {
            if (row.id) removedRowIds.push(row.id);
            continue;
        }
        if (row.tarih1 < cutoff) {
            if (row.id) trimmedRowIds.push(row.id);
            next.push(normalizePriceRow({
                ...row,
                id: null,
                tarih1: cutoff,
                origin: 'preserved_current_year',
                derivedFromRowId: row.id || row.derivedFromRowId
            }));
            continue;
        }
        next.push(row);
    }
    return { rows: next, removedRowIds, trimmedRowIds };
}

function overlaps(left, right) {
    return left.tarih1 <= right.tarih2 && left.tarih2 >= right.tarih1;
}

function isValidIsoDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function normalizePriceRow(row = {}) {
    return {
        id: row.id ? String(row.id) : null,
        villa: row.villa ? String(row.villa) : null,
        tarih1: String(row.tarih1 || row.baslangic || ''),
        tarih2: String(row.tarih2 || row.bitis || ''),
        fiyat: Number(row.fiyat),
        paraBirimi: String(row.paraBirimi || row.para_birimi || 'TRY').toUpperCase(),
        origin: row.origin || (row.id ? 'site_existing' : 'planned'),
        derivedFromRowId: row.derivedFromRowId || null,
        actionId: row.actionId || null,
        sourceIdentity: row.sourceIdentity || null,
        sourceKind: row.sourceKind || null,
        sourceAt: row.sourceAt || null
    };
}

// The site stores TRY nightly prices in whole lira. Preserve source evidence;
// adapt only the outgoing schedule, using the user-approved nearest-lira rule.
function siteCompatiblePriceRows(rows = [], existingRows = []) {
    const adjustments = [];
    const adapted = rows.map((row, index) => {
        const price = Number(row.fiyat);
        const currency = String(row.paraBirimi || row.para_birimi || 'TRY').toUpperCase();
        if (currency !== 'TRY' || !Number.isFinite(price) || price <= 0) return { ...row };
        const target = Math.round(price);
        if (target === price) return { ...row };
        adjustments.push({ index, tarih1: row.tarih1, tarih2: row.tarih2,
            sourcePrice: price, sitePrice: target, currency: 'TRY', actionId: row.actionId || null });
        const matches = existingRows.filter(existing => String(existing.tarih1) === String(row.tarih1)
            && String(existing.tarih2) === String(row.tarih2)
            && Number(existing.fiyat) === target
            && String(existing.paraBirimi || existing.para_birimi || 'TRY').toUpperCase() === currency);
        return { ...row, fiyat: target,
            ...(matches.length === 1 && matches[0].id ? { id: String(matches[0].id) } : {}) };
    });
    return { rows: adapted, adjustments, policy: adjustments.length ? 'TRY_WHOLE_LIRA_HALF_UP_V1' : null };
}

function comparablePriceRowKey(row = {}) {
    const normalized = normalizePriceRow(row);
    return [
        normalized.tarih1,
        normalized.tarih2,
        normalized.fiyat,
        normalized.paraBirimi
    ].join('|');
}

function coalesceAdjacentEqualPriceRows(rows = [], existingRows = []) {
    const sorted = rows
        .map(normalizePriceRow)
        .sort((left, right) => left.tarih1.localeCompare(right.tarih1));
    const merged = [];
    const adjustments = [];

    for (const row of sorted) {
        const previous = merged[merged.length - 1];
        const sameVilla = previous && (!previous.villa || !row.villa || previous.villa === row.villa);
        const sameYear = previous && previous.tarih2.slice(0, 4) === row.tarih1.slice(0, 4);
        const adjacent = previous
            && isValidIsoDate(previous.tarih2)
            && isValidIsoDate(row.tarih1)
            && addDays(previous.tarih2, 1) === row.tarih1;
        const samePrice = previous && previous.fiyat === row.fiyat;
        const sameCurrency = previous && previous.paraBirimi === row.paraBirimi;
        // Existing site rows that are already separate records are historical
        // evidence. A normal price plan must not delete/recreate them merely to
        // compact equal adjacent prices. Coalescing still applies when at least
        // one side is a newly planned/derived row (the target period changed).
        const bothExisting = previous && previous.id && row.id;

        if (bothExisting || !sameVilla || !sameYear || !adjacent || !samePrice || !sameCurrency) {
            merged.push(row);
            continue;
        }

        const combined = normalizePriceRow({
            ...previous,
            id: null,
            villa: previous.villa || row.villa,
            tarih2: row.tarih2,
            origin: previous.origin === row.origin ? previous.origin : 'coalesced_equal_price',
            derivedFromRowId: previous.id || previous.derivedFromRowId || row.id || row.derivedFromRowId,
            actionId: row.actionId || previous.actionId,
            sourceIdentity: row.sourceIdentity || previous.sourceIdentity,
            sourceKind: row.sourceKind || previous.sourceKind,
            sourceAt: row.sourceAt || previous.sourceAt
        });
        adjustments.push({
            type: 'adjacent_equal_price_merged',
            currency: combined.paraBirimi,
            price: combined.fiyat,
            from: [
                { tarih1: previous.tarih1, tarih2: previous.tarih2 },
                { tarih1: row.tarih1, tarih2: row.tarih2 }
            ],
            to: { tarih1: combined.tarih1, tarih2: combined.tarih2 }
        });
        merged[merged.length - 1] = combined;
    }

    const exactExisting = new Map();
    for (const rawRow of existingRows) {
        const existing = normalizePriceRow(rawRow);
        if (!existing.id) continue;
        const key = comparablePriceRowKey(existing);
        if (exactExisting.has(key)) exactExisting.set(key, null);
        else exactExisting.set(key, existing);
    }

    const restored = merged.map(row => {
        const existing = exactExisting.get(comparablePriceRowKey(row));
        if (!existing) return row;
        return normalizePriceRow({
            ...row,
            id: existing.id,
            origin: existing.origin,
            derivedFromRowId: existing.derivedFromRowId
        });
    });

    return { rows: restored, adjustments };
}

function applyPricePeriod(rows = [], period = {}, event = {}) {
    const target = normalizePriceRow({
        tarih1: period.tarih1 || period.baslangic,
        tarih2: period.tarih2 || period.bitis,
        fiyat: period.fiyat,
        paraBirimi: period.paraBirimi || period.para_birimi || event.paraBirimi || 'TRY',
        origin: event.sourceKind === 'season_baseline' ? 'season_baseline' : 'temporary_override',
        actionId: event.actionId || '',
        sourceIdentity: event.sourceIdentity || null,
        sourceKind: event.sourceKind || 'temporary_override',
        sourceAt: event.sourceAt || null
    });
    const next = [];
    for (const rawRow of rows) {
        const row = normalizePriceRow(rawRow);
        if (!overlaps(row, target)) {
            next.push(row);
            continue;
        }
        if (row.paraBirimi !== target.paraBirimi) {
            throw new Error(`currency_overlap:${row.paraBirimi}:${target.paraBirimi}`);
        }
        if (row.tarih1 < target.tarih1) {
            next.push(normalizePriceRow({
                ...row,
                id: null,
                tarih2: addDays(target.tarih1, -1),
                origin: 'preserved_split',
                derivedFromRowId: row.id || row.derivedFromRowId
            }));
        }
        if (row.tarih2 > target.tarih2) {
            next.push(normalizePriceRow({
                ...row,
                id: null,
                tarih1: addDays(target.tarih2, 1),
                origin: 'preserved_split',
                derivedFromRowId: row.id || row.derivedFromRowId
            }));
        }
    }
    next.push(target);
    return next.sort((left, right) => left.tarih1.localeCompare(right.tarih1));
}

function sourceTimeMs(value) {
    const raw = String(value || '').trim();
    const display = raw.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (display) return Date.parse(`${display[3]}-${display[2].padStart(2, '0')}-${display[1].padStart(2, '0')}T${(display[4] || '00').padStart(2, '0')}:${display[5] || '00'}:${display[6] || '00'}+03:00`);
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
}

function priceSourceStageRank(event = {}) {
    return event.sourceStage === 'group_description_foundation' ? 0 : 1;
}

function comparePriceEvents(left = {}, right = {}) {
    const stageDifference = priceSourceStageRank(left) - priceSourceStageRank(right);
    if (stageDifference !== 0) return stageDifference;
    return sourceTimeMs(left.sourceAt) - sourceTimeMs(right.sourceAt);
}

function seasonEventEffectiveYear(event = {}) {
    if (event.sourceKind !== 'season_baseline') return null;
    const periodYear = seasonYear(event.periods || []);
    const statedYear = Number(event.effectiveYear || event.priceModel && event.priceModel.effectiveYear);
    if (!periodYear) return null;
    if (periodYear && Number.isInteger(statedYear) && statedYear !== periodYear) return null;
    return periodYear;
}

function selectLatestSeasonBaselines(events = []) {
    const input = Array.isArray(events) ? [...events].sort(comparePriceEvents) : [];
    const latestByYear = new Map();

    for (let index = 0; index < input.length; index += 1) {
        const event = input[index] || {};
        const effectiveYear = seasonEventEffectiveYear(event);
        const sourceMs = sourceTimeMs(event.sourceAt);
        if (!effectiveYear || sourceMs <= 0 || event.fullSchedule !== true) continue;
        latestByYear.set(effectiveYear, { event, index, effectiveYear, sourceMs });
    }

    const selected = [];
    const superseded = [];
    for (let index = 0; index < input.length; index += 1) {
        const event = input[index] || {};
        const effectiveYear = seasonEventEffectiveYear(event);
        const sourceMs = sourceTimeMs(event.sourceAt);
        const latest = effectiveYear ? latestByYear.get(effectiveYear) : null;
        if (event.fullSchedule !== true || !latest || sourceMs <= 0 || latest.index === index) {
            selected.push(event);
            continue;
        }
        superseded.push({
            actionId: event.actionId || null,
            sourceIdentity: event.sourceIdentity || null,
            sourceAt: event.sourceAt || null,
            effectiveYear,
            supersededByActionId: latest.event.actionId || null,
            supersededBySourceIdentity: latest.event.sourceIdentity || null,
            supersededBySourceAt: latest.event.sourceAt || null,
            reason: 'newer_season_baseline_same_year'
        });
    }

    return { events: selected, superseded };
}

function applyPriceEvents(existingRows = [], events = [], options = {}) {
    let rows = existingRows.map(normalizePriceRow);
    const ordered = [...events].sort(comparePriceEvents);
    const baselineSelection = selectLatestSeasonBaselines(ordered);
    const applied = [];
    const appliedEvents = [];
    const gapAdjustments = [];
    const historicalCleanup = [];
    const seen = new Set();
    const preparedEvents = [];

    for (const event of baselineSelection.events) {
        const identity = String(event.sourceIdentity || event.actionId || '');
        if (identity && seen.has(identity)) continue;
        if (identity) seen.add(identity);
        let periods = event.periods || [];
        if (event.sourceKind === 'season_baseline' && event.fullSchedule !== false) {
            const normalizedSeason = normalizeSeasonPeriodGaps(periods);
            periods = normalizedSeason.periods;
            gapAdjustments.push(...normalizedSeason.adjustments.map(item => ({ ...item, actionId: event.actionId || identity })));
        }
        if (!periods.length) continue;
        preparedEvents.push({ event, identity, periods });
    }

    // A verified current-or-future price makes rows before the current calendar
    // year obsolete. Remove them inside the same whole-table transaction so the
    // existing n8n snapshot, dry-run, idempotency and readback guards also cover
    // the cleanup. Current-year history and future-year rows stay untouched; for
    // example, a 2027 price written during 2026 never removes 2026 rows.
    const currentYear = resolveCurrentYear(options.currentYear);
    const cleanupTriggerEvents = preparedEvents.filter(item =>
        !item.event.unreadPriceRows?.length && item.periods
            .some(period => yearsCoveredByPricePeriod(period).some(year => year >= currentYear))
    );
    if (cleanupTriggerEvents.length) {
        const cutoff = `${currentYear}-01-01`;
        const removedRowCount = rows.filter(row => row.tarih2 < cutoff).length;
        const trimmedRowCount = rows.filter(row => row.tarih1 < cutoff && row.tarih2 >= cutoff).length;
        if (removedRowCount || trimmedRowCount) {
            const cleanup = pruneHistoricalRowsForSeason(rows, currentYear);
            rows = cleanup.rows;
            historicalCleanup.push({
                effectiveYear: currentYear,
                reason: 'current_or_future_price_write',
                actionIds: [...new Set(cleanupTriggerEvents.map(item => item.event.actionId).filter(Boolean))],
                sourceIds: [...new Set(cleanupTriggerEvents.map(item => item.event.sourceId).filter(Boolean))],
                removedRowCount,
                trimmedRowCount,
                removedRowIds: cleanup.removedRowIds,
                trimmedRowIds: cleanup.trimmedRowIds
            });
        }
    }

    for (const { event, identity, periods } of preparedEvents) {
        for (const period of periods) rows = applyPricePeriod(rows, period, event);
        applied.push(event.actionId || identity);
        appliedEvents.push({ ...event, periods });
    }
    const contributionRows = rows.map(normalizePriceRow);
    const coalesced = coalesceAdjacentEqualPriceRows(rows, existingRows);
    return {
        rows: coalesced.rows,
        contributionRows,
        ordered,
        applied,
        appliedEvents,
        gapAdjustments,
        historicalCleanup,
        supersededBaselines: baselineSelection.superseded,
        coalescedPeriods: coalesced.adjustments
    };
}

function validateSchedule(rows = [], options = {}) {
    const sorted = rows.map(normalizePriceRow).sort((left, right) => left.tarih1.localeCompare(right.tarih1));
    const errors = [];
    for (let index = 0; index < sorted.length; index += 1) {
        const row = sorted[index];
        if (!isValidIsoDate(row.tarih1) || !isValidIsoDate(row.tarih2)) errors.push(`invalid_date:${index}`);
        else if (row.tarih1 > row.tarih2) errors.push(`reversed_date:${index}`);
        if (!Number.isFinite(row.fiyat) || row.fiyat <= 0) errors.push(`invalid_price:${index}`);
        if (row.paraBirimi === 'TRY' && Number.isFinite(row.fiyat) && row.fiyat > 0 && Number.isFinite(options.minimumTryPrice) && row.fiyat < options.minimumTryPrice) {
            errors.push(`implausible_low_try_price:${index}`);
        }
        if (!['TRY', 'EUR', 'USD'].includes(row.paraBirimi)) errors.push(`invalid_currency:${index}`);
        if (index > 0 && sorted[index - 1].tarih2 >= row.tarih1) errors.push(`overlap:${index - 1}:${index}`);
    }
    return { ok: errors.length === 0, errors };
}

function buildOperations(existingRows = [], finalRows = []) {
    const normalizedExisting = existingRows.map(normalizePriceRow);
    const normalizedFinal = finalRows.map(normalizePriceRow);
    const keptIds = new Set(normalizedFinal.filter(row => row.id).map(row => row.id));
    return {
        keep: normalizedExisting.filter(row => keptIds.has(row.id)).map(row => row.id),
        delete: normalizedExisting.filter(row => !keptIds.has(row.id)).map(row => row.id),
        insert: normalizedFinal.filter(row => !row.id).map(row => ({
            tarih1: row.tarih1,
            tarih2: row.tarih2,
            fiyat: row.fiyat,
            paraBirimi: row.paraBirimi,
            reason: row.origin,
            sourceRowId: row.derivedFromRowId,
            actionId: row.actionId,
            sourceIdentity: row.sourceIdentity,
            sourceKind: row.sourceKind
        }))
    };
}

function yearsCoveredByPricePeriod(period = {}) {
    const start = String(period.tarih1 || period.baslangic || '');
    const end = String(period.tarih2 || period.bitis || '');
    if (!isValidIsoDate(start) || !isValidIsoDate(end) || start > end) return [];
    const startYear = Number(start.slice(0, 4));
    const endYear = Number(end.slice(0, 4));
    const years = [];
    for (let year = startYear; year <= endYear; year += 1) years.push(year);
    return years;
}

function sourcePeriodsForPriceEvent(event = {}) {
    return Array.isArray(event.sourcePeriods) && event.sourcePeriods.length
        ? event.sourcePeriods
        : (Array.isArray(event.periods) ? event.periods : []);
}

function uniqueSortedYears(values = []) {
    return [...new Set(values
        .map(Number)
        .filter(year => Number.isInteger(year) && year >= 2000 && year <= 2200))]
        .sort((left, right) => left - right);
}

function fullSeasonCoverage(events = []) {
    const priceYears = uniqueSortedYears(events.flatMap(event =>
        sourcePeriodsForPriceEvent(event).flatMap(yearsCoveredByPricePeriod)
    ));
    const fullSeasonEvidenceYears = uniqueSortedYears(events
        .filter(event => event.sourceKind === 'season_baseline' && event.fullSchedule === true)
        .flatMap(event => {
            const statedYear = Number(event.effectiveYear);
            const periodYears = sourcePeriodsForPriceEvent(event).flatMap(yearsCoveredByPricePeriod);
            if (!Number.isInteger(statedYear)) return periodYears;
            return periodYears.includes(statedYear) ? [statedYear] : [];
        }));
    const known = new Set(fullSeasonEvidenceYears);
    const fullSeasonMissingYears = priceYears.filter(year => !known.has(year));
    return {
        priceYears,
        fullSeasonEvidenceYears,
        fullSeasonMissingYears,
        fullSeasonKnown: priceYears.length > 0 && fullSeasonMissingYears.length === 0
    };
}

function hasSeasonBaseline(events = [], existingRows = []) {
    // Existing site rows prove only that some prices exist; they do not prove
    // that a complete season source was captured. Keep the second argument for
    // backward compatibility, but derive this status solely from source evidence.
    void existingRows;
    return fullSeasonCoverage(events).fullSeasonKnown;
}

module.exports = {
    dateMs,
    addDays,
    subtractCoveredPeriods,
    normalizeSeasonPeriodGaps,
    normalizeSharedBoundaryOverlaps,
    seasonYear,
    scopePricePeriodsToCalendarYear,
    resolveCurrentYear,
    hasCurrentOrFuturePricePeriod,
    pruneHistoricalRowsForSeason,
    overlaps,
    isValidIsoDate,
    normalizePriceRow,
    siteCompatiblePriceRows,
    coalesceAdjacentEqualPriceRows,
    applyPricePeriod,
    sourceTimeMs,
    priceSourceStageRank,
    comparePriceEvents,
    seasonEventEffectiveYear,
    selectLatestSeasonBaselines,
    applyPriceEvents,
    validateSchedule,
    buildOperations,
    yearsCoveredByPricePeriod,
    sourcePeriodsForPriceEvent,
    fullSeasonCoverage,
    hasSeasonBaseline
};
