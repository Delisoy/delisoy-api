export type ErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND' | 'VOUCHER_INVALID' | 'EMPTY_BAG' | 'CONFLICT';

export class AppError extends Error {
  constructor(public code: ErrorCode, public http: number, message: string, public details?: unknown[]) {
    super(message);
  }
}

export function errorBody(code: ErrorCode, message: string, details: unknown[] = []) {
  return { error: { code, message, details } };
}
