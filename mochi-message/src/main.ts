import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'

const MESSAGE_URL = 'https://raw.githubusercontent.com/HappyNewHonda/mochi-g2/main/message.json'
const REPLY_URL = 'https://formsubmit.co/ajax/honda-mochi@muse.ai'
const VERSION = 'v0.3.0'

let message = 'もちからのメッセージを待っています…'
let choices: string[] = []
let selected = 0
let status = '' // '' | sending | sent | failed | voice | nokey
let sentReply = ''
let transcript = ''
let interim = ''
let ws: WebSocket | null = null

function allChoices(): string[] {
  return [...choices, '音声で返信する']
}

function renderText(): string {
  if (status === 'sending') return ['送信中…', '', `「${sentReply}」`, '', '少し待ってください'].join('\n')
  if (status === 'sent') return ['送信しました', '', `「${sentReply}」`, '', 'もちの返事を待っています'].join('\n')
  if (status === 'failed') return ['送信に失敗しました', '', `「${sentReply}」`, '', 'タップでもう一度送る'].join('\n')
  if (status === 'nokey') return ['音声返信の設定', '', 'スマホのEvenアプリでこのプラグインを開き、DeepgramのAPIキーを入力してください。', '', 'スワイプで戻る'].join('\n')
  if (status === 'voice') {
    const text = (transcript + interim).trim()
    return ['聞いています…', '', text ? text.slice(-180) : '話してください', '', 'タップ: 送信  スワイプ: やめる'].join('\n')
  }
  const lines = [`もちからのメッセージ ${VERSION}`, '', message, '']
  allChoices().forEach((c, i) => lines.push(`${i === selected ? '>' : ' '} ${c}`))
  lines.push('', 'スワイプ: 選択  タップ: 決定')
  return lines.join('\n')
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
    if (data.text && data.text !== message) { selected = 0; status = ''; sentReply = '' }
    message = data.text ?? message
    choices = Array.isArray(data.choices) ? data.choices : []
  } catch { /* keep current */ }
  await render()
}

function sendReply(reply: string) {
  sentReply = reply
  status = 'sending'
  void render()
  const ghToken = localStorage.getItem('github_token') || ''
  const request = ghToken
    ? fetch('https://api.github.com/repos/HappyNewHonda/mochi-g2/issues/1/comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/vnd.github+json', Authorization: `Bearer ${ghToken}` },
        body: JSON.stringify({ body: `グラスからの返信: ${reply}` }),
      }).then(r => { if (!r.ok) throw new Error(String(r.status)) })
    : fetch(REPLY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ message: `グラスからの返信: ${reply}`, _subject: 'Even G2からの返信' }),
      })
  request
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
  ws.onerror = () => { if (status === 'voice') { status = 'failed'; sentReply = transcript.trim(); void render() } }
  await bridge.audioControl(true)
}

async function stopVoice(send: boolean) {
  await bridge.audioControl(false)
  if (ws) { try { ws.send(JSON.stringify({ type: 'CloseStream' })) } catch {} ws.close(); ws = null }
  const text = (transcript + interim).trim()
  if (send && text) sendReply(text)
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
  if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    void bridge.audioControl(false)
    bridge.shutDownPageContainer(1)
    return
  }
  if (status === 'voice') {
    if (type === OsEventTypeList.CLICK_EVENT) void stopVoice(true)
    else if (type === OsEventTypeList.SCROLL_TOP_EVENT || type === OsEventTypeList.SCROLL_BOTTOM_EVENT) void stopVoice(false)
    return
  }
  if (status === 'nokey') {
    if (type === OsEventTypeList.SCROLL_TOP_EVENT || type === OsEventTypeList.SCROLL_BOTTOM_EVENT) { status = ''; void render() }
    return
  }
  const list = allChoices()
  if (type === OsEventTypeList.SCROLL_TOP_EVENT && !status) {
    selected = (selected + list.length - 1) % list.length; void render(); return
  }
  if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT && !status) {
    selected = (selected + 1) % list.length; void render(); return
  }
  if (type === OsEventTypeList.CLICK_EVENT) {
    if (status === 'failed') { sendReply(sentReply); return }
    if (status) return
    if (selected === list.length - 1) void startVoice()
    else sendReply(list[selected])
    return
  }
  if (type === OsEventTypeList.SYSTEM_EXIT_EVENT || type === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    void bridge.audioControl(false)
    unsubscribe()
  }
})
