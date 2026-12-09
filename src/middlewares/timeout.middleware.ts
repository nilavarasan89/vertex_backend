import { Request, Response, NextFunction } from "express";

/**
 * Enforces a maximum execution time on incoming HTTP requests.
 * Prevents hanging connections and socket starvation during heavy PDF operations.
 */
export function requestTimeout(timeoutMs: number = 60000) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        res.status(504).json({
          error: "GatewayTimeout",
          message: `Request timed out after ${Math.round(timeoutMs / 1000)} seconds. Please try again or use background queued processing for large documents.`,
        });
      }
    }, timeoutMs);

    res.on("finish", () => clearTimeout(timer));
    res.on("close", () => clearTimeout(timer));

    next();
  };
}
