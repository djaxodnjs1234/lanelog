// 세 가지 핵심 자세(자유형 호흡·다리 가라앉음·발차기 타이밍)의 바른 자세: 그림 한 장과 포인트 네 개
// 그림은 직접 그린 SVG라서 화면 색(밝은·어두운 모드)을 그대로 따른다. 색은 style.css의 .guide-art에서 정한다.

const water = (y, h = 160 - y) => `<rect class="g-water" x="0" y="${y}" width="320" height="${h}"/>`;
// 물 아래 부분을 살짝 덮어 '잠긴' 느낌을 준다 (사람을 그린 뒤에 덮는다)
const under = (y, h = 160 - y) => `<rect class="g-under" x="0" y="${y}" width="320" height="${h}"/>`;
const surface = d => `<path class="g-surface" d="${d}"/>`;
const label = (x, y, text, anchor = 'start') => `<text class="g-text" x="${x}" y="${y}" text-anchor="${anchor}">${text}</text>`;
const lead = (x1, y1, x2, y2) => `<path class="g-lead" d="M${x1} ${y1}L${x2} ${y2}"/>`;
const arrow = (x1, y1, x2, y2) => {
  const a = Math.atan2(y2 - y1, x2 - x1), l = 7;
  const p = s => `${(x2 - l * Math.cos(a + s)).toFixed(1)} ${(y2 - l * Math.sin(a + s)).toFixed(1)}`;
  return `<path class="g-arrow" d="M${x1} ${y1}L${x2} ${y2}M${p(0.5)}L${x2} ${y2}L${p(-0.5)}"/>`;
};
const svg = (title, body) => `<svg viewBox="0 0 320 160" role="img" aria-label="${title}">${body}</svg>`;

// 옆에서 본 모습: 몸과 함께 고개를 옆으로 돌리고, 한쪽 눈은 물속, 입은 수면 바로 위, 앞팔은 쭉
const breathArt = svg('자유형 호흡: 몸과 함께 고개를 옆으로 돌려 한쪽 눈은 물에 둔 채 입으로 숨을 쉰다', `
  ${water(80)}
  <path class="g-body" d="M198 84L124 86L40 90" stroke-width="15"/>
  <path class="g-body" d="M200 90L302 92" stroke-width="7"/>
  <circle class="g-head" cx="215" cy="80" r="19"/>
  <rect class="g-eye" x="219" y="66" width="10" height="6" rx="3"/>
  <rect class="g-eye" x="219" y="88" width="10" height="6" rx="3"/>
  <ellipse class="g-eye" cx="202" cy="77" rx="3.5" ry="3"/>
  ${under(80)}
  ${surface('M0 80H184Q193 87 203 81Q209 79 215 80H320')}
  ${label(14, 44, '입으로 짧게 ‘파!’')}${lead(120, 48, 198, 74)}
  ${label(316, 44, '팔은 앞으로 쭉', 'end')}${lead(292, 50, 292, 86)}
  ${label(244, 132, '한쪽 눈은 물속')}${lead(240, 125, 226, 96)}
  ${label(14, 132, '물속에서는 코로 ‘음—’')}
  <circle class="g-bubble" cx="66" cy="112" r="3"/><circle class="g-bubble" cx="74" cy="104" r="2.2"/><circle class="g-bubble" cx="60" cy="100" r="1.8"/>
`);

// 위: 고개를 들면 다리가 가라앉는다 / 아래: 시선은 바닥, 가슴을 누르면 몸이 일자로 뜬다
const sinkArt = svg('다리 가라앉음: 고개를 들면 다리가 가라앉고, 시선을 바닥에 두고 가슴을 누르면 몸이 일자로 뜬다', `
  ${water(42, 34)}
  <path class="g-body bad" d="M250 44L176 56L76 74" stroke-width="12"/>
  <circle class="g-head bad" cx="262" cy="32" r="11"/>
  ${under(42, 34)}
  ${surface('M0 42H320')}
  <text class="g-text" x="14" y="24"><tspan class="g-bad">✕</tspan> 고개를 들면 다리가 가라앉아요</text>
  ${water(118, 42)}
  <path class="g-body" d="M250 122L176 121L66 123" stroke-width="12"/>
  <circle class="g-head" cx="263" cy="124" r="11"/>
  ${under(118, 42)}
  ${surface('M0 118H320')}
  <text class="g-text" x="14" y="100"><tspan class="g-good">○</tspan> 시선은 바닥, 몸은 일자로</text>
  ${arrow(226, 92, 226, 112)}${label(234, 104, '가슴 꾹')}
  ${arrow(150, 154, 150, 132)}${label(158, 152, '엉덩이가 떠요')}
`);

// 옆에서 본 다리: 허벅지부터 차고, 무릎은 살짝, 발목은 힘 빼고, 폭은 작게
const kickArt = svg('발차기: 허벅지부터 작게 차고, 무릎은 살짝만 굽히고, 발목은 힘을 뺀다', `
  ${water(40)}
  <path class="g-ghost" d="M272 62L204 58L140 48L114 44M272 62L204 76L142 86L116 90"/>
  <path class="g-body" d="M320 60L272 62" stroke-width="16"/>
  <path class="g-body" d="M272 62L204 68" stroke-width="14"/>
  <path class="g-body" d="M204 68L140 66" stroke-width="11"/>
  <path class="g-body" d="M140 66L112 60" stroke-width="7"/>
  ${under(40)}
  ${surface('M0 40H320')}
  <path class="g-lead" d="M98 44V90M93 44H103M93 90H103"/>
  ${label(90, 72, '폭은 작게', 'end')}
  ${label(316, 24, '허벅지부터 차기', 'end')}${lead(276, 30, 270, 54)}
  ${label(204, 112, '무릎은 살짝만', 'middle')}${lead(204, 100, 204, 76)}
  ${label(134, 132, '발목은 힘 빼기', 'middle')}${lead(130, 120, 124, 70)}
  ${label(316, 152, '팔 한 번 저을 때 발은 세 번', 'end')}
`);

export const GUIDES = {
  breath: {
    art: breathArt,
    points: [
      '물속에서는 코로 ‘음—’ 하고 계속 내쉬어요. 숨을 참지 않아요.',
      '고개를 들지 말고, 몸이 옆으로 돌 때 같이 돌려요.',
      '한쪽 눈은 물에 둔 채 입으로 ‘파!’ 하고 짧게 들이마셔요.',
      '숨쉬는 동안 반대 팔은 앞으로 쭉 뻗어 둬요.',
    ],
  },
  sink: {
    art: sinkArt,
    points: [
      '시선은 바닥, 머리는 두 팔 사이에. 고개를 들면 다리가 내려가요.',
      '가슴을 물속으로 살짝 누르면 엉덩이가 떠올라요.',
      '배에 살짝 힘을 주고 머리부터 발끝까지 일자로.',
      '발차기는 작게, 멈추지 말고 계속 차요.',
    ],
  },
  kick: {
    art: kickArt,
    points: [
      '무릎이 아니라 허벅지(엉덩이)부터 차요. 무릎은 살짝만 굽혀요.',
      '발목 힘을 빼고 발등으로 물을 눌러요.',
      '폭은 작게. 발이 물 밖으로 크게 나오지 않게.',
      '팔 한 번 저을 때 발은 세 번. 리듬이 꼬여도 발은 멈추지 않아요.',
    ],
  },
};
