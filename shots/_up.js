(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  window.dispatchEvent(new CustomEvent('em:preview-update'))
  await sleep(600)
  const n = document.querySelector('.un')
  return JSON.stringify({
    present: !!n,
    buttons: [...(n?.querySelectorAll('button') || [])].map(b => b.innerText.trim()),
    version: n?.querySelector('.un__title')?.innerText
  })
})()
