import { z } from 'zod';
export const Id = z.string().uuid();
export const Revision = z.number().int().nonnegative();
export const Ref = z.object({ id: Id, revision: Revision }).strict();
