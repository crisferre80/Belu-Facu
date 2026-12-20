ALTER TABLE public.rsvp
  ADD COLUMN IF NOT EXISTS pagado boolean NOT NULL DEFAULT false;
