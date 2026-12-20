-- Time-based staff booking (docs/64-time-booking-data-model.md, owner D1/Q1).
-- Staff bookings may overlap: the app reports overlaps instead of refusing.
-- Future online bookings keep the strict rule in code (provider row lock plus
-- an overlap check), because an exclusion constraint cannot be one-sided.
--
-- Rollback: roll back the application code only. Re-adding the exclusion
-- constraint fails once overlapping active visits exist; list them first with
--   SELECT a."id", b."id" FROM "Appointment" a JOIN "Appointment" b
--     ON a."organizationId" = b."organizationId" AND a."providerId" = b."providerId"
--    AND a."id" < b."id"
--    AND a."status" IN ('Scheduled','Confirmed','CheckedIn','InProgress')
--    AND b."status" IN ('Scheduled','Confirmed','CheckedIn','InProgress')
--    AND tsrange(a."startsAt", a."endsAt" + a."bufferMinutes" * interval '1 minute', '[)')
--     && tsrange(b."startsAt", b."endsAt" + b."bufferMinutes" * interval '1 minute', '[)');
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_provider_time_no_overlap";

-- Data errors stay refused by the database. "Appointment_valid_interval_check"
-- and "Appointment_positive_duration_check" already exist; add the 24 h cap.
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_max_duration_check"
  CHECK ("durationMinutes" <= 1440) NOT VALID;
ALTER TABLE "Appointment" VALIDATE CONSTRAINT "Appointment_max_duration_check";
