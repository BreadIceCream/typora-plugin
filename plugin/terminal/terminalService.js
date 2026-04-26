class TerminalService {
    constructor({ config, backend, shellResolver } = {}) {
        this.config = config
        this.backend = backend
        this.shellResolver = shellResolver
        this.sessions = new Map()
        this.activeSessionId = null
    }

    registerFrontendSession = (session) => {
        if (!session?.id) return
        this.sessions.set(session.id, {
            id: session.id,
            title: session.title,
            cwd: session.cwd || "",
            status: session.status || "frontend",
            cols: session.cols || 0,
            rows: session.rows || 0,
        })
        this.activeSessionId = session.id
    }

    resizeSession = (id, cols, rows) => {
        const session = this.sessions.get(id)
        if (!session) return
        session.cols = cols
        session.rows = rows
    }

    removeSession = (id) => {
        this.sessions.delete(id)
        if (this.activeSessionId === id) {
            this.activeSessionId = this.sessions.keys().next().value || null
        }
    }

    renameSession = (id, title) => {
        const session = this.sessions.get(id)
        if (!session) return
        session.title = title
    }

    dispose = () => {
        this.sessions.clear()
        this.activeSessionId = null
    }
}

module.exports = {
    TerminalService
}
