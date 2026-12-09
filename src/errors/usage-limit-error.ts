import { AppError } from "./app-error";

export class UsageLimitError extends AppError {
  public readonly code: string = "USAGE_LIMIT_REACHED";
  public readonly limitType: string;
  public readonly used: number;
  public readonly limit: number;
  public readonly resetAt: string;
  public readonly upgradeAvailable: boolean;

  constructor(details: {
    message: string;
    limitType: string;
    used: number;
    limit: number;
    resetAt: string;
    upgradeAvailable: boolean;
  }) {
    super(429, "USAGE_LIMIT_REACHED", details.message);
    this.limitType = details.limitType;
    this.used = details.used;
    this.limit = details.limit;
    this.resetAt = details.resetAt;
    this.upgradeAvailable = details.upgradeAvailable;
  }
}
