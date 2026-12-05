create or replace function public.gefen_tender_2027_sync_program_title()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.kind = 'program'
     and new.payload #>> '{details,name}' is distinct from old.payload #>> '{details,name}'
     and nullif(btrim(new.payload #>> '{details,name}'), '') is not null then
    new.title := btrim(new.payload #>> '{details,name}');
  end if;
  return new;
end;
$$;
create trigger gefen_tender_2027_sync_program_title
before update of payload on public.gefen_tender_2027
for each row execute function public.gefen_tender_2027_sync_program_title();
