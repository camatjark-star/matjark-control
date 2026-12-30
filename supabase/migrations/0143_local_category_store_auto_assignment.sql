begin;

create or replace function public.ensure_local_category_store(p_category_id uuid)
returns uuid
language plpgsql
security definer
set search_path=''
as $$
declare
  v_root_id uuid;
  v_category public.categories%rowtype;
  v_store_id uuid;
  v_slug text;
begin
  v_root_id:=public.global_root_category_id(p_category_id);
  if v_root_id is null or v_root_id is distinct from p_category_id then
    raise exception 'Local product category must be an active main category' using errcode='23514';
  end if;

  select * into v_category
  from public.categories
  where id=v_root_id and is_active;
  if not found then
    raise exception 'Local product main category was not found' using errcode='23514';
  end if;

  v_slug:='local-'||coalesce(
    nullif(left(regexp_replace(lower(coalesce(v_category.slug,'')),'[^a-z0-9-]+','-','g'),48),''),
    'category'
  )||'-'||left(replace(v_root_id::text,'-',''),10);

  insert into public.local_category_stores(category_id,store_slug,name,image_url,description,status)
  values(
    v_root_id,
    v_slug,
    jsonb_build_object('ar','منتجات محلية','en','Local Products'),
    v_category.image_url,
    jsonb_build_object(
      'ar','منتجات الموردين المحليين المعتمدة في تصنيف '||coalesce(v_category.name->>'ar',''),
      'en','Approved local supplier products in '||coalesce(v_category.name->>'en','')
    ),
    'active'
  )
  on conflict(category_id) do update set updated_at=now()
  returning id into v_store_id;

  return v_store_id;
end;
$$;
revoke all on function public.ensure_local_category_store(uuid) from public,anon,authenticated;

create or replace function public.assign_local_category_store()
returns trigger
language plpgsql
security definer
set search_path=''
as $$
begin
  if new.catalog_scope='local' and new.vendor_id is null then
    if new.category_id is null then
      raise exception 'A central local product requires a platform category' using errcode='23514';
    end if;
    new.local_store_id:=public.ensure_local_category_store(new.category_id);
  else
    new.local_store_id:=null;
  end if;
  return new;
end;
$$;
revoke all on function public.assign_local_category_store() from public,anon,authenticated;

drop trigger if exists products_local_category_store on public.products;
create trigger products_local_category_store
  before insert or update of catalog_scope,vendor_id,category_id,local_store_id on public.products
  for each row execute function public.assign_local_category_store();

commit;
