export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'VOUCHER_INVALID'
  | 'EMPTY_BAG'
  | 'CONFLICT'
  | 'INTERNAL_ERROR';

const messages: Record<ErrorCode, string> = {
  UNAUTHORIZED: 'Authentication required.',
  FORBIDDEN: 'Admin access required.',
  VALIDATION_ERROR: 'Please check your request and try again.',
  NOT_FOUND: 'The requested resource could not be found.',
  VOUCHER_INVALID: 'This voucher is invalid or unavailable for this order.',
  EMPTY_BAG: 'Your bag is empty.',
  CONFLICT: 'This action cannot be completed in the current state.',
  INTERNAL_ERROR: 'Something went wrong. Please try again later.',
};

export const errorMessage = (code: ErrorCode) => messages[code];

export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    public http: number,
    message = errorMessage(code),
    public details?: unknown[],
  ) {
    super(message);
  }
}

export function errorBody(
  code: ErrorCode,
  message: string,
  details: unknown[] = [],
) {
  return { error: { code, message, details } };
}
