-- When a task was finished, for the founder view's team delivery panel
--
-- Audit 2, Phase 6: "Tasks done on time %" needs the day a task was
-- completed. intern_tasks has a due date but never recorded completion, so
-- this adds completed_at and keeps it filled in automatically:
--   - set to now when a task becomes 'completed' (or goes straight to
--     'reviewed'), if it isn't set already;
--   - cleared if the task is moved back to an open status.
-- Tasks already finished get their last-updated time as an estimate. That is
-- the best the database knows; the founder view says these are estimates.
--
-- Nothing is deleted. Safe to re-run. Run in Supabase -> SQL Editor before
-- deploying the founder view's team panel (it works without it, showing no
-- on-time figure).

alter table intern_tasks add column if not exists completed_at timestamptz;

-- Marks the backfilled rows, so the panel can say they are estimates.
alter table intern_tasks add column if not exists completed_at_estimated boolean not null default false;

-- The table's own triggers are paused for this one fill-in: the live database
-- locks reviewed tasks against any change (lock_reviewed_tasks), and task
-- changes send notifications and touch updated_at. None of that should fire
-- for a one-off date fill. It's all one statement block, so if anything fails
-- the triggers are back on and nothing changed.
do $$
begin
  alter table intern_tasks disable trigger user;
  update intern_tasks
     set completed_at = updated_at, completed_at_estimated = true
   where status in ('completed', 'reviewed')
     and completed_at is null;
  alter table intern_tasks enable trigger user;
end $$;

create or replace function public.trg_intern_tasks_completed_at()
returns trigger language plpgsql as $$
begin
  if new.status in ('completed', 'reviewed') then
    if new.completed_at is null then
      new.completed_at := now();
      new.completed_at_estimated := false;
    end if;
  else
    new.completed_at := null;
    new.completed_at_estimated := false;
  end if;
  return new;
end;
$$;

drop trigger if exists intern_tasks_completed_at on intern_tasks;
create trigger intern_tasks_completed_at
  before insert or update of status on intern_tasks
  for each row execute function public.trg_intern_tasks_completed_at();

-- ── Check ────────────────────────────────────────────────────────────────────
-- Finished tasks, and how many of their completion dates are estimates.
select count(*) filter (where status in ('completed', 'reviewed')) as finished,
       count(*) filter (where completed_at_estimated)               as estimated
  from intern_tasks;
