whenever sqlerror exit failure rollback
-- One-time snapshot. Never run a blanket visibility change on future works.
declare
  procedure snapshot(ddl varchar2) is
  begin
    execute immediate ddl;
  exception when others then
    if sqlcode != -955 then raise; end if;
  end;
begin
  snapshot(q'[create table sh_legacy_20270101 as
    select s.id,s.story_status,s.updated_at,c.visibility,c.continuation_mode,c.updated_at as control_updated_at
    from storyheaven_stories s left join storyheaven_serial_story_controls c on c.story_id=s.id
    where s.author_user_id='storyheaven-system-ai' and s.content_origin='admin_seed']');
  snapshot(q'[create table sh_legacy_queue_20270101 as
    select id,queue_status,failure_code,updated_at from storyheaven_publication_queue
    where story_id in (select id from sh_legacy_20270101) and queue_status in ('ready','publishing')]');
  snapshot(q'[create table sh_legacy_next_20270101 as
    select story_id,target_episode_no,request_status,failure_code,updated_at from storyheaven_serial_continuations
    where story_id in (select id from sh_legacy_20270101) and request_status in ('requesting','queued')]');
end;
/
declare
  busy number;
begin
  select count(*) into busy from storyheaven_serial_jobs where job_status in ('running','queued','retry_wait');
  if busy>0 then raise_application_error(-20001,'serial_jobs_pending'); end if;
  merge into storyheaven_serial_story_controls c
    using (select id from sh_legacy_20270101 where story_status='published') s
    on (s.id=c.story_id)
    when matched then update set visibility='private',continuation_mode='manual',updated_at=systimestamp
    when not matched then insert(story_id,visibility,continuation_mode) values(s.id,'private','manual');
  update storyheaven_stories set story_status='draft',updated_at=systimestamp
    where story_status='published' and id in (select id from sh_legacy_20270101 where story_status='published');
  update storyheaven_publication_queue set queue_status='canceled',failure_code='operator_story_hidden',updated_at=systimestamp
    where queue_status in ('ready','publishing') and id in (select id from sh_legacy_queue_20270101);
  update storyheaven_serial_continuations set request_status='failed',failure_code='operator_story_hidden',updated_at=systimestamp
    where request_status in ('requesting','queued') and (story_id,target_episode_no) in
    (select story_id,target_episode_no from sh_legacy_next_20270101);
end;
/
commit;
