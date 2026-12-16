export class RelayError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

export function asError(error: unknown) {
  if (error instanceof RelayError) return { code: error.code, message: error.message };
  return { code: 'internal', message: 'Relay could not complete the operation.' };
}
