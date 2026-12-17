/** Error codes a connector may raise. Each maps to a short message a user can read in the chat. */
export const ERROR_CODES = ['NO_PERMISSION', 'NOT_FOUND', 'INVALID_INPUT', 'UPSTREAM_FAILED', 'OVERLOADED'] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  NO_PERMISSION: 'Bạn không có quyền thực hiện việc này.',
  NOT_FOUND: 'Không tìm thấy dữ liệu được yêu cầu.',
  INVALID_INPUT: 'Thông tin gửi lên không hợp lệ.',
  UPSTREAM_FAILED: 'Hệ thống nguồn đang lỗi, vui lòng thử lại sau.',
  OVERLOADED: 'Hệ thống đang bận, vui lòng thử lại sau ít phút.',
};

const GENERIC_MESSAGE = 'Đã có lỗi khi xử lý yêu cầu.';

/**
 * An error whose message is safe to show to the user. A connector throws it on purpose;
 * any other error is treated as unexpected and its message is never shown.
 */
export class HubError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message?: string) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = 'HubError';
    this.code = code;
  }
}

/** The outcome recorded in the audit log and the text returned to the client. */
export interface ErrorOutcome {
  code: ErrorCode | 'INTERNAL';
  message: string;
}

export function describeError(err: unknown): ErrorOutcome {
  if (err instanceof HubError) return { code: err.code, message: err.message };
  return { code: 'INTERNAL', message: GENERIC_MESSAGE };
}
