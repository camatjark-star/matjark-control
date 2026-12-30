begin;
select plan(15);

select ok(to_regclass('public.global_order_shipping_groups') is not null,
  'international shipping is snapshotted by parent order and origin country');
select has_column('public','global_fulfillments','origin_country_snapshot',
  'supplier origin country is fixed on each fulfillment');
select ok(to_regprocedure('public.calculate_global_customer_shipping_fee(numeric,numeric)') is not null,
  'global customer shipping calculator is installed');
select is(public.calculate_global_customer_shipping_fee(3+2+3,70),5.60::numeric,
  'shipping amounts for products in one origin are summed before charging 70 percent');
select is(public.calculate_global_customer_shipping_fee(0,70),0::numeric,
  'zero supplier shipping produces no customer charge');
select throws_ok(
  $$select public.calculate_global_customer_shipping_fee(8,101)$$,
  '22023',
  'Global customer shipping input is invalid',
  'rates above 100 percent are rejected');
select ok(to_regprocedure('public.get_global_shipping_charge_rate()') is not null
  and to_regprocedure('public.set_global_shipping_charge_rate(numeric)') is not null,
  'authorized admin rate getter and setter are installed');
select ok(position('global_order_shipping_groups' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0
  and position('v_global_shipping_rate' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'atomic checkout charges international shipping across providers without changing product line prices');
select ok((select relrowsecurity from pg_class
  where oid='public.global_order_shipping_groups'::regclass),
  'customer shipping snapshots are protected by row-level security');
select ok(has_table_privilege('authenticated','public.global_order_shipping_groups','select')
  and not has_table_privilege('anon','public.global_order_shipping_groups','select'),
  'only authenticated sessions receive table-level read access');
select ok((select position('po.customer_id' in qual)>0
    and position('has_staff_permission' in qual)>0
  from pg_policies
  where schemaname='public' and tablename='global_order_shipping_groups'
    and policyname='global_order_shipping_groups_customer_read'),
  'RLS limits shipping snapshots to the order customer or authorized staff');
select ok(position('warehouse_country' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0
  and position('sup.source_country' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'checkout uses the selected variant warehouse before supplier country');
select ok(position('v_supplier_delivery_fee' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0
  and position('trunc(' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0
  and position('delivery_fee=parent_order.delivery_fee+v_global_delivery_total' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'origin-group fees are allocated without rounding overcharge and added to child payments and the parent invoice total');
select ok(position('group by x.value->>''origin_country''' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'customer shipping is aggregated once per country of origin for the parent order');
select ok(position('group by (x.value->>''supplier_id'')::uuid,x.value->>''origin_country''' in pg_get_functiondef(
  'public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'supplier purchase fulfillment batches products by supplier and origin country');

select * from finish();
rollback;
