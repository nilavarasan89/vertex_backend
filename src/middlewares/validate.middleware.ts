import { Request, Response, NextFunction } from "express";
import { ZodSchema, ZodError } from "zod";

export function validateBody(schema: ZodSchema) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      const error = result.error as ZodError;
      const issues = error.issues.map((i) => ({
        field: i.path.join("."),
        message: i.message,
      }));

      res.status(400).json({
        error: "BadRequest",
        message: "Validation failed",
        errors: issues,
      });
      return;
    }

    req.body = result.data;
    next();
  };
}

export function validateParams(schema: ZodSchema) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.params);

    if (!result.success) {
      const error = result.error as ZodError;
      const issues = error.issues.map((i) => ({
        field: i.path.join("."),
        message: i.message,
      }));

      res.status(400).json({
        error: "BadRequest",
        message: "Invalid parameter format",
        errors: issues,
      });
      return;
    }

    req.params = result.data as any;
    next();
  };
}
