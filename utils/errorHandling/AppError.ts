export class AppError extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;
  public readonly code?: string;

  constructor(
    message: string,
    statusCode: number = 500,
    isOperational: boolean = true,
    code?: string
  ) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    this.code = code;

    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, code?: string) {
    super(message, 400, true, code);
    this.name = "ValidationError";
  }
}

export class NotFoundError extends AppError {
  constructor(message: string = "Resource not found", code?: string) {
    super(message, 404, true, code);
    this.name = "NotFoundError";
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string = "Unauthorized access", code?: string) {
    super(message, 401, true, code);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string = "Forbidden access", code?: string) {
    super(message, 403, true, code);
    this.name = "ForbiddenError";
  }
}

export class ConflictError extends AppError {
  constructor(message: string, code?: string) {
    super(message, 409, true, code);
    this.name = "ConflictError";
  }
}

export class InternalServerError extends AppError {
  constructor(message: string = "Internal server error", code?: string) {
    super(message, 500, true, code);
    this.name = "InternalServerError";
  }
}

export type RateLimitWindow = "minute" | "day" | "global";

export class RateLimitError extends AppError {
  public readonly retryAfterSeconds: number;
  public readonly window: RateLimitWindow;

  constructor(
    retryAfterSeconds: number,
    window: RateLimitWindow,
    message: string = "Too many requests, please try again later"
  ) {
    super(message, 429, true, "RATE_LIMIT_EXCEEDED");
    this.name = "RateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
    this.window = window;
  }
}

export function isRateLimitError(error: unknown): error is RateLimitError {
  return error instanceof RateLimitError;
}
