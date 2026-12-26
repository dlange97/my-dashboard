/**
 * Event times: the API stores and answers instants (UTC); forms and calendars show the device's local
 * time. A value sent without a zone would be read as UTC and come back shifted.
 */
const pad = (n: number): string => String(n).padStart(2, "0");

export function localParts(value: string | null | undefined): { date: string; time: string } {
  const at = value ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) return { date: "", time: "" };
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

/** Local date ("YYYY-MM-DD") and time ("HH:mm") to an instant. Unreadable input is sent as typed (the API answers 422). */
export function toInstant(date: string, time: string): string {
  const day = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date.trim());
  const clock = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!day || !clock) return `${date}T${time}:00`;
  const [year, month, dayOfMonth] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const [hours, minutes] = [Number(clock[1]), Number(clock[2])];
  if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31 || hours > 23 || minutes > 59) {
    return `${date}T${time}:00`;
  }
  return new Date(year, month - 1, dayOfMonth, hours, minutes).toISOString();
}
