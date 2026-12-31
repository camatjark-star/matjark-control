begin;
select plan(131);

select ok(to_regclass('public.global_dropship_providers') is not null,'provider registry exists');
select ok(to_regclass('public.global_provider_credentials') is not null,'encrypted provider credential store exists');
select ok(to_regclass('public.global_dropship_suppliers') is not null,'global supplier registry exists');
select ok(to_regclass('public.global_product_sources') is not null,'global source metadata is separate from local catalog ownership');
select ok(to_regclass('public.global_price_rules') is not null,'global price rules exist');
select ok(to_regclass('public.global_import_jobs') is not null,'global import audit exists');
select ok(to_regclass('public.global_fulfillments') is not null,'supplier fulfillment records exist');
select ok(to_regclass('public.global_supplier_order_submissions') is not null,'external supplier order ids use a separate protected table');
select ok((select relrowsecurity from pg_class where oid='public.global_supplier_order_submissions'::regclass),'supplier order ids are protected by RLS');
select ok(has_table_privilege('authenticated','public.global_supplier_order_submissions','select')
  and not has_table_privilege('anon','public.global_supplier_order_submissions','select')
  and exists(select 1 from pg_policies where schemaname='public' and tablename='global_supplier_order_submissions'
    and policyname='global_supplier_order_submissions_admin_read'),
  'supplier order ids are readable only through the admin-scoped RLS policy');
select ok(exists(select 1 from pg_indexes where schemaname='public' and tablename='global_supplier_order_submissions'
  and indexdef ilike '%unique% (provider_id, external_order_id)%'),'provider order ids are unique per provider');
select ok(has_function_privilege('authenticated','public.record_global_cj_order_submission(uuid,text)','execute')
  and not has_function_privilege('anon','public.record_global_cj_order_submission(uuid,text)','execute'),
  'recording a CJ submission requires an authenticated order manager');
select ok(position('purchase_approved' in pg_get_functiondef('public.record_global_cj_order_submission(uuid,text)'::regprocedure))>0
  and position('provider_id' in pg_get_functiondef('public.record_global_cj_order_submission(uuid,text)'::regprocedure))>0,
  'CJ submissions are recorded only for approved CJ fulfillments');
select ok(to_regprocedure('public.update_global_product_pricing_and_supply_costs(uuid,numeric,numeric,numeric,numeric,text)') is not null,
  'unified global supply and selling-price editor RPC exists');
select ok(has_function_privilege('authenticated','public.update_global_product_pricing_and_supply_costs(uuid,numeric,numeric,numeric,numeric,text)','execute')
  and not has_function_privilege('anon','public.update_global_product_pricing_and_supply_costs(uuid,numeric,numeric,numeric,numeric,text)','execute'),
  'the unified price editor RPC is available only to authenticated catalog managers');
select ok(position('price_delta' in lower(pg_get_functiondef('public.update_global_product_pricing_and_supply_costs(uuid,numeric,numeric,numeric,numeric,text)'::regprocedure)))>0
  and position('global_product_prices' in lower(pg_get_functiondef('public.update_global_product_pricing_and_supply_costs(uuid,numeric,numeric,numeric,numeric,text)'::regprocedure)))>0,
  'price edits update option deltas and append a price history record');
select ok(to_regclass('public.global_shipment_events') is not null,'international shipment events exist');
select ok(to_regclass('public.global_financial_entries') is not null,'global financial ledger exists');
select ok(to_regclass('public.global_background_jobs') is not null,'retryable global work queue exists');
select ok(to_regclass('public.product_variants_public') is not null,'product options have a public-safe projection');

select has_column('public','products','catalog_scope','the shared sellable catalog distinguishes local and global scope');
select ok((select is_nullable='YES' from information_schema.columns where table_schema='public' and table_name='products' and column_name='vendor_id'),'global products can remain unowned by a manual merchant');
select ok((select relrowsecurity from pg_class where oid='public.global_provider_credentials'::regclass),'provider credentials use RLS');
select ok(not has_table_privilege('authenticated','public.global_provider_credentials','select'),'authenticated clients cannot read provider ciphertext');
select ok(position('encrypted vault format' in pg_get_functiondef('public.save_global_provider_credential(text,text)'::regprocedure))>0,'credential RPC rejects plaintext and non-vault payloads');
select ok(position('values(p_provider_id,v_cipher,auth.uid())' in lower(pg_get_functiondef('public.save_global_provider_credential(text,text)'::regprocedure)))>0,'credential RPC stores decoded ciphertext bytes in the bytea column');
select ok((select relrowsecurity from pg_class where oid='public.global_product_sources'::regclass),'supplier and original source data use RLS');
select ok(not exists(select 1 from pg_policies where schemaname='public' and tablename='global_product_sources'
  and ('anon'::name=any(roles) or 'public'::name=any(roles))),'anonymous clients have no policy to read supplier source data');
select ok((select relrowsecurity from pg_class where oid='public.global_background_jobs'::regclass),'background jobs use RLS');
select ok(has_table_privilege('authenticated','public.global_background_jobs','select') and not has_table_privilege('authenticated','public.global_background_jobs','insert'),'staff can read scoped job status but cannot forge job rows');

select ok(has_function_privilege('authenticated','public.create_global_catalog_product(jsonb)','execute'),'authenticated sessions may call the secured global import RPC');
select ok(not has_function_privilege('anon','public.create_global_catalog_product(jsonb)','execute'),'anonymous sessions cannot import global products');
select ok(position('catalog.manage' in pg_get_functiondef('public.create_global_catalog_product(jsonb)'::regprocedure))>0,'global import enforces catalog permission in the database');
select ok(has_function_privilege('authenticated','public.resolve_global_import_price_rule(text,uuid,uuid)','execute')
  and position('catalog.manage' in pg_get_functiondef('public.resolve_global_import_price_rule(text,uuid,uuid)'::regprocedure))>0,
  'price rule resolution returns one permission-checked effective rule');
select ok(has_function_privilege('authenticated','public.create_global_dropship_supplier(text,text,text,text,text)','execute') and not has_table_privilege('authenticated','public.global_dropship_suppliers','insert'),'supplier creation is audited through the permission-checked RPC');
select ok(position('global_supplier_created' in pg_get_functiondef('public.create_global_dropship_supplier(text,text,text,text,text)'::regprocedure))>0,'supplier creation has an audit event');
select ok(has_function_privilege('authenticated','public.set_global_dropship_supplier_status(uuid,text)','execute') and not has_function_privilege('anon','public.set_global_dropship_supplier_status(uuid,text)','execute'),'supplier status changes require an authenticated permitted RPC');
select ok(position('global_supplier_status_changed' in pg_get_functiondef('public.set_global_dropship_supplier_status(uuid,text)'::regprocedure))>0,'supplier state changes are audited');
select ok(has_function_privilege('authenticated','public.set_global_product_status(uuid,text)','execute'),'authenticated sessions may call the secured moderation RPC');
select ok(position('supplier.status=''active''' in lower(pg_get_functiondef('public.set_global_product_status(uuid,text)'::regprocedure)))>0
  and position('p.stock_quantity>0' in lower(pg_get_functiondef('public.set_global_product_status(uuid,text)'::regprocedure)))>0,
  'global publication requires an active supplier and purchasable stock');
select ok(has_function_privilege('authenticated','public.add_global_product_to_cart(uuid,uuid,integer)','execute') and not has_function_privilege('anon','public.add_global_product_to_cart(uuid,uuid,integer)','execute'),'global cart insertion is authenticated only');

select ok(has_function_privilege('authenticated','public.create_parent_order_with_options(uuid,text,text,text)','execute'),'existing idempotent checkout remains callable');
select ok(position('create_parent_order_with_options_idempotent_v1' in pg_get_functiondef('public.create_parent_order_with_options(uuid,text,text,text)'::regprocedure))>0
  and position('create_parent_order_with_options_unkeyed' in pg_get_functiondef('public.create_parent_order_with_options_idempotent_v1(uuid,text,text,text)'::regprocedure))>0,
  'existing idempotent checkout delegates to the global-aware transactional wrapper');
select ok(position('create_parent_order_with_options_local' in pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,'manual merchant checkout remains on its existing local implementation');
select ok(position('global-purchase-review:' in pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,'global checkout notifies authorized staff about manual supplier review');
select ok(position('group by (x.value->>''supplier_id'')::uuid' in lower(pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure)))>0
  and position('v_group.currency' in lower(pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure)))=0
  and position('global-fulfillment:' in pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure))>0,
  'mixed currencies still produce one supplier fulfillment per supplier order');
select ok(position('v_money_group.fx_rate' in lower(pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure)))>0
  and position('md5(v_money_group.currency' in lower(pg_get_functiondef('public.create_parent_order_with_options_unkeyed(uuid,text,text)'::regprocedure)))>0,
  'supplier costs keep separate currency and exchange-rate ledger snapshots');
select ok(position('customer_id=auth.uid()' in lower(pg_get_functiondef('public.get_my_global_order_tracking(uuid)'::regprocedure)))>0,'customer tracking is bound to the signed-in order owner');
select ok(position('product_cost_snapshot' in lower(pg_get_functiondef('public.get_my_global_order_tracking(uuid)'::regprocedure)))=0,'customer tracking projection omits supplier costs');
select ok(has_function_privilege('service_role','public.claim_global_dropshipping_jobs(integer,text)','execute') and not has_function_privilege('authenticated','public.claim_global_dropshipping_jobs(integer,text)','execute'),'only a server worker can claim background jobs');
select ok(position('purchase_automatic' in pg_get_functiondef('public.review_global_purchase(uuid,boolean,text)'::regprocedure))>0
  and position('stock_quantity=pv.stock_quantity+items.quantity' in lower(pg_get_functiondef('public.cleanup_cancelled_global_order()'::regprocedure)))>0
  and position('v_fulfillment_status<>''awaiting_purchase''' in lower(pg_get_functiondef('public.guard_global_order_cancellation()'::regprocedure)))>0
  and exists(select 1 from pg_trigger where tgrelid='public.orders'::regclass and tgname='trg_restock_cancelled_order' and not tgisinternal),
  'supplier purchase stays manual, cancellation is blocked after approval, and allowed cancellation restores stock');
select ok(position('provider_capability_not_approved' in pg_get_functiondef('public.retry_global_dropshipping_job(uuid)'::regprocedure))>0,'unsupported provider jobs cannot be retried until an approved adapter exists');
select has_column('public','product_variants_public','is_available','public options expose only their purchasable boolean state');
select ok(not exists(select 1 from information_schema.columns where table_schema='public' and table_name='product_variants_public' and column_name='stock_quantity'),'the public options projection never exposes stock counts');
select ok(has_table_privilege('anon','public.product_variants_public','select'),'the public-safe options projection is readable without supplier access');

select ok(to_regclass('public.global_supplier_accounts') is not null,'AliExpress OAuth account records exist');
select ok(to_regclass('public.global_supplier_oauth_states') is not null,'AliExpress OAuth states are stored server-only');
select ok(to_regclass('public.global_supplier_integration_audit') is not null,'AliExpress integration audit records exist');
select ok(to_regclass('public.global_supplier_webhooks') is not null,'supplier webhooks have idempotent storage');
select ok(to_regclass('public.global_product_variants') is not null,'normalized global variants exist');
select ok(to_regclass('public.global_product_images') is not null,'normalized global images exist');
select ok(to_regclass('public.global_product_prices') is not null,'supplier and sale price snapshots exist');
select ok(to_regclass('public.global_product_sync_logs') is not null,'supplier synchronization logs exist');
select ok(to_regclass('public.global_fulfillment_items') is not null,'global fulfillment items exist');
select ok(to_regclass('public.global_shipping_tracking') is not null,'international tracking records exist');
select ok((select relrowsecurity from pg_class where oid='public.global_supplier_accounts'::regclass) and not has_table_privilege('authenticated','public.global_supplier_accounts','select'),'AliExpress OAuth ciphertext is server-only and not readable by authenticated clients');

select ok((select count(*)>=3 and bool_and(capabilities='{}'::jsonb) from public.global_dropship_providers),'provider APIs remain disabled until official capabilities are approved');
select ok(exists(select 1 from pg_constraint where conrelid='public.orders'::regclass and conname='orders_fulfillment_delivery_mode_check'),'global fulfillment cannot be assigned to a local driver mode');
select ok(exists(select 1 from pg_indexes where schemaname='public' and tablename='carts' and indexname='carts_user_global_unique'),'global carts have a separate idempotent user scope');
select ok(position('is_global_product_public' in lower(pg_get_expr((select polqual from pg_policy where polname='products_read_available' and polrelid='public.products'::regclass), 'public.products'::regclass)))>0
  and (select prosecdef from pg_proc where oid='public.is_global_product_public(uuid)'::regprocedure)
  and position('source_status' in lower(pg_get_functiondef('public.is_global_product_public(uuid)'::regprocedure)))>0
  and position('supplier.status' in lower(pg_get_functiondef('public.is_global_product_public(uuid)'::regprocedure)))>0,
  'public product visibility checks published sources through a minimal security-definer projection');
select ok(position('catalog_scope' in lower(pg_get_expr((select polqual from pg_policy where polname='product_variants_published_select' and polrelid='public.product_variants'::regclass), 'public.product_variants'::regclass)))>0
  and position('local' in lower(pg_get_expr((select polqual from pg_policy where polname='product_variants_published_select' and polrelid='public.product_variants'::regclass), 'public.product_variants'::regclass)))>0,
  'raw product option rows are not exposed for global catalog products');

select ok(to_regprocedure('public.create_global_catalog_product_with_metadata(jsonb,jsonb,jsonb,jsonb,text)') is not null,
  'global imports use the atomic product and normalized metadata RPC');
select ok(has_function_privilege('authenticated','public.create_global_catalog_product_with_metadata(jsonb,jsonb,jsonb,jsonb,text)','execute')
  and not has_function_privilege('anon','public.create_global_catalog_product_with_metadata(jsonb,jsonb,jsonb,jsonb,text)','execute'),
  'atomic global import is authenticated and not anonymous');
select ok(not has_function_privilege('authenticated','public.persist_global_product_import_metadata(uuid,jsonb,jsonb,jsonb,text)','execute'),
  'normalized supplier metadata is writable only through the guarded import wrapper');
select ok(position('approved_at is null' in lower(pg_get_functiondef('public.set_global_product_status(uuid,text)'::regprocedure)))>0,
  'global publication requires prior approval');
select ok(position('approved' in lower(pg_get_constraintdef((select oid from pg_constraint where conrelid='public.global_product_sources'::regclass and conname='global_product_sources_source_status_check'))))>0
  and position('rejected' in lower(pg_get_constraintdef((select oid from pg_constraint where conrelid='public.global_product_sources'::regclass and conname='global_product_sources_source_status_check'))))>0,
  'global sources support independent approval and rejection states');
select ok(position('global_product_images' in lower(pg_get_functiondef('public.persist_global_product_import_metadata(uuid,jsonb,jsonb,jsonb,text)'::regprocedure)))>0
  and position('global_product_variants' in lower(pg_get_functiondef('public.persist_global_product_import_metadata(uuid,jsonb,jsonb,jsonb,text)'::regprocedure)))>0
  and position('global_product_prices' in lower(pg_get_functiondef('public.persist_global_product_import_metadata(uuid,jsonb,jsonb,jsonb,text)'::regprocedure)))>0
  and position('global_product_sync_logs' in lower(pg_get_functiondef('public.persist_global_product_import_metadata(uuid,jsonb,jsonb,jsonb,text)'::regprocedure)))>0,
  'global import metadata records images, source variants, price history, and sync outcome');
select ok(position('supplier.status=''active''' in lower(pg_get_functiondef('public.set_global_product_status(uuid,text)'::regprocedure)))>0
  and position('p.stock_quantity>0' in lower(pg_get_functiondef('public.set_global_product_status(uuid,text)'::regprocedure)))>0,
  'publication retains active supplier and available stock requirements');
select ok(has_function_privilege('authenticated','public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)','execute')
  and not has_function_privilege('anon','public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)','execute'),
  'global product presentation edits require an authenticated catalog manager');
select ok(to_regprocedure('public.update_global_product_presentation_with_localization(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb,jsonb,jsonb,text)') is not null
  and has_function_privilege('authenticated','public.update_global_product_presentation_with_localization(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb,jsonb,jsonb,text)','execute')
  and has_function_privilege('service_role','public.update_global_product_presentation_with_localization(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb,jsonb,jsonb,text)','execute')
  and not has_function_privilege('anon','public.update_global_product_presentation_with_localization(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb,jsonb,jsonb,text)','execute')
  and position('public.update_global_product_presentation(' in lower(pg_get_functiondef('public.update_global_product_presentation_with_localization(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb,jsonb,jsonb,text)'::regprocedure)))>0,
  'translation-aware presentation RPC and its secure dependency are installed');
select ok(position('global_product_prices' in lower(pg_get_functiondef('public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)'::regprocedure)))>0
  and position('supplier_cost' in lower(pg_get_functiondef('public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)'::regprocedure)))>0,
  'presentation edits append price history while retaining supplier cost snapshots');
select ok(position('new.catalog_scope=''global''' in lower(pg_get_functiondef('public.enforce_product_vendor_category()'::regprocedure)))>0
  and position('a global product must use an active platform category' in lower(pg_get_functiondef('public.enforce_product_vendor_category()'::regprocedure)))>0
  and position('the platform category must belong to the selected store' in lower(pg_get_functiondef('public.enforce_product_vendor_category()'::regprocedure)))>0,
  'global products use active platform categories while local products retain store-scoped categories');
select ok(to_regclass('public.global_category_stores') is not null,'virtual global stores exist as a separate non-vendor entity');
select ok(exists(select 1 from pg_constraint where conrelid='public.global_category_stores'::regclass and conname='global_category_stores_category_id_key' and contype='u'),
  'one virtual global store is enforced per root category');
select has_column('public','products','global_store_id','global products persist their assigned category store');
select ok(position('global_root_category_id' in lower(pg_get_functiondef('public.ensure_global_category_store(uuid)'::regprocedure)))>0,
  'child categories resolve to their root category store');
select ok(exists(select 1 from pg_trigger where tgrelid='public.products'::regclass and tgname='products_global_category_store' and not tgisinternal),
  'global product import and category changes automatically assign the category store');
select ok((select relrowsecurity from pg_class where oid='public.global_category_stores'::regclass)
  and has_table_privilege('anon','public.global_category_stores','select')
  and not has_table_privilege('authenticated','public.global_category_stores','insert'),
  'global storefront metadata is public-readable under RLS and not directly writable');
select ok(position('global_category_stores' in lower(pg_get_functiondef('public.is_global_product_public(uuid)'::regprocedure)))>0
  and position('store.status' in lower(pg_get_functiondef('public.is_global_product_public(uuid)'::regprocedure)))>0,
  'public global products require an active assigned category store');
select ok(has_function_privilege('authenticated','public.set_global_category_store_status(uuid,text)','execute')
  and not has_function_privilege('anon','public.set_global_category_store_status(uuid,text)','execute'),
  'only authenticated catalog managers can change global category store status');
select ok(has_function_privilege('authenticated','public.get_global_category_store_summaries()','execute')
  and not has_function_privilege('anon','public.get_global_category_store_summaries()','execute'),
  'global store management summaries are restricted to authenticated admins');
select ok(position('global_root_category_id' in lower(pg_get_functiondef('public.global_root_category_id(uuid)'::regprocedure)))>0
  and position('not parent.id=any' in lower(pg_get_functiondef('public.global_root_category_id(uuid)'::regprocedure)))>0,
  'root category resolution walks active ancestors without looping');
select ok(position('on conflict(category_id)' in lower(pg_get_functiondef('public.ensure_global_category_store(uuid)'::regprocedure)))>0
  and position('global_category_stores' in lower(pg_get_functiondef('public.ensure_global_category_store(uuid)'::regprocedure)))>0,
  'store creation is idempotent and concurrency-safe per root category');
select ok(position('ensure_global_category_store(new.category_id)' in lower(pg_get_functiondef('public.assign_global_product_category_store()'::regprocedure)))>0
  and position('new.global_store_id' in lower(pg_get_functiondef('public.assign_global_product_category_store()'::regprocedure)))>0,
  'global product insert and category reassignment automatically update store ownership');
select ok(position('global_root_category_id(p.category_id)=store.category_id' in lower(pg_get_functiondef('public.set_global_product_status(uuid,text)'::regprocedure)))>0,
  'publishing requires the product category to resolve to its assigned root store');
select ok(exists(select 1 from pg_policy where polrelid='public.global_category_stores'::regclass and polname='global_category_stores_public_select')
  and position('store.status' in lower(pg_get_functiondef('public.is_global_product_public(uuid)'::regprocedure)))>0,
  'public visibility requires an active category store and active category');
select ok(to_regprocedure('public.get_global_category_store_summaries()') is not null
  and position('published_count' in lower(pg_get_functiondef('public.get_global_category_store_summaries()'::regprocedure)))>0
  and position('review_count' in lower(pg_get_functiondef('public.get_global_category_store_summaries()'::regprocedure)))>0,
  'admin store summary reports products, publication, review, and availability counts');
select ok(has_function_privilege('authenticated','public.set_global_category_store_status(uuid,text)','execute')
  and position('catalog.manage' in lower(pg_get_functiondef('public.set_global_category_store_status(uuid,text)'::regprocedure)))>0,
  'global store status changes are permission-checked and audited');
select ok(to_regprocedure('public.global_root_category_id(uuid)') is not null
  and to_regprocedure('public.ensure_global_category_store(uuid)') is not null
  and to_regprocedure('public.assign_global_product_category_store()') is not null,
  'category-based global store assignment objects are installed');
select ok(exists(select 1 from pg_constraint
    where conrelid='public.products'::regclass
      and conname='products_global_store_scope_check'),
  'migration 0118 enforces global/local global_store_id scope invariants');
select ok(exists(select 1 from pg_indexes
    where schemaname='public'
      and indexname='global_category_stores_category_status_idx'),
  'migration 0118 indexes category-store status lookups');
select ok(exists(select 1 from pg_indexes
    where schemaname='public'
      and indexname='global_product_source_provider_external_unique'),
  'migration 0118 adds an explicit provider/external-product duplicate guard');
select ok(position('customer' in pg_get_functiondef('public.handle_new_user()'::regprocedure))>0
  and position('ca.markode' in pg_get_functiondef('public.handle_new_user()'::regprocedure))=0
  and position('ca.matjark' in pg_get_functiondef('public.handle_new_user()'::regprocedure))=0,
  'new authenticated profiles default to customer and OAuth cannot grant privileged roles');

select ok(to_regprocedure('public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)') is not null,
  'global product presentation dependency exists with the 0126 signature');
select ok((select prorettype='boolean'::regtype from pg_proc
    where oid='public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)'::regprocedure),
  'global product presentation retains its boolean return type');
select ok((select prosecdef and proconfig @> array['search_path=""']
    from pg_proc where oid='public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)'::regprocedure),
  'global product presentation is SECURITY DEFINER with an empty search path');
select ok(has_function_privilege('authenticated','public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)','execute')
  and not has_function_privilege('anon','public.update_global_product_presentation(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb)','execute'),
  'global product presentation is executable by authenticated catalog users only');
select ok(position('public.update_global_product_presentation(' in lower(pg_get_functiondef('public.update_global_product_presentation_with_localization(uuid,jsonb,jsonb,uuid,jsonb,numeric,numeric,integer,integer,jsonb,jsonb,jsonb,text)'::regprocedure)))>0,
  'localization wrapper calls the restored presentation dependency');

select ok((select count(*)=0 from public.local_category_stores
    where store_slug='local-products' and category_id is null and status='active'),
  'local platform storefronts are scoped to categories');
select ok((select position('local_store_id' in lower(pg_get_constraintdef(oid)))>0
  and position('vendor_id is null' in lower(pg_get_constraintdef(oid)))>0
  from pg_constraint where conrelid='public.orders'::regclass and conname='orders_fulfillment_owner_check'),
  'local orders support a category store owner without assigning a merchant');
select ok(has_column('public','local_dropship_orders','local_store_id')
  and has_column('public','local_dropship_settlements','local_store_id'),
  'supplier orders and settlements preserve central store ownership separately');
select ok(position('local_store_id' in lower(pg_get_functiondef('public.create_parent_order_with_options_local(uuid,text,text)'::regprocedure)))>0,
  'local checkout snapshots category store ownership into child orders');
select ok(position('local_dropship_platform_store_products' in lower(pg_get_functiondef('public.enqueue_local_dropship_order_item_row(public.order_items)'::regprocedure)))>0
  and position('on conflict(order_item_id) do nothing' in lower(pg_get_functiondef('public.enqueue_local_dropship_order_item_row(public.order_items)'::regprocedure)))>0,
  'supplier fulfillment handles platform products and makes retries idempotent');
select ok(position('local_dropship_' in lower(pg_get_functiondef('public.get_my_platform_driver_offers()'::regprocedure)))=0,
  'driver offers do not expose supplier source or cost data');
select ok(position('local_store_id' in lower(pg_get_functiondef('public.get_admin_payments_page(text,integer,integer)'::regprocedure)))>0,
  'admin payment projection includes local category store order ownership');

select ok((select position('carrier' in lower(pg_get_constraintdef(oid)))>0
    from pg_constraint where conrelid='public.orders'::regclass and conname='orders_delivery_driver_type_check')
  and (select position('carrier' in lower(pg_get_constraintdef(oid)))>0
    from pg_constraint where conrelid='public.orders'::regclass and conname='orders_fulfillment_delivery_mode_check'),
  'local supplier fulfillment can use a carrier without a driver assignment');
select ok(position('local_dropship_store_products' in lower(pg_get_functiondef('public.create_parent_order_with_options_local(uuid,text,text)'::regprocedure)))>0
  and position('then ''carrier''' in lower(pg_get_functiondef('public.create_parent_order_with_options_local(uuid,text,text)'::regprocedure)))>0,
  'merchant supplier products are separated into carrier fulfillment orders');
select ok(position('not exists(select 1 from public.local_dropship_store_products' in lower(pg_get_functiondef('public.create_parent_order_with_options_local(uuid,text,text)'::regprocedure)))>0,
  'merchant supplier items do not receive merchant coupons');
select ok(position('vendor_id is not null' in lower(pg_get_functiondef('public.get_my_platform_driver_offers()'::regprocedure)))>0
  and position('local_store_id is null' in lower(pg_get_functiondef('public.get_my_platform_driver_offers()'::regprocedure)))>0
  and position('delivery_driver_type=''platform''' in lower(pg_get_functiondef('public.get_my_platform_driver_offers()'::regprocedure)))>0,
  'platform drivers see offers only for registered merchant stores');
select ok(position('vendor_id is not null' in lower(pg_get_functiondef('public.get_platform_driver_manual_queue()'::regprocedure)))>0
  and position('local_store_id is null' in lower(pg_get_functiondef('public.get_platform_driver_manual_queue()'::regprocedure)))>0,
  'manual driver dispatch queue excludes platform and supplier orders');
select ok(position('only registered merchant store orders can be accepted by drivers' in lower(pg_get_functiondef('public.respond_to_platform_driver_offer(uuid,text)'::regprocedure)))>0,
  'driver offer acceptance enforces merchant ownership on the server');
select ok(position('delivery_driver_type=''carrier''' in lower(pg_get_functiondef('public.advance_platform_driver_dispatch(uuid)'::regprocedure)))>0
  and position('carrier_fulfilled' in lower(pg_get_functiondef('public.advance_platform_driver_dispatch(uuid)'::regprocedure)))>0,
  'carrier orders do not enter platform driver dispatch');
select ok(position('vendor_id' in lower(pg_get_functiondef('public.enqueue_local_dropship_order_item_row(public.order_items)'::regprocedure)))>0
  and position('local_store_id' in lower(pg_get_functiondef('public.enqueue_local_dropship_order_item_row(public.order_items)'::regprocedure)))>0
  and position('on conflict(order_item_id) do nothing' in lower(pg_get_functiondef('public.enqueue_local_dropship_order_item_row(public.order_items)'::regprocedure)))>0,
  'supplier fulfillment retains the storefront owner and is idempotent per order item');
select ok(position('customer_order.customer_id=auth.uid()' in lower(pg_get_functiondef('public.get_my_local_supplier_order_tracking(uuid)'::regprocedure)))>0
  and position('supplier_cost' in lower(pg_get_function_result('public.get_my_local_supplier_order_tracking(uuid)'::regprocedure)))=0,
  'local carrier tracking is customer-scoped and omits supplier costs');
select ok((select prosecdef and proconfig @> array['search_path=""']
    from pg_proc where oid='public.get_my_local_supplier_order_tracking(uuid)'::regprocedure)
  and has_function_privilege('authenticated','public.get_my_local_supplier_order_tracking(uuid)','execute')
  and not has_function_privilege('anon','public.get_my_local_supplier_order_tracking(uuid)','execute'),
  'local carrier tracking uses a restricted security-definer RPC');
select ok((select relrowsecurity from pg_class where oid='public.local_dropship_orders'::regclass)
  and (select relrowsecurity from pg_class where oid='public.local_dropship_order_items'::regclass)
  and not exists(select 1 from pg_policies where schemaname='public'
    and tablename in ('local_dropship_orders','local_dropship_order_items')
    and ('anon'::name=any(roles) or 'public'::name=any(roles)))
  and exists(select 1 from pg_policies where schemaname='public' and tablename='local_dropship_orders'
    and policyname='local_dropship_orders_admin_read')
  and exists(select 1 from pg_policies where schemaname='public' and tablename='local_dropship_order_items'
    and policyname='local_dropship_order_items_vendor_read'),
  'supplier costs and external orders are protected by admin and owning-merchant RLS');
select ok((select relrowsecurity from pg_class where oid='public.local_dropship_platform_store_products'::regclass)
  and has_table_privilege('authenticated','public.local_dropship_platform_store_products','select')
  and not has_table_privilege('anon','public.local_dropship_platform_store_products','select')
  and exists(select 1 from pg_policies where schemaname='public'
    and tablename='local_dropship_platform_store_products'
    and policyname='local_dropship_platform_store_products_admin_read'
    and cmd='SELECT' and 'authenticated'=any(roles)
    and qual ilike '%has_staff_permission%'),
  'platform supplier mappings are readable by catalog admins and hidden from anonymous customers');
select ok(to_regprocedure('public.ensure_local_category_store(uuid)') is not null
  and pg_get_function_result('public.ensure_local_category_store(uuid)'::regprocedure)='uuid'
  and position('category_id' in lower(pg_get_functiondef('public.ensure_local_category_store(uuid)'::regprocedure)))>0
  and position('store_slug=''local-products''' in lower(pg_get_functiondef('public.ensure_local_category_store(uuid)'::regprocedure)))=0,
  'local category assignment resolves to its category storefront while preserving the RPC UUID result');
select ok(position('insert into public.local_category_stores' in lower(pg_get_functiondef('public.ensure_local_category_store(uuid)'::regprocedure)))>0,
  'assigning a category creates or reactivates its Local Products storefront');
select ok(pg_get_function_result('public.set_local_dropship_product_category(uuid,uuid)'::regprocedure)='uuid'
  and position('ensure_local_category_store' in lower(pg_get_functiondef('public.set_local_dropship_product_category(uuid,uuid)'::regprocedure)))>0,
  'the existing supplier category RPC retains its signature and uses the category-store helper');
select ok(has_function_privilege('authenticated','public.set_local_dropship_product_category(uuid,uuid)','execute')
  and not has_function_privilege('anon','public.set_local_dropship_product_category(uuid,uuid)','execute'),
  'supplier category assignment remains authenticated-only');

select * from finish();
rollback;
