-- 2026-12-01b · 위임동의 철회 기록 조회 (운영진 전용)
-- 목적: '철회 기록' 탭에서 기간 · 세대로 철회 이력을 언제든 찾아보기 위함 (확인 여부와 관계없이 전체)
-- · 돌려주는 값: 세대, 철회 일시, 구분(온라인 / 서면, 예전 기록은 빈 값), 처리한 세대, 확인 여부
-- · 성명 · 연락처 · 서명은 기록에 없고, 이 함수도 돌려주지 않음
-- · 운영진이 아니면 호출 불가. 비로그인 · 일반 회원 모두 차단

create or replace function public.admin_withdrawal_list(p_from timestamptz default null, p_to timestamptz default null, p_unit text default null)
returns table (id bigint, unit_id text, withdrawn_at timestamptz, source text, by_unit text, acked boolean)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '운영진만 볼 수 있습니다' using errcode = '42501'; end if;
  return query
    select l.id, l.unit_id, l.at, l.source, p.unit_id, (l.ack_at is not null)
    from public.agreement_log l
    left join public.profiles p on p.id = l.by_user
    where l.action = 'withdraw'
      and (p_from is null or l.at >= p_from)
      and (p_to is null or l.at < p_to)
      and (p_unit is null or l.unit_id = p_unit)
    order by l.at desc, l.id desc;
end $$;

revoke all on function public.admin_withdrawal_list(timestamptz, timestamptz, text) from public, anon;
grant execute on function public.admin_withdrawal_list(timestamptz, timestamptz, text) to authenticated;
notify pgrst, 'reload schema';
