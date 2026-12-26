export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${formatTime(iso)}`;
}

export const STATUS_LABEL: Record<string, string> = {
  present: 'Marked in',
  checked_out: 'Marked out',
  outside_radius: 'Outside radius',
  low_accuracy: 'Low GPS accuracy',
  mock_location: 'Mock location',
};
