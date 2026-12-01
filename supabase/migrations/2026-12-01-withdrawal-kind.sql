-- 2026-12-01 · 위임동의 기록(agreement_log)에 구분(온라인 / 서면) 칸 추가
-- 목적: 철회 기록을 '철회 기록' 탭에서 온라인 · 서면으로 구분해 보기 위함
-- · 기존 기록은 source 값이 비어 있음(구분 없음)으로 그대로 남음. 지우거나 고치지 않음
-- · 트리거(agreements_log)는 그대로 두고, 함수 본문에 source 값만 함께 기록하도록 바꿈
-- · 개인정보(성명 · 연락처 · 서명)는 기록에 넣지 않음. 세대 · 일시 · 구분 · 처리자만 남음

alter table public.agreement_log add column if not exists source text;
alter table public.agreement_log drop constraint if exists agreement_log_source_chk;
alter table public.agreement_log add constraint agreement_log_source_chk check (source is null or source in ('online', 'paper'));

create or replace function public.agreements_log() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.agreement_log (unit_id, user_id, action, by_user, source)
    values (new.unit_id, new.user_id, 'sign', auth.uid(), new.source);
  else
    insert into public.agreement_log (unit_id, user_id, action, by_user, source)
    values (old.unit_id, old.user_id, 'withdraw', auth.uid(), old.source);
  end if;
  return null;
end $$;

notify pgrst, 'reload schema';
