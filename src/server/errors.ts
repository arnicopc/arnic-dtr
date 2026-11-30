import { ZodError } from "zod";

export const ERROR_STATUS = {
  VALIDATION: 400,
  QR_INVALID: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  POLICY_DENIED: 403,
  NOTICE_REQUIRED: 403,
  TWO_FACTOR_REQUIRED: 403,
  SELF_VERIFY: 403,
  SELF_APPROVAL: 403,
  NOT_ELIGIBLE: 403,
  NOT_FOUND: 404,
  QR_EXPIRED: 410,
  SESSION_INACTIVE: 409,
  AUTHORITY_EXPIRED: 409,
  OUTSIDE_DUTY_WINDOW: 409,
  INVALID_STATE: 409,
  NONCE_INVALID: 409,
  ACTIVE_SESSION_EXISTS: 409,
  QUICK_REVERSAL_ACK_REQUIRED: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

export function fail(code: ErrorCode, message: string, details?: unknown): never {
  throw new AppError(code, message, details);
}

export type ErrorBody = {
  error: { code: ErrorCode; message: string; details?: unknown };
};

/**
 * What may be logged about an unexpected error. Messages are excluded on purpose: database errors
 * embed query parameters, which can include coordinates, nonce hashes or tokens.
 */
export function safeErrorSummary(err: unknown) {
  const e = err as { name?: string; code?: string; cause?: { code?: string; constraint?: string; table?: string } };
  return {
    name: e?.name ?? typeof err,
    code: e?.code ?? e?.cause?.code ?? null,
    constraint: e?.cause?.constraint ?? null,
    table: e?.cause?.table ?? null,
  };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof AppError) {
    const body: ErrorBody = {
      error: { code: err.code, message: err.message, details: err.details },
    };
    return Response.json(body, { status: err.status });
  }
  if (err instanceof ZodError) {
    const body: ErrorBody = {
      error: {
        code: "VALIDATION",
        message: "Some fields are invalid.",
        details: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
    };
    return Response.json(body, { status: 400 });
  }
  console.error("Unhandled error", safeErrorSummary(err));
  const body: ErrorBody = {
    error: {
      code: "INTERNAL",
      message: "Something went wrong. Please try again.",
    },
  };
  return Response.json(body, { status: 500 });
}
