-- Pay by invoice (AJ, 2026-11-30).
--
-- Some colleges and employers can only pay dues against an invoice, by check.
-- The membership form offers "Pay by invoice" next to the card payment: the
-- application is saved as usual, then the `invoices` edge function calls
-- create_invoice() and emails the invoice. Nothing else happens until the
-- check arrives: a first-time member has no login and no access until then; a
-- renewing member keeps access through the paid-through date plus the 90-day
-- grace window, as always.
--
-- When the check arrives an admin presses Mark paid in Admin -> Inbox ->
-- Invoices. The edge function makes the logins a card payment would make, then
-- complete_invoice() completes the application through the same functions the
-- Stripe webhook uses (complete_paid_application / complete_paid_org_application),
-- so a membership paid by invoice ends up exactly like one paid by card, and
-- the ledger row says check. The admin chooses whether a receipt goes out; it
-- can be sent later from the same row. An unpaid invoice stays open until an
-- admin voids it (admin_void_invoice()).
--
-- Who can see what: invoices and invoice_settings are admins-only (both in
-- scripts/locked-doors.mjs PRIVATE). The person who asked for the invoice sees
-- it through its link, faemse.org/invoice?t=<token>: get_invoice() returns one
-- invoice for its 32-character token, with the representatives' names but not
-- their emails.
--
-- Email budget (Resend free plan, 100 a day, CLAUDE.md): each invoice emails
-- the applicant and the billing address (up to 2), and the application itself
-- emails both board members (notify-board). create_invoice() refuses after 3
-- invoices in an hour or 5 in a day, so invoices use at most 20 a day.

-- ---------------------------------------------------------------------------
-- What the invoice says about FAEMSE. One row; admins edit it in Admin. The
-- EIN is entered there, not in this public repository.
create table if not exists public.invoice_settings (
  id integer primary key default 1 check (id = 1),
  payee text not null default '' check (char_length(payee) <= 200),
  address text not null default '' check (char_length(address) <= 300),
  ein text not null default '' check (char_length(ein) <= 20),
  updated_at timestamptz not null default now()
);
insert into public.invoice_settings (id, payee, address)
values (1, 'Florida Association of Emergency Medical Services Educators, Inc.', E'FAEMSE\n7901 4th St N #9219\nSt. Petersburg, FL 33702')
on conflict (id) do nothing;

alter table public.invoice_settings enable row level security;
drop policy if exists "admins read invoice settings" on public.invoice_settings;
create policy "admins read invoice settings" on public.invoice_settings
  for select to authenticated using (public.is_admin());
drop policy if exists "admins update invoice settings" on public.invoice_settings;
create policy "admins update invoice settings" on public.invoice_settings
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  application_id uuid references public.membership_applications(id) on delete set null,
  kind text not null check (kind in ('join', 'renew')),
  tier text not null check (tier in ('active', 'institutional', 'corporate')),
  full_name text not null check (char_length(full_name) between 1 and 200),
  email text not null check (char_length(email) between 3 and 320),
  organization text check (char_length(organization) <= 300),
  representatives jsonb not null default '[]'::jsonb check (jsonb_typeof(representatives) = 'array'),
  bill_attn text check (char_length(bill_attn) <= 200),
  bill_email text check (char_length(bill_email) <= 320),
  bill_address text check (char_length(bill_address) <= 500),
  po_number text check (char_length(po_number) <= 100),
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'open' check (status in ('open', 'paid', 'void')),
  created_at timestamptz not null default now(),
  check_number text check (char_length(check_number) <= 50),
  amount_received_cents integer check (amount_received_cents > 0),
  received_on date,
  paid_through date,
  paid_at timestamptz,
  paid_by uuid references public.profiles(id) on delete set null,
  receipt_sent_at timestamptz,
  receipt_sent_to text[],
  voided_at timestamptz,
  voided_by uuid references public.profiles(id) on delete set null
);
create index if not exists invoices_created_at on public.invoices (created_at);
-- One live invoice per application: a double click returns the same one.
create unique index if not exists invoices_one_per_application
  on public.invoices (application_id) where status <> 'void';

alter table public.invoices enable row level security;
drop policy if exists "admins read invoices" on public.invoices;
create policy "admins read invoices" on public.invoices
  for select to authenticated using (public.is_admin());
-- No insert, update or delete policies: invoices change only through the
-- functions below and the edge function's service key.

-- ---------------------------------------------------------------------------
-- Make the invoice for an application the form just saved. Service role only
-- (the invoices edge function). A second call for the same application
-- returns the invoice already made.
create or replace function public.create_invoice(
  p_application uuid,
  p_attn text default null,
  p_bill_email text default null,
  p_address text default null,
  p_po text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a membership_applications%rowtype;
  v_existing invoices%rowtype;
  v_year text;
  v_n integer;
  v_inv invoices%rowtype;
begin
  select * into a from membership_applications where id = p_application for update;
  if not found then
    raise exception 'Application not found.' using errcode = 'P0001';
  end if;

  select * into v_existing from invoices where application_id = p_application and status <> 'void';
  if found then
    return jsonb_build_object('id', v_existing.id, 'number', v_existing.number, 'token', v_existing.token, 'created', false);
  end if;

  if a.status <> 'new' then
    raise exception 'This application has already been handled.' using errcode = 'P0001';
  end if;
  if a.created_at < now() - interval '1 hour' then
    raise exception 'This application is too old to invoice. Please fill in the form again.' using errcode = 'P0001';
  end if;
  if lower(coalesce(a.tier, '')) not in ('active', 'institutional', 'corporate') then
    raise exception 'This membership type carries no dues.' using errcode = 'P0001';
  end if;
  if (select count(*) from invoices where created_at > now() - interval '1 hour') >= 3
     or (select count(*) from invoices where created_at > now() - interval '1 day') >= 5 then
    raise exception 'The board has received too many invoice requests today. Please try again tomorrow, or pay by card.'
      using errcode = 'P0001';
  end if;
  if nullif(trim(p_bill_email), '') is not null and trim(p_bill_email) !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Check the billing email.' using errcode = 'P0001';
  end if;

  -- FAEMSE-<year>-<nnn>, numbered within the year, never reused (void ones
  -- keep their number).
  perform pg_advisory_xact_lock(hashtext('faemse_invoice_number'));
  v_year := to_char(now() at time zone 'America/New_York', 'YYYY');
  select coalesce(max(substring(number from '(\d+)$')::integer), 0) + 1 into v_n
    from invoices where number like 'FAEMSE-' || v_year || '-%';

  insert into invoices (number, application_id, kind, tier, full_name, email, organization, representatives,
                        bill_attn, bill_email, bill_address, po_number, amount_cents)
  values ('FAEMSE-' || v_year || '-' || lpad(v_n::text, 3, '0'), a.id, a.kind, lower(a.tier), trim(a.full_name),
          lower(trim(a.email)), nullif(trim(coalesce(a.organization, '')), ''), coalesce(a.representatives, '[]'::jsonb),
          left(nullif(trim(p_attn), ''), 200), lower(left(nullif(trim(p_bill_email), ''), 320)),
          left(nullif(trim(p_address), ''), 500), left(nullif(trim(p_po), ''), 100), public.dues_cents(a.tier))
  returning * into v_inv;

  return jsonb_build_object('id', v_inv.id, 'number', v_inv.number, 'token', v_inv.token, 'created', true);
end $$;

revoke all on function public.create_invoice(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_invoice(uuid, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- The invoice (or, once paid, the receipt) behind a link. Anyone holding the
-- link sees it; nothing comes back without the exact 32-character token.
-- Representatives come back by name only.
create or replace function public.get_invoice(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'number', i.number,
    'kind', i.kind,
    'tier', i.tier,
    'full_name', i.full_name,
    'email', i.email,
    'organization', i.organization,
    'representatives', (select coalesce(jsonb_agg(r ->> 'name'), '[]'::jsonb)
                          from jsonb_array_elements(i.representatives) r where coalesce(r ->> 'name', '') <> ''),
    'bill_attn', i.bill_attn,
    'bill_email', i.bill_email,
    'bill_address', i.bill_address,
    'po_number', i.po_number,
    'amount_cents', i.amount_cents,
    'status', i.status,
    'issued_on', (i.created_at at time zone 'America/New_York')::date,
    'check_number', i.check_number,
    'amount_received_cents', i.amount_received_cents,
    'received_on', i.received_on,
    'paid_through', i.paid_through,
    'payee', s.payee,
    'address', s.address,
    'ein', s.ein)
  from invoices i
  left join invoice_settings s on s.id = 1
  where p_token ~ '^[0-9a-f]{32}$' and i.token = p_token;
$$;

revoke all on function public.get_invoice(text) from public;
grant execute on function public.get_invoice(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Mark paid. Service role only: the edge function checks that the caller is
-- an admin, makes the logins first (Auth can't be written from SQL), and
-- passes the admin's id. The application is completed through the same
-- functions as a card payment; their Stripe-session key is borrowed for
-- 'invoice:<number>' so this one ledger row can be found and rewritten as a
-- check (method, date received, who recorded it), then the key is cleared.
create or replace function public.complete_invoice(
  p_invoice uuid,
  p_profile uuid,
  p_reps jsonb,
  p_check text,
  p_amount_cents integer,
  p_received date,
  p_by uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  i invoices%rowtype;
  v_key text;
  v_note text;
  v_new date;
  v_org jsonb;
  v_pay uuid;
begin
  select * into i from invoices where id = p_invoice for update;
  if not found then
    raise exception 'Invoice not found.' using errcode = 'P0001';
  end if;
  if i.status <> 'open' then
    raise exception 'Invoice % is already %.', i.number, i.status using errcode = 'P0001';
  end if;
  if i.application_id is null then
    raise exception 'Invoice % has no application on file; record the payment on the person''s row instead.', i.number
      using errcode = 'P0001';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'Enter the amount on the check.' using errcode = 'P0001';
  end if;
  if p_received is null or p_received > current_date + 1 or p_received < (i.created_at at time zone 'America/New_York')::date - 1 then
    raise exception 'The date received must be between the invoice date and today.' using errcode = 'P0001';
  end if;

  v_key := 'invoice:' || i.number;
  v_note := 'Invoice ' || i.number || coalesce(' · check ' || nullif(trim(p_check), ''), '');
  if i.tier in ('institutional', 'corporate') then
    v_org := public.complete_paid_org_application(i.application_id, p_profile, coalesce(p_reps, '[]'::jsonb), p_amount_cents, v_key, v_note);
    v_new := (v_org ->> 'new_expires')::date;
  else
    v_new := public.complete_paid_application(i.application_id, p_profile, p_amount_cents, v_key, v_note);
  end if;

  update membership_payments
     set method = 'check', stripe_session_id = null, paid_on = p_received, recorded_by = p_by
   where stripe_session_id = v_key
  returning id into v_pay;
  if v_pay is null then
    raise exception 'The payment for % was not recorded.', i.number;
  end if;

  update invoices
     set status = 'paid', check_number = left(nullif(trim(p_check), ''), 50), amount_received_cents = p_amount_cents,
         received_on = p_received, paid_through = v_new, paid_at = now(), paid_by = p_by
   where id = i.id;

  return jsonb_build_object('number', i.number, 'paid_through', v_new, 'organization', v_org);
end $$;

revoke all on function public.complete_invoice(uuid, uuid, jsonb, text, integer, date, uuid) from public, anon, authenticated;
grant execute on function public.complete_invoice(uuid, uuid, jsonb, text, integer, date, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Void an open invoice. It stays listed, number and all; nothing is emailed.
create or replace function public.admin_void_invoice(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only';
  end if;
  update invoices set status = 'void', voided_at = now(), voided_by = auth.uid()
   where id = p_invoice and status = 'open';
  if not found then
    raise exception 'Only an open invoice can be voided.' using errcode = 'P0001';
  end if;
end $$;

revoke all on function public.admin_void_invoice(uuid) from public, anon;
grant execute on function public.admin_void_invoice(uuid) to authenticated;
