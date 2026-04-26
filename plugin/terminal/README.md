# Typora Built-In Terminal

This plugin is the planned built-in terminal implementation for this fork.

Current status: Phase 3 frontend runtime. It registers configuration, actions, locales, styles, loads local xterm vendor assets when present, and can show diagnostic xterm sessions. It does not start a real shell process yet because `node-pty` integration is implemented in a later phase.

## Vendoring xterm

The terminal frontend never loads xterm from a CDN. Vendor files must exist under:

```text
plugin/terminal/vendor/xterm/xterm.js
plugin/terminal/vendor/xterm/xterm.css
plugin/terminal/vendor/xterm-addon-fit/addon-fit.js
```

From the repository root, run:

```bash
node develop/scripts/vendor-terminal-xterm.js
```

The current vendored frontend versions are:

```text
@xterm/xterm 6.0.0
@xterm/addon-fit 0.11.0
```

The script expects `@xterm/xterm` and `@xterm/addon-fit` to be installed in the local Node resolution path. It also writes exact package versions to:

```text
plugin/terminal/vendor/xterm/VERSION.txt
plugin/terminal/vendor/xterm-addon-fit/VERSION.txt
```

If vendor files are missing, the terminal panel opens in diagnostic mode instead of crashing Typora.

Security note: the finished plugin will run local shell processes with Typora's user permissions. Enable it only when embedded local shell access is expected.
