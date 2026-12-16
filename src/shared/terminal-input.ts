export function cleanClipboard(text: string) {
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

export function multipleLines(text: string) {
  return /[\r\n]/.test(text);
}
