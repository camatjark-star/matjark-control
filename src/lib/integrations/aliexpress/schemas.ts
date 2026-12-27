export function requiredString(value: unknown, field: string) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`ALIEXPRESS_INPUT_INVALID_${field.toUpperCase()}`);
  return value.trim();
}

export function positiveInteger(value: unknown, field: string) {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) throw new Error(`ALIEXPRESS_INPUT_INVALID_${field.toUpperCase()}`);
  return value;
}
