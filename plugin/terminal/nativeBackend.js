class NativeBackend {
    constructor({ config, utils, processRef = process } = {}) {
        this.config = config
        this.utils = utils
        this.process = processRef
    }

    load = () => ({
        ok: false,
        diagnostic: {
            reason: "not_implemented",
            message: "node-pty loading is implemented in a later phase.",
        },
    })
}

module.exports = {
    NativeBackend
}
