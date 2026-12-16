/** Backend contract: a record id is a positive safe integer written in plain decimal digits. */
export function parseServiceId(value: unknown): number | null {
  const text = typeof value === 'number' ? (Number.isInteger(value) ? String(value) : '') : typeof value === 'string' ? value : '';
  if (!/^[1-9]\d*$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}

/** Service Master editor path, or null when the id is not a valid service id (render no link). */
export function serviceMasterPath(serviceId: unknown, search = ''): string | null {
  const id = parseServiceId(serviceId);
  return id === null ? null : `/service/master/${id}${search}`;
}
