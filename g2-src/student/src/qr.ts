import qrcode from 'qrcode-generator'

// 주소 끝 #g=<중계 주소(열쇠 포함)> 를 받아 안경 앱 QR을 이 브라우저 안에서만 그린다.
const g = new URLSearchParams(location.hash.slice(1)).get('g') ?? ''
const box = document.getElementById('qr')!
if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.run\.app(\/|\?|$)/.test(g)) {
  box.textContent = '열쇠가 없습니다. Apps Script의 qrLink()가 알려 준 주소로 여세요.'
} else {
  const app = new URL('./', location.href).href + '#g=' + encodeURIComponent(g)
  const q = qrcode(0, 'L')
  q.addData(app + '&copy=1') // 아이폰 카메라로 찍으면 복사 화면
  q.make()
  box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  document.getElementById('copy')!.addEventListener('click', () => navigator.clipboard.writeText(app))
}
history.replaceState(null, '', location.pathname) // 주소창·방문 기록에 열쇠를 남기지 않음
