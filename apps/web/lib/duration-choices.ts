/** Common appointment lengths; the current value is kept even if it is not in the list. */
const COMMON_DURATIONS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300, 360, 480];

export function durationChoices(current?: number | null) {
  const list = [...COMMON_DURATIONS];
  if (current && current % 15 === 0 && current >= 15 && current <= 1440 && !list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}

export function durationLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
