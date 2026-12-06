-- Expose public reward pledge columns in items_public_view (idempotent)
-- Deliberately omits hidden_details and shelf_location.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'items_public_view' and column_name = 'dropoff_ref'
  ) then
    execute $v$
      create or replace view public.items_public_view as
      select
        i.id, i.tag_number, i.type, i.category, i.title, i.description,
        i.color, i.brand, i.photo_url, i.date_lost_or_found, i.location,
        i.status, i.created_by, i.created_at, i.updated_at,
        i.reward_amount_inr, i.reward_note, i.reward_status
      from public.items i
    $v$;
  end if;
end $$;

grant select on public.items_public_view to anon, authenticated;
