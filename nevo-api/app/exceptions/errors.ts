export class ValidationError extends Error {
  readonly code = 'VALIDATION_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class ConflictError extends Error {
  readonly code = 'CONFLICT';
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export class NoAvailabilityError extends Error {
  readonly code = 'NO_AVAILABILITY';
  constructor(message: string) {
    super(message);
    this.name = 'NoAvailabilityError';
  }
}
