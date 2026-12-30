begin;
select plan(35);

select has_column('public','payments','payment_component','payment rows identify the order total, shipping deposit, or COD balance');
select ok(exists(select 1 from pg_constraint where conrelid='public.payments'::regclass and conname='payments_payment_component_check'),
  'payment components are constrained to the supported values');
select ok(position('payment_component is distinct from old.payment_component' in lower(pg_get_functiondef('public.guard_payment_collection_fields()'::regprocedure)))>0,
  'payment component is immutable after payment creation');
select is(public.calculate_global_shipping_cod_deposit(400,50),200::numeric,
  'a 50 percent COD deposit on a 400 EGP customer shipping fee is 200 EGP');
select throws_ok($$select public.calculate_global_shipping_cod_deposit(400,101)$$,'22023',
  'Global shipping deposit input is invalid','deposit rates over 100 percent are rejected');
select is((select (value #>> '{}')::numeric from public.app_settings where key='global_shipping.cod_deposit.rate_percent'),50::numeric,
  'new installations start with the requested 50 percent shipping deposit');
select ok(to_regprocedure('public.get_global_cod_deposit_policy()') is not null
  and to_regprocedure('public.set_global_cod_deposit_policy(numeric,text)') is not null,
  'the payment permission scoped policy getter and setter are installed');
select ok(has_function_privilege('authenticated','public.set_global_cod_deposit_policy(numeric,text)','execute')
  and not has_function_privilege('anon','public.set_global_cod_deposit_policy(numeric,text)','execute'),
  'only authenticated staff may call the policy setter');
select has_column('public','global_fulfillments','shipping_deposit_amount_snapshot_egp','deposit amount is stored with fulfillment financial snapshots');
select has_column('public','global_fulfillments','cash_on_delivery_amount_snapshot_egp','cash due is stored with fulfillment financial snapshots');
select has_column('public','global_fulfillments','remaining_balance_snapshot_egp','collected and remaining balances are snapshotted');
select ok(position('global_shipping_deposit' in pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0
  and position('cash_on_delivery_balance' in pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'global cash checkout creates distinct electronic deposit and cash balance components');
select ok(position('parent_order.order_number' in lower(pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure)))>0,
  'global-only checkout qualifies its parent order output columns');
select ok(position('matjark.global_checkout_rpc' in pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'global child order creation is scoped to the authenticated checkout transaction');
select ok(position('global cod deposit transfer method is not configured and enabled' in lower(pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure)))>0,
  'COD checkout rejects a deposit without a configured, enabled transfer method');
select ok(position('paid_amount>=order_row.total_amount' in lower(pg_get_functiondef('public.review_payment(uuid,public.payment_status,text,text,text)'::regprocedure)))>0,
  'global order status depends on the sum of approved payment rows');
select ok(position('global cash can be recorded only after delivery' in lower(pg_get_functiondef('public.review_payment(uuid,public.payment_status,text,text,text)'::regprocedure)))>0,
  'the global COD balance cannot be marked collected before delivery');
select ok(position('fulfillment_status' in lower(pg_get_functiondef('public.get_admin_payments_page(text,integer,integer)'::regprocedure)))>0,
  'the admin payment queue exposes global delivery state to gate COD collection');
select ok(to_regprocedure('public.submit_payment_receipt(uuid,uuid,text)') is not null
  and position('p_payment_id' in pg_get_functiondef('public.submit_payment_receipt(uuid,uuid,text)'::regprocedure))>0,
  'receipt submission targets the exact transfer payment on a multi-payment order');

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous)
values('00000000-0000-0000-0000-000000000128','authenticated','authenticated','cod-checkout-customer@example.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now(),false,false);
insert into public.profiles(id,email,full_name,role,is_active)
values('00000000-0000-0000-0000-000000000128','cod-checkout-customer@example.invalid','COD Test Customer','customer',true)
on conflict(id) do update set is_active=true,role='customer';
insert into public.addresses(id,user_id,label,line1,city,country,phone)
values('00000000-0000-0000-0000-000000000130','00000000-0000-0000-0000-000000000128','Test','Test Street','Cairo','EG','01000000000');
insert into public.categories(id,name,slug,is_active)
values('00000000-0000-0000-0000-000000000131','{"ar":"اختبار","en":"Test"}'::jsonb,'cod-deposit-test',true);
insert into public.global_dropship_suppliers(id,provider_id,external_supplier_id,display_name,source_country,status)
values('00000000-0000-0000-0000-000000000133','cj','cod-deposit-test','COD Test Supplier','US','active');
insert into public.products(id,vendor_id,category_id,name,description,price,tax_rate,stock_quantity,is_available,catalog_scope,global_eta_days_min,global_eta_days_max)
values('00000000-0000-0000-0000-000000000132',null,'00000000-0000-0000-0000-000000000131','{"ar":"منتج اختبار","en":"Test item"}'::jsonb,'{}'::jsonb,100,0,10,true,'global',10,20);
insert into public.global_product_sources(product_id,provider_id,supplier_id,external_product_id,source_status,original_name,supplier_currency,supplier_cost,international_shipping_cost,fx_rate,landed_cost_snapshot,sale_price_snapshot,synced_stock,approved_by,approved_at)
values('00000000-0000-0000-0000-000000000132','cj','00000000-0000-0000-0000-000000000133','cod-deposit-test-product','published','{"en":"Test item"}'::jsonb,'EGP',50,400,1,450,500,10,'00000000-0000-0000-0000-000000000128',now());
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000128',true);
insert into public.carts(id,user_id) values('00000000-0000-0000-0000-000000000134','00000000-0000-0000-0000-000000000128');
insert into public.cart_items(cart_id,product_id,quantity,unit_price)
values('00000000-0000-0000-0000-000000000134','00000000-0000-0000-0000-000000000132',1,100);
update public.app_settings set value='100'::jsonb where key='global_shipping.customer_charge_rate_percent';
update public.app_settings set value='true'::jsonb where key='payments.cash.enabled';
update public.app_settings set value='true'::jsonb where key='payments.instapay.enabled';
update public.app_settings set value='50'::jsonb where key='global_shipping.cod_deposit.rate_percent';
update public.app_settings set value='"instapay"'::jsonb where key='global_shipping.cod_deposit.payment_method';
create temporary table cod_deposit_checkout_result(parent_order_id uuid,order_id uuid);
do $$
declare v_parent_id uuid;
begin
  select x.parent_order_id into v_parent_id from public.create_parent_order_with_options_unkeyed(
    '00000000-0000-0000-0000-000000000130','COD deposit integration test','cash'
  ) x;
  insert into cod_deposit_checkout_result(parent_order_id,order_id)
    select v_parent_id,o.id from public.orders o where o.parent_order_id=v_parent_id and o.fulfillment_type='global';
end;
$$;
select is((select count(*) from public.payments p join cod_deposit_checkout_result r on r.order_id=p.order_id),2::bigint,
  'global cash checkout creates one online deposit and one COD balance');
select is((select sum(p.amount) from public.payments p join cod_deposit_checkout_result r on r.order_id=p.order_id),500::numeric,
  'deposit and COD balance still equal the full order total');
select ok(exists(select 1 from public.payments p join cod_deposit_checkout_result r on r.order_id=p.order_id
    where p.payment_component='global_shipping_deposit' and p.method='instapay' and p.amount=200)
  and exists(select 1 from public.payments p join cod_deposit_checkout_result r on r.order_id=p.order_id
    where p.payment_component='cash_on_delivery_balance' and p.method='cash' and p.amount=300),
  'checkout snapshots the 200 EGP shipping deposit and 300 EGP cash balance');
select ok(exists(select 1 from public.global_fulfillments f join cod_deposit_checkout_result r on r.order_id=f.order_id
  where f.customer_shipping_fee_snapshot_egp=400 and f.shipping_deposit_rate_snapshot_percent=50
    and f.shipping_deposit_amount_snapshot_egp=200 and f.cash_on_delivery_amount_snapshot_egp=300
    and f.remaining_balance_snapshot_egp=500),
  'the customer shipping and payment breakdown is snapshotted on fulfillment creation');
select is((select o.payment_status::text from public.orders o join cod_deposit_checkout_result r on r.order_id=o.id),'pending',
  'new split-payment global orders remain pending until payments are collected');
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous)
values('00000000-0000-0000-0000-000000000129','authenticated','authenticated','cod-checkout-admin@example.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now(),false,false);
alter table public.profiles disable trigger user;
update public.profiles set full_name='COD Test Admin',role='admin',is_active=true,staff_permissions_enforced=false
where id='00000000-0000-0000-0000-000000000129';
alter table public.profiles enable trigger user;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000129',true);
select ok((public.get_global_cod_deposit_policy()->>'rate_percent')::numeric=50
  and public.get_global_cod_deposit_policy()->'available_methods' ? 'instapay',
  'payment staff can read the active COD deposit rate and enabled transfer methods');
update public.payments p set receipt_path=r.order_id::text||'/'||p.id::text||'.receipt'
from cod_deposit_checkout_result r where p.order_id=r.order_id and p.payment_component='global_shipping_deposit';
do $$
declare v_payment_id uuid;
begin
  select p.id into v_payment_id from public.payments p join cod_deposit_checkout_result r on r.order_id=p.order_id
    where p.payment_component='global_shipping_deposit';
  perform public.review_payment(v_payment_id,'paid',null,null,null);
end;
$$;
select ok((select o.payment_status='pending' and f.transfer_collected_snapshot_egp=200 and f.remaining_balance_snapshot_egp=300
  from cod_deposit_checkout_result r join public.orders o on o.id=r.order_id join public.global_fulfillments f on f.order_id=o.id),
  'approving the deposit records 200 EGP collection while keeping the COD order pending');
update public.global_fulfillments f set status='delivered' from cod_deposit_checkout_result r where f.order_id=r.order_id;
do $$
declare v_payment_id uuid;
begin
  select p.id into v_payment_id from public.payments p join cod_deposit_checkout_result r on r.order_id=p.order_id
    where p.payment_component='cash_on_delivery_balance';
  perform public.review_payment(v_payment_id,'paid',null,'admin','test-cod-cash');
end;
$$;
select ok((select o.payment_status='paid' and f.cash_collected_snapshot_egp=300 and f.remaining_balance_snapshot_egp=0
  from cod_deposit_checkout_result r join public.orders o on o.id=r.order_id join public.global_fulfillments f on f.order_id=o.id),
  'after delivery the COD balance can be recorded and the remaining amount reaches zero');
select is((select count(*) from public.audit_logs a where a.action='payment_approved'
  and a.entity_id in (select p.id from public.payments p join cod_deposit_checkout_result r on r.order_id=p.order_id)),2::bigint,
  'both deposit and delivery collection are recorded in the immutable audit log');
do $$begin perform public.set_global_cod_deposit_policy(75,'instapay'); end$$;
select is((select f.shipping_deposit_rate_snapshot_percent from public.global_fulfillments f join cod_deposit_checkout_result r on r.order_id=f.order_id),50::numeric,
  'changing the deposit policy does not rewrite an existing order snapshot');
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous)
values('00000000-0000-0000-0000-000000000135','authenticated','authenticated','full-electronic-customer@example.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now(),false,false);
insert into public.addresses(id,user_id,label,line1,city,country,phone)
values('00000000-0000-0000-0000-000000000136','00000000-0000-0000-0000-000000000135','Test','Test Street','Cairo','EG','01000000001');
insert into public.carts(id,user_id) values('00000000-0000-0000-0000-000000000137','00000000-0000-0000-0000-000000000135');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000135',true);
insert into public.cart_items(cart_id,product_id,quantity,unit_price)
values('00000000-0000-0000-0000-000000000137','00000000-0000-0000-0000-000000000132',1,100);
create temporary table full_electronic_checkout_result(parent_order_id uuid,order_id uuid);
do $$
declare v_parent_id uuid;
begin
  select x.parent_order_id into v_parent_id from public.create_parent_order_with_options_unkeyed(
    '00000000-0000-0000-0000-000000000136','Full electronic test','instapay'
  ) x;
  insert into full_electronic_checkout_result(parent_order_id,order_id)
    select v_parent_id,o.id from public.orders o where o.parent_order_id=v_parent_id and o.fulfillment_type='global';
end;
$$;
select is((select count(*) from public.payments p join full_electronic_checkout_result r on r.order_id=p.order_id),1::bigint,
  'full electronic global payment creates one payment row with no delivery balance');
select ok(exists(select 1 from public.payments p join full_electronic_checkout_result r on r.order_id=p.order_id
  where p.payment_component='order_total' and p.method='instapay' and p.amount=500)
  and not exists(select 1 from public.payments p join full_electronic_checkout_result r on r.order_id=p.order_id
    where p.payment_component in ('global_shipping_deposit','cash_on_delivery_balance')),
  'full electronic checkout collects the entire product and shipping total upfront');
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare v_order_id uuid;
begin
  select r.order_id into v_order_id from full_electronic_checkout_result r;
  if public.apply_payment_webhook('test_gateway','cod-full-electronic-event','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'capture',v_order_id,'provider-capture-reference',500,'EGP',true,array['instapay'],'{}'::jsonb)<>'processed' then
    raise exception 'Full electronic payment webhook was not processed';
  end if;
end;
$$;
select ok((select o.payment_status='paid' and p.status='paid' and f.transfer_collected_snapshot_egp=500 and f.remaining_balance_snapshot_egp=0
  from full_electronic_checkout_result r join public.orders o on o.id=r.order_id
  join public.payments p on p.order_id=o.id join public.global_fulfillments f on f.order_id=o.id),
  'webhook confirmation marks a full electronic global order paid and updates collected balance');
select is((select count(*) from public.payment_webhook_events e where e.provider='test_gateway' and e.event_id='cod-full-electronic-event' and e.status='processed'),1::bigint,
  'successful global payment webhooks are recorded once');
select set_config('request.jwt.claim.role','authenticated',true);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,is_sso_user,is_anonymous)
values('00000000-0000-0000-0000-000000000138','authenticated','authenticated','cod-webhook-customer@example.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now(),false,false);
insert into public.addresses(id,user_id,label,line1,city,country,phone)
values('00000000-0000-0000-0000-000000000139','00000000-0000-0000-0000-000000000138','Test','Test Street','Cairo','EG','01000000002');
insert into public.carts(id,user_id) values('00000000-0000-0000-0000-000000000140','00000000-0000-0000-0000-000000000138');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000138',true);
insert into public.cart_items(cart_id,product_id,quantity,unit_price)
values('00000000-0000-0000-0000-000000000140','00000000-0000-0000-0000-000000000132',1,100);
create temporary table cod_webhook_checkout_result(parent_order_id uuid,order_id uuid);
do $$
declare v_parent_id uuid;
begin
  select x.parent_order_id into v_parent_id from public.create_parent_order_with_options_unkeyed(
    '00000000-0000-0000-0000-000000000139','COD webhook test','cash'
  ) x;
  insert into cod_webhook_checkout_result(parent_order_id,order_id)
    select v_parent_id,o.id from public.orders o where o.parent_order_id=v_parent_id and o.fulfillment_type='global';
end;
$$;
select is((select sum(p.amount) filter(where p.payment_component='global_shipping_deposit') from public.payments p join cod_webhook_checkout_result r on r.order_id=p.order_id),300::numeric,
  'updated deposit policy is snapshotted on new COD orders');
select set_config('request.jwt.claim.role','service_role',true);
do $$
declare v_order_id uuid;
begin
  select r.order_id into v_order_id from cod_webhook_checkout_result r;
  if public.apply_payment_webhook('test_gateway','cod-partial-deposit-event','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    'capture',v_order_id,'provider-deposit-reference',300,'EGP',true,array['instapay'],'{}'::jsonb)<>'processed' then
    raise exception 'COD deposit webhook was not processed';
  end if;
end;
$$;
select ok((select o.payment_status='pending' and f.transfer_collected_snapshot_egp=300 and f.cash_on_delivery_amount_snapshot_egp=200 and f.remaining_balance_snapshot_egp=200
  from cod_webhook_checkout_result r join public.orders o on o.id=r.order_id join public.global_fulfillments f on f.order_id=o.id),
  'payment webhook approval of a partial shipping deposit keeps the global COD order pending');

select * from finish();
rollback;
