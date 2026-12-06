-- Expose drop-off & receipt columns on items_public_view (idempotent)
-- Preserves login wall (revoked from anon, granted to authenticated/service_role)
-- and deliberately omits hidden_details, shelf_location, and original_photo_path.

create or replace view public.items_public_view
as
select
  i.id, i.tag_number, i.type, i.category, i.title, i.description,
  i.color, i.brand, i.photo_url, i.date_lost_or_found, i.location,
  i.status, i.created_by, i.created_at, i.updated_at,
  i.reward_amount_inr, i.reward_note, i.reward_status,
  i.dropoff_ref, i.dropoff_deadline, i.received_at,
  i.receipt_id, i.is_dropoff_expired, i.related_lost_item_id
from public.items i
left join public.profiles p on p.id = i.created_by
where i.title !~* '^Fixture Item'
  and coalesce(p.email, '') !~* '@(test|e2e)\.local$';

revoke all on public.items_public_view from public, anon;
grant select on public.items_public_view to authenticated, service_role;
