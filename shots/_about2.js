(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  window.location.hash = '#/settings'
  await sleep(1500)
  window.scrollTo(0, document.body.scrollHeight)
  await sleep(700)
  const inp = document.querySelector('.dev-input')
  const cs = inp ? getComputedStyle(inp) : null
  return JSON.stringify({
    inputBorder: cs ? cs.borderTopWidth + ' ' + cs.borderTopColor : null,
    aboutVisible: !!document.querySelector('.about'),
    ver: document.querySelector('.about__ver')?.innerText
  })
})()
