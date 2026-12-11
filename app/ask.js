// Questions asked inside the app instead of the browser's confirm() and prompt(): those don't
// show over a full-screen page (a table on a computer), and look out of place everywhere else.
// ask() opens the box and resolves when it's answered:
//   a question:  true for the OK button, null for Cancel (or Escape, or a tap outside)
//   with value:  a text box holding value; resolves to the text typed, or null for Cancel
import {$} from './env.js'

let settle = null
export function ask({title, text = '', ok = 'OK', danger = false, value = null}) {
  settle?.(null) // a box already open is answered Cancel
  const d = $('ask-sheet'), input = $('ask-input')
  $('ask-title').textContent = title
  $('ask-text').textContent = text
  $('ask-text').hidden = !text
  $('ask-ok').textContent = ok
  $('ask-ok').classList.toggle('danger-solid', danger)
  $('ask-ok').classList.toggle('primary', !danger)
  input.hidden = value === null
  input.value = value ?? ''
  d.showModal()
  if (value !== null) { input.focus(); input.select() } else $('ask-ok').focus()
  return new Promise(resolve => {
    settle = answer => { settle = null; if (d.open) d.close(); resolve(answer) }
  })
}
$('ask-ok').onclick = () => settle?.($('ask-input').hidden ? true : $('ask-input').value)
$('ask-cancel').onclick = () => settle?.(null)
$('ask-sheet').addEventListener('close', () => settle?.(null))
$('ask-input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('ask-ok').click() } })
