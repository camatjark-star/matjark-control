begin;

alter table public.local_dropship_products
  add column if not exists category_id uuid references public.categories(id) on delete set null,
  add column if not exists platform_product_id uuid;

alter table public.products
  add column if not exists local_store_id uuid,
  add column if not exists slug text;

create table if not exists public.local_category_stores (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null unique references public.categories(id) on delete restrict,
  store_slug text not null unique,
  name jsonb not null default '{"ar":"منتجات محلية","en":"Local Products"}'::jsonb,
  image_url text,
  description jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('active','paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.local_dropship_platform_store_products (
  id uuid primary key default gen_random_uuid(),
  source_product_id uuid not null unique references public.local_dropship_products(id) on delete restrict,
  product_id uuid not null unique references public.products(id) on delete cascade,
  supplier_cost_snapshot numeric(14,2) not null check (supplier_cost_snapshot>=0),
  sale_price_snapshot numeric(14,2) not null check (sale_price_snapshot>0),
  source_status text not null default 'active' check (source_status in ('active','paused','unavailable')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.local_dropship_platform_store_variants (
  id uuid primary key default gen_random_uuid(),
  source_product_id uuid not null references public.local_dropship_products(id) on delete restrict,
  product_variant_id uuid not null unique references public.product_variants(id) on delete cascade,
  external_variant_id text not null,
  supplier_cost_snapshot numeric(14,2) not null check (supplier_cost_snapshot>=0),
  sale_price_snapshot numeric(14,2) not null check (sale_price_snapshot>0),
  provider_available boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(source_product_id,external_variant_id)
);

create index if not exists local_category_stores_status_idx on public.local_category_stores(status,category_id);
create index if not exists local_dropship_platform_store_products_status_idx on public.local_dropship_platform_store_products(source_status,source_product_id);
create index if not exists local_dropship_platform_store_variants_source_idx on public.local_dropship_platform_store_variants(source_product_id,provider_available);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname='products_local_store_fk'
      and conrelid='public.products'::regclass
  ) then
    alter table public.products
      add constraint products_local_store_fk foreign key (local_store_id)
      references public.local_category_stores(id) on delete restrict;
  end if;
end;
$$;

alter table public.products drop constraint if exists products_catalog_scope_owner_check;
alter table public.products add constraint products_catalog_scope_owner_check
  check (
    (catalog_scope='local' and ((vendor_id is not null and local_store_id is null) or (vendor_id is null and local_store_id is not null)))
    or (catalog_scope='global' and vendor_id is null)
  );

alter table public.local_category_stores enable row level security;
revoke all on public.local_category_stores from anon,authenticated;
grant select on public.local_category_stores to anon,authenticated;
drop policy if exists local_category_stores_public_select on public.local_category_stores;
create policy local_category_stores_public_select on public.local_category_stores for select to anon,authenticated
  using (status='active' and exists(select 1 from public.categories c where c.id=category_id and c.is_active));

alter table public.local_dropship_platform_store_products enable row level security;
revoke all on public.local_dropship_platform_store_products from public,anon,authenticated;
grant select on public.local_dropship_platform_store_products to authenticated;
drop policy if exists local_dropship_platform_store_products_admin_read on public.local_dropship_platform_store_products;
create policy local_dropship_platform_store_products_admin_read on public.local_dropship_platform_store_products for select to authenticated
  using (public.current_app_role()='super_admin'::public.user_role or public.has_staff_permission('catalog.manage'));
alter table public.local_dropship_platform_store_variants enable row level security;
revoke all on public.local_dropship_platform_store_variants from public,anon,authenticated;
grant all on public.local_dropship_platform_store_variants to service_role;

create or replace function public.is_local_platform_product_public(p_product_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1
    from public.products p
    join public.local_dropship_platform_store_products link on link.product_id=p.id and link.source_status='active'
    join public.local_dropship_products source on source.id=link.source_product_id
    join public.local_category_stores store on store.id=p.local_store_id
    join public.categories category on category.id=store.category_id
    where p.id=p_product_id and p.catalog_scope='local' and p.vendor_id is null
      and p.admin_deleted_at is null and p.is_available
      and source.source_status='published' and source.provider_available
      and store.status='active' and category.is_active
  );
$$;
revoke all on function public.is_local_platform_product_public(uuid) from public;
grant execute on function public.is_local_platform_product_public(uuid) to anon,authenticated;

create or replace function public.enforce_product_vendor_category()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.catalog_scope='global' then
    if new.vendor_id is not null or new.vendor_product_category_id is not null then
      raise exception 'Global products cannot belong to a store or an internal store category' using errcode='23514';
    end if;
    if new.category_id is null or not exists(select 1 from public.categories c where c.id=new.category_id and c.is_active) then
      raise exception 'A global product must use an active platform category' using errcode='23514';
    end if;
    return new;
  end if;

  if new.vendor_id is null then
    if new.local_store_id is null or new.category_id is null or new.vendor_product_category_id is not null
      or not exists(select 1 from public.local_category_stores s join public.categories c on c.id=s.category_id
        where s.id=new.local_store_id and s.category_id=new.category_id and c.is_active)
    then
      raise exception 'A central local product must use its active category store' using errcode='23514';
    end if;
    return new;
  end if;

  if tg_op='UPDATE' and old.category_id is null and old.vendor_product_category_id is null
    and new.category_id is null and new.vendor_product_category_id is null and new.vendor_id=old.vendor_id then
    return new;
  end if;
  if new.vendor_product_category_id is not null and not exists(
    select 1 from public.vendor_product_categories c where c.id=new.vendor_product_category_id
      and c.vendor_id=new.vendor_id and c.is_active
  ) then
    raise exception 'The internal category must belong to the selected store' using errcode='23514';
  end if;
  if new.category_id is not null then
    if not exists(select 1 from public.vendor_categories vc join public.categories c on c.id=vc.category_id
      where vc.vendor_id=new.vendor_id and vc.category_id=new.category_id and c.is_active) then
      raise exception 'The platform category must belong to the selected store' using errcode='23514';
    end if;
  elsif new.vendor_product_category_id is null then
    raise exception 'A product must belong to a store category' using errcode='23514';
  end if;
  return new;
end;
$$;

drop policy if exists products_read_available on public.products;
create policy products_read_available on public.products for select to anon,authenticated using (
  (catalog_scope='local' and admin_deleted_at is null and is_available and (
    exists(select 1 from public.vendors v where v.id=products.vendor_id and v.status='approved')
    or (vendor_id is null and public.is_local_platform_product_public(products.id))
  ))
  or (catalog_scope='global' and admin_deleted_at is null and is_available and public.is_global_product_public(products.id))
  or public.is_admin() or public.owns_vendor(vendor_id)
);

create or replace view public.product_variants_public with (security_barrier=true) as
  select pv.id,pv.product_id,pv.name,pv.price_delta,
    (pv.is_available and (p.catalog_scope<>'global' or pv.stock_quantity>0)) as is_available,pv.is_default,pv.sort_order
  from public.product_variants pv
  join public.products p on p.id=pv.product_id
  where p.admin_deleted_at is null and p.is_available and (
    (p.catalog_scope='local' and exists(select 1 from public.vendors v where v.id=p.vendor_id and v.status='approved'))
    or (p.catalog_scope='local' and p.vendor_id is null and public.is_local_platform_product_public(p.id))
    or (p.catalog_scope='global' and public.is_global_product_public(p.id))
  );

drop policy if exists product_variants_published_select on public.product_variants;
create policy product_variants_published_select on public.product_variants for select to anon,authenticated
  using (exists(select 1 from public.products p join public.vendors v on v.id=p.vendor_id
      where p.id=product_variants.product_id and p.catalog_scope='local' and p.is_available and v.status='approved')
    or exists(select 1 from public.products p where p.id=product_variants.product_id
      and p.catalog_scope='local' and p.vendor_id is null and public.is_local_platform_product_public(p.id))
    or exists(select 1 from public.cart_items ci join public.carts c on c.id=ci.cart_id join public.products p on p.id=ci.product_id
      where ci.product_id=product_variants.product_id and c.user_id=auth.uid() and p.catalog_scope='local'));

create or replace function public.publish_local_dropship_product(p_source_product_id uuid,p_category_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_source public.local_dropship_products%rowtype;
  v_category public.categories%rowtype;
  v_store public.local_category_stores%rowtype;
  v_product_id uuid;
  v_store_slug text;
  v_variant jsonb;
  v_existing_variant_id uuid;
  v_variant_cost numeric;
  v_variant_price numeric;
  v_variant_name jsonb;
  v_variant_stock integer;
  v_variant_available boolean;
  v_margin numeric;
begin
  if auth.uid() is null or not public.is_active_account()
    or not (public.current_app_role()='super_admin'::public.user_role or public.has_staff_permission('catalog.manage'))
  then
    raise exception 'Catalog publication permission required' using errcode='42501';
  end if;

  select * into v_source from public.local_dropship_products where id=p_source_product_id;
  if not found or v_source.source_status<> 'published' or not v_source.provider_available
    or v_source.supplier_cost_egp is null or v_source.supplier_cost_egp<=0
    or v_source.manual_stock_quantity is null or v_source.manual_stock_quantity<=0 or p_category_id is null
  then
    raise exception 'Local supplier product needs verified cost, stock, and availability' using errcode='23514';
  end if;

  select * into v_category from public.categories where id=p_category_id and is_active=true and parent_id is null;
  if not found then raise exception 'An active main category is required' using errcode='23514'; end if;

  v_store_slug := 'local-' || coalesce(nullif(trim(both '-' from regexp_replace(lower(coalesce(v_category.slug,'')),'[^a-z0-9-]+','-','g')),''),'category') || '-' || substr(replace(v_category.id::text,'-',''),1,8);
  insert into public.local_category_stores(category_id,store_slug,name,image_url,description,status)
    values(v_category.id,v_store_slug,jsonb_build_object('ar','منتجات محلية','en','Local Products'),v_category.image_url,jsonb_build_object('ar','منتجات الموردين المحليين المعتمدة','en','Approved local supplier products'),'active')
    on conflict(category_id) do update set updated_at=now()
    returning * into v_store;

  select product_id into v_product_id
  from public.local_dropship_platform_store_products
  where source_product_id=v_source.id;

  if v_product_id is null then
    insert into public.products(vendor_id,catalog_scope,local_store_id,category_id,slug,name,description,images,sku,barcode,price,stock_quantity,is_available)
      values(
        null,'local',v_store.id,v_category.id,
        'local-'||lower(replace(v_source.external_product_id,' ','-'))||'-'||substr(v_source.id::text,1,8),
        v_source.name,v_source.description,v_source.images,
        'LP-'||upper(substr(replace(v_source.id::text,'-',''),1,16)),
        v_source.external_sku,
        v_source.supplier_cost_egp,
        coalesce(v_source.manual_stock_quantity,0),
        true
      ) returning id into v_product_id;

    insert into public.local_dropship_platform_store_products(source_product_id,product_id,supplier_cost_snapshot,sale_price_snapshot,source_status)
      values(v_source.id,v_product_id,v_source.supplier_cost_egp,v_source.supplier_cost_egp,'active');
  else
    update public.products set
      category_id=v_category.id,
      local_store_id=v_store.id,
      name=v_source.name,
      description=v_source.description,
      images=v_source.images,
      barcode=v_source.external_sku,
      stock_quantity=coalesce(v_source.manual_stock_quantity,0),
      is_available=true,
      updated_at=now()
    where id=v_product_id;
  end if;

  update public.local_dropship_products set category_id=v_category.id,platform_product_id=v_product_id,updated_at=now() where id=v_source.id;

  v_margin := coalesce((v_source.source_payload->'pricing_reference'->>'profit_percent')::numeric,0);
  update public.products set
    price=round(v_source.supplier_cost_egp*(1+v_margin/100),2),
    updated_at=now()
  where id=v_product_id;

  update public.local_dropship_platform_store_products set
    supplier_cost_snapshot=v_source.supplier_cost_egp,
    sale_price_snapshot=(select price from public.products where id=v_product_id),
    source_status='active',
    updated_at=now()
  where source_product_id=v_source.id;

  if jsonb_typeof(v_source.variants)='array' then
    for v_variant in select value from jsonb_array_elements(v_source.variants) loop
      v_variant_cost:=coalesce(nullif(v_variant->>'supplier_cost_egp','')::numeric,v_source.supplier_cost_egp);
      v_variant_price:=round(v_variant_cost*(1+v_margin/100),2);
      v_variant_name:=jsonb_build_object('ar',coalesce(v_variant->>'key',v_variant->>'name','خيار'),'en',coalesce(v_variant->>'key',v_variant->>'name','Option'));
      v_variant_stock:=coalesce(nullif(v_variant->>'stock_quantity','')::integer,v_source.manual_stock_quantity);
      v_variant_available:=coalesce((v_variant->>'is_available')::boolean,false) and v_variant_stock>0;
      select product_variant_id into v_existing_variant_id
      from public.local_dropship_platform_store_variants
      where source_product_id=v_source.id and external_variant_id=v_variant->>'_id';
      if v_existing_variant_id is not null then
        update public.product_variants set
          name=v_variant_name,
          sku=nullif(v_variant->>'sku',''),
          barcode=nullif(v_variant->>'barcode',''),
          price_delta=round(v_variant_price-(select price from public.products where id=v_product_id),2),
          stock_quantity=v_variant_stock,
          is_available=v_variant_available
        where id=v_existing_variant_id and product_id=v_product_id;
        update public.local_dropship_platform_store_variants set
          supplier_cost_snapshot=v_variant_cost,
          sale_price_snapshot=v_variant_price,
          provider_available=v_variant_available,
          updated_at=now()
        where source_product_id=v_source.id and external_variant_id=v_variant->>'_id';
      elsif nullif(v_variant->>'_id','') is not null then
        insert into public.product_variants(product_id,name,sku,barcode,price_delta,stock_quantity,is_available)
          values(v_product_id,v_variant_name,nullif(v_variant->>'sku',''),nullif(v_variant->>'barcode',''),round(v_variant_price-(select price from public.products where id=v_product_id),2),v_variant_stock,v_variant_available)
          returning id into v_existing_variant_id;
        insert into public.local_dropship_platform_store_variants(source_product_id,product_variant_id,external_variant_id,supplier_cost_snapshot,sale_price_snapshot,provider_available)
          values(v_source.id,v_existing_variant_id,v_variant->>'_id',v_variant_cost,v_variant_price,v_variant_available);
      end if;
    end loop;
  end if;
  return v_product_id;
end;
$$;
revoke all on function public.publish_local_dropship_product(uuid,uuid) from public,anon;
grant execute on function public.publish_local_dropship_product(uuid,uuid) to authenticated;

create or replace function public.sync_local_platform_product_availability()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_variant jsonb;
  v_variant_stock integer;
  v_variant_available boolean;
begin
  update public.local_dropship_platform_store_products set
    source_status=case when new.source_status='published' and new.provider_available and new.manual_stock_quantity>0 then 'active' else 'unavailable' end,
    updated_at=now()
  where source_product_id=new.id;
  update public.products set
    is_available=(new.source_status='published' and new.provider_available and new.manual_stock_quantity>0),
    stock_quantity=coalesce(new.manual_stock_quantity,0),
    updated_at=now()
  where id=new.platform_product_id;
  update public.local_dropship_platform_store_variants set
    provider_available=false,
    updated_at=now()
  where source_product_id=new.id;
  update public.product_variants pv set
    stock_quantity=0,
    is_available=false
  from public.local_dropship_platform_store_variants mapping
  where mapping.product_variant_id=pv.id and mapping.source_product_id=new.id;
  if jsonb_typeof(new.variants)='array' then
    for v_variant in select value from jsonb_array_elements(new.variants) loop
      v_variant_stock:=coalesce(nullif(v_variant->>'stock_quantity','')::integer,new.manual_stock_quantity,0);
      v_variant_available:=new.source_status='published' and new.provider_available
        and coalesce((v_variant->>'is_available')::boolean,false) and v_variant_stock>0;
      update public.local_dropship_platform_store_variants set
        supplier_cost_snapshot=coalesce(nullif(v_variant->>'supplier_cost_egp','')::numeric,new.supplier_cost_egp),
        provider_available=v_variant_available,
        updated_at=now()
      where source_product_id=new.id and external_variant_id=v_variant->>'_id';
      update public.product_variants pv set
        stock_quantity=v_variant_stock,
        is_available=v_variant_available
      from public.local_dropship_platform_store_variants mapping
      where mapping.product_variant_id=pv.id and mapping.source_product_id=new.id
        and mapping.external_variant_id=v_variant->>'_id';
    end loop;
  end if;
  return new;
end;
$$;
drop trigger if exists local_dropship_platform_availability_guard on public.local_dropship_products;
create trigger local_dropship_platform_availability_guard after update of source_status,provider_available,manual_stock_quantity,variants,supplier_cost_egp on public.local_dropship_products
  for each row execute function public.sync_local_platform_product_availability();

-- Public local catalog API will expose only active central local-store products.
alter table public.local_dropship_platform_store_products add column if not exists updated_at timestamptz not null default now();

create or replace function public.enqueue_local_dropship_order_item()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  v_link public.local_dropship_store_products%rowtype;
  v_source public.local_dropship_products%rowtype;
  v_order public.orders%rowtype;
  v_supplier_order_id uuid;
  v_external_variant_id text;
  v_supplier_cost numeric;
begin
  select * into v_link from public.local_dropship_store_products where product_id=new.product_id and source_status='active';
  if not found then return new; end if;
  select * into v_source from public.local_dropship_products where id=v_link.source_product_id;
  select * into v_order from public.orders where id=new.order_id;
  if v_source.id is null or v_order.id is null then return new; end if;

  -- Digital payment must be confirmed as paid. COD/Cash is retained as an
  -- explicit supplier-supported fulfillment method and is not a digital charge.
  if lower(coalesce(v_order.payment_status::text,'')) <> 'paid'
    and lower(coalesce(v_order.payment_method::text,'')) not in ('cash','cod','cash_on_delivery')
  then
    return new;
  end if;

  if new.variant_id is not null then
    select external_variant_id,supplier_cost_snapshot into v_external_variant_id,v_supplier_cost
    from public.local_dropship_store_product_variants
    where product_variant_id=new.variant_id and store_product_id=v_link.id and provider_available;
    if v_external_variant_id is null then
      raise exception 'Supplier variant is no longer available' using errcode='23514';
    end if;
  end if;
  if v_supplier_cost is null then v_supplier_cost:=v_link.supplier_cost_snapshot; end if;

  if lower(coalesce(v_order.payment_method::text,'')) in ('cash','cod','cash_on_delivery')
    and not exists(select 1 from public.local_dropship_providers where id=v_source.provider_id and customer_cod_supported)
  then
    raise exception 'Cash on delivery is not enabled for this local supplier' using errcode='23514';
  end if;

  insert into public.local_dropship_orders(order_id,vendor_id,provider_id,idempotency_key,status)
  values(v_order.id,v_order.vendor_id,v_source.provider_id,'order:'||v_order.id::text||':local:'||v_source.provider_id,'awaiting_dispatch')
  on conflict(order_id,provider_id) do update set updated_at=now()
  returning id into v_supplier_order_id;

  insert into public.local_dropship_order_items(supplier_order_id,order_item_id,source_product_id,external_product_id,external_variant_id,quantity,supplier_unit_cost,customer_unit_price)
  values(v_supplier_order_id,new.id,v_source.id,v_source.external_product_id,v_external_variant_id,new.quantity,v_supplier_cost,new.unit_price)
  on conflict(order_item_id) do nothing;

  update public.local_dropship_orders o set
    supplier_cost_total=(select coalesce(sum(i.supplier_unit_cost*i.quantity),0) from public.local_dropship_order_items i where i.supplier_order_id=o.id),
    customer_sales_total=(select coalesce(sum(i.customer_unit_price*i.quantity),0) from public.local_dropship_order_items i where i.supplier_order_id=o.id),
    updated_at=now()
  where o.id=v_supplier_order_id;

  insert into public.local_dropship_order_events(supplier_order_id,event_type,next_status,metadata)
  values(v_supplier_order_id,'order_item_received','awaiting_dispatch',jsonb_build_object('order_item_id',new.id,'provider_id',v_source.provider_id))
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists local_dropship_order_item_enqueue on public.order_items;
create trigger local_dropship_order_item_enqueue after insert on public.order_items
  for each row execute function public.enqueue_local_dropship_order_item();

create or replace function public.enqueue_paid_local_dropship_order_items()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_item public.order_items%rowtype;
begin
  if old.payment_status is distinct from new.payment_status and new.payment_status::text='paid' then
    for v_item in select * from public.order_items where order_id=new.id loop
      perform public.enqueue_local_dropship_order_item_row(v_item);
    end loop;
  end if;
  return new;
end;
$$;

-- The row helper is kept as a single implementation used by both order-item
-- insertion and payment confirmation, preventing duplicate supplier orders.
create or replace function public.enqueue_local_dropship_order_item_row(p_item public.order_items)
returns void language plpgsql security definer set search_path='' as $$
declare
  v_link public.local_dropship_store_products%rowtype;
  v_source public.local_dropship_products%rowtype;
  v_order public.orders%rowtype;
  v_supplier_order_id uuid;
  v_external_variant_id text;
  v_supplier_cost numeric;
begin
  select * into v_link from public.local_dropship_store_products where product_id=p_item.product_id and source_status='active';
  if not found then return; end if;
  select * into v_source from public.local_dropship_products where id=v_link.source_product_id;
  select * into v_order from public.orders where id=p_item.order_id;
  if v_source.id is null or v_order.id is null then return; end if;
  if p_item.variant_id is not null then
    select external_variant_id,supplier_cost_snapshot into v_external_variant_id,v_supplier_cost
    from public.local_dropship_store_product_variants
    where product_variant_id=p_item.variant_id and store_product_id=v_link.id and provider_available;
  end if;
  if v_supplier_cost is null then v_supplier_cost:=v_link.supplier_cost_snapshot; end if;
  insert into public.local_dropship_orders(order_id,vendor_id,provider_id,idempotency_key,status)
  values(v_order.id,v_order.vendor_id,v_source.provider_id,'order:'||v_order.id::text||':local:'||v_source.provider_id,'awaiting_dispatch')
  on conflict(order_id,provider_id) do update set updated_at=now()
  returning id into v_supplier_order_id;
  insert into public.local_dropship_order_items(supplier_order_id,order_item_id,source_product_id,external_product_id,external_variant_id,quantity,supplier_unit_cost,customer_unit_price)
  values(v_supplier_order_id,p_item.id,v_source.id,v_source.external_product_id,v_external_variant_id,p_item.quantity,v_supplier_cost,p_item.unit_price)
  on conflict(order_item_id) do nothing;
  update public.local_dropship_orders o set
    supplier_cost_total=(select coalesce(sum(i.supplier_unit_cost*i.quantity),0) from public.local_dropship_order_items i where i.supplier_order_id=o.id),
    customer_sales_total=(select coalesce(sum(i.customer_unit_price*i.quantity),0) from public.local_dropship_order_items i where i.supplier_order_id=o.id),
    updated_at=now()
  where o.id=v_supplier_order_id;
end;
$$;
revoke all on function public.enqueue_local_dropship_order_item_row(public.order_items) from public,anon,authenticated;

drop trigger if exists paid_local_dropship_order_enqueue on public.orders;
create trigger paid_local_dropship_order_enqueue after update of payment_status on public.orders
  for each row execute function public.enqueue_paid_local_dropship_order_items();

notify pgrst,'reload schema';
commit;
