import { z } from 'zod';

export class ApiError extends Error {
  constructor(public statusCode: number, public code: string, message: string) {
    super(message);
  }
}

export function demoActionDisabled(message = 'This action is disabled in demo mode') {
  return new ApiError(403, 'DEMO_ACTION_DISABLED', message);
}

export const errorResponse = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export const bearerSecurity = [{ bearerAuth: [] }];
export const idParams = z.object({ id: z.uuid() });

export const textField = (max: number) =>
  z.string().trim().min(1).max(max).refine((value) => !value.includes('\0'), 'Null characters are unsupported');

export function nonEmpty<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.refine((value) => Object.keys(value).length > 0, 'Provide at least one field');
}

const positiveInteger = z.string().regex(/^[1-9][0-9]*$/);
export const paginationQuery = z.strictObject({
  page: positiveInteger.default('1').transform(Number).pipe(z.int().max(100_000)),
  pageSize: positiveInteger.default('20').transform(Number).pipe(z.int().max(100)),
});

type Page = z.output<typeof paginationQuery>;

export function pageResponse<T extends z.ZodType>(item: T) {
  return z.object({
    data: z.array(item),
    pagination: z.object({ page: z.int(), pageSize: z.int(), hasMore: z.boolean() }),
  });
}

export function pageResult<T, U>(rows: T[], { page, pageSize }: Page, serialize: (row: T) => U) {
  return {
    data: rows.slice(0, pageSize).map(serialize),
    pagination: { page, pageSize, hasMore: rows.length > pageSize },
  };
}

export function serializeCreatedAt<T extends { createdAt: Date }>(row: T) {
  const { createdAt, ...fields } = row;
  return { ...fields, createdAt: createdAt.toISOString() };
}
