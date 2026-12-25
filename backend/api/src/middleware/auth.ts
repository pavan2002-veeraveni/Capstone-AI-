import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { store } from "../config/store";

export interface JwtPayload {
  sub: string;
  tenantId: string;
  tenantSlug: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
}

declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, env.jwtSecret, { expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"] });
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Authentication required", code: "UNAUTHORIZED" });
    return;
  }
  const token = header.slice(7).trim();
  try {
    const decoded = jwt.verify(token, env.jwtSecret) as JwtPayload;
    const user = store.users.get(decoded.sub);
    if (!user || !user.isActive || user.tenantId !== decoded.tenantId) {
      res.status(401).json({ error: "Invalid session", code: "UNAUTHORIZED" });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token", code: "INVALID_TOKEN" });
  }
}

export function requirePermission(permission: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Authentication required", code: "UNAUTHORIZED" });
      return;
    }
    if (req.user.roles.includes("admin") || req.user.permissions.includes(permission)) {
      next();
      return;
    }
    store.recordAudit({
      tenantId: req.user.tenantId,
      userId: req.user.sub,
      eventType: "rbac_denied",
      payload: { path: req.path, method: req.method, requiredPermission: permission },
    });
    res.status(403).json({
      error: `Missing required permission: ${permission}`,
      code: "FORBIDDEN",
    });
  };
}
