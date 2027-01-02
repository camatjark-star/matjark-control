begin;

update public.local_dropship_providers
set integration_status=case when integration_status='connected' then 'connected' else 'access_required' end,
    public_status_message=case
      when id='msweq' then 'ربط Msweq الرسمي يتطلب مفتاح API وسر توقيع عنوان Webhook معتمدين.'
      else public_status_message
    end,
    capabilities=case
      when id='msweq' then '["read_products","read_stock","read_shipping_zones","create_orders","order_status_webhook","catalog_resync"]'::jsonb
      else capabilities
    end,
    updated_at=now()
where id='msweq';

create table if not exists public.local_dropship_webhook_events (
  id text primary key,
  provider_id text not null references public.local_dropship_providers(id) on delete cascade,
  event_type text not null,
  payload jsonb not null,
  processed_at timestamptz,
  processing_error text,
  received_at timestamptz not null default now()
);
create index if not exists local_dropship_webhook_events_provider_received_idx
  on public.local_dropship_webhook_events(provider_id,received_at desc);
alter table public.local_dropship_webhook_events enable row level security;
revoke all on public.local_dropship_webhook_events from public,anon,authenticated;
grant all on public.local_dropship_webhook_events to service_role;

notify pgrst,'reload schema';
commit;
