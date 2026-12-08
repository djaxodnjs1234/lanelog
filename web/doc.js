// 약관·개인정보처리방침·계정 삭제 안내 페이지: config.js에 적은 카카오톡 채널 주소를 채운다.
// 주소가 비어 있으면 카카오톡 줄(data-kakao)은 숨긴 채로 둔다. 이메일은 페이지에 그대로 적혀 있다.
import { KAKAO_CHANNEL_URL } from './config.js';

if (KAKAO_CHANNEL_URL) {
  for (const el of document.querySelectorAll('[data-kakao]')) el.hidden = false;
  for (const a of document.querySelectorAll('a[data-kakao-link]')) a.href = KAKAO_CHANNEL_URL;
}
