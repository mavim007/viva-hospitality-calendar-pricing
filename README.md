# Viva Hospitality Calendar & Pricing

Reusable JavaScript utilities extracted from the Viva Vista Villas hospitality automation project. Intended for property-management, vacation-rental and booking-system developers.

## Features
- Calendar boundary merging from four quarterly groups, with year, coverage, count and confidence checks.
- Inclusive date-range pricing, shared-boundary normalization, overlap validation and rate overrides.
- Optional TRY minimum-price validation; no company-specific minimum is built into the release.
- No external npm dependencies. This release includes 25 synthetic tests; the original internal core passed 45 local tests before the public adaptation.

## Quick start
Requires Node.js 18 or newer. Download or clone the source, then run:

    npm test

Example:

    const { normalizeSharedBoundaryOverlaps, validateSchedule } = require('./price-schedule');
    const rows = [
      { tarih1: '2030-04-01', tarih2: '2030-04-10', fiyat: 100, paraBirimi: 'EUR' },
      { tarih1: '2030-04-10', tarih2: '2030-04-20', fiyat: 120, paraBirimi: 'EUR' }
    ];
    const { periods, adjustments } = normalizeSharedBoundaryOverlaps(rows);
    console.log(validateSchedule(periods), adjustments);

All example values are fictional. Pricing ranges are inclusive; calendar boundary ranges represent check-in/check-out markers. Shared dates are assigned to the preceding pricing period. Multi-day overlaps require review.

## API overview
- calendar-boundary-merge.js: monthNumber, calendarYearFromSourceTimestamp, mergeCalendarBoundaryGroups.
- price-schedule.js: normalizeSharedBoundaryOverlaps, normalizeSeasonPeriodGaps, subtractCoveredPeriods, applyPricePeriod, validateSchedule, coalesceAdjacentEqualPriceRows, applyPriceEvents, buildOperations and additional helpers.

## Scope and limitations
The calendar parser expects four groups containing three months each; it does not perform OCR. Calendar timestamp year resolution defaults to Europe/Istanbul. Some pricing helpers also use Istanbul time and support TRY, EUR and USD. Review generated reconciliation and historical-row pruning plans before applying changes to production.

This is a library, not a live WhatsApp integration or the complete proprietary platform. No customer records, credentials, private endpoints, production databases or real booking fixtures are intended for inclusion. External adoption is not yet established.

## Maintenance
Report reproducible issues with synthetic data. Proposed changes should include tests and preserve documented date-boundary behavior. Planned work: fuller API reference, configurable date and currency policies, additional edge cases and integration examples.

Maintainer: Viva Vista Villas project team.

## License
ISC. See LICENSE.
