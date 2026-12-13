/**
 * Form and input rules for the hostel.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';
import { tuuid, tint, toptUuid, tbool, tdate, toptDate, toptText, trupees } from './common';

// FR-Q01
const roomTypeEnum = z.enum(['single', 'double', 'triple', 'quad', 'dorm'], { message: 'Choose a room type' });
// Hostel fees are priced by room type, so a "single" room with three beds would bill three students the single rate.
const ROOM_TYPE_BEDS = { single: 1, double: 2, triple: 3, quad: 4 } as const;
const bedsFitRoomType = (beds: number, type: z.infer<typeof roomTypeEnum>) => type === 'dorm' || ROOM_TYPE_BEDS[type] === beds;
const BEDS_MISMATCH = { message: 'Beds per room must match the room type (single 1, double 2, triple 3, quad 4; a dorm can have any number)' };
// A blank "beds per room" follows the room type, so only a dorm needs the number typed.
const bedsFromType = (v: unknown) => {
  const o = v as Record<string, unknown>;
  const type = o?.roomType as keyof typeof ROOM_TYPE_BEDS | undefined;
  return o && !String(o.bedsPerRoom ?? '').trim() && type && type in ROOM_TYPE_BEDS ? { ...o, bedsPerRoom: String(ROOM_TYPE_BEDS[type]) } : v;
};
export const hostelBlockSchema = z.preprocess(bedsFromType, z.object({
  campusId: tuuid,
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, 'Code is 1 to 6 letters or digits'),
  name: z.string().trim().min(1, 'Enter a block name').max(80),
  gender: z.enum(['male', 'female'], { message: 'Choose boys or girls' }),
  rooms: tint('Number of rooms', 1, 400),
  bedsPerRoom: tint('Beds per room', 1, 40),
  roomsPerFloor: tint('Rooms per floor', 1, 99).optional().or(z.literal('').transform(() => undefined)),
  roomType: roomTypeEnum,
  wardenStaffId: toptUuid,
}).refine((v) => bedsFitRoomType(v.bedsPerRoom, v.roomType), BEDS_MISMATCH));
export const hostelRoomUpdateSchema = z.object({
  roomId: tuuid,
  bedCount: tint('Bed count', 1, 40),
  roomType: roomTypeEnum,
  status: z.enum(['in_service', 'out_of_service']),
}).refine((v) => bedsFitRoomType(v.bedCount, v.roomType), BEDS_MISMATCH);
export const hostelAddRoomSchema = z.object({
  blockId: tuuid,
  roomNo: z.string().trim().regex(/^[A-Za-z0-9]{1,8}$/, 'Room number is letters and digits'),
  bedCount: tint('Bed count', 1, 40),
  roomType: roomTypeEnum,
  floor: tint('Floor', 0, 30).optional().or(z.literal('').transform(() => undefined)),
}).refine((v) => bedsFitRoomType(v.bedCount, v.roomType), BEDS_MISMATCH);
export const hostelBlockUpdateSchema = z.object({ blockId: tuuid, name: z.string().trim().min(1).max(80), wardenStaffId: toptUuid, active: tbool });
// FR-Q02
export const hostelAllocateSchema = z.object({
  grNumber: z.string().trim().min(1, 'Enter the GR number').max(40),
  bedCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}-[A-Z0-9]{1,8}-B\d{1,2}$/, 'Bed code looks like IQ-105-B3'),
  from: tdate,
  to: toptDate,
  reason: toptText(300),
});
// FR-Q03
const tlocal = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose a date and time');
export const issueGatePassSchema = z
  .object({
    grNumber: z.string().trim().min(1, 'Enter the GR number').max(40),
    purpose: z.string().trim().min(3, 'Enter the purpose').max(200),
    destination: toptText(200),
    departsAt: tlocal,
    expectedBackAt: tlocal,
    collectorName: z.string().trim().min(2, 'Enter the name of the person collecting').max(120),
    collectorCnic: z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, 'CNIC must be 13 digits, e.g. 35202-1234567-1'),
    overrideReason: toptText(500),
  })
  .refine((v) => v.expectedBackAt > v.departsAt, { message: 'The return time must be after the departure', path: ['expectedBackAt'] });
export const cancelGatePassSchema = z.object({ passId: tuuid, reason: z.string().trim().min(5, 'Give a reason').max(300) });
// FR-Q04
export const visitorEntrySchema = z.object({
  studentId: tuuid,
  visitId: tuuid,
  visitorName: z.string().trim().min(2, 'Enter the visitor\'s name').max(120),
  visitorCnic: z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, 'CNIC must be 13 digits, e.g. 35202-1234567-1'),
  relationship: toptText(60),
  phone: toptText(20),
  photoPath: toptText(300),
});
export const hostelSettingsSchema = z.object({
  visitingClose: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
  retentionDays: tint('Retention days', 7, 3650),
  messNoticeHours: tint('Notice hours', 0, 720),
});
// FR-Q05
const messSlot = z.object({
  day: z.number().int().min(1).max(7),
  meal: z.enum(['breakfast', 'lunch', 'dinner']),
  items: z.string().trim().max(300),
  items_ur: z.string().trim().max(300).optional(),
});
export const saveMessMenuSchema = z.object({
  campusId: tuuid,
  weekStart: tdate,
  slots: z.string().transform((v, ctx) => {
    try {
      return z.array(messSlot).max(21).parse(JSON.parse(v));
    } catch {
      ctx.addIssue({ code: 'custom', message: 'The menu could not be read' });
      return z.NEVER;
    }
  }),
});
export const publishMessMenuSchema = z.object({ campusId: tuuid, weekStart: tdate });
// FR-Q06
export const hostelTariffSchema = z.object({
  campusId: tuuid,
  roomType: z.enum(['single', 'double', 'triple', 'quad', 'dorm'], { message: 'Choose a room type' }),
  monthly: trupees('Monthly room fee'),
  messRate: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Enter the mess rate per day in rupees').transform(Number),
  deposit: z.string().trim().regex(/^\d+(\.\d{1,2})?$/, 'Enter the deposit in rupees (0 for none)').transform(Number),
  effectiveFrom: tdate,
});
export const postHostelChargesSchema = z.object({ month: tdate });
export const hostelDepositRefundSchema = z.object({ depositId: tuuid, voucherNo: z.string().trim().min(3, 'Enter the refund voucher number').max(40) });
