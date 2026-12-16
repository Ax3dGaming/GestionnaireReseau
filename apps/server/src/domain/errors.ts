export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode = 400, code = 'APP_ERROR') {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(message, 404, 'NOT_FOUND');
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, 409, 'CONFLICT');
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentification requise.') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Accès refusé.') {
    super(message, 403, 'FORBIDDEN');
  }
}

export class DeviceError extends AppError {
  constructor(message: string, statusCode = 502, code = 'DEVICE_ERROR') {
    super(message, statusCode, code);
  }
}

export class TransportError extends DeviceError {
  constructor(message: string) {
    super(message, 502, 'TRANSPORT_ERROR');
  }
}

export class LoginError extends DeviceError {
  constructor(message: string) {
    super(message, 401, 'DEVICE_LOGIN_ERROR');
  }
}

export class CommandTimeoutError extends DeviceError {
  readonly partial: string;

  constructor(message: string, partial = '') {
    super(message, 504, 'COMMAND_TIMEOUT');
    this.partial = partial;
  }
}
