(function () {
  window.__FORGE_RECOVERY__ = function (payload) {
    var titleEl = document.getElementById('rec-title')
    var messageEl = document.getElementById('rec-message')
    var detailEl = document.getElementById('rec-detail')
    var actionsEl = document.getElementById('rec-actions')
    if (titleEl && payload.title) titleEl.textContent = String(payload.title)
    if (messageEl) messageEl.textContent = String(payload.message || '')
    if (detailEl) detailEl.textContent = String(payload.detail || '')
    if (!actionsEl) return
    actionsEl.textContent = ''
    var buttons = Array.isArray(payload.buttons) ? payload.buttons : []
    var primaryIndex = typeof payload.primaryIndex === 'number' ? payload.primaryIndex : -1
    var cancelIndex = typeof payload.cancelIndex === 'number' ? payload.cancelIndex : 0
    buttons.forEach(function (label, index) {
      var btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = String(label)
      if (index === cancelIndex) {
        btn.className = 'btn btn-ghost'
      } else if (index === primaryIndex) {
        btn.className = 'btn btn-primary'
      } else {
        btn.className = 'btn'
      }
      btn.addEventListener('click', function () {
        document.title = 'forge-recovery-choice:' + String(index)
      })
      actionsEl.appendChild(btn)
    })
  }
})()
