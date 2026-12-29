/**
 * K3: list endpoints return a bare array today and `{ items, pagination }`
 * when called with `?page=`. Views read both shapes through this helper.
 */
export function asList(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
}
