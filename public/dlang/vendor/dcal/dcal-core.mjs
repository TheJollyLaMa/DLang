// Adapted from TheJollyLaMa/DecentBusking js/dbusk-calendar-core.mjs at
// f3e82ae (public DecentCalendar widget, PRs #518/#519/#523). Apache-2.0; see
// LICENSE and NOTICE in this directory. Canopy changes: UTC civil days instead
// of America/New_York, and only the generic range/interval/lane helpers; the
// radio, booking, receipt and wallet-personal layers are not included.
// Copied unchanged into DLang from TheJollyLaMa/DecentCanopy
// scripts/vendor/busking/dcal-core.mjs at ba97ff75.

export const utcDate = value => new Date(value).toISOString().slice(0, 10);
export function addDays(key, count) {
  const date = new Date(`${key}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
const dayStart = date => `${date}T00:00:00.000Z`;

// Monday-first weeks, like the Busking widget. Month mode spans whole weeks.
export function calendarRange(anchor, mode = 'month') {
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(anchor || '')) throw new Error('Choose a calendar date');
  const first = mode === 'month' ? `${anchor.slice(0, 7)}-01` : anchor;
  if (!Number.isFinite(Date.parse(`${first}T12:00:00Z`)) || new Date(`${first}T12:00:00Z`).toISOString().slice(0, 10) !== first) {
    throw new Error('Invalid calendar date');
  }
  const weekday = new Date(`${first}T12:00:00Z`).getUTCDay();
  const startDate = addDays(first, -(weekday + 6) % 7);
  let count = 7;
  if (mode === 'month') {
    const next = new Date(`${first}T12:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    count = Math.ceil((Date.parse(next) - Date.parse(`${startDate}T12:00:00Z`)) / 86400000 / 7) * 7;
  }
  const dates = Array.from({ length: count }, (_, i) => addDays(startDate, i));
  return { dates, timeZone: 'UTC', start: dayStart(startDate), end: dayStart(addDays(startDate, count)) };
}

export const overlaps = (event, range) => Date.parse(event.startUtc) < Date.parse(range.end) &&
  Date.parse(event.endUtc) > Date.parse(range.start);
export const validInterval = event => Boolean(event?.id && event.title && Number.isFinite(Date.parse(event.startUtc)) &&
  Date.parse(event.endUtc) > Date.parse(event.startUtc));

// Multi-day entries render as bars across a week row; lanes avoid overlap.
export function intervalSegments(events, dates) {
  const range = { start: dayStart(dates[0]), end: dayStart(addDays(dates.at(-1), 1)) };
  const lanes = [];
  return events.filter(event => event.interval && overlaps(event, range)).map(event => {
    const start = Math.max(0, dates.indexOf(utcDate(Date.parse(event.startUtc))));
    const last = utcDate(Date.parse(event.endUtc) - 1);
    const end = last > dates.at(-1) ? dates.length : dates.indexOf(last) + 1;
    let lane = lanes.findIndex(items => items.every(item => item.end <= start || item.start >= end));
    if (lane < 0) { lane = lanes.length; lanes.push([]); }
    lanes[lane].push({ start, end });
    return { event, start, end, lane, before: Date.parse(event.startUtc) < Date.parse(range.start),
      after: Date.parse(event.endUtc) > Date.parse(range.end) };
  });
}

export function dayEvents(events, date) {
  const range = { start: dayStart(date), end: dayStart(addDays(date, 1)) };
  return events.filter(event => !event.interval && overlaps(event, range))
    .sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}
