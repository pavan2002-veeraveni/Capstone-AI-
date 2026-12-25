import type { NextFunction, Request, Response } from "express";

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  // Never leak stack traces, internal paths, or secrets in client error responses.
  const status = typeof (err as { status?: number })?.status === "number" ? (err as { status: number }).status : 500;
  const message = status >= 500 ? "An unexpected internal error occurred" : (err as Error).message || "Bad request";
  if (status >= 500) {
    console.error("[backend-error]", (err as Error)?.message || "unknown error");
  }
  res.status(status).json({ error: message, code: status >= 500 ? "INTERNAL_ERROR" : "REQUEST_ERROR" });
}
