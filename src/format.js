export function formatName(name) {
  return String(name)
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
