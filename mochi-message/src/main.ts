import {
  waitForEvenAppBridge,
  TextContainerProperty,
  CreateStartUpPageContainer,
  TextContainerUpgrade,
  OsEventTypeList,
} from '@evenrealities/even_hub_sdk'

const MESSAGE_URL = 'https://raw.githubusercontent.com/HappyNewHonda/mochi-g2/main/message.json'
const REPLY_URL = 'https://formsubmit.co/ajax/honda-mochi@muse.ai'

let message = 'もちからのメッセージを待っています…'
let choices: string[] = []
let selected = 0
let status = ''

function renderText(): string {
  const lines = ['もちからのメッセージ', '', message, '']
  choices.forEach((c, i) => lines.push(`${i === selected ? '>' : ' '} ${c}`))
  if (choices.length) lines.push('', 'スワイプ: 選択  タップ: 返信')
  if (status) lines.push(status)
  return lines.join('\n')
}

const bridge = await waitForEvenAppBridge()

async function render() {
  await bridge.textContainerUpgrade(
    new TextContainerUpgrade({ containerID: 1, containerName: 'main', content: renderText() }),
  )
}

async function poll() {
  try {
    const res = await fetch(`${MESSAGE_URL}?t=${Date.now()}`)
    const data = await res.json()
    if (data.text && data.text !== message) { selected = 0; status = '' }
    message = data.text ?? message
    choices = Array.isArray(data.choices) ? data.choices : []
  } catch {
    status = '(通信エラー)'
  }
  await render()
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
  const type = eventTypeOf(event.sysEvent) ?? eventTypeOf(event.textEvent)
  if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) {
    bridge.shutDownPageContainer(1)
    return
  }
  if (type === OsEventTypeList.SCROLL_TOP_EVENT && choices.length) {
    selected = (selected + choices.length - 1) % choices.length
    void render()
    return
  }
  if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT && choices.length) {
    selected = (selected + 1) % choices.length
    void render()
    return
  }
  if (type === OsEventTypeList.CLICK_EVENT && choices.length) {
    const reply = choices[selected]
    status = '送信中…'
    void render()
    fetch(REPLY_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ message: `グラスからの返信: ${reply}`, _subject: 'Even G2からの返信' }) })
      .then(() => { status = `返信しました: ${reply}`; choices = [] })
      .catch(() => { status = '送信に失敗しました' })
      .finally(() => void render())
    return
  }
  if (type === OsEventTypeList.SYSTEM_EXIT_EVENT || type === OsEventTypeList.ABNORMAL_EXIT_EVENT) {
    unsubscribe()
  }
})
