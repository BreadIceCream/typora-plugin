const { XtermLoader } = require("./xtermLoader")

class TerminalView {
    constructor({ config, i18n, utils, actions, callbacks = {}, state = {} } = {}) {
        this.config = config
        this.i18n = i18n
        this.utils = utils
        this.actions = actions
        this.callbacks = callbacks
        this.state = state
        this.entities = {}
        this.disposers = []
        this.height = this.normalizeHeight(config.DEFAULT_HEIGHT)
        this.originalContentLayoutStyle = null
        this.resizeObserver = null
        this.applyingLayout = false
        this.xtermLoader = new XtermLoader()
        this.xtermRuntime = null
        this.xtermDiagnostic = null
        this.sessions = new Map()
        this.activeSessionId = null
        this.nextSessionSeq = 1
        this.editingSessionId = null
        this.fitTimer = null
        this.themeObserver = null
        this.themeRefreshTimer = null
    }

    createPanel = () => {
        if (this.entities.root?.isConnected) {
            return this.entities.root
        }

        this.cleanupHostClass()
        const mount = this.getMountElement()
        if (!mount) {
            console.warn("[terminal] cannot find editor content mount element")
            return null
        }

        const root = document.createElement("section")
        root.id = "plugin-terminal"
        root.className = "plugin-terminal plugin-common-hidden"
        root.style.height = this.height
        root.setAttribute("aria-label", this.i18n.t("pluginName"))
        root.innerHTML = this.getPanelHTML()
        mount.appendChild(root)
        this.syncBounds()

        this.entities = {
            root,
            resizeHandle: root.querySelector(".plugin-terminal-resize-handle"),
            toolbar: root.querySelector(".plugin-terminal-toolbar"),
            tabs: root.querySelector(".plugin-terminal-tabs"),
            status: root.querySelector(".plugin-terminal-status"),
            terminalContainer: root.querySelector(".plugin-terminal-container"),
            tabMenu: root.querySelector(".plugin-terminal-tab-menu"),
            buttons: [...root.querySelectorAll("[data-terminal-action]")],
        }
        this.bindEvents()
        return root
    }

    getMountElement = () => document.body

    getAnchorElement = () => this.utils?.entities?.eContent || document.querySelector?.("content")

    cleanupHostClass = () => this.getAnchorElement()?.classList.remove("plugin-terminal-host")

    getPanelHTML = () => {
        const button = (action, labelKey) => (
            `<button type="button" class="plugin-terminal-button" data-terminal-action="${action}" title="${this.escape(this.i18n.t(labelKey))}">${this.escape(this.i18n.t(labelKey))}</button>`
        )
        return `
            <div class="plugin-terminal-resize-handle" title="${this.escape(this.i18n.t("$label.DEFAULT_HEIGHT"))}"></div>
            <div class="plugin-terminal-toolbar">
                <div class="plugin-terminal-tabs" role="tablist">
                    <button type="button" class="plugin-terminal-tab active" role="tab" aria-selected="true">1</button>
                </div>
                <div class="plugin-terminal-actions">
                    ${button(this.actions.NEW, "act.new_terminal")}
                    ${button(this.actions.KILL, "act.kill_terminal")}
                    ${button(this.actions.RESTART, "act.restart_terminal")}
                    ${button(this.actions.CLEAR, "act.clear_terminal")}
                    ${button("close", "act.close_terminal")}
                </div>
            </div>
            <div class="plugin-terminal-body">
                <div class="plugin-terminal-container" tabindex="0"></div>
            </div>
            <div class="plugin-terminal-status" aria-live="polite">${this.escape(this.i18n.t("status.ready"))}</div>
            <div class="plugin-terminal-tab-menu plugin-common-hidden" role="menu"></div>
        `
    }

    bindEvents = () => {
        this.entities.buttons.forEach(button => {
            const handler = () => {
                const action = button.dataset.terminalAction
                if (action === "close") {
                    this.hide()
                    return
                }
                this.callbacks.onAction?.(action)
            }
            button.addEventListener("click", handler)
            this.disposers.push(() => button.removeEventListener("click", handler))
        })

        const keydown = ev => {
            if (ev.key === "Escape") {
                if (!this.entities.tabMenu?.classList.contains("plugin-common-hidden")) {
                    this.hideTabMenu()
                    return
                }
                this.hide()
            }
        }
        this.entities.root.addEventListener("keydown", keydown)
        this.disposers.push(() => this.entities.root.removeEventListener("keydown", keydown))

        const closeMenu = ev => {
            if (this.entities.tabMenu?.contains(ev.target)) return
            this.hideTabMenu()
        }
        document.addEventListener("mousedown", closeMenu)
        this.disposers.push(() => document.removeEventListener("mousedown", closeMenu))

        window.addEventListener("resize", this.syncBounds)
        this.disposers.push(() => window.removeEventListener("resize", this.syncBounds))

        this.observeAnchorResize()
        this.observeThemeChanges()
        this.bindResize()
    }

    observeAnchorResize = () => {
        const anchor = this.getAnchorElement()
        if (!anchor || typeof ResizeObserver === "undefined") return

        this.resizeObserver = new ResizeObserver(() => {
            if (this.applyingLayout) return
            this.syncBounds()
            if (this.state.visible) {
                this.applySplitLayout()
            }
        })
        this.resizeObserver.observe(anchor)
        this.disposers.push(() => {
            this.resizeObserver?.disconnect()
            this.resizeObserver = null
        })
    }

    bindResize = () => {
        const handle = this.entities.resizeHandle
        if (!handle) return

        let startY = 0
        let startHeight = 0
        const onMouseMove = ev => {
            const delta = startY - ev.clientY
            this.setHeight(startHeight + delta)
            ev.preventDefault()
        }
        const onMouseUp = () => {
            document.removeEventListener("mousemove", onMouseMove)
            document.removeEventListener("mouseup", onMouseUp)
        }
        const onMouseDown = ev => {
            startY = ev.clientY
            startHeight = this.entities.root.getBoundingClientRect().height
            document.addEventListener("mousemove", onMouseMove)
            document.addEventListener("mouseup", onMouseUp)
            ev.preventDefault()
        }
        handle.addEventListener("mousedown", onMouseDown)
        this.disposers.push(() => {
            handle.removeEventListener("mousedown", onMouseDown)
            document.removeEventListener("mousemove", onMouseMove)
            document.removeEventListener("mouseup", onMouseUp)
        })
    }

    show = ({ ensureSession = true } = {}) => {
        const root = this.createPanel()
        if (!root) return
        this.syncBounds()
        this.applyTheme()
        this.utils?.show ? this.utils.show(root) : root.classList.remove("plugin-common-hidden")
        this.state.visible = true
        this.applySplitLayout()
        if (ensureSession) {
            this.ensureDefaultSession()
        }
        this.scheduleFit()
        this.focus()
    }

    hide = () => {
        const root = this.entities.root
        if (!root) return
        this.utils?.hide ? this.utils.hide(root) : root.classList.add("plugin-common-hidden")
        this.state.visible = false
        this.restoreSplitLayout()
        this.callbacks.onHide?.()
    }

    toggle = () => {
        const root = this.createPanel()
        if (!root) return
        if (root.classList.contains("plugin-common-hidden")) {
            this.show()
        } else {
            this.hide()
        }
    }

    focus = () => {
        try {
            const session = this.getActiveSession()
            if (session?.terminal) {
                session.terminal.focus()
            } else {
                this.entities.terminalContainer?.focus({ preventScroll: true })
            }
        } catch {
            this.entities.terminalContainer?.focus()
        }
    }

    syncBounds = () => {
        const root = this.entities.root
        if (!root) return

        const anchor = this.getAnchorElement()
        if (!anchor) {
            root.style.left = "0"
            root.style.right = "0"
            root.style.bottom = "0px"
            return
        }

        const rect = anchor.getBoundingClientRect()
        root.style.left = `${Math.max(0, Math.round(rect.left))}px`
        root.style.right = `${Math.max(0, Math.round(window.innerWidth - rect.right))}px`
        root.style.bottom = "0px"
    }

    setStatus = (message) => {
        if (this.entities.status) {
            this.entities.status.textContent = message || ""
        }
    }

    setHeight = (height) => {
        const root = this.entities.root
        if (!root) return
        const nextHeight = Math.min(this.getMaxHeight(), Math.max(120, Number(height) || 0))
        this.height = `${Math.round(nextHeight)}px`
        root.style.height = this.height
        this.state.panelHeight = this.height
        if (this.state.visible) {
            this.syncBounds()
            this.applySplitLayout()
            this.scheduleFit()
        }
    }

    ensureDefaultSession = () => {
        if (this.activeSessionId && this.sessions.has(this.activeSessionId)) {
            this.attachActiveSession()
            return
        }
        this.newSession({ diagnostic: true })
    }

    newSession = ({ diagnostic = true, title = "" } = {}) => {
        this.createPanel()
        if (this.sessions.size >= this.getMaxSessions()) {
            this.setStatus(this.i18n.t("status.maxSessions"))
            return null
        }

        const runtime = this.loadXtermRuntime()
        if (!runtime.ok) {
            this.renderPlainDiagnostic(runtime.diagnostic)
            this.setStatus(this.i18n.t("diagnostic.vendor"))
            return null
        }

        const seq = this.nextSessionSeq++
        const id = `terminal-${Date.now()}-${seq}`
        const sessionTitle = this.normalizeSessionTitle(title) || `${this.getConfiguredShellName()}${seq}`
        const element = document.createElement("div")
        element.className = "plugin-terminal-xterm"
        element.dataset.sessionId = id

        this.applyTheme()
        const terminal = new runtime.Terminal(this.getTerminalOptions())
        const fitAddon = new runtime.FitAddon()
        terminal.loadAddon(fitAddon)
        terminal.open(element)

        const session = {
            id,
            title: sessionTitle,
            element,
            terminal,
            fitAddon,
            cols: terminal.cols || 0,
            rows: terminal.rows || 0,
            status: diagnostic ? "diagnostic" : "frontend",
            disposers: [],
        }
        this.sessions.set(id, session)
        this.activeSessionId = id
        this.state.activeSessionId = id
        this.callbacks.onSessionCreated?.(session)
        this.renderTabs()
        this.attachActiveSession()

        if (diagnostic) {
            this.writeDiagnosticSession(session, this.xtermDiagnostic || {
                reason: "backend_not_connected",
                message: this.i18n.t("status.phase3NoBackend"),
            })
        }
        this.setStatus(this.i18n.t("status.ready"))
        this.scheduleFit()
        return session
    }

    killActiveSession = ({ ensureReplacement = true } = {}) => {
        this.killSession(this.activeSessionId, { ensureReplacement })
    }

    killSession = (id, { ensureReplacement = true } = {}) => {
        const session = this.sessions.get(id)
        if (!session) return
        const nextActiveId = this.getPreviousSessionId(session.id)
        this.disposeSession(session)
        this.sessions.delete(session.id)
        this.callbacks.onSessionRemoved?.(session.id)
        if (this.editingSessionId === session.id) {
            this.editingSessionId = null
        }
        if (this.activeSessionId === session.id) {
            this.activeSessionId = nextActiveId
            this.state.activeSessionId = this.activeSessionId
        }
        this.renderTabs()
        this.attachActiveSession()
        if (!this.activeSessionId && ensureReplacement) {
            this.newSession({ diagnostic: true })
        }
    }

    restartActiveSession = () => {
        this.restartSession(this.activeSessionId)
    }

    clearActiveSession = () => {
        this.clearSession(this.activeSessionId)
    }

    restartSession = (id) => {
        const session = this.sessions.get(id)
        if (!session) return
        const title = session.title
        this.killSession(id, { ensureReplacement: false })
        this.newSession({ diagnostic: true, title })
    }

    clearSession = (id) => {
        const session = this.sessions.get(id)
        if (session?.terminal) {
            session.terminal.clear()
        }
    }

    loadXtermRuntime = () => {
        if (this.xtermRuntime) return this.xtermRuntime
        const result = this.xtermLoader.load()
        if (!result.ok) {
            this.xtermDiagnostic = result.diagnostic
            return result
        }
        this.xtermRuntime = result
        return result
    }

    getTerminalOptions = () => ({
        convertEol: true,
        cursorBlink: true,
        cursorStyle: "block",
        fontFamily: "Consolas, 'Cascadia Mono', 'SFMono-Regular', Menlo, Monaco, monospace",
        fontSize: 13,
        scrollback: 2000,
        theme: this.getXtermTheme(),
    })

    getXtermTheme = () => ({
        background: this.resolveThemeColor("--bg-color", "backgroundColor", "#111111"),
        foreground: this.resolveThemeColor("--text-color", "color", "#d8d8d8"),
        cursor: this.resolveThemeColor("--text-color", "color", "#f0f0f0"),
        selectionBackground: this.resolveThemeColor("--active-file-bg-color", "backgroundColor", "#3a4a5f"),
    })

    applyTheme = () => {
        const root = this.entities.root
        if (!root) return

        const theme = this.getXtermTheme()
        root.style.setProperty("--plugin-terminal-bg", theme.background)
        root.style.setProperty("--plugin-terminal-fg", theme.foreground)
        root.style.setProperty("--plugin-terminal-xterm-bg", theme.background)
        root.style.setProperty("--plugin-terminal-xterm-fg", theme.foreground)
        root.style.setProperty("--plugin-terminal-muted-fg", this.resolveThemeColor("--meta-content-color", "color", theme.foreground))
        root.style.setProperty("--plugin-terminal-border", this.resolveThemeColor("--window-border", "borderTopColor", "rgba(128, 128, 128, 0.32)"))

        this.sessions.forEach(session => {
            if (!session.terminal) return
            try {
                session.terminal.options = { ...session.terminal.options, theme }
            } catch {
                try {
                    session.terminal.options.theme = theme
                } catch {}
            }
        })
    }

    scheduleThemeRefresh = () => {
        clearTimeout(this.themeRefreshTimer)
        this.themeRefreshTimer = setTimeout(() => {
            this.themeRefreshTimer = null
            this.applyTheme()
        }, 50)
    }

    observeThemeChanges = () => {
        if (typeof MutationObserver === "undefined") return

        this.themeObserver = new MutationObserver(this.scheduleThemeRefresh)
        const options = { attributes: true, attributeFilter: ["class", "style", "data-theme"] }
        this.themeObserver.observe(document.documentElement, options)
        if (document.body) {
            this.themeObserver.observe(document.body, options)
        }
        this.disposers.push(() => {
            this.themeObserver?.disconnect()
            this.themeObserver = null
        })
    }

    resolveThemeColor = (cssVariable, styleProperty, fallback) => {
        const root = this.entities.root || document.documentElement
        const candidates = [root, this.getAnchorElement(), document.body, document.documentElement]
        for (const element of candidates) {
            const color = this.readThemeColor(element, cssVariable, styleProperty)
            if (color) return color
        }
        return fallback
    }

    readThemeColor = (element, cssVariable, styleProperty) => {
        if (!element || typeof getComputedStyle === "undefined") return ""
        const style = getComputedStyle(element)
        const value = style.getPropertyValue(cssVariable).trim() || style[styleProperty]
        return this.isUsableColor(value) ? value.trim() : ""
    }

    isUsableColor = (value) => {
        if (!value) return false
        const normalized = String(value).trim().toLowerCase()
        return normalized !== "transparent" && normalized !== "rgba(0, 0, 0, 0)"
    }

    attachActiveSession = () => {
        const container = this.entities.terminalContainer
        if (!container) return

        container.replaceChildren()
        const session = this.getActiveSession()
        if (session?.element) {
            container.appendChild(session.element)
        }
        this.renderTabs()
        this.scheduleFit()
    }

    getActiveSession = () => this.sessions.get(this.activeSessionId)

    activateSession = (id) => {
        if (!this.sessions.has(id)) return
        this.activeSessionId = id
        this.state.activeSessionId = id
        this.attachActiveSession()
        this.focus()
    }

    startRenameSession = (id) => {
        const session = this.sessions.get(id)
        if (!session) return
        this.hideTabMenu()
        this.editingSessionId = id
        this.renderTabs()
    }

    renameSession = (id, title, { render = true } = {}) => {
        const session = this.sessions.get(id)
        if (!session) return
        const nextTitle = this.normalizeSessionTitle(title)
        if (!nextTitle || nextTitle === session.title) {
            if (render) this.renderTabs()
            return
        }
        session.title = nextTitle
        this.callbacks.onSessionRenamed?.(id, nextTitle)
        if (render) this.renderTabs()
    }

    renderTabs = () => {
        if (!this.entities.tabs) return
        const tabs = [...this.sessions.values()].map(session => {
            const active = session.id === this.activeSessionId
            const title = this.escape(session.title)
            if (session.id === this.editingSessionId) {
                return `<span class="plugin-terminal-tab plugin-terminal-tab-editing ${active ? "active" : ""}" role="tab" aria-selected="${active}" data-session-id="${session.id}" title="${title}">
                    <input type="text" class="plugin-terminal-tab-input" data-session-rename-id="${session.id}" value="${title}" aria-label="${this.escape(this.i18n.t("prompt.rename_terminal"))}">
                </span>`
            }
            return `<button type="button" class="plugin-terminal-tab ${active ? "active" : ""}" role="tab" aria-selected="${active}" data-session-id="${session.id}" title="${title}">${title}</button>`
        }).join("")
        this.entities.tabs.innerHTML = tabs || `<span class="plugin-terminal-tab-placeholder">${this.escape(this.i18n.t("status.noSession"))}</span>`
        this.entities.tabs.querySelectorAll("[data-session-id]").forEach(tab => {
            tab.addEventListener("click", () => this.activateSession(tab.dataset.sessionId))
            tab.addEventListener("dblclick", () => this.startRenameSession(tab.dataset.sessionId))
            tab.addEventListener("contextmenu", ev => this.showTabMenu(tab.dataset.sessionId, ev))
        })
        this.bindRenameInput()
    }

    bindRenameInput = () => {
        const input = this.entities.tabs?.querySelector("[data-session-rename-id]")
        if (!input) return

        let finished = false
        const finish = (commit) => {
            if (finished) return
            finished = true
            const id = input.dataset.sessionRenameId
            this.editingSessionId = null
            if (commit) {
                this.renameSession(id, input.value)
            } else {
                this.renderTabs()
            }
        }

        input.addEventListener("click", ev => ev.stopPropagation())
        input.addEventListener("dblclick", ev => ev.stopPropagation())
        input.addEventListener("contextmenu", ev => ev.stopPropagation())
        input.addEventListener("blur", () => finish(true))
        input.addEventListener("keydown", ev => {
            if (ev.key === "Enter") {
                ev.preventDefault()
                finish(true)
            } else if (ev.key === "Escape") {
                ev.preventDefault()
                finish(false)
            }
        })
        const defer = typeof requestAnimationFrame === "function" ? requestAnimationFrame : setTimeout
        defer(() => {
            input.focus()
            input.select()
        })
    }

    showTabMenu = (id, ev) => {
        const session = this.sessions.get(id)
        const menu = this.entities.tabMenu
        if (!session || !menu) return
        ev.preventDefault()
        ev.stopPropagation()
        this.editingSessionId = null
        this.renderTabs()
        menu.innerHTML = `
            <button type="button" role="menuitem" data-tab-menu-action="rename">${this.escape(this.i18n.t("act.rename_terminal"))}</button>
            <button type="button" role="menuitem" data-tab-menu-action="kill">${this.escape(this.i18n.t("act.kill_terminal"))}</button>
            <button type="button" role="menuitem" data-tab-menu-action="restart">${this.escape(this.i18n.t("act.restart_terminal"))}</button>
            <button type="button" role="menuitem" data-tab-menu-action="clear">${this.escape(this.i18n.t("act.clear_terminal"))}</button>
        `
        menu.querySelectorAll("[data-tab-menu-action]").forEach(button => {
            button.addEventListener("click", () => {
                const action = button.dataset.tabMenuAction
                this.hideTabMenu()
                if (action === "rename") this.startRenameSession(id)
                if (action === "kill") this.killSession(id)
                if (action === "restart") this.restartSession(id)
                if (action === "clear") this.clearSession(id)
            })
        })
        menu.classList.remove("plugin-common-hidden")
        const menuRect = menu.getBoundingClientRect()
        const left = Math.min(ev.clientX, window.innerWidth - menuRect.width - 8)
        const top = Math.min(ev.clientY, window.innerHeight - menuRect.height - 8)
        menu.style.left = `${Math.max(8, left)}px`
        menu.style.top = `${Math.max(8, top)}px`
    }

    hideTabMenu = () => {
        const menu = this.entities.tabMenu
        if (!menu) return
        menu.classList.add("plugin-common-hidden")
    }

    getPreviousSessionId = (id) => {
        const ids = [...this.sessions.keys()]
        const index = ids.indexOf(id)
        if (index > 0) return ids[index - 1]
        if (index === 0 && ids.length > 1) return ids[1]
        return null
    }

    normalizeSessionTitle = (title) => String(title || "").trim().replace(/\s+/g, " ").slice(0, 40)

    writeDiagnosticSession = (session, diagnostic) => {
        const lines = [
            this.i18n.t("diagnostic.backend"),
            "",
            diagnostic.message || diagnostic.reason || "Terminal backend is not connected.",
        ]
        if (diagnostic.command) {
            lines.push("", `Suggested command: ${diagnostic.command}`)
        }
        if (diagnostic.missing) {
            lines.push("", "Missing files:")
            diagnostic.missing.forEach(item => lines.push(`- ${item.file}`))
        }
        session.terminal.write(lines.join("\r\n"))
    }

    renderPlainDiagnostic = (diagnostic) => {
        if (!this.entities.terminalContainer) return
        const missing = diagnostic.missing?.map(item => `<li>${this.escape(item.file)}</li>`).join("") || ""
        this.entities.terminalContainer.replaceChildren()
        this.entities.terminalContainer.insertAdjacentHTML("afterbegin", `
            <div class="plugin-terminal-diagnostic">
                <div class="plugin-terminal-diagnostic-title">${this.escape(this.i18n.t("diagnostic.vendor"))}</div>
                <div>${this.escape(diagnostic.message || diagnostic.reason || "")}</div>
                ${missing ? `<ul>${missing}</ul>` : ""}
                ${diagnostic.command ? `<code>${this.escape(diagnostic.command)}</code>` : ""}
            </div>
        `)
    }

    scheduleFit = () => {
        clearTimeout(this.fitTimer)
        this.fitTimer = setTimeout(this.fitActiveSession, 50)
    }

    fitActiveSession = () => {
        this.fitTimer = null
        const session = this.getActiveSession()
        if (!session?.fitAddon || !this.state.visible) return
        try {
            session.fitAddon.fit()
            const cols = session.terminal.cols
            const rows = session.terminal.rows
            if (cols && rows && (cols !== session.cols || rows !== session.rows)) {
                session.cols = cols
                session.rows = rows
                this.callbacks.onResize?.(session.id, cols, rows)
            }
        } catch (error) {
            this.setStatus(error.message)
        }
    }

    getMaxSessions = () => {
        const max = Number(this.config.MAX_SESSIONS)
        return Number.isFinite(max) && max > 0 ? max : 4
    }

    getConfiguredShellName = () => {
        const shell = this.config?.SHELL || {}
        const platform = typeof process === "undefined" ? "" : process.platform
        const key = platform === "win32" ? "windows" : platform === "darwin" ? "macos" : "linux"
        const command = String(shell[key] || "").trim()
        if (!command) return "terminal"
        const firstToken = command.match(/^"([^"]+)"/)?.[1] || command.split(/\s+/)[0]
        const normalized = firstToken.replace(/\\/g, "/").split("/").pop().replace(/\.(exe|cmd|bat|ps1|sh)$/i, "")
        return this.normalizeSessionTitle(normalized) || "terminal"
    }

    disposeSession = (session) => {
        session.disposers?.splice(0).forEach(dispose => dispose())
        session.terminal?.dispose()
        session.element?.remove()
    }

    applySplitLayout = () => {
        const content = this.getAnchorElement()
        const root = this.entities.root
        if (!content || !root || this.applyingLayout) return

        this.applyingLayout = true
        try {
            if (this.originalContentLayoutStyle === null) {
                this.originalContentLayoutStyle = {
                    height: content.style.height || "",
                    maxHeight: content.style.maxHeight || "",
                    overflowY: content.style.overflowY || "",
                }
            }

            const panelHeight = Math.ceil(root.getBoundingClientRect().height || parseFloat(this.height) || 0)
            const rect = content.getBoundingClientRect()
            const nextHeight = Math.max(160, Math.floor(window.innerHeight - rect.top - panelHeight))
            content.style.height = `${nextHeight}px`
            content.style.maxHeight = `${nextHeight}px`
            content.style.overflowY = "auto"
            this.syncBounds()
        } finally {
            this.applyingLayout = false
        }
    }

    restoreSplitLayout = () => {
        const content = this.getAnchorElement()
        if (!content || this.originalContentLayoutStyle === null) return

        this.restoreStyleProperty(content, "height", this.originalContentLayoutStyle.height)
        this.restoreStyleProperty(content, "maxHeight", this.originalContentLayoutStyle.maxHeight)
        this.restoreStyleProperty(content, "overflowY", this.originalContentLayoutStyle.overflowY)
        this.originalContentLayoutStyle = null
    }

    restoreStyleProperty = (el, property, value) => {
        if (value) {
            el.style[property] = value
        } else {
            el.style.removeProperty(property.replace(/[A-Z]/g, match => `-${match.toLowerCase()}`))
        }
    }

    normalizeHeight = (height) => {
        const value = String(height || "").trim()
        return /^\d+(\.\d+)?(px|em|rem|vh|%)$/.test(value) ? value : "260px"
    }

    getMaxHeight = () => Math.max(160, Math.floor(window.innerHeight * 0.75))

    escape = (text = "") => this.utils?.escape ? this.utils.escape(String(text)) : String(text).replace(/[&<>"']/g, s => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        "\"": "&quot;",
        "'": "&#39;",
    })[s])

    dispose = () => {
        clearTimeout(this.fitTimer)
        clearTimeout(this.themeRefreshTimer)
        this.sessions.forEach(this.disposeSession)
        this.sessions.clear()
        this.disposers.splice(0).forEach(dispose => dispose())
        this.entities.root?.remove()
        this.restoreSplitLayout()
        this.cleanupHostClass()
        this.entities = {}
    }
}

module.exports = {
    TerminalView
}
