/**
 * Form and input rules for transport.
 *
 * One file per module of the app, so a screen downloads only the rules for its own forms. A rule
 * used by more than one module lives in ./common. See docs/architecture.md, "What the browser downloads".
 */
import { z } from 'zod';
import './error-map';
import { tuuid, tbool, trupees, tdate, toptText, toptUuid, tint, toptDate } from './common';

const toptTime = z.string().optional().transform((v) => (v && v.length > 0 ? v : undefined)).pipe(z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM').optional());
const toptNumber = (label: string) =>
  z.string().optional().transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)).pipe(z.string().regex(/^-?\d+(\.\d+)?$/, `Enter a valid ${label}`).transform(Number).optional());

// FR-P01
export const transportRouteSchema = z.object({
  campusId: tuuid,
  code: z.string().trim().toUpperCase().min(1, 'Enter a route code').max(20),
  name: z.string().trim().min(1, 'Enter a route name').max(120),
  shift: z.enum(['morning', 'afternoon'], { message: 'Choose a shift' }),
  active: tbool,
});
export const fareSlabSchema = z.object({
  campusId: tuuid,
  code: z.string().trim().toUpperCase().min(1, 'Enter a slab code').max(20),
  name: z.string().trim().min(1, 'Enter a slab name').max(80),
  amount: trupees('Monthly fare'),
  effectiveFrom: tdate,
});
export const transportStopSchema = z.object({
  routeId: tuuid,
  name: z.string().trim().min(1, 'Enter a stop name').max(120),
  nameUr: toptText(120),
  lat: toptNumber('latitude'),
  lng: toptNumber('longitude'),
  pickupTime: toptTime,
  dropTime: toptTime,
  fareSlabId: toptUuid,
  seq: toptNumber('position'),
});
export const transportStopEditSchema = z.object({
  stopId: tuuid,
  name: toptText(120),
  nameUr: toptText(120),
  pickupTime: toptTime,
  dropTime: toptTime,
  fareSlabId: toptUuid,
});
// FR-P02
export const transportVehicleSchema = z.object({
  campusId: tuuid,
  regNo: z.string().trim().min(3, 'Enter the registration number').max(20),
  make: toptText(60),
  model: toptText(60),
  seatCapacity: tint('Seat capacity', 1, 100),
  fuel: z.enum(['petrol', 'diesel', 'cng', 'lpg', 'hybrid', 'electric']),
  ownership: z.enum(['owned', 'contracted']),
  active: tbool,
});
export const vehicleDocumentSchema = z.object({
  vehicleId: tuuid,
  docType: z.enum(['permit', 'fitness', 'token_tax', 'insurance'], { message: 'Choose a document type' }),
  docNo: toptText(60),
  issuedOn: toptDate,
  expiresOn: tdate,
  filePath: toptText(300),
  mandatory: tbool,
});
export const vehicleOverrideSchema = z.object({
  vehicleId: tuuid,
  from: tdate,
  to: tdate,
  reason: z.string().trim().min(10, 'Give a reason of at least 10 characters').max(500),
});
export const tokenTaxSettingSchema = z.object({ mandatory: tbool });
// FR-P03
export const transportCrewSchema = z.object({
  campusId: tuuid,
  fullName: z.string().trim().min(2, 'Enter the full name').max(120),
  cnic: z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, 'CNIC must be 13 digits, e.g. 35202-1234567-1'),
  crewRole: z.enum(['driver', 'conductor', 'attendant'], { message: 'Choose a role' }),
  phone: toptText(20),
  licenceNo: toptText(40),
  licenceClass: z.enum(['LTV', 'HTV', 'PSV']).optional().or(z.literal('').transform(() => undefined)),
  licenceExpiresOn: toptDate,
  policeVerifiedOn: toptDate,
  bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).optional().or(z.literal('').transform(() => undefined)),
});
export const assignTripSchema = z.object({
  routeId: tuuid,
  vehicleId: tuuid,
  driverId: tuuid,
  conductorId: toptUuid,
  attendantId: toptUuid,
  from: tdate,
  to: toptDate,
  overrideReason: toptText(500),
});
export const endAssignmentSchema = z.object({ assignmentId: tuuid, lastDay: tdate });
// FR-P04
const grNumber = z.string().trim().min(1, 'Enter the GR number').max(40);
export const allocateTransportSchema = z.object({
  grNumber,
  pickupStopId: tuuid,
  dropStopId: toptUuid,
  from: tdate,
});
export const transportWaitlistSchema = z.object({ grNumber, routeId: tuuid });
export const transportProrateSchema = z.object({ mode: z.enum(['prorata', 'full_month'], { message: 'Choose a policy' }) });
export const postTransportChargesSchema = z.object({ month: tdate });
// FR-P05
export const boardingEventSchema = z.object({
  device_event_id: tuuid,
  trip_leg_id: tuuid,
  student_id: tuuid,
  state: z.enum(['boarded', 'absent', 'dropped']),
  marked_at: z.string().datetime({ message: 'Invalid time' }),
});
export const boardingBatchSchema = z.array(boardingEventSchema).min(1, 'Nothing to submit').max(300);
export const openLegSchema = z.object({ routeId: tuuid, legType: z.enum(['pickup', 'drop'], { message: 'Choose pickup or drop' }) });
