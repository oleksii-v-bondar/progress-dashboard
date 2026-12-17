import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { Phase, phaseOn } from '../../gym/logic';
import { UUID_RE } from '../../gym/validate';

export const ah =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res, next).catch(next);
  };

export const notFound = (res: Response) => res.status(404).json({ error: 'not found' });

export function requireUuidParams(router: Router, ...names: string[]) {
  for (const name of names) {
    router.param(name, (_req, res, next, value) => (UUID_RE.test(String(value)) ? next() : notFound(res)));
  }
}

export const toNum = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** YYYY-MM-DD in the server's local timezone. */
export function localDate(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// node-postgres returns DATE columns as a Date at local midnight.
export const dateStr = (v: Date | string): string => (typeof v === 'string' ? v.slice(0, 10) : localDate(v));

export function currentPhase(plan: { periodized: boolean; cycle_start: Date | string | null }): Phase | null {
  return plan.periodized && plan.cycle_start ? phaseOn(dateStr(plan.cycle_start), localDate()) : null;
}
