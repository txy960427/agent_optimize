/** 默认走同源 /api。拆进程或反代到其他源时，用 VITE_API_BASE_URL 指向 API 根（不含路径）。 */
export function apiUrl(path: string): string {
  const base = String(import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}
