whenever sqlerror exit failure rollback
declare
  procedure create_once(ddl varchar2) is
  begin
    execute immediate ddl;
  exception when others then
    if sqlcode != -955 then raise; end if;
  end;
begin
  create_once(q'[
    create table sh_choice_votes (
      story_id varchar2(64) not null,
      edition_no number(9) not null,
      episode_no number(6) not null,
      fork_id varchar2(64) not null,
      reader_tag varchar2(64) not null,
      option_count number(3) not null check(option_count >= 2),
      choice_id varchar2(64) not null,
      primary key(story_id,edition_no,episode_no,fork_id,reader_tag)
    )
  ]');
end;
/
commit;
