(async () => {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  window.location.hash = '#/settings'
  await sleep(1500)
  document.querySelector('#sec-about')?.scrollIntoView({ block: 'end' })
  await sleep(600)
  const about = document.querySelector('.about')
  return JSON.stringify({
    about: !!about,
    text: about?.innerText.replace(/\n/g, ' | ').slice(0, 60),
    keysFoot: !!document.querySelector('.keys__foot')
  })
})()
