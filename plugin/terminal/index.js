const { TerminalView } = require("./terminalView")
const { TerminalService } = require("./terminalService")

class TerminalPlugin extends BasePlugin {
    ACTIONS = {
        TOGGLE: "toggle_terminal",
        NEW: "new_terminal",
        KILL: "kill_terminal",
        RESTART: "restart_terminal",
        CLEAR: "clear_terminal",
    }

    styleTemplate = () => true

    hotkey = () => [{ hotkey: this.config.HOTKEY, callback: () => this.call(this.ACTIONS.TOGGLE) }]

    init = () => {
        this.state = {
            visible: false,
            activeSessionId: null,
            service: null,
            view: null,
        }
        this.staticActions = this.i18n.fillActions([
            { act_value: this.ACTIONS.TOGGLE, act_hotkey: this.config.HOTKEY },
            { act_value: this.ACTIONS.NEW },
            { act_value: this.ACTIONS.KILL },
            { act_value: this.ACTIONS.RESTART },
            { act_value: this.ACTIONS.CLEAR },
        ])
    }

    process = () => {
        window.addEventListener("beforeunload", this.dispose)
    }

    call = (action = this.ACTIONS.TOGGLE) => {
        switch (action) {
            case this.ACTIONS.TOGGLE:
                this.ensureView()
                this.state.view.toggle()
                break
            case this.ACTIONS.NEW:
                this.ensureView()
                this.state.view.show({ ensureSession: false })
                this.state.view.newSession()
                break
            case this.ACTIONS.KILL:
                this.ensureView()
                this.state.view.killActiveSession()
                break
            case this.ACTIONS.RESTART:
                this.ensureView()
                this.state.view.restartActiveSession()
                break
            case this.ACTIONS.CLEAR:
                this.ensureView()
                this.state.view.clearActiveSession()
                break
            default:
                console.warn(`[terminal] unknown action: ${action}`)
        }
    }

    ensureView = () => {
        this.ensureService()
        if (!this.state.view) {
            this.state.view = new TerminalView({
                config: this.config,
                i18n: this.i18n,
                utils: this.utils,
                actions: this.ACTIONS,
                state: this.state,
                callbacks: {
                    onAction: this.call,
                    onHide: this.handleHide,
                    onSessionCreated: this.state.service.registerFrontendSession,
                    onSessionRemoved: this.state.service.removeSession,
                    onSessionRenamed: this.state.service.renameSession,
                    onResize: this.state.service.resizeSession,
                },
            })
        }
        return this.state.view
    }

    ensureService = () => {
        if (!this.state.service) {
            this.state.service = new TerminalService({ config: this.config })
        }
        return this.state.service
    }

    handleHide = () => {
        if (this.config.KILL_ON_HIDE) {
            this.state.view?.setStatus(this.i18n.t("status.phase2"))
        }
    }

    dispose = () => {
        this.state.view?.dispose()
        this.state.view = null
        this.state.service?.dispose?.()
        this.state.service = null
        window.removeEventListener("beforeunload", this.dispose)
    }
}

module.exports = {
    plugin: TerminalPlugin
}
