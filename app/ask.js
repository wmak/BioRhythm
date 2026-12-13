// Questions asked inside the app instead of the browser's confirm() and prompt(): those don't
// show over a full-screen page (a table on a computer), and look out of place everywhere else.
// ask() opens the box and resolves when it's answered:
//   a question:  true for the OK button, null for Cancel (or Escape, or a tap outside)
//   with value:  a text box holding value; resolves to the text typed, or null for Cancel
import {$} from './env.js'

let settle = null
// An iPhone's number keypad has no minus key: a number box that may be negative (sign) gets a ±
// button there (Android's keypads have one)
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export function ask({title, text = '', ok = 'OK', cancel = 'Cancel', danger = false, value = null, inputMode = 'text', sign = false}) {
  settle?.(null) // a box already open is answered Cancel
  const d = $('ask-sheet'), input = $('ask-input')
  $('ask-title').textContent = title
  $('ask-text').textContent = text
  $('ask-text').hidden = !text
  $('ask-ok').textContent = ok
  $('ask-cancel').textContent = cancel
  $('ask-ok').classList.toggle('danger-solid', danger)
  $('ask-ok').classList.toggle('primary', !danger)
  $('ask-field').hidden = value === null
  $('ask-sign').hidden = !(sign && IOS && inputMode === 'numeric')
  input.value = value ?? ''
  input.inputMode = inputMode
  d.showModal()
  if (value !== null) { input.focus(); input.select() } else $('ask-ok').focus()
  return new Promise(resolve => {
    settle = answer => { settle = null; if (d.open) d.close(); resolve(answer) }
  })
}
$('ask-ok').onclick = () => settle?.($('ask-field').hidden ? true : $('ask-input').value)
// (pressing it doesn't take the focus from the box, so the keypad stays up)
$('ask-sign').onpointerdown = e => e.preventDefault()
$('ask-sign').onclick = () => {
  const input = $('ask-input'), v = input.value.trim()
  input.value = /^[-−]/.test(v) ? v.slice(1) : '-' + v
  input.focus()
}
$('ask-cancel').onclick = () => settle?.(null)
// (a close that arrives after the box was opened again, for the next question, isn't an answer to it)
$('ask-sheet').addEventListener('close', () => { if (!$('ask-sheet').open) settle?.(null) })
$('ask-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('ask-ok').click() } })
