(() => {
  'use strict'

  const API = './api/account/ai-strategy'
  const TOKEN_KEY = 'jianan.aiAdmin.token'
  const REGIONS = [
    { id: 'jian', label: '吉安赛区' },
    { id: 'jiangxi', label: '江西赛区' },
    { id: 'china', label: '全国赛区' },
    { id: 'world', label: '世界赛区' },
  ]
  const BUBBLE_LABELS = { full: '全部台词', key: '仅关键节点', off: '关闭' }
  const DEFAULTS = {
    strategyV2: true,
    params: { inertia: 0.55, exploration: 0.3, memoryWeight: 0.65, bubbleMode: 'key', archetype: true },
    rollout: { regions: [], minTier: null, maxTier: null, percent: 100 },
  }

  const $ = (id) => document.getElementById(id)
  const el = {
    loginView: $('login-view'),
    panelView: $('panel-view'),
    loginForm: $('login-form'),
    adminKey: $('admin-key'),
    loginError: $('login-error'),
    loginBtn: $('login-btn'),
    logoutBtn: $('logout-btn'),
    statusPill: $('status-pill'),
    dirtyPill: $('dirty-pill'),
    strategyV2: $('strategy-v2'),
    inertia: $('inertia'),
    inertiaValue: $('inertia-value'),
    exploration: $('exploration'),
    explorationValue: $('exploration-value'),
    memoryWeight: $('memory-weight'),
    memoryWeightValue: $('memory-weight-value'),
    bubbleValue: $('bubble-value'),
    bubbleButtons: Array.from(document.querySelectorAll('[data-bubble]')),
    archetype: $('archetype'),
    regionCheckboxes: Array.from(document.querySelectorAll('input[data-region]')),
    minTier: $('min-tier'),
    maxTier: $('max-tier'),
    percent: $('percent'),
    percentValue: $('percent-value'),
    rolloutSummary: $('rollout-summary'),
    saveBtn: $('save-btn'),
    reloadBtn: $('reload-btn'),
    defaultsBtn: $('defaults-btn'),
    saveMessage: $('save-message'),
    savedJson: $('saved-json'),
    toast: $('toast'),
  }

  let token = loadToken()
  let saved = null
  let meta = { builtIn: true, updatedAt: null }
  let form = null
  let saving = false
  let toastTimer = 0

  function loadToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY) || ''
    } catch {
      return ''
    }
  }

  function saveToken(value) {
    token = value || ''
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token)
      else sessionStorage.removeItem(TOKEN_KEY)
    } catch {
      // 标签页禁用了 sessionStorage 时仅在内存中保存 token
    }
  }

  function cloneConfig(config) {
    return JSON.parse(JSON.stringify(config))
  }

  function configKey(config) {
    return JSON.stringify(config)
  }

  function isDirty() {
    return Boolean(form && saved && configKey(form) !== configKey(saved))
  }

  function round2(value) {
    return Math.round(Number(value) * 100) / 100
  }

  function validTier(value) {
    return value === 1 || value === 2 || value === 3 || value === 4 ? value : null
  }

  function normalizeConfig(raw) {
    const source = raw && typeof raw === 'object' ? raw : {}
    const params = source.params && typeof source.params === 'object' ? source.params : {}
    const rollout = source.rollout && typeof source.rollout === 'object' ? source.rollout : {}
    const numberOr = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

    const regions = Array.isArray(rollout.regions)
      ? REGIONS.map((region) => region.id).filter((id) => rollout.regions.includes(id))
      : []
    let minTier = validTier(rollout.minTier)
    let maxTier = validTier(rollout.maxTier)
    if (minTier !== null && maxTier !== null && minTier > maxTier) {
      minTier = null
      maxTier = null
    }
    const bubbleMode = params.bubbleMode === 'full' || params.bubbleMode === 'key' || params.bubbleMode === 'off'
      ? params.bubbleMode
      : DEFAULTS.params.bubbleMode

    return {
      strategyV2: typeof source.strategyV2 === 'boolean' ? source.strategyV2 : DEFAULTS.strategyV2,
      params: {
        inertia: clamp(numberOr(params.inertia, DEFAULTS.params.inertia), 0, 1),
        exploration: clamp(numberOr(params.exploration, DEFAULTS.params.exploration), 0, 1),
        memoryWeight: clamp(numberOr(params.memoryWeight, DEFAULTS.params.memoryWeight), 0, 1),
        bubbleMode,
        archetype: typeof params.archetype === 'boolean' ? params.archetype : DEFAULTS.params.archetype,
      },
      rollout: {
        regions,
        minTier,
        maxTier,
        percent: clamp(Math.round(numberOr(rollout.percent, 100)), 0, 100),
      },
    }
  }

  function formatTime(value) {
    if (!value) return '未知时间'
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return String(value)
    return date.toLocaleString('zh-CN', { hour12: false })
  }

  function renderStatus() {
    if (meta.builtIn || !saved) {
      el.statusPill.textContent = '当前使用代码内置默认（后台尚未保存过配置）'
      el.statusPill.classList.add('is-warn')
    } else {
      let text = `当前线上配置 · 最后保存：${formatTime(meta.updatedAt)}`
      if (!saved.strategyV2) text += ' · 新策略已关闭'
      el.statusPill.textContent = text
      el.statusPill.classList.toggle('is-warn', !saved.strategyV2)
    }
    el.savedJson.textContent = JSON.stringify(saved, null, 2)
  }

  function rolloutSummary() {
    if (!form.strategyV2) {
      return '新策略总开关已关闭：所有 AI 走旧版逐回合逻辑，下面的参数与灰度暂不生效。'
    }
    const regionText = form.rollout.regions.length
      ? form.rollout.regions.map((id) => (REGIONS.find((region) => region.id === id) || {}).label || id).join('、')
      : '全部赛区'
    const min = form.rollout.minTier
    const max = form.rollout.maxTier
    let tierText = '全部档位'
    if (min !== null && max !== null) tierText = min === max ? `${min} 档` : `${min}~${max} 档`
    else if (min !== null) tierText = `${min} 档及以上`
    else if (max !== null) tierText = `${max} 档及以下`

    const percent = form.rollout.percent
    if (percent === 0) {
      return '生效范围：0%，即所有角色都走旧版逻辑（等同关闭新策略）。'
    }
    const percentText = percent >= 100 ? '全部角色' : `约 ${percent}% 角色（按角色名固定抽样）`
    return `生效范围：${regionText} · ${tierText} · ${percentText}。未命中的角色仍走旧版逻辑。`
  }

  function renderDirty() {
    const dirty = isDirty()
    el.dirtyPill.hidden = !dirty
    el.saveBtn.disabled = saving || !dirty
    el.saveBtn.textContent = saving ? '保存中…' : '保存并生效'
  }

  function renderSummary() {
    el.rolloutSummary.textContent = rolloutSummary()
    el.rolloutSummary.classList.toggle('is-off', Boolean(form && !form.strategyV2))
  }

  function render() {
    if (!form) return
    el.strategyV2.checked = form.strategyV2
    el.inertia.value = String(form.params.inertia)
    el.inertiaValue.textContent = form.params.inertia.toFixed(2)
    el.exploration.value = String(form.params.exploration)
    el.explorationValue.textContent = form.params.exploration.toFixed(2)
    el.memoryWeight.value = String(form.params.memoryWeight)
    el.memoryWeightValue.textContent = form.params.memoryWeight.toFixed(2)
    el.bubbleValue.textContent = BUBBLE_LABELS[form.params.bubbleMode]
    el.bubbleButtons.forEach((button) => {
      button.setAttribute('aria-pressed', button.dataset.bubble === form.params.bubbleMode ? 'true' : 'false')
    })
    el.archetype.checked = form.params.archetype
    el.regionCheckboxes.forEach((input) => {
      input.checked = form.rollout.regions.includes(input.value)
    })
    el.minTier.value = form.rollout.minTier === null ? '' : String(form.rollout.minTier)
    el.maxTier.value = form.rollout.maxTier === null ? '' : String(form.rollout.maxTier)
    el.percent.value = String(form.rollout.percent)
    el.percentValue.textContent = `${form.rollout.percent}%`
    renderSummary()
    renderStatus()
    renderDirty()
  }

  function afterChange() {
    renderSummary()
    renderDirty()
  }

  function setSaveMessage(text, kind) {
    el.saveMessage.textContent = text || ''
    el.saveMessage.className = `save-message${kind ? ` ${kind}` : ''}`
  }

  function showToast(text, isError = false) {
    el.toast.textContent = text
    el.toast.classList.toggle('error', isError)
    el.toast.hidden = false
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => {
      el.toast.hidden = true
    }, 2400)
  }

  async function request(path, options = {}) {
    const { method = 'GET', body, auth = true } = options
    const headers = {}
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (auth && token) headers.Authorization = `Bearer ${token}`
    try {
      const response = await fetch(path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
        credentials: 'omit',
      })
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      const ok = response.ok && Boolean(data) && data.ok === true
      if (response.status === 401 && auth) saveToken('')
      const error = data && typeof data.error === 'string'
        ? data.error
        : (ok ? '' : `请求失败（HTTP ${response.status}）`)
      return { ok, status: response.status, data: data || {}, error }
    } catch {
      return { ok: false, status: 0, data: {}, error: '连不上服务器，请检查网络后重试' }
    }
  }

  function showLogin(message) {
    el.panelView.hidden = true
    el.loginView.hidden = false
    el.logoutBtn.hidden = true
    if (message) {
      el.loginError.textContent = message
      el.loginError.hidden = false
    } else {
      el.loginError.hidden = true
    }
  }

  function showPanel() {
    el.loginView.hidden = true
    el.panelView.hidden = false
    el.logoutBtn.hidden = false
  }

  function applyPayload(data) {
    saved = normalizeConfig(data.config)
    meta = {
      builtIn: data.builtIn === true,
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
    }
    form = cloneConfig(saved)
    render()
  }

  async function loadConfig() {
    setSaveMessage('正在读取当前配置…')
    const result = await request(API, { auth: false })
    if (!result.ok) {
      setSaveMessage(result.error || '读取失败', 'error')
      showToast(result.error || '读取失败', true)
      return
    }
    applyPayload(result.data)
    setSaveMessage('')
    showPanel()
  }

  async function handleLogin(event) {
    event.preventDefault()
    const key = el.adminKey.value.trim()
    if (!key) return
    el.loginError.hidden = true
    el.loginBtn.disabled = true
    el.loginBtn.textContent = '验证中…'
    try {
      const result = await request(`${API}/admin/login`, { method: 'POST', auth: false, body: { key } })
      if (!result.ok) {
        el.loginError.textContent = result.error || '登录失败'
        el.loginError.hidden = false
        return
      }
      saveToken(result.data.token)
      el.adminKey.value = ''
      el.loginError.hidden = true
      el.statusPill.textContent = '读取中…'
      showPanel()
      await loadConfig()
    } finally {
      el.loginBtn.disabled = false
      el.loginBtn.textContent = '进入后台'
    }
  }

  async function handleSave() {
    if (!form || saving) return
    if (form.rollout.minTier !== null && form.rollout.maxTier !== null && form.rollout.minTier > form.rollout.maxTier) {
      setSaveMessage('最低档位不能高于最高档位', 'error')
      return
    }
    saving = true
    renderDirty()
    setSaveMessage('正在保存…')
    const result = await request(API, { method: 'POST', body: { config: form } })
    saving = false
    if (!result.ok) {
      if (result.status === 401) {
        showLogin('后台登录已失效，请重新输入管理密钥')
        return
      }
      setSaveMessage(result.error || '保存失败', 'error')
      renderDirty()
      showToast(result.error || '保存失败', true)
      return
    }
    applyPayload(result.data)
    setSaveMessage('已保存，线上客户端约 30 秒内自动生效（刷新页面立即生效）', 'ok')
    showToast('已保存并生效')
  }

  async function handleReload() {
    if (saving) return
    if (isDirty() && !window.confirm('有未保存的修改，重新读取会丢弃这些修改，继续吗？')) return
    await loadConfig()
    showToast('已重新读取线上配置')
  }

  function handleDefaults() {
    if (!form || saving) return
    form = cloneConfig(normalizeConfig(DEFAULTS))
    render()
    setSaveMessage('已填入默认值，点击「保存并生效」后才会生效', '')
    showToast('已填入默认值')
  }

  async function handleLogout() {
    if (saving) return
    if (isDirty() && !window.confirm('还有未保存的修改，确定退出吗？')) return
    await request(`${API}/admin/logout`, { method: 'POST', body: {} })
    saveToken('')
    form = null
    saved = null
    setSaveMessage('')
    showLogin()
  }

  function bindEvents() {
    el.loginForm.addEventListener('submit', handleLogin)
    el.logoutBtn.addEventListener('click', handleLogout)
    el.saveBtn.addEventListener('click', handleSave)
    el.reloadBtn.addEventListener('click', handleReload)
    el.defaultsBtn.addEventListener('click', handleDefaults)

    el.strategyV2.addEventListener('change', () => {
      form.strategyV2 = el.strategyV2.checked
      afterChange()
    })
    el.inertia.addEventListener('input', () => {
      form.params.inertia = round2(el.inertia.value)
      el.inertiaValue.textContent = form.params.inertia.toFixed(2)
      afterChange()
    })
    el.exploration.addEventListener('input', () => {
      form.params.exploration = round2(el.exploration.value)
      el.explorationValue.textContent = form.params.exploration.toFixed(2)
      afterChange()
    })
    el.memoryWeight.addEventListener('input', () => {
      form.params.memoryWeight = round2(el.memoryWeight.value)
      el.memoryWeightValue.textContent = form.params.memoryWeight.toFixed(2)
      afterChange()
    })
    el.archetype.addEventListener('change', () => {
      form.params.archetype = el.archetype.checked
      afterChange()
    })
    el.bubbleButtons.forEach((button) => {
      button.addEventListener('click', () => {
        form.params.bubbleMode = button.dataset.bubble
        el.bubbleValue.textContent = BUBBLE_LABELS[form.params.bubbleMode]
        el.bubbleButtons.forEach((item) => {
          item.setAttribute('aria-pressed', item.dataset.bubble === form.params.bubbleMode ? 'true' : 'false')
        })
        afterChange()
      })
    })
    el.regionCheckboxes.forEach((input) => {
      input.addEventListener('change', () => {
        form.rollout.regions = REGIONS
          .map((region) => region.id)
          .filter((id) => el.regionCheckboxes.some((box) => box.value === id && box.checked))
        afterChange()
      })
    })
    el.minTier.addEventListener('change', () => {
      form.rollout.minTier = el.minTier.value === '' ? null : Number(el.minTier.value)
      if (form.rollout.minTier !== null && form.rollout.maxTier !== null && form.rollout.minTier > form.rollout.maxTier) {
        form.rollout.maxTier = form.rollout.minTier
        el.maxTier.value = String(form.rollout.maxTier)
      }
      afterChange()
    })
    el.maxTier.addEventListener('change', () => {
      form.rollout.maxTier = el.maxTier.value === '' ? null : Number(el.maxTier.value)
      if (form.rollout.minTier !== null && form.rollout.maxTier !== null && form.rollout.minTier > form.rollout.maxTier) {
        form.rollout.minTier = form.rollout.maxTier
        el.minTier.value = String(form.rollout.minTier)
      }
      afterChange()
    })
    el.percent.addEventListener('input', () => {
      form.rollout.percent = Math.round(Number(el.percent.value))
      el.percentValue.textContent = `${form.rollout.percent}%`
      afterChange()
    })

    window.addEventListener('beforeunload', (event) => {
      if (!isDirty()) return
      event.preventDefault()
      event.returnValue = ''
    })
  }

  async function boot() {
    bindEvents()
    if (!token) {
      showLogin()
      return
    }
    const result = await request(`${API}/admin/session`)
    if (!result.ok) {
      saveToken('')
      showLogin(result.status === 401 ? '登录已失效，请重新输入管理密钥' : (result.error || '无法连接服务器'))
      return
    }
    showPanel()
    await loadConfig()
  }

  void boot()
})()
