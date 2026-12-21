/** A new random id for a row. Every table uses string ids so two devices never collide when they sync. */
export function newId(): string {
  return crypto.randomUUID()
}

/** Lower-case, dashes for anything that is not a letter or digit: "Chicken thigh (raw)" becomes "chicken-thigh-raw". */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** A stable id for a row that ships with the app, the same on every device: seedId('ing', 'Chicken thigh') is 'ing:chicken-thigh'. */
export function seedId(kind: string, key: string): string {
  return `${kind}:${slug(key)}`
}
