ALTER TABLE public.rsvp
  ADD COLUMN IF NOT EXISTS es_nino boolean NOT NULL DEFAULT false;
