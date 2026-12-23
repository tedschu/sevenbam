import type { DayIndex, TimeOfDay } from './geo';

type VenueEvent = { date_time: string; time_zone: string | null };

/** Calendar keys use the venue's civil date. Untagged time zones use device time. */
export function matchDayKey(event: VenueEvent) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: event.time_zone ?? undefined,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(event.date_time));
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function matchesVenueTime(event: VenueEvent, filters: { days: DayIndex[]; times: TimeOfDay[] }) {
  if (filters.days.length) {
    // Parse the calendar key as UTC so the device cannot shift it to another day.
    const day = new Date(matchDayKey(event)).getUTCDay() as DayIndex;
    if (!filters.days.includes(day)) return false;
  }
  if (!filters.times.length) return true;
  const hour = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: event.time_zone ?? undefined, hour: '2-digit', hourCycle: 'h23',
  }).format(new Date(event.date_time)));
  return filters.times.includes(hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening');
}
