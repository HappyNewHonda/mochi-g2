import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
  EventSourceType,
} from '@evenrealities/even_hub_sdk'

const MESSAGE_URL = 'https://raw.githubusercontent.com/HappyNewHonda/mochi-g2/main/message.json'
const REPLY_URL = 'https://formsubmit.co/ajax/honda-mochi@muse.ai'
const VERSION = 'v0.4.2'

let message = 'もちからのメッセージを待っています…'
let status = '' // '' | voice | sending | sent | failed | nokey
let sentReply = ''
let lastError = ''
let transcript = ''
let interim = ''
let ws: WebSocket | null = null

function renderText(): string {
  if (status === 'sending') return ['送信中…', '', `「${sentReply}」`, '', '少し待ってください'].join('\n')
  if (status === 'sent') return ['送信しました', lastError, `「${sentReply}」`, '', 'もちの返事を待っています'].join('\n')
  if (status === 'failed') return ['送信に失敗しました', lastError, `「${sentReply}」`, '', '右タップ: 再送  左タップ: やり直す'].join('\n')
  if (status === 'nokey') return ['音声入力の設定', '', 'スマホのEvenアプリでこのプラグインを開き、DeepgramのAPIキーを入力してください。'].join('\n')
  if (status === 'voice') {
    const text = (transcript + interim).trim()
    return ['聞いています…', '', text ? text.slice(-180) : '話してください', '', '左タップ: 再入力  右タップ: 送信'].join('\n')
  }
  const hasToken = !!(localStorage.getItem('github_token') || '')
  return [`もちからのメッセージ ${VERSION}${hasToken ? ' 高速' : ' メール'}`, '', message, '', '左タップ: 音声で返信'].join('\n')
}

const bridge = await waitForEvenAppBridge()

let renderTimer: number | null = null
async function render() {
  await bridge.textContainerUpgrade(
    new TextContainerUpgrade({ containerID: 1, containerName: 'main', content: renderText() }),
  )
}
function scheduleRender() {
  if (renderTimer !== null) return
  renderTimer = window.setTimeout(() => { renderTimer = null; void render() }, 150)
}

async function poll() {
  if (status === 'voice' || status === 'sending') return
  try {
    const res = await fetch(`${MESSAGE_URL}?t=${Date.now()}`)
    const data = await res.json()
    if (data.text && data.text !== message) { status = ''; sentReply = '' }
    message = data.text ?? message
  } catch { /* keep current */ }
  await render()
}

function sendReply(reply: string) {
  sentReply = reply
  lastError = ''
  status = 'sending'
  void render()
  const ghToken = localStorage.getItem('github_token') || ''
  const request = ghToken
    ? fetch('https://api.github.com/repos/HappyNewHonda/mochi-g2/issues/1/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/vnd.github+json', Authorization: `Bearer ${ghToken}` },
        body: JSON.stringify({ body: `グラスからの返信: ${reply}` }),
      }).then(async r => { if (!r.ok) { lastError = `GitHubエラー ${r.status}`; throw new Error(String(r.status)) } })
    : fetch(REPLY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ message: `グラスからの返信: ${reply}`, _subject: 'Even G2からの返信' }),
      })
  request
    .catch(() => fetch(REPLY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ message: `グラスからの返信: ${reply}`, _subject: 'Even G2からの返信' }),
    }))
    .then(() => { status = 'sent' })
    .catch(() => { status = 'failed' })
    .finally(() => void render())
}

async function startVoice() {
  const key = localStorage.getItem('deepgram_key') || ''
  if (!key) { status = 'nokey'; void render(); return }
  transcript = ''; interim = ''
  status = 'voice'
  void render()
  if (ws) { try { ws.close() } catch {} ws = null }
  const url = 'wss://api.deepgram.com/v1/listen?model=nova-2&language=ja&encoding=linear16&sample_rate=16000&interim_results=true&punctuate=true'
  ws = new WebSocket(url, ['token', key])
  ws.onmessage = ev => {
    try {
      const data = JSON.parse(ev.data)
      const alt = data.channel?.alternatives?.[0]
      if (!alt) return
      if (data.is_final) { transcript += alt.transcript; interim = '' }
      else interim = alt.transcript
      scheduleRender()
    } catch { /* ignore */ }
  }
  await bridge.audioControl(true)
}

async function finishVoice() {
  await bridge.audioControl(false)
  if (ws) { try { ws.send(JSON.stringify({ type: 'CloseStream' })) } catch {} ws.close(); ws = null }
  const text = (transcript + interim).trim()
  if (text) sendReply(text)
  else { status = ''; void render() }
}

const mainText = new TextContainerProperty({
  xPosition: 0, yPosition: 0, width: 576, height: 288,
  borderWidth: 0, borderColor: 5, paddingLength: 8,
  containerID: 1, containerName: 'main',
  content: renderText(), isEventCapture: 1,
})
await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({ containerTotalNum: 1, textObject: [mainText] }),
)
void poll()
setInterval(() => void poll(), 15000)

function eventTypeOf(envelope?: { eventType?: OsEventTypeList }): OsEventTypeList | null {
  if (!envelope) return null
  return envelope.eventType ?? OsEventTypeList.CLICK_EVENT
}

const unsubscribe = bridge.onEvenHubEvent(event => {
  const pcm = event.audioEvent?.audioPcm
  if (pcm && ws && ws.readyState === WebSocket.OPEN) ws.send(pcm)

  const type = eventTypeOf(event.sysEvent) ?? eventTypeOf(event.textEvent)
  const source = event.sysEvent?.eventSource
  const isLeft = source === EventSourceType.TOUCH_EVENT_FROM_GLASSES_L
  // 右タップ（リング含む・不明時は右扱い）
  const isRight = !isLeft

  if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    void bridge.audioControl(false)
    bridge.shutDownPageContainer(1)
    return
  }
  // スクロールは誤タップ防止のため無視する
  if (type !== OsEventTypeList.CLICK_EVENT) {
    if (type === OsEventTypeList.SYSTEM_EXIT_EVENT || type === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
      void bridge.audioControl(false)
      unsubscribe()
    }
    return
  }
  if (status === 'voice') {
    if (isLeft) void startVoice() // 再入力
    else if (isRight) void finishVoice() // 送信
    return
  }
  if (status === 'failed') {
    if (isRight) sendReply(sentReply)
    else void startVoice()
    return
  }
  if (status === 'sending') return
  // 待機中・送信済み・キー未設定：左タップで音声入力開始
  if (isLeft) void startVoice()
})
