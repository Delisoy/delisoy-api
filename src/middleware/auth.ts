import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors';

export interface Identity {
  subject: string;
  role: 'user' | 'admin' | 'guest';
}
declare global {
  namespace Express {
    interface Locals {
      identity?: Identity;
    }
  }
}

// ponytail: no identity provider selected; upstream verified auth middleware must populate res.locals.identity.
// Never derive identity/role from client-supplied headers or body.
export const requireUser: RequestHandler = (_req, res, next) => {
  const identity = res.locals.identity;
  if (
    !identity ||
    typeof identity.subject !== 'string' ||
    !identity.subject.trim() ||
    identity.subject.length > 200 ||
    !['user', 'admin'].includes(identity.role)
  )
    return next(new AppError('UNAUTHORIZED', 401));
  next();
};

// Customers may order without an account; a guest cookie identifies their device.
export const requireCustomer: RequestHandler = (_req, res, next) => {
  const identity = res.locals.identity;
  if (
    !identity ||
    typeof identity.subject !== 'string' ||
    !identity.subject.trim() ||
    identity.subject.length > 200 ||
    !['user', 'admin', 'guest'].includes(identity.role)
  )
    return next(new AppError('UNAUTHORIZED', 401));
  next();
};

export const requireAdmin: RequestHandler = (req, res, next) => {
  requireUser(req, res, (error) => {
    if (error) return next(error);
    if (res.locals.identity?.role !== 'admin')
      return next(new AppError('FORBIDDEN', 403));
    next();
  });
};
