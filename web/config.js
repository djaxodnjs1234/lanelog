// Supabase 프로젝트 주소와 공개(publishable) 키.
// 공개 키는 브라우저에서 쓰라고 만든 값이라 저장소에 올려도 돼요. 기록은 데이터베이스의 행 수준 보안(RLS)이
// 로그인한 본인에게만 보여 줍니다. 비밀(secret) 키는 절대 여기에 넣지 마세요.
export const SUPABASE_URL = 'https://cyhbnvbnwyvwbwnyxeot.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_X22FROqL8JhogHadLFy9DQ_NDPdlq5B';

// 고객 문의. 비어 있으면 그 버튼과 링크를 숨겨요.
// 카카오톡 채널 1:1 채팅 주소는 채널 홈 주소 뒤에 /chat 을 붙인 것 (예: https://pf.kakao.com/_AbCdE/chat)
export const KAKAO_CHANNEL_URL = 'https://pf.kakao.com/_YqAxmX/chat';
export const SUPPORT_EMAIL = 'maesil.app@gmail.com';
export const DEVELOPER = '매실';
// 레인로그를 만든 사람. 첫 화면과 설정 아래에 보여요. 바꾸면 index.html의 author와 안내 문서(privacy, terms, delete-account)도 같이 고쳐요.
export const DEVELOPERS = ['엄태원', '김건우', '박준석'];
