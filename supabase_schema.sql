-- Studio Wale Hub Supabase Database Schema & Row Level Security (RLS)

-- 1. Create / Upgrade app_settings Table
create table if not exists app_settings (
  id text primary key default 'main',
  upi_id text default '',
  account_label text default 'STUDIO WALE HUB',
  qr_image_url text default '',
  instructions text default '',
  bank_details jsonb default '{}'::jsonb,
  offers jsonb default '[]'::jsonb,
  service_rates jsonb default '[]'::jsonb,
  ad_settings jsonb default '{}'::jsonb,
  active_ad_network text default 'startio',
  adsterra_url text default '',
  startio_app_id text default '',
  admob_unit_id text default '',
  payment_rules jsonb default '{}'::jsonb,
  app_control jsonb default '{}'::jsonb,
  support_settings jsonb default '{}'::jsonb,
  referral_settings jsonb default '{}'::jsonb,
  broadcast_notification jsonb default '{}'::jsonb,
  updated_at timestamptz default timezone('utc'::text, now()),
  updated_by text default ''
);

alter table app_settings add column if not exists active_ad_network text default 'startio';
alter table app_settings add column if not exists adsterra_url text default '';
alter table app_settings add column if not exists startio_app_id text default '';
alter table app_settings add column if not exists admob_unit_id text default '';

-- 2. Create Dedicated offers Table
create table if not exists offers (
  id text primary key,
  title text not null default '',
  description text default '',
  badge text default '',
  active boolean default true,
  created_at timestamptz default timezone('utc'::text, now()),
  updated_at timestamptz default timezone('utc'::text, now())
);

-- 3. Core Operations Tables
create table if not exists admin_users (
  guest_id text primary key,
  display_name text default '',
  username text default '',
  contact_email text default '',
  contact_phone text default '',
  has_profile_password boolean default false,
  auth_method text default 'guest',
  is_verified boolean default false,
  is_guest boolean default true,
  wallet_balance numeric default 0,
  coin_balance numeric default 0,
  blocked boolean default false,
  blocked_reason text default '',
  order_count integer default 0,
  pending_payments integer default 0,
  last_active_at text default '',
  created_at text default ''
);

alter table admin_users add column if not exists auth_method text default 'guest';
alter table admin_users add column if not exists is_verified boolean default false;
alter table admin_users add column if not exists is_guest boolean default true;

create table if not exists admin_orders (
  id text primary key,
  guest_id text default '',
  service_id text default '',
  service_name text default '',
  platform text default 'instagram',
  service_quality text default 'normal',
  target_link text default '',
  quantity integer default 1,
  unit_rate_per_1000 numeric default 1,
  total_amount numeric default 0,
  status text default 'pending',
  admin_note text default '',
  refunded_amount numeric default 0,
  created_at text default '',
  updated_at text default ''
);

create table if not exists admin_payments (
  id text primary key,
  guest_id text default '',
  amount numeric default 0,
  utr_reference text default '',
  sender_note text default '',
  status text default 'pending',
  admin_note text default '',
  gateway_txn_id text default '',
  source text default 'manual',
  created_at text default '',
  reviewed_at text default ''
);

create table if not exists admin_withdrawals (
  id text primary key,
  guest_id text default '',
  amount numeric default 0,
  upi_id text default '',
  account_holder text default '',
  status text default 'pending',
  admin_note text default '',
  created_at text default '',
  reviewed_at text default ''
);

create table if not exists admin_tickets (
  id text primary key,
  guest_id text default '',
  subject text default '',
  message text default '',
  reference_id text default '',
  status text default 'open',
  admin_reply text default '',
  created_at text default '',
  updated_at text default ''
);

create table if not exists admin_referrals (
  id text primary key,
  referrer_guest_id text default '',
  referred_guest_id text default '',
  bonus_earned numeric default 0,
  qualifying_deposits integer default 0,
  created_at text default '',
  last_reward_at text default ''
);

-- 4. Grant API Permissions
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to anon, authenticated, service_role;
grant all on all sequences in schema public to anon, authenticated, service_role;
grant all on all routines in schema public to anon, authenticated, service_role;

-- 5. Enable Row Level Security (RLS) on app_settings & offers
alter table app_settings enable row level security;
alter table offers enable row level security;

drop policy if exists "Public read app_settings" on app_settings;
create policy "Public read app_settings"
  on app_settings for select
  to anon, authenticated
  using (true);

drop policy if exists "Owner write app_settings" on app_settings;
create policy "Owner write app_settings"
  on app_settings for all
  to authenticated
  using (lower(coalesce(auth.jwt() ->> 'email', '')) = 'uryogirapstar@gmail.com')
  with check (lower(coalesce(auth.jwt() ->> 'email', '')) = 'uryogirapstar@gmail.com');

drop policy if exists "Service role full access app_settings" on app_settings;
create policy "Service role full access app_settings"
  on app_settings for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Public read offers" on offers;
create policy "Public read offers"
  on offers for select
  to anon, authenticated
  using (true);

drop policy if exists "Owner write offers" on offers;
create policy "Owner write offers"
  on offers for all
  to authenticated
  using (lower(coalesce(auth.jwt() ->> 'email', '')) = 'uryogirapstar@gmail.com')
  with check (lower(coalesce(auth.jwt() ->> 'email', '')) = 'uryogirapstar@gmail.com');

drop policy if exists "Service role full access offers" on offers;
create policy "Service role full access offers"
  on offers for all
  to service_role
  using (true)
  with check (true);

-- Ensure default main settings row exists
insert into app_settings (id, account_label)
values ('main', 'STUDIO WALE HUB')
on conflict (id) do nothing;

-- Keep operational admin tables managed by service_role
alter table admin_users disable row level security;
alter table admin_orders disable row level security;
alter table admin_payments disable row level security;
alter table admin_withdrawals disable row level security;
alter table admin_tickets disable row level security;
alter table admin_referrals disable row level security;

-- 6. Real-time & Closed-APK Order Notifications + Push Tokens
create table if not exists order_notifications (
  id text primary key,
  audience text not null default 'client',
  guest_id text default '',
  order_id text not null default '',
  event_type text not null default 'status_update',
  status text not null default 'pending',
  title text not null default '',
  body text not null default '',
  amount numeric default 0,
  refunded_amount numeric default 0,
  service_name text default '',
  created_at text not null default ''
);

create table if not exists push_tokens (
  token text primary key,
  audience text not null default 'client',
  guest_id text default '',
  platform text default 'android',
  updated_at timestamptz default timezone('utc'::text, now())
);

grant all on order_notifications to anon, authenticated, service_role;
grant all on push_tokens to anon, authenticated, service_role;
alter table order_notifications disable row level security;
alter table push_tokens disable row level security;

-- 7. Enable Supabase Realtime Replication
do $$
begin
  alter publication supabase_realtime add table app_settings;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table offers;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table admin_users;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table admin_orders;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table admin_payments;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table admin_withdrawals;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table admin_tickets;
exception when others then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table order_notifications;
exception when others then null;
end $$;

-- 8. Zero-Reinstall Client APK Auto-Verify (Razorpay Verified Receipts + Trigger)
create table if not exists public.razorpay_verified_receipts (
  gateway_txn_id text primary key,
  rrn text default '',
  amount numeric not null default 0,
  raw_event text default '',
  consumed boolean not null default false,
  consumed_by_payment_id text default '',
  created_at timestamptz not null default timezone('utc'::text, now()),
  consumed_at timestamptz
);

create index if not exists idx_rzp_receipts_rrn
  on public.razorpay_verified_receipts (rrn)
  where consumed = false and rrn <> '';

-- Lock down table: only Edge Function (service_role) & SECURITY DEFINER trigger can access
alter table public.razorpay_verified_receipts enable row level security;
revoke all on public.razorpay_verified_receipts from anon, authenticated;

create or replace function public.auto_verify_admin_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_norm_ref text;
  v_receipt public.razorpay_verified_receipts%rowtype;
  v_now_iso text := to_char(timezone('utc'::text, now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if coalesce(new.status, 'pending') <> 'pending' then
    return new;
  end if;

  v_norm_ref := upper(regexp_replace(coalesce(new.utr_reference, ''), '[^A-Za-z0-9]', '', 'g'));
  if length(v_norm_ref) < 4 then
    return new;
  end if;

  select * into v_receipt
  from public.razorpay_verified_receipts
  where consumed = false
    and (
      gateway_txn_id = v_norm_ref
      or (rrn <> '' and rrn = v_norm_ref)
    )
  order by created_at desc
  limit 1
  for update skip locked;

  if not found then
    return new;
  end if;

  update public.razorpay_verified_receipts
  set consumed = true,
      consumed_by_payment_id = new.id,
      consumed_at = timezone('utc'::text, now())
  where gateway_txn_id = v_receipt.gateway_txn_id;

  -- Overwrite with exact Razorpay verified amount so clients cannot spoof deposit amount
  new.status := 'approved';
  new.source := 'webhook';
  new.amount := v_receipt.amount;
  new.gateway_txn_id := v_receipt.gateway_txn_id;
  new.admin_note := 'Auto-verified via Razorpay Webhook.';
  new.reviewed_at := v_now_iso;

  if coalesce(new.guest_id, '') <> '' then
    update public.admin_users
    set wallet_balance = round((coalesce(wallet_balance, 0) + v_receipt.amount)::numeric, 2),
        last_active_at = v_now_iso
    where guest_id = new.guest_id;

    insert into public.order_notifications (
      id, audience, guest_id, order_id, event_type, status,
      title, body, amount, refunded_amount, service_name, created_at
    ) values (
      'ADMIN-PAY-' || new.id || '-OK',
      'admin',
      new.guest_id,
      new.id,
      'payment_received',
      'approved',
      'Payment Received! ₹' || v_receipt.amount::text,
      new.guest_id || ' · Ref ' || coalesce(nullif(v_receipt.rrn, ''), v_receipt.gateway_txn_id) || ' (Auto)',
      v_receipt.amount,
      0,
      'Razorpay Auto-Credit',
      v_now_iso
    )
    on conflict (id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_auto_verify_admin_payment on public.admin_payments;
create trigger trg_auto_verify_admin_payment
  before insert on public.admin_payments
  for each row
  execute function public.auto_verify_admin_payment();

