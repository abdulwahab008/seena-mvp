import { z } from 'zod';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date').or(z.literal(''));
const optional = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters`);

/** The staff details anyone managing staff may change. The CNIC is not here: it stays as registered. */
export const staffDetailsSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter their name').max(200),
  fullNameUr: optional(200),
  gender: z.enum(['male', 'female', 'other']),
  dob: date,
  doj: date,
  contractType: z.enum(['permanent', 'contractual', 'visiting']),
  designationId: z.string().uuid().or(z.literal('')),
  departmentId: z.string().uuid().or(z.literal('')),
  mobile: optional(25),
  altMobile: optional(25),
  address: optional(300),
  emergencyContact: optional(200),
  /** Their role is not a teaching one, but they take classes: they appear in the teacher lists. */
  alsoTeaches: z.boolean(),
});
export type StaffDetails = z.infer<typeof staffDetailsSchema>;
