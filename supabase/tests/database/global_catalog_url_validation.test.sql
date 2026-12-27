begin;
select plan(6);

select ok(to_regprocedure('public.is_safe_global_https_url(text,integer,boolean)') is not null,
  'global import URL validator is installed');
select ok(public.is_safe_global_https_url(
    'https://cf.cjdropshipping.com/quick/product/image.jpg',2000,false),
  'CJ HTTPS image URLs pass validation');
select ok(not public.is_safe_global_https_url(
    E'https://example.com/a\nb',2000,false),
  'URLs containing whitespace are rejected');
select ok(not public.is_safe_global_https_url(
    'https://example.com/'||repeat('a',1200),1200,false),
  'URLs longer than the configured maximum are rejected');
select ok(not public.is_safe_global_https_url(
    'https://user@example.com/product',1200,true),
  'supplier source URLs containing user information are rejected');
select ok(
  position('is_safe_global_https_url' in pg_get_functiondef(
    'public.create_global_catalog_product(jsonb)'::regprocedure))>0
  and position('is_safe_global_https_url' in pg_get_functiondef(
    'public.persist_global_product_import_metadata(uuid,jsonb,jsonb,jsonb,text)'::regprocedure))>0,
  'product and image import RPCs use the safe validator');

select * from finish();
rollback;
