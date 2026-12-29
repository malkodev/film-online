export const normalize = (s) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// «45» это 45-я минута, «12:30» минуты и секунды, «1:12:30» с часами. Возвращает секунды или null.
export function parseMoment(input) {
  const parts = String(input).trim().split(/\s*[:.,\s]\s*/);
  if (parts.length > 3 || !parts.every((p) => /^\d{1,3}$/.test(p)) || parts.slice(1).some((p) => p > 59)) return null;
  const [a, b = 0, c = 0] = parts.map(Number);
  return parts.length === 3 ? a * 3600 + b * 60 + c : a * 60 + b;
}
