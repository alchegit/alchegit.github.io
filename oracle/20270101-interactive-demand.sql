whenever sqlerror exit sql.sqlcode rollback
declare
  procedure create_once(ddl varchar2) is
  begin
    execute immediate ddl;
  exception when others then
    if sqlcode != -955 then raise; end if;
  end;
begin
  create_once(q'[
    create table sh_story_rounds (
      story_id varchar2(64) not null,
      released number(6) not null check(released >= 5 and mod(released,5)=0),
      goal number(6) not null check(goal between 1 and 100000),
      phase varchar2(12) not null check(phase in ('open','queued','writing','paused','review','ended','published','failed')),
      queued_at number(15), lease_until number(15), claim_id varchar2(64),
      reason varchar2(1000 char),
      primary key(story_id,released)
    )
  ]');
  create_once(q'[
    create table sh_story_requests (
      story_id varchar2(64) not null, released number(6) not null,
      user_id varchar2(80) not null, notify number(1) default 1 not null,
      primary key(story_id,released,user_id),
      foreign key(story_id,released) references sh_story_rounds(story_id,released)
    )
  ]');
  create_once(q'[
    create table sh_story_reads (
      story_id varchar2(64) not null, user_id varchar2(80) not null,
      episode_no number(6) not null, started number(1) default 0 not null,
      reached_end number(1) default 0 not null, replayed number(1) default 0 not null,
      active_seconds number(7) default 0 not null,
      primary key(story_id,user_id,episode_no)
    )
  ]');
  create_once(q'[
    create table sh_story_revisions (
      revision_id varchar2(64) not null, story_id varchar2(64) not null,
      episode_no number(6) not null, manuscript clob not null,
      saved_at timestamp with time zone default systimestamp not null,
      primary key(revision_id,episode_no)
    )
  ]');
  create_once(q'[
    create table sh_story_parts (
      story_id varchar2(64) not null, released number(6) not null,
      episode_no number(6) not null, manuscript clob not null,
      primary key(story_id,episode_no),
      foreign key(story_id,released) references sh_story_rounds(story_id,released)
    )
  ]');
end;
/
insert into sh_story_rounds(story_id,released,goal,phase)
select 'hunter',15,15,'open' from dual
where not exists(select 1 from sh_story_rounds where story_id='hunter')
/
insert into sh_story_rounds(story_id,released,goal,phase)
select pilot.id,5,5,'open'
from (select 'market' id from dual union all select 'beacon' from dual) pilot
where not exists(select 1 from sh_story_rounds where story_id=pilot.id)
/
commit;
