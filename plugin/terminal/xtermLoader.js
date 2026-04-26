const fs = require("fs")
const path = require("path")

class XtermLoader {
    constructor({ root = __dirname, documentRef = globalThis.document } = {}) {
        this.root = root
        this.document = documentRef
        this.paths = {
            xtermJs: path.join(root, "vendor", "xterm", "xterm.js"),
            xtermCss: path.join(root, "vendor", "xterm", "xterm.css"),
            fitJs: path.join(root, "vendor", "xterm-addon-fit", "addon-fit.js"),
        }
    }

    load = () => {
        const missing = Object.entries(this.paths)
            .filter(([, file]) => !fs.existsSync(file))
            .map(([key, file]) => ({ key, file }))
        if (missing.length) {
            return { ok: false, diagnostic: this.buildMissingDiagnostic(missing) }
        }

        try {
            this.injectCss()
            const xterm = require(this.paths.xtermJs)
            const fit = require(this.paths.fitJs)
            const Terminal = xterm.Terminal || xterm.default?.Terminal || xterm.default
            const FitAddon = fit.FitAddon || fit.default?.FitAddon || fit.default
            if (typeof Terminal !== "function" || typeof FitAddon !== "function") {
                return {
                    ok: false,
                    diagnostic: {
                        reason: "invalid_vendor_exports",
                        message: "xterm vendor files loaded, but Terminal or FitAddon export was not found.",
                        paths: this.paths,
                    },
                }
            }
            return { ok: true, Terminal, FitAddon }
        } catch (error) {
            return {
                ok: false,
                diagnostic: {
                    reason: "vendor_load_failed",
                    message: error.message,
                    stack: error.stack,
                    paths: this.paths,
                },
            }
        }
    }

    injectCss = () => {
        if (!this.document?.head) {
            throw new Error("Cannot inject xterm CSS because document.head is unavailable.")
        }

        const id = "plugin-terminal-xterm-style"
        if (this.document.getElementById(id)) return

        const style = this.document.createElement("style")
        style.id = id
        style.textContent = fs.readFileSync(this.paths.xtermCss, "utf8")
        this.document.head.appendChild(style)
    }

    buildMissingDiagnostic = (missing) => ({
        reason: "missing_vendor_assets",
        message: "xterm vendor assets are missing. Run the vendoring script before enabling the terminal frontend.",
        missing,
        expected: this.paths,
        command: "node develop/scripts/vendor-terminal-xterm.js",
    })
}

module.exports = {
    XtermLoader,
}
