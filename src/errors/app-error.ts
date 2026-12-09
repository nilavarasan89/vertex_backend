export class AppError extends Error {
  public readonly statusCode: number;
  public readonly errorType: string;

  constructor(statusCode: number, errorType: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.errorType = errorType;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
