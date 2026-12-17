import { CONTRACT, PAGE, RPC, SCAN, STATUS, ZERO, endpoint, snapshot, usdc } from './chain.js'

const $ = id => document.getElementById(id)
const el = (name, text, cls) => {
  const node = document.createElement(name)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  svg.setAttribute('aria-hidden','true')
  use.setAttribute('href','#' + name)
  svg.append(use)
  return svg
}
const utc = seconds => new Date(seconds*1000).toISOString().slice(0,19).replace('T',' ')
const short = value => value.slice(0,6) + '…' + value.slice(-4)
function relative(seconds) {
  const delta = seconds - Math.floor(Date.now()/1000)
  const value = Math.abs(delta)
  const [size, unit] = value >= 86400 ? [86400,'day'] : value >= 3600 ? [3600,'hour'] : value >= 60 ? [60,'minute'] : [1,'second']
  return new Intl.RelativeTimeFormat('en', {numeric:'auto'}).format(Math.trunc(delta/size), unit)
}
function link(path, text, cls) {
  const a = el('a', text, cls)
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.href = SCAN + path
  return a
}
function explorer(task, compact) {
  const label = task.tx ? 'View posting transaction on BaseScan' : 'Read contract on BaseScan'
  const a = link(task.tx ? '/tx/' + task.tx : '/address/' + CONTRACT + '#readContract',
    compact ? '' : label + ' ', compact ? 'scan' : '')
  a.title = label
  a.setAttribute('aria-label', 'Task ' + task.id + ' · ' + label)
  a.append(icon('arrow'))
  return a
}
function address(value) {
  if (value === ZERO) return el('span', 'Unassigned')
  const a = link('/address/' + value, short(value), 'address')
  a.title = value
  return a
}
function pill(status) {
  const span = el('span',status,'pill')
  span.dataset.status = status
  return span
}
let toastTimeout
function copy(value, label, show = false) {
  const button = el('button', show ? short(value) : '', show ? 'hash' : 'copy')
  button.append(icon('copy'))
  button.setAttribute('aria-label', 'Copy ' + label)
  button.title = value
  button.onclick = async () => {
    const toast = $('toast')
    const host = $('details').open ? $('details') : document.body
    host.append(toast)
    try {
      await navigator.clipboard.writeText(value)
      toast.textContent = label + ' copied'
    } catch {
      const field = el('textarea')
      field.value = value
      host.append(field)
      field.select()
      const success = document.execCommand?.('copy')
      field.remove()
      toast.textContent = success ? label + ' copied' : 'Select the value in task details to copy it.'
    }
    toast.hidden = false
    clearTimeout(toastTimeout)
    toastTimeout = setTimeout(() => { toast.hidden = true }, 2000)
  }
  return button
}

function showRecord(task) {
  $('title').textContent = 'Task #' + task.id
  const dl = el('dl')
  function field(label, value, canCopy = false) {
    const dd = el('dd')
    if (canCopy) dd.append(el('code',value),copy(value,label))
    else dd.textContent = value
    dl.append(el('dt',label),dd)
  }
  field('Original escrow', task.amount == null ? 'Posting event unavailable' : usdc(task.amount) + ' USDC')
  field('Still locked', usdc(task.remaining) + ' USDC')
  field('Posted', utc(task.posted) + ' UTC')
  field('Deadline', utc(task.deadline) + ' UTC · ' + relative(task.deadline))
  if (task.submitted) field('Submitted', utc(task.submitted) + ' UTC')
  field('Fee at posting', (task.fee/100).toFixed(2) + '%')
  field('Poster',task.poster,true)
  if (task.worker !== ZERO) field('Worker',task.worker,true)
  else field('Worker','Unassigned')
  field('Spec hash',task.specHash,true)
  if (task.submitted) field('Result hash',task.resultHash,true)
  if (!/^0x0+$/.test(task.disputeHash)) field('Dispute hash',task.disputeHash,true)
  $('record').replaceChildren(pill(task.status), dl, explorer(task, false))
  $('details').showModal()
}
function taskRow(task) {
  const row = el('tr')
  row.dataset.state = task.status
  const button = el('button', '#' + task.id, 'task')
  button.setAttribute('aria-label','Details for task ' + task.id)
  button.onclick = () => showRecord(task)
  const deadline = el('time',utc(task.deadline),'deadline')
  deadline.dateTime = new Date(task.deadline*1000).toISOString()
  const remaining = el('small')
  remaining.dataset.deadline = task.deadline
  if (task.status === 'Open' || task.status === 'Assigned') remaining.dataset.working = 'yes'
  deadline.append(remaining)
  const cells = [button, pill(task.status), el('span',usdc(task.amount),'money'), deadline,
    address(task.poster), address(task.worker), copy(task.specHash,'Spec hash',true), explorer(task,true)]
  const labels = ['Task', 'Status', 'USDC', 'Deadline · UTC', 'Poster', 'Worker', 'Spec hash', 'BaseScan']
  cells.forEach((child,i) => {
    const cell = el('td')
    cell.dataset.label = labels[i]
    cell.append(child)
    row.append(cell)
  })
  return row
}
let state = null
let preferred = RPC
let busy = false
function clocks() {
  for (const clock of document.querySelectorAll('[data-deadline]')) {
    const time = Number(clock.dataset.deadline)
    const late = clock.dataset.working && time*1000 < Date.now()
    clock.classList.toggle('late', !!late)
    clock.textContent = (late ? 'Expired · ' : '') + relative(time)
  }
}
function filter() {
  if (!state) return
  const needle = $('query').value.trim().toLowerCase()
  const status = $('status').value
  const tasks = state.tasks.filter(t => (!status || t.status === status) &&
    (!needle || (needle.startsWith('#') ? needle === '#' + t.id :
      [String(t.id), t.poster, t.worker, t.specHash].some(value => value.includes(needle)))))
  $('count').textContent = tasks.length + (needle || status ? ' / ' + state.tasks.length : '')
  $('rows').replaceChildren(...tasks.map(taskRow))
  $('empty').hidden = tasks.length > 0
  $('empty').textContent = state.total ? 'No matches on this page. Change the search or status filter.' : 'No tasks have been posted.'
  clocks()
}
function display(data) {
  state = data
  const {block,timestamp,tasks,total,page,host,missing,fallback} = data
  $('block').textContent = 'Block ' + block.toLocaleString('en-US') + ' ↗'
  $('block').href = SCAN + '/block/' + block
  $('updated').textContent = utc(timestamp) + ' UTC'
  $('source').textContent = (fallback ? 'Fallback RPC · ' : 'RPC · ') + host
  const warnings = []
  if (missing) warnings.push('Posting history is incomplete. Missing original amounts appear as — and unavailable transaction links open the contract.')
  if (timestamp*1000 < Date.now()-300000) warnings.push('This RPC snapshot is more than five minutes old.')
  if (total > PAGE) warnings.push('The summary and filters cover the current page of tasks.')
  $('message').textContent = warnings.join(' ')
  $('message').hidden = !warnings.length
  $('amount').textContent = tasks.some(t => t.amount == null) ? '—' : usdc(tasks.reduce((sum,t) => sum+t.amount,0))
  $('open').textContent = tasks.filter(t => t.status === 'Open').length
  $('active').textContent = tasks.filter(t => ['Assigned','Submitted','Disputed'].includes(t.status)).length
  $('accepted').textContent = tasks.filter(t => t.status === 'Accepted').length
  $('pages').hidden = total <= PAGE
  $('range').textContent = 'Page ' + (page+1) + ' of ' + Math.ceil(total/PAGE)
  filter()
}
async function refresh(page = state?.page ?? 0) {
  if (busy) return
  busy = true
  for (const id of ['rpc','refresh','prev','next']) $(id).disabled = true
  document.querySelector('.grid').setAttribute('aria-busy','true')
  $('refresh').lastChild.textContent = 'Reading…'
  try {
    display(await snapshot(preferred,page))
  } catch (error) {
    $('message').hidden = false
    $('message').textContent = error.message + (state ? ' Showing the last verified snapshot.' : '')
    if (!state) {
      $('block').textContent = 'No verified block'
      $('empty').textContent = 'Task data unavailable. Select Refresh to retry.'
    }
  } finally {
    busy = false
    $('refresh').lastChild.textContent = 'Refresh'
    document.querySelector('.grid').setAttribute('aria-busy','false')
    $('rpc').disabled = false
    $('refresh').disabled = false
    $('prev').disabled = !state?.page
    $('next').disabled = !state || (state.page+1)*PAGE >= state.total
  }
}
for (const status of STATUS.slice(1)) $('status').add(new Option(status,status))
$('status').onchange = filter
$('query').oninput = filter
$('refresh').onclick = () => refresh()
$('prev').onclick = () => refresh(state.page-1)
$('next').onclick = () => refresh(state.page+1)
$('rpc').onclick = () => {
  $('endpoint').value = preferred
  $('bad-url').textContent = ''
  $('settings-dialog').showModal()
}
for (const close of document.querySelectorAll('.close')) close.onclick = () => close.closest('dialog').close()
$('reset').onclick = () => { $('endpoint').value = RPC }
$('configure').onsubmit = event => {
  event.preventDefault()
  try { preferred = endpoint($('endpoint').value.trim()) }
  catch {
    $('bad-url').textContent = 'Enter a public HTTPS RPC URL without credentials, query or fragment.'
    return
  }
  $('settings-dialog').close()
  refresh()
}
setInterval(clocks, 30000)
refresh()
