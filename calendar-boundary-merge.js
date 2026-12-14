const MONTH_NAME_MAP = new Map([
    ['ocak', 1],
    ['january', 1],
    ['subat', 2],
    ['february', 2],
    ['mart', 3],
    ['march', 3],
    ['nisan', 4],
    ['april', 4],
    ['mayis', 5],
    ['may', 5],
    ['haziran', 6],
    ['june', 6],
    ['temmuz', 7],
    ['july', 7],
    ['agustos', 8],
    ['august', 8],
    ['eylul', 9],
    ['september', 9],
    ['ekim', 10],
    ['october', 10],
    ['kasim', 11],
    ['november', 11],
    ['aralik', 12],
    ['december', 12]
]);

function normalizeAscii(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\u0131/g, 'i')
        .toLowerCase()
        .replace(/[^a-z]/g, '');
}

function monthNumber(value) {
    const numeric = Number(value);
    if (Number.isInteger(numeric) && numeric >= 1 && numeric <= 12) return numeric;
    return MONTH_NAME_MAP.get(normalizeAscii(value)) || null;
}

function isoDate(year, month, day) {
    return [
        String(year).padStart(4, '0'),
        String(month).padStart(2, '0'),
        String(day).padStart(2, '0')
    ].join('-');
}

function dateMs(year, month, day) {
    return Date.UTC(year, month - 1, day);
}

function daysInMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function normalizeCalendarYear(value) {
    const year = Number(value);
    return Number.isInteger(year) && year >= 2020 && year <= 2100
        ? year
        : null;
}

function calendarYearFromSourceTimestamp(value, timeZone = 'Europe/Istanbul') {
    let timestampMs = Number(value);
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) return null;
    if (timestampMs < 100000000000) timestampMs *= 1000;
    const sourceDate = new Date(timestampMs);
    if (!Number.isFinite(sourceDate.getTime())) return null;
    try {
        return normalizeCalendarYear(new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric'
        }).format(sourceDate));
    } catch (_) {
        return null;
    }
}

function fail(reason, details = {}) {
    return {
        ok: false,
        reason,
        ranges: [],
        ...details
    };
}

function everyDateBetween(startAt, endAt, predicate) {
    for (let at = startAt + 86400000; at < endAt; at += 86400000) {
        if (!predicate(at)) return false;
    }
    return true;
}

function mergeCalendarBoundaryGroups(groupEntries, options = {}) {
    if (!Array.isArray(groupEntries) || groupEntries.length !== 4) {
        return fail('calendar_group_count_invalid');
    }

    const printedYearVotes = [];
    const weekdayAnchors = [];
    const villaVotes = [];
    const physical = [];
    const highlighted = [];
    const seenMonths = new Set();
    let minimumConfidence = 1;
    let highlightedMonthCount = 0;

    for (const entry of groupEntries) {
        const result = entry && entry.result || {};
        const expectedMonths = Array.isArray(entry && entry.expectedMonths)
            ? entry.expectedMonths.map(monthNumber).filter(Boolean)
            : [];
        if (
            expectedMonths.length !== 3
            || result.layout_supported !== true
            || result.all_boundaries_complete !== true
            || result.truncated === true
            || !Array.isArray(result.months)
            || result.months.length !== 3
        ) {
            return fail('calendar_group_incomplete');
        }

        const reportedDetected = Number(result.boundary_count_detected);
        const reportedPhysical = Number(result.boundary_count_extracted);
        let extractedPhysical = 0;
        for (const monthResult of result.months) {
            const month = monthNumber(monthResult.month_number || monthResult.month);
            if (!month || !expectedMonths.includes(month) || seenMonths.has(month)) {
                return fail('calendar_month_identity_invalid');
            }
            seenMonths.add(month);
            const boundaries = Array.isArray(monthResult.boundaries)
                ? monthResult.boundaries
                : [];
            const hasHighlightedDays = Array.isArray(monthResult.highlighted_days);
            if (hasHighlightedDays) {
                highlightedMonthCount += 1;
                const seenHighlightedDays = new Set();
                for (const highlightedDayValue of monthResult.highlighted_days) {
                    const highlightedDay = Number(highlightedDayValue);
                    if (
                        !Number.isInteger(highlightedDay)
                        || highlightedDay < 1
                        || highlightedDay > 31
                        || seenHighlightedDays.has(highlightedDay)
                    ) {
                        return fail('calendar_highlighted_days_invalid');
                    }
                    seenHighlightedDays.add(highlightedDay);
                    highlighted.push({ month, day: highlightedDay });
                }
            }
            const dayOneWeekday = Number(monthResult.day_one_weekday);
            if (Number.isInteger(dayOneWeekday) && dayOneWeekday >= 1 && dayOneWeekday <= 7) {
                weekdayAnchors.push({ month, weekday: dayOneWeekday });
            }
            const seenDays = new Set();
            for (const boundary of boundaries) {
                const day = Number(boundary && boundary.day);
                const confidence = Number(boundary && boundary.confidence);
                const shape = String(boundary && boundary.shape || '').toLowerCase();
                if (
                    !Number.isInteger(day)
                    || day < 1
                    || day > 31
                    || seenDays.has(day)
                    || !Number.isFinite(confidence)
                    || confidence < (hasHighlightedDays ? 0.6 : 0.9)
                    || !['slash', 'x', 'edge'].includes(shape)
                    || typeof boundary.occupied_before !== 'boolean'
                    || typeof boundary.occupied_after !== 'boolean'
                ) {
                    return fail('calendar_boundary_invalid');
                }
                seenDays.add(day);
                extractedPhysical += 1;
                minimumConfidence = Math.min(minimumConfidence, confidence);
                physical.push({
                    month,
                    day,
                    shape,
                    kind: String(boundary.kind || '').toLowerCase(),
                    occupiedBefore: boundary.occupied_before === true,
                    occupiedAfter: boundary.occupied_after === true,
                    confidence
                });
            }
        }
        if (
            !Number.isInteger(reportedDetected)
            || !Number.isInteger(reportedPhysical)
            || reportedDetected !== extractedPhysical
            || reportedPhysical !== extractedPhysical
        ) {
            return fail('calendar_boundary_count_mismatch');
        }

        const year = Number(result.calendar_year);
        const yearSource = String(result.year_source || '').toLowerCase();
        const yearConfidence = Number(result.year_confidence);
        if (
            Number.isInteger(year)
            && year >= 2020
            && year <= 2100
            && yearSource === 'printed'
            && Number.isFinite(yearConfidence)
            && yearConfidence >= 0.98
        ) {
            printedYearVotes.push(year);
        }
        const villaLabel = String(result.villa_label || '').trim();
        const villaConfidence = Number(result.villa_confidence);
        if (villaLabel && Number.isFinite(villaConfidence) && villaConfidence >= 0.8) {
            villaVotes.push(villaLabel);
        }
    }

    if (seenMonths.size !== 12) {
        return fail('calendar_month_coverage_incomplete');
    }
    if (highlightedMonthCount !== 0 && highlightedMonthCount !== 12) {
        return fail('calendar_highlighted_month_coverage_incomplete');
    }

    const sourceYear = normalizeCalendarYear(options.sourceYear);
    if (!sourceYear) {
        return fail('calendar_source_year_missing');
    }
    if (options.declaredYearConflict === true) {
        return fail('calendar_declared_year_ambiguous', { sourceYear });
    }
    const declaredYear = normalizeCalendarYear(options.declaredYear);
    if (declaredYear && declaredYear !== sourceYear) {
        return fail('calendar_declared_year_conflict', {
            sourceYear,
            declaredYear
        });
    }

    const candidateYears = Array.isArray(options.candidateYears)
        ? [...new Set(options.candidateYears.map(Number).filter(year => Number.isInteger(year) && year >= 2020 && year <= 2100))]
        : [];
    const uniquePrintedYears = [...new Set(printedYearVotes)];
    if (uniquePrintedYears.length > 1) {
        return fail('calendar_printed_year_conflict', { printedYearVotes });
    }
    if (uniquePrintedYears.length === 1 && uniquePrintedYears[0] !== sourceYear) {
        return fail('calendar_printed_year_source_conflict', {
            sourceYear,
            printedYear: uniquePrintedYears[0],
            printedYearVotes
        });
    }
    const candidates = [...new Set([sourceYear, ...candidateYears])];
    const yearScores = candidates.map(year => ({
        year,
        matches: weekdayAnchors.filter(anchor => {
            const jsWeekday = new Date(Date.UTC(year, anchor.month - 1, 1)).getUTCDay();
            const mondayFirst = jsWeekday === 0 ? 7 : jsWeekday;
            return mondayFirst === anchor.weekday;
        }).length
    })).sort((left, right) => right.matches - left.matches);
    const year = sourceYear;
    const highlightedAt = new Set();
    for (const day of highlighted) {
        if (day.day > daysInMonth(year, day.month)) {
            return fail('calendar_highlighted_day_out_of_range');
        }
        highlightedAt.add(dateMs(year, day.month, day.day));
    }
    const sourceYearScore = yearScores.find(item => item.year === sourceYear) || {
        year: sourceYear,
        matches: 0
    };
    for (const boundary of physical) {
        if (boundary.day > daysInMonth(year, boundary.month)) {
            return fail('calendar_boundary_day_out_of_range');
        }
        boundary.at = dateMs(year, boundary.month, boundary.day);
    }
    physical.sort((left, right) => left.at - right.at);

    for (let index = 1; index < physical.length; index += 1) {
        if (physical[index].at === physical[index - 1].at) {
            return fail('calendar_duplicate_physical_boundary');
        }
    }

    const sharedConventionEvidence = highlightedMonthCount === 0
        ? physical.filter((boundary, index) => {
            const next = physical[index + 1] || null;
            const nextGap = next ? Math.round((next.at - boundary.at) / 86400000) : null;
            return boundary.shape === 'x'
                && Number.isInteger(nextGap)
                && nextGap > 1
                && (
                    boundary.kind === 'shared'
                    || (boundary.occupiedBefore && boundary.occupiedAfter)
                );
        }).length
        : 0;
    const sharedXConvention = sharedConventionEvidence >= 2;
    const logical = [];
    for (let index = 0; index < physical.length; index += 1) {
        const boundary = physical[index];
        const previous = physical[index - 1] || null;
        const next = physical[index + 1] || null;
        const previousGap = previous
            ? Math.round((boundary.at - previous.at) / 86400000)
            : null;
        const nextGap = next ? Math.round((next.at - boundary.at) / 86400000) : null;
        const shared = highlightedMonthCount === 12
            ? previousGap !== 1
                && nextGap !== 1
                && highlightedAt.has(boundary.at - 86400000)
                && highlightedAt.has(boundary.at + 86400000)
            : boundary.shape === 'x'
                && Number.isInteger(nextGap)
                && nextGap > 1
                && (
                    boundary.kind === 'shared'
                    || (boundary.occupiedBefore && boundary.occupiedAfter)
                    || sharedXConvention
                );
        logical.push(boundary);
        if (shared) logical.push(boundary);
    }

    if (!logical.length || logical.length % 2 !== 0) {
        return fail('calendar_logical_boundary_count_invalid', {
            physicalBoundaryCount: physical.length,
            logicalBoundaryCount: logical.length
        });
    }

    const ranges = [];
    const seenRanges = new Set();
    for (let index = 0; index < logical.length; index += 2) {
        const start = logical[index];
        const end = logical[index + 1];
        if (!end || end.at <= start.at) {
            return fail('calendar_range_order_invalid');
        }
        const startIso = isoDate(year, start.month, start.day);
        const endIso = isoDate(year, end.month, end.day);
        const key = `${startIso}|${endIso}`;
        if (seenRanges.has(key)) {
            return fail('calendar_duplicate_range');
        }
        seenRanges.add(key);
        if (
            highlightedMonthCount === 12
            && !everyDateBetween(start.at, end.at, at => highlightedAt.has(at))
        ) {
            return fail('calendar_range_contains_unhighlighted_day', {
                start: startIso,
                end: endIso
            });
        }
        ranges.push({
            baslangic: startIso,
            bitis: endIso,
            durum: 'dolu',
            guven_skoru: Math.min(start.confidence, end.confidence),
            kanit: `${startIso} ve ${endIso} sinir isaretleri dogrulandi`
        });
    }

    if (highlightedMonthCount === 12) {
        const uncoveredHighlightedDay = [...highlightedAt].find(at => !ranges.some(range => {
            const startAt = Date.parse(`${range.baslangic}T00:00:00.000Z`);
            const endAt = Date.parse(`${range.bitis}T00:00:00.000Z`);
            return at >= startAt && at <= endAt;
        }));
        if (uncoveredHighlightedDay) {
            return fail('calendar_highlighted_day_uncovered', {
                date: new Date(uncoveredHighlightedDay).toISOString().slice(0, 10)
            });
        }
    }

    const uniqueVillaVotes = [...new Set(villaVotes.map(normalizeAscii).filter(Boolean))];
    if (uniqueVillaVotes.length > 1) {
        return fail('calendar_villa_labels_conflict', { villaVotes });
    }
    const villaLabel = villaVotes[0] || null;
    const confirmedVilla = String(options.confirmedVilla || '').trim();
    const requestedVilla = String(options.requestedVilla || '').trim();

    return {
        ok: true,
        reason: 'calendar_boundaries_merged',
        year,
        yearSource: 'whatsapp_message_timestamp',
        weekdayAnchorCount: weekdayAnchors.length,
        weekdayMatchCount: sourceYearScore.matches,
        yearScores,
        villa: confirmedVilla || requestedVilla || villaLabel,
        villaLabel,
        validationStrategy: highlightedMonthCount === 12
            ? 'annual_3x4_v2'
            : 'annual_3x4_v1',
        physicalBoundaryCount: physical.length,
        logicalBoundaryCount: logical.length,
        highlightedDayCount: highlightedAt.size,
        highlightedDaysVerified: highlightedMonthCount === 12,
        minimumConfidence,
        ranges
    };
}

module.exports = {
    calendarYearFromSourceTimestamp,
    mergeCalendarBoundaryGroups,
    monthNumber
};
