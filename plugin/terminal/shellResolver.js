class ShellResolver {
    constructor({ config, utils, processRef = process } = {}) {
        this.config = config
        this.utils = utils
        this.process = processRef
    }

    resolvePlatform = () => this.process.platform
}

module.exports = {
    ShellResolver
}
