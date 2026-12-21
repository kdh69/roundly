-- What broke in the last 14 days, most frequent first.
--   npx supabase db query --linked -f supabase/recent_errors.sql
select count(*) as times, count(distinct user_id) as people, max(occurred_at) as last_seen,
       kind, message, max(stack) as stack, view, version, platform
from client_errors
where created_at > now() - interval '14 days'
group by kind, message, view, version, platform
order by times desc, last_seen desc
limit 50;
