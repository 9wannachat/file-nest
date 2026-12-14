// Types for root-sql.mjs (imported by the Worker tests).
export const TEMP_PASSWORD_TTL_MS: number;
export function generateTempPassword(): string;
export function normalizeRootEmail(email: unknown): string;
export function rootInitSql(o: { email: string; password: string; now: number; iterations?: number; quotaBytes?: number }): Promise<{ id: string; expiresAt: number; statements: string[] }>;
export function rootRecoverSql(o: { email: string; password: string; now: number; iterations?: number }): Promise<{ expiresAt: number; statements: string[] }>;
